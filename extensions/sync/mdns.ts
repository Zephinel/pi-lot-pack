/**
 * Asking the network which computers share files, as Bonjour (mDNS) does, without a command or a program of the
 * system: for Linux and Windows, where neither is there in every case. One question goes to the address that every
 * mDNS responder listens on, from a port of this process; a responder answers a question from such a port to that port
 * alone, so that nothing needs the port of the system's own responder.
 */
import { createSocket, type Socket } from "node:dgram";
import { networkInterfaces } from "node:os";

/** The address and port that mDNS responders listen on. */
const MDNS = { address: "224.0.0.251", port: 5353 } as const;
/** The file servers' service, in labels. */
const SMB = ["_smb", "_tcp", "local"] as const;
const PTR = 12;
const SRV = 33;

/**
 * Whether `text`, a name that came from the network, can be shown: one with a control character, which a terminal may
 * read as a command, cannot.
 */
export const printable = (text: string): boolean => !/[\u0000-\u001f\u007f-\u009f]/.test(text);

/** A server that answered: its name, and the host name its answer gave, if it gave one. */
export interface Answer { readonly name: string; readonly address?: string }

/** The question "which computers share files with SMB?", as a DNS message. */
export function question(): Buffer {
  const labels = SMB.map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label, "ascii")]));
  return Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, PTR, 0, 1])]);
}

/** Reads the name at `at` in `message`, following its pointers: its labels, and where what follows it starts. */
function readName(message: Buffer, at: number): { labels: string[]; next: number } {
  const labels: string[] = [];
  let next: number | undefined;
  // Each pointer goes back: a message that points in a circle has more pointers than bytes.
  for (let jumps = 0; ; jumps++) {
    if (jumps > message.length) throw new Error("names point in a circle");
    const length = message.readUInt8(at);
    if (length === 0) { next ??= at + 1; break; }
    if ((length & 0xc0) === 0xc0) { next ??= at + 2; at = message.readUInt16BE(at) & 0x3fff; continue; }
    if ((length & 0xc0) !== 0) throw new Error("a label of a kind not in use");
    if (at + 1 + length > message.length) throw new Error("a label goes past the end");
    labels.push(message.subarray(at + 1, at + 1 + length).toString("utf8"));
    at += 1 + length;
  }
  return { labels, next };
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((label, at) => label.toLowerCase() === b[at]!.toLowerCase());

/**
 * The servers in an answer to the question: each record that names an instance of the service, with the host name from
 * the record that says where that instance is, when the answer has it. A record with no time to live says that the
 * server is gone. Anything that cannot be read gives none.
 */
export function readAnswer(message: Buffer): Answer[] {
  try {
    if (message.length < 12 || (message.readUInt16BE(2) & 0x8000) === 0) return [];
    const questions = message.readUInt16BE(4);
    const records = message.readUInt16BE(6) + message.readUInt16BE(8) + message.readUInt16BE(10);
    let at = 12;
    for (let n = 0; n < questions; n++) at = readName(message, at).next + 4;
    const names = new Map<string, string[]>();
    const hosts = new Map<string, string>();
    for (let n = 0; n < records; n++) {
      const owner = readName(message, at);
      const type = message.readUInt16BE(owner.next);
      const ttl = message.readUInt32BE(owner.next + 4);
      const length = message.readUInt16BE(owner.next + 8);
      const data = owner.next + 10;
      if (data + length > message.length) return [];
      // A name in a record ends within the record.
      if (type === PTR && ttl > 0 && same(owner.labels, SMB)) {
        const instance = readName(message, data);
        if (instance.next <= data + length && instance.labels.length === SMB.length + 1 && same(instance.labels.slice(1), SMB)) names.set(instance.labels.join("\0").toLowerCase(), instance.labels);
      }
      if (type === SRV && ttl > 0 && length > 6) {
        const target = readName(message, data + 6);
        if (target.next <= data + length) hosts.set(owner.labels.join("\0").toLowerCase(), target.labels.join("."));
      }
      at = data + length;
    }
    return [...names].filter(([, instance]) => printable(instance[0]!)).map(([key, instance]) => {
      const address = hosts.get(key);
      return address && printable(address) ? { name: instance[0]!, address } : { name: instance[0]! };
    });
  } catch {
    return [];
  }
}

/** The IPv4 addresses of this computer on its networks, one for each network the question goes out on. */
function ownAddresses(): string[] {
  return Object.values(networkInterfaces()).flat().filter((one) => one !== undefined && one.family === "IPv4" && !one.internal).map((one) => one!.address);
}

/**
 * Asks the question on each network of this computer and passes on each server that answers, until the returned
 * function is called. `to` and `through` are for a test: where the question goes, and from which addresses.
 */
export function browse(heard: (answer: Answer) => void, options: { to?: { address: string; port: number }; through?: readonly string[] } = {}): () => void {
  const to = options.to ?? MDNS;
  const socket: Socket = createSocket({ type: "udp4" });
  let open = true;
  const stop = () => { if (!open) return; open = false; try { socket.close(); } catch { /* closed */ } };
  socket.on("error", stop);
  // Responders answer from their own port: anything else that reaches this port is not an answer.
  socket.on("message", (message, from) => { if (open && from.port === to.port) for (const answer of readAnswer(message)) heard(answer); });
  socket.bind(0, () => {
    const through = [...(options.through ?? ownAddresses())];
    // The network a message goes out on is the one set when it is sent: the next is set once the one before has gone.
    // A network that cannot be set is passed over; with none that can, the question goes out where the system sends it.
    let sent = false;
    const next = () => {
      if (!open) return;
      const address = through.shift();
      if (address === undefined && sent) return;
      if (address !== undefined) { try { socket.setMulticastInterface(address); } catch { next(); return; } }
      sent = true;
      socket.send(question(), to.port, to.address, next);
    };
    next();
  });
  return stop;
}
