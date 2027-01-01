/**
 * Writes what is collected, after the call it is about went on: `put` only queues, and what is hidden, put into text and
 * written comes later, one record at a time, so that the window keeps answering.
 *
 * Each window has files of its own, one a day, only appended to: a long record of one window cannot be cut by another's.
 * Nothing here ever deletes what is kept. It stops instead: at the limit until something is cleared, and after an error for
 * a while. What is lost meanwhile is counted and said in the data (`gap`).
 */
import { randomBytes } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";

import type { Collection, DiagnosticsState } from "../storage/diagnostics.ts";
import { appendOrigins } from "./origins.ts";

/** The version of every record's form. */
export const RECORDS = 1;
export const LIMITS = {
  /** All that is kept on this computer. */
  bytes: 1024 ** 3,
  /** What waits to be written in this window. */
  queued: 1000, queuedCharacters: 8 * 1024 ** 2,
  /** One record. */
  record: 1024 ** 2,
} as const;
const WAIT_MS = 500;
const RETRY_MS = 30_000;
/** What goes into one append. */
const BATCH_CHARACTERS = 1024 ** 2;

/** What every record starts with; a record cannot have a field of its own by these names. */
type Own = "v" | "event" | "n" | "time" | "source" | "batch" | "writer";
export type Line = { kind: string } & { [name in Own]?: never } & Record<string, unknown>;
/**
 * Makes a record when its turn comes. `emit` writes what it refers to first; `bare`: it was too long, so without its longest
 * parts; `aside` adds to a file beside the records that is none of them (`origins.ts`).
 */
export type Make = (emit: (line: Line) => void, bare: boolean, aside: (file: string, text: string) => void) => Line | undefined;
/** Why nothing is written now. */
export type Stopped = "full" | "unwritable";
/** Why records were lost. */
type Lost = Stopped | "queue" | "record";

interface Waiting { at: Collection; n: number; time: string; size: number; make: Make; after: (() => Promise<unknown>) | undefined }

export interface WriterOptions {
  state: DiagnosticsState;
  /** What a file says of itself in its first line. */
  header: () => Record<string, unknown>;
  /** Told when it stops, once each time, and when what was written can no longer be counted on. */
  onStopped?: (why: Stopped) => void;
  onLost?: () => void;
  limits?: Partial<Record<keyof typeof LIMITS, number>>;
  append?: (file: string, text: string) => Promise<void>;
  now?: () => number;
}

export function createWriter(options: WriterOptions) {
  const { state } = options;
  const limits = { ...LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  // Made with the file, never by a write to one that is there: only the user can read it.
  const append = options.append ?? ((file: string, text: string) => appendFile(file, text, { mode: 0o600 }));
  const writer = `w_${randomBytes(8).toString("hex")}`;
  let queue: Waiting[] = [];
  let characters = 0;
  let n = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let working: Promise<void> | undefined;
  let stopped: { why: Stopped; since: number } | undefined;
  let lost: { since: string; counts: Partial<Record<Lost, number>> } | undefined;
  let lastWritten: string | undefined;
  let written = 0;
  /** The file written to now. After a failed write it is left, as its last line may be cut. */
  let file: { day: string; batch: string; part: number; begun: boolean } | undefined;

  const drop = (why: Lost, count: number, time = new Date(now()).toISOString()) => {
    if (!count) return;
    lost ??= { since: time, counts: {} };
    if (time < lost.since) lost.since = time;
    lost.counts[why] = (lost.counts[why] ?? 0) + count;
    options.onLost?.();
  };
  function empty(): void { queue = []; characters = 0; }
  const stop = (why: Stopped) => {
    const before = stopped?.why;
    stopped = { why, since: now() };
    if (before !== why) options.onStopped?.(why);
  };
  /** Whether it is time to look again whether anything can be written. */
  const waits = () => stopped !== undefined && now() - stopped.since < RETRY_MS;
  /** Why there is no room for more, if so. How much is kept must be known: without that, nothing keeps to the limit. */
  const noRoom = (): Stopped | undefined => { const bytes = state.size(); return bytes === undefined ? "unwritable" : bytes >= limits.bytes ? "full" : undefined; };

  const lineOf = (at: Collection, number: number, time: string, { kind, ...rest }: Line) =>
    `${JSON.stringify({ v: RECORDS, kind, event: `${writer}.${number}`, n: number, time, source: at.source, batch: at.batch, writer, ...rest })}\n`;

  /** Lets go what waits of a collection that ended. */
  function only(at: Collection): void {
    queue = queue.filter((one) => one.at.batch === at.batch);
    characters = queue.reduce((sum, one) => sum + one.size, 0);
  }
  /** The text of what waits of this collection, up to one append; what it refers to comes before it. */
  async function take(at: Collection): Promise<{ text: string; asides: Map<string, string>; count: number; gap: typeof lost }> {
    let text = "";
    const asides = new Map<string, string>();
    let count = 0;
    // What is lost from here on is said in the next one.
    const gap = lost;
    lost = undefined;
    if (gap) text += lineOf(at, ++n, new Date(now()).toISOString(), { kind: "gap", ...gap });
    // Between two records a new collection can begin. What waits of that one is not this one's to take.
    while (queue[0]?.at.batch === at.batch && text.length < BATCH_CHARACTERS) {
      const one = queue.shift()!;
      characters -= one.size;
      await one.after?.();
      const made = (bare: boolean) => {
        let before = "";
        const line = one.make((context) => { before += lineOf(at, ++n, one.time, context); }, bare, (name, more) => { asides.set(name, (asides.get(name) ?? "") + more); });
        return line ? before + lineOf(at, one.n, one.time, line) : before;
      };
      try {
        let record = made(false);
        if (record.length > limits.record) record = made(true);
        if (record.length > limits.record) throw new Error("too long");
        text += record;
        count++;
      } catch { drop("record", 1, one.time); }
      // The window goes on between two records.
      await new Promise((done) => setImmediate(done));
    }
    return { text, asides, count, gap };
  }

  /**
   * Whether this collection has ended, so that what was made for it is let go. Where its switch only cannot be read now,
   * the same happens to it, and it is counted: `count`, and what was lost before (`gap`).
   */
  function over(at: Collection, count: number): boolean {
    const found = state.look(true);
    if (found.is === "on" && found.collection.batch === at.batch) return false;
    if (found.is === "unreadable") drop("unwritable", count);
    return true;
  }

  async function work(): Promise<void> {
    writing: while (queue.length) {
      const found = state.look(true);
      if (found.is !== "on") { if (found.is === "unreadable") drop("unwritable", queue.length, queue[0]!.time); empty(); return; }
      const at = found.collection;
      only(at);
      if (!queue.length) return;
      if (waits()) { drop(stopped!.why, queue.length, queue[0]!.time); empty(); return; }
      const why = noRoom();
      if (why) { stop(why); continue; }
      const { text, asides, count, gap } = await take(at);
      /** What was lost before is not said yet: the next one that is written says it. */
      const again = () => { for (const [why, before] of Object.entries(gap?.counts ?? {})) drop(why as Lost, before, gap!.since); };
      if (!text && !asides.size) continue;
      // Turned off or cleared while it was made.
      if (over(at, count)) { again(); continue; }
      // Without them, a later window does not know who sent a message, and says so. No record is lost by that.
      for (const [name, more] of asides) {
        await appendOrigins(at.folder, name, more).catch(() => undefined);
        // Or while the one before was written: nothing waits between this look and the next write.
        if (over(at, count)) { again(); continue writing; }
      }
      if (!text) continue;
      const day = new Date(now()).toISOString().slice(0, 10);
      if (file?.day !== day || file.batch !== at.batch) file = { day, batch: at.batch, part: file?.batch === at.batch ? file.part + 1 : 0, begun: false };
      const mine = file;
      const head = mine.begun ? "" : lineOf(at, ++n, new Date(now()).toISOString(), { kind: "file", ...options.header() });
      try {
        await append(join(at.folder, `${day}.${writer}.${mine.part}.jsonl`), head + text);
        mine.begun = true;
        stopped = undefined;
        written += count;
        lastWritten = new Date(now()).toISOString();
      } catch {
        file = { ...mine, part: mine.part + 1, begun: false };
        // Its folder is gone: cleared, or turned off and on. Nothing failed then.
        again();
        if (over(at, count)) continue;
        drop("unwritable", count);
        stop("unwritable");
      }
    }
  }
  /** Writes what waits; one at a time. Never rejects. */
  function flush(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    // What came while the last of it was written is written too, before anyone is told that it is.
    return (working ??= work().catch(() => undefined).finally(() => { working = undefined; })).then(() => (working || queue.length ? flush() : undefined));
  }

  return {
    /** Queues a record; false when it is lost. `size`: about how many characters it keeps in memory. `after`: what it waits for once its turn comes; must not reject. */
    put(at: Collection, size: number, make: Make, after?: () => Promise<unknown>): boolean {
      const time = new Date(now()).toISOString();
      if (waits()) { drop(stopped!.why, 1, time); return false; }
      if (queue.length >= limits.queued || characters + size > limits.queuedCharacters) { drop("queue", 1, time); return false; }
      queue.push({ at, n: ++n, time, size, make, after });
      characters += size;
      timer ??= setTimeout(() => { void flush(); }, WAIT_MS).unref();
      return true;
    },
    flush,
    /** Turned off: what waits is not written. */
    discard: empty,
    /** Something was cleared: it looks again at once. */
    resume(): void { stopped = undefined; },
    status: () => ({ written, lastWritten, lost: Object.values(lost?.counts ?? {}).reduce((sum, count) => sum + count, 0), ...(stopped ? { stopped: stopped.why } : {}), full: noRoom() === "full" }),
    id: writer,
  };
}

export type Writer = ReturnType<typeof createWriter>;
