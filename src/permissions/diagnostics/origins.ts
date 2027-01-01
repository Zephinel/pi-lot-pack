/**
 * Who sent a message of a session, for after Pi is started again. Pi's session does not say it, and what a window saw of it
 * ends with that window. So what permission diagnostics saw is kept as a proof beside their records: who sent this very
 * entry, tied to this computer, this collection, the session, and the entry with its place, times and content.
 *
 * It says who sent a message and nothing else: not that the user agrees to anything.
 *
 * A proof is made with a key of its own, derived from the one of this computer that stays in the switch. The text of the
 * message is in it only as a part of what the key signs, so without the key nobody can test a guess. The files are in the
 * folder of the collection and go with it. They are no records: no reader of the records and no export has them.
 *
 * Whoever can both read the key and write here can make a proof. As everywhere in the diagnostics, that is not defended
 * against: these are a help to the user, no security boundary.
 */
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { constants, lstatSync } from "node:fs";
import { appendFile, lstat, open, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { Collection } from "../storage/diagnostics.ts";
import { isPlain, isWhole } from "./plain.ts";

/** What a proof can say. That nobody knows is not kept. */
const SENDERS = ["user", "parent-agent", "extension", "rpc"] as const;
export type Sender = (typeof SENDERS)[number];
export const isSender = (value: unknown): value is Sender => SENDERS.includes(value as Sender);

/**
 * Counted up, here and in the purpose of the key, whenever a proof comes to mean more than before: those of an earlier
 * version are then not found, and would not hold. The first one also proved entries that did not say where they belong, and
 * was made for messages that nobody had compared as a whole.
 */
const VERSION = 2;
const PURPOSE = `pi-lot-pack/permissions/diagnostics/message-origin/${VERSION}`;
/** One file for each session and window: `<the session's name here>.<writer>.origins`. */
export const ORIGINS = /^[0-9a-f]{32}\.w_[0-9a-f]{16}\.origins$/;
/** What is read of one session: tens of thousands of messages. */
const MOST = 8 * 1024 ** 2;
const PROOF = /^[0-9a-f]{64}$/;
const NOT_A_LINK = constants.O_NOFOLLOW ?? 0;

/** What nobody can change inside, and JSON writes in one way only, unlike `undefined`, NaN or an object that says itself how it is written. */
type Value = string | number | boolean | null;
const isValue = (value: unknown): value is Value => value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value);
const isName = (value: unknown): value is string => typeof value === "string" && value !== "";
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
/** As Pi writes the time of an entry, and one that there is: February 30 is read as a day in March, and is then not written as it was. */
function isTime(value: unknown): value is string {
  if (typeof value !== "string" || !TIME.test(value)) return false;
  const at = Date.parse(value);
  return !Number.isNaN(at) && new Date(at).toISOString() === value;
}

type Message = readonly [at: number, ...content: Value[]];
/**
 * What a message is: its time and all that is in it, its pictures too. The same string is compared at once, however long. A
 * number stands before each part, where the name of a field would be, so that no two contents give one list. Undefined:
 * something of it is missing or cannot be told, and then nothing can be said of it. Nothing is read of one that is not plain.
 */
export function messageOf(message: unknown): Message | undefined {
  if (!isWhole(message, ["role", "content", "timestamp"])) return undefined;
  const { timestamp, content } = message;
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return undefined;
  if (typeof content === "string") return [timestamp, "", content];
  if (!isPlain(content)) return undefined;
  // Plain loops: it is made of every message of the branch at each call.
  const is: [number, ...Value[]] = [timestamp];
  for (const part of content) {
    is.push(0);
    for (const key in part) {
      const value = part[key];
      if (!isValue(value)) return undefined;
      is.push(key, value);
    }
  }
  return is;
}
/**
 * Which message of which session it is: what is remembered of a sender and what a proof is made of are both for exactly this.
 * Only the first entry of a session has no parent, and it says so with null; where nothing says it, it is not known.
 */
export type Identity = readonly [entry: string, session: string, parent: string | null, at: string, ...message: Message];
export function identityOf(entry: unknown, session: string | undefined): Identity | undefined {
  if (!isWhole(entry, ["type", "id", "parentId", "timestamp", "message"])) return undefined;
  const { id, parentId, timestamp, message } = entry;
  if (!isName(id) || !isName(session) || (parentId !== null && !isName(parentId)) || !isTime(timestamp)) return undefined;
  const is = messageOf(message);
  return is && [id, session, parentId, timestamp, ...is];
}
interface Claim { from: Sender; proof: string }

/** The folder of a collection, in the one of all: neither is a link. Not awaited: who writes has just seen that diagnostics are on. */
const isFolder = (path: string) => [dirname(path), path].every((one) => lstatSync(one).isDirectory());

/** Adds to a file in the folder of a collection, on a line of its own: the one before may have been cut. It never makes the folder and follows no link. */
export async function appendOrigins(folder: string, name: string, text: string): Promise<void> {
  if (!isFolder(folder)) throw new Error("no folder");
  await appendFile(join(folder, name), `\n${text}`, { mode: 0o600, flag: constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | NOT_A_LINK });
}

/** The proofs of one session in one collection. */
export function createOrigins({ key, source, batch, folder }: Collection, session: string) {
  const own = Buffer.from(hkdfSync("sha256", Buffer.from(key, "hex"), Buffer.alloc(0), PURPOSE, 32));
  /** As JSON, so that no two lists of values are the same text. */
  const sign = (values: readonly Value[]) => createHmac("sha256", own).update(JSON.stringify([source, batch, ...values])).digest("hex");
  const name = sign(["session", session]).slice(0, 32);
  const proofOf = (is: Identity, from: Sender) => sign(["message", from, ...is]);
  /** What was saved about each entry before, once it is read. Null: not all of it is a proof, or two are not the same, and no order says which one holds. */
  const claims = new Map<string, Claim | null>();
  let reading: Promise<void> | undefined;

  async function read(on: () => boolean): Promise<void> {
    if (!on() || !isFolder(folder)) return;
    let left = MOST;
    for (const file of (await readdir(folder)).filter((one) => ORIGINS.test(one) && one.startsWith(`${name}.`)).sort()) {
      // One that cannot be read only leaves its messages unknown.
      try {
        const path = join(folder, file);
        if (!(await lstat(path)).isFile()) continue;
        // Turned off or cleared in another window meanwhile.
        if (!on()) return;
        const handle = await open(path, constants.O_RDONLY | NOT_A_LINK);
        try {
          const { size } = await handle.stat();
          if (size > left) continue;
          left -= size;
          for (const line of (await handle.readFile("utf8")).split("\n")) add(line);
        } finally { await handle.close(); }
      } catch { /* the next one */ }
    }
  }
  function add(line: string): void {
    let said: { v?: unknown; entry?: unknown; from?: unknown; proof?: unknown } | null;
    try { said = JSON.parse(line) as typeof said; } catch { return; }
    if (said?.v !== VERSION || typeof said.entry !== "string") return;
    const { entry, from, proof } = said;
    const before = claims.get(entry);
    if (before === null) return;
    // For one entry and sender there is one proof only, so another one is wrong, or this one is.
    if (!isSender(from) || typeof proof !== "string" || !PROOF.test(proof) || (before && (before.from !== from || before.proof !== proof))) claims.set(entry, null);
    else if (!before) claims.set(entry, { from, proof });
  }

  return {
    /** The file of this window. */
    file: (writer: string) => `${name}.${writer}.origins`,
    /** What is saved for a message whose sender was seen; nothing for one that does not say which it is. */
    line(entry: unknown, from: Sender): string | undefined {
      const is = identityOf(entry, session);
      return is && `${JSON.stringify({ v: VERSION, entry: is[0], from, proof: proofOf(is, from) })}\n`;
    },
    /** Reads what was saved, once, as long as the collection is `on`. Never rejects: what cannot be read is not known. */
    load: (on: () => boolean): Promise<void> => (reading ??= read(on).catch(() => undefined)),
    /** Who sent this entry, when all that was saved about it is right and says the same. */
    of(entry: unknown): Sender | undefined {
      const is = identityOf(entry, session);
      const said = is && claims.get(is[0]);
      return said && timingSafeEqual(Buffer.from(said.proof, "hex"), Buffer.from(proofOf(is, said.from), "hex")) ? said.from : undefined;
    },
  };
}
export type Origins = ReturnType<typeof createOrigins>;
