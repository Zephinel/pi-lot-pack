/**
 * The file servers on this network, as Bonjour announces them, the shared folders of one, and connecting one of them as
 * the Finder does. The servers are found everywhere; the rest is on a Mac only. What the commands print is read by `readServers` and `readShares`, which a test gives
 * any text. A password reaches a command only through what the command reads, never as an argument, so that it is not
 * in the list of processes. Nothing here keeps it.
 */
import { spawn } from "node:child_process";

import { onStop } from "../shared/stop.ts";
import { browse, printable, type Answer } from "./mdns.ts";
import { networkMounts, type Mount } from "./mounts.ts";

/**
 * A file server that Bonjour announces: its name, the host name that reaches it, and whether its shared folders can be
 * listed and connected here. `address` is the host name the server gave, where it gave one.
 */
export interface Server { readonly name: string; readonly host: string; readonly address?: string; readonly canConnect: boolean }
/** Why a server or a shared folder could not be opened: the user name or password, the network, or something else. */
export type NotOpened = "sign-in" | "network" | "failed";

/** How long the search waits for a first answer: a network with no server announces nothing. */
const SEARCH = 3000;
/** How long the servers have to answer the question of `browse`, which does not say when all have. */
const ANSWERS = 1000;
/** How long reading the shared folders or connecting one may take before it is given up. */
const WAIT = 30_000;

interface Ran { code: number | null; out: string }

/**
 * The commands running now, each stopped with what it started when Pi ends: in a process group of its own, a command
 * does not end with Pi, and one waits for its input for ever.
 */
const running = new Set<() => void>();
process.on("exit", () => { for (const kill of running) kill(); });

/**
 * Runs `command` in a process group of its own, so that what it starts stops with it. `heard` sees what it printed so
 * far and may write to it, or end it with `true`. Ends with `undefined` when it could not start or was
 * stopped.
 */
function run(command: string, args: readonly string[], options: { input?: string; heard?: (out: string, write: (text: string) => void) => boolean | void; signal?: AbortSignal; wait: number }): Promise<Ran | undefined> {
  return new Promise((resolve) => {
    if (options.signal?.aborted) { resolve(undefined); return; }
    let out = "";
    let over = false;
    const child = spawn(command, args, { detached: true, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const kill = () => { try { process.kill(-child.pid!, "SIGTERM"); } catch { /* gone */ } };
    let unlisten = () => {};
    const end = (ran: Ran | undefined) => { if (over) return; over = true; clearTimeout(timer); unlisten(); kill(); running.delete(kill); resolve(ran); };
    running.add(kill);
    const timer = setTimeout(() => end({ code: null, out }), options.wait);
    unlisten = onStop(options.signal, () => end(undefined));
    const write = (text: string) => { child.stdin.write(text); };
    const hear = (chunk: Buffer) => { out += chunk.toString("utf8"); if (options.heard?.(out, write) === true) end({ code: 0, out }); };
    child.stdout.on("data", hear);
    child.stderr.on("data", hear);
    child.stdin.on("error", () => undefined);
    child.on("error", () => end(undefined));
    child.on("close", (code) => end({ code, out }));
    if (options.input !== undefined) child.stdin.end(options.input);
    else if (!options.heard) child.stdin.end();
  });
}

/**
 * The servers in what `dns-sd -B _smb._tcp` printed, and whether it said that no more answers are coming now. A line
 * is `time  Add|Rmv  flags  interface  domain  type  name`; flag 1 means that more answers follow at once.
 */
export function readServers(text: string): { names: string[]; settled: boolean } {
  const names = new Set<string>();
  let settled = false;
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*\S+\s+(Add|Rmv)\s+(\d+)\s+\d+\s+\S+\s+\S+\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    settled = (Number(match[2]) & 1) === 0;
    if (!printable(match[3]!)) continue;
    if (match[1] === "Add") names.add(match[3]!);
    else names.delete(match[3]!);
  }
  return { names: [...names], settled };
}

/**
 * The file servers that Bonjour announces on this network. A Mac asks its own responder (`dns-sd`), which needs no
 * permission for the local network, as a program that asks the network itself does there. Elsewhere this process asks
 * the network (`browse`), and the servers have `ANSWERS` to answer.
 */
export async function findServers(signal?: AbortSignal, platform: NodeJS.Platform = process.platform, ask: typeof browse = browse): Promise<Server[]> {
  const sorted = (servers: Server[]) => servers.sort((a, b) => a.name.localeCompare(b.name));
  if (platform !== "darwin") {
    const answers = new Map<string, Answer>();
    await new Promise<void>((resolve) => {
      if (signal?.aborted) { resolve(); return; }
      const stop = ask((answer) => { if (!answers.get(answer.name)?.address) answers.set(answer.name, answer); });
      let unlisten = () => {};
      const end = () => { clearTimeout(timer); unlisten(); stop(); resolve(); };
      const timer = setTimeout(end, ANSWERS);
      unlisten = onStop(signal, end);
    });
    return sorted([...answers.values()].map(({ name, address }) => ({ name, host: address ?? name, ...(address ? { address } : {}), canConnect: false })));
  }
  // The first answers come together, the last of them without the flag of more to come; then the search stops.
  const ran = await run("dns-sd", ["-B", "_smb._tcp", "local."], { heard: (out) => readServers(out).settled, wait: SEARCH, ...(signal ? { signal } : {}) });
  return ran ? sorted(readServers(ran.out).names.map((name) => ({ name, host: `${name}._smb._tcp.local`, canConnect: true }))) : [];
}

/**
 * The shared folders that can be connected, in what `smbutil view` printed: the rows under the line of dashes, until
 * the empty line. A row is the name in 48 bytes, then the type (`Disk`, `Pipe`, `Printer`) and a comment; a longer
 * name is followed by one space. A name that ends in `$` is hidden on purpose, and one that the terminal would read as
 * a command is not shown.
 */
export function readShares(text: string): string[] | undefined {
  const lines = text.replace(/\r/g, "").split("\n");
  const start = lines.findIndex((line) => /^-{5,}\s*$/.test(line));
  if (start < 0) return undefined;
  const shares: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) break;
    const bytes = Buffer.from(line, "utf8");
    // The name ends at the first space from byte 48 on that a type follows: a long name may have spaces of its own.
    let split = -1;
    for (let at = bytes.indexOf(0x20, 47); at >= 0 && split < 0; at = bytes.indexOf(0x20, at + 1)) {
      if (/^(Disk|Pipe|Printer|Device)(\s|$)/.test(bytes.subarray(at + 1).toString("utf8"))) split = at + 1;
    }
    if (split < 0) continue;
    const name = bytes.subarray(0, split).toString("utf8").trimEnd();
    const type = bytes.subarray(split).toString("utf8").split(/\s/)[0];
    if (name && type === "Disk" && !name.endsWith("$") && printable(name)) shares.push(name);
  }
  return shares;
}

/**
 * Why `smbutil` did not open the server, by its own error lines alone: what else was printed, as the question for the
 * password, is not why. An error line is found wherever it starts, also after other text on its line.
 */
function why(out: string): NotOpened {
  const said = (out.match(/smbutil: [^\r\n]*/g) ?? []).join("\n");
  if (/authenticat|password|EAUTH|permission denied|access denied|logon failure/i.test(said)) return "sign-in";
  if (/connect|route|resolve|unreachable|timed? ?out|not found|host is down|no such host/i.test(said)) return "network";
  return "failed";
}

/** `//user@host`, as `smbutil` takes a server; it reads `%` escapes in both. */
const serverUrl = (host: string, user: string) => `//${user ? `${encodeURIComponent(user)}@` : ""}${encodeURIComponent(host)}`;

/** What the shell prints once `script` ended, on a line of its own, with the exit status, which is that of `smbutil`. */
const ENDED = /^smbutil-exit=(\d+)\s*$/m;
/** `smbutil` asking for a password, at the end of what it printed so far. */
const ASKS = /Password[^\n]*:\s*$/i;

/**
 * The shared folders on `host` that `user` can connect. With no password, a computer that is signed in to the server
 * already, as after the Finder connected one of its folders, needs none. A password is typed where `smbutil` asks for
 * it: `script` gives it a terminal to ask in, as it asks only in one.
 */
export async function listShares(host: string, user: string, password: string | undefined, signal?: AbortSignal): Promise<{ shares: string[] } | { failed: NotOpened } | undefined> {
  const url = serverUrl(host, user);
  /** Where the question for the password ended in what was printed, once the password is typed. */
  let asked = -1;
  /** Asked again: the password was not taken. */
  let again = false;
  const ran = password
    ? await run("sh", ["-c", `cat | { script -q /dev/null smbutil view "$1"; printf '\\nsmbutil-exit=%s\\n' "$?"; }`, "sh", url], {
      // `cat` passes what is typed to `script` through a pipe, as `script` cannot read Node's own.
      // It asks only when the computer is not signed in to the server yet. The input is never closed: `script` would
      // pass the close on as an end of input, which the terminal echoes as `^D` into what `smbutil` prints, in the
      // middle of the list of shares. The shell waits for `cat` too, which waits for more input: the run ends when the
      // shell says that `script` ended, or when `smbutil` asks again.
      heard: (out, write) => {
        if (asked < 0 && ASKS.test(out)) { asked = out.length; write(`${password}\n`); }
        else if (asked >= 0 && ASKS.test(out.slice(asked))) { again = true; return true; }
        return ENDED.test(out);
      },
      wait: WAIT, ...(signal ? { signal } : {}),
    })
    : await run("smbutil", ["view", "-N", url], { wait: WAIT, ...(signal ? { signal } : {}) });
  if (!ran) return undefined;
  if (again) return { failed: "sign-in" };
  if (ran.code === null) return { failed: "network" };
  const code = password ? Number(ENDED.exec(ran.out)?.[1] ?? -1) : ran.code;
  const shares = code === 0 ? readShares(ran.out) : undefined;
  return shares ? { shares } : { failed: why(ran.out) };
}

/**
 * Mounts a share with NetFS, as the Finder does, without its dialogs; what it is given comes in on stdin. `ObjC.import`
 * is written with brackets, so that it does not read as a module import of this file.
 */
const MOUNT = `ObjC["import"]("Foundation"); ObjC["import"]("NetFS");
function run() {
  const given = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile, $.NSUTF8StringEncoding)));
  const open = $.NSMutableDictionary.dictionary;
  open.setObjectForKey("NoUI", "UIOption");
  return String($.NetFSMountURLSync($.NSURL.URLWithString(given.url), null, given.user || null, given.password || null, open, $.NSMutableDictionary.dictionary, Ref()));
}`;

/** What NetFS answers, as error numbers: connected now (0) or already (17); not signed in (13, 80, 81); not reached. */
const CONNECTED = new Set([0, 17]);
const REFUSED = new Set([13, 80, 81]);
const UNREACHED = new Set([2, 50, 51, 60, 61, 64, 65]);

/**
 * The parts of a source in the mount table, `//user@host/share`: the user name ends at the last `@` before the host,
 * as a user name such as `alice@example.com` has one of its own.
 */
function sourceOf(source: string): { user?: string; host: string; share: string } | undefined {
  const match = /^\/\/([^/]+)\/(.+)$/.exec(source);
  if (!match) return undefined;
  const at = match[1]!.lastIndexOf("@");
  return at < 0 ? { host: match[1]!, share: match[2]! } : { user: match[1]!.slice(0, at), host: match[1]!.slice(at + 1), share: match[2]! };
}

/** A server's name without how it was reached: `Storage._smb._tcp.local` and `Storage.local` are both `storage`. */
const serverName = (host: string) => host.toLowerCase().replace(/\._smb\._tcp\.local\.?$|\.local\.?$/, "");

/** Whether `mount` is the share `share` of `host`, by the server's name and the share's, as the mount table says it. */
export function isShare(mount: Mount, host: string, share: string): boolean {
  const source = sourceOf(mount.source);
  return source !== undefined && serverName(source.host) === serverName(host) && source.share.toLowerCase() === share.toLowerCase();
}

/** The user name with which a share of `host` is connected now, as the mount table says it, if one is. */
export function userOn(host: string, mounts: readonly Mount[]): string | undefined {
  for (const mount of mounts) {
    const source = sourceOf(mount.source);
    if (source?.user && serverName(source.host) === serverName(host)) return source.user;
  }
  return undefined;
}

/**
 * Connects the share `share` of `host` as `user`, and resolves to where it is mounted: the share that was not mounted
 * before, if it is one, as the mount table may name its server otherwise (by an address, say); else the one that was.
 */
export async function connectShare(host: string, share: string, user: string, password: string | undefined, signal?: AbortSignal): Promise<Mount | { failed: NotOpened } | undefined> {
  const before = new Set((await networkMounts(signal)).map((mount) => mount.point));
  if (signal?.aborted) return undefined;
  const url = `smb://${encodeURIComponent(host)}/${encodeURIComponent(share)}`;
  const ran = await run("osascript", ["-l", "JavaScript", "-e", MOUNT], { input: JSON.stringify({ url, user, password: password ?? "" }), wait: WAIT, ...(signal ? { signal } : {}) });
  if (!ran) return undefined;
  const code = Number(ran.out.trim());
  if (ran.code !== 0 || !Number.isInteger(code)) return { failed: ran.code === null ? "network" : "failed" };
  if (REFUSED.has(code)) return { failed: "sign-in" };
  if (!CONNECTED.has(code)) return { failed: UNREACHED.has(code) ? "network" : "failed" };
  const after = await networkMounts(signal);
  if (signal?.aborted) return undefined;
  const added = after.filter((mount) => !before.has(mount.point) && sourceOf(mount.source)?.share.toLowerCase() === share.toLowerCase());
  // Another program may connect a share of the same name meanwhile: one of this server is that, an only one is this.
  return added.find((mount) => isShare(mount, host, share)) ?? (added.length === 1 ? added[0]! : undefined) ?? after.find((mount) => isShare(mount, host, share)) ?? { failed: "failed" };
}
