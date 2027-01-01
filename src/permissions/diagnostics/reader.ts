/**
 * Reads what permission diagnostics saved, for their statistics and the export: each file up to where it was when the
 * reading began, a piece at a time, so that the window keeps answering. Nothing is held or changed. Collecting goes on,
 * and what it adds meanwhile is not part of this reading.
 *
 * No link is followed, neither the folder itself nor one in it: what it leads to was not saved by the diagnostics. Above the
 * folder a link is the user's own way to keep their settings. A file or folder that is gone or another one by its turn ends
 * the reading (`Changed`). What a line holds is data, never run and never taken for a path.
 */
import { constants } from "node:fs";
import { access, lstat, open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";

import { BATCH } from "../storage/diagnostics.ts";
import { ORIGINS } from "./origins.ts";
import { wellFormed } from "./shape.ts";
import { RECORDS } from "./writer.ts";

const PIECE = 256 * 1024;
/** The longest line that is read: a record of the longest kind, with every character of it three bytes long. */
const LINE = 4 * 1024 ** 2;
const FILE = /^(\d{4}-\d{2}-\d{2})\.(w_[0-9a-f]{16})\.(\d{1,9})\.jsonl$/;

export class Changed extends Error {}
/** The diagnostics' folder is a link, or no folder. */
export class Linked extends Error { override name = "Linked"; }
/** A record as it is on the disk. Only these are known to be there. */
export interface Saved extends Record<string, unknown> { v: number; kind: string; event: string; time: string; source: string; batch: string; writer: string }
/** Why a line is not a record that this version can read. */
export type Bad = "not-json" | "not-a-record" | "other-format" | "too-long" | "wrong-shape";
export interface SavedFile { batch: string; writer: string; name: string; path: string; size: number; ino: number }
/** `left`: what is there and is not read, by why. `folders`: the folder and each collection's in it, to tell later whether they are still those. */
export interface Found { files: SavedFile[]; batches: number; folders: Map<string, number>; left: Map<"link" | "other-file" | "unreadable", number> }

const missing = (error: unknown) => (error as { code?: string }).code === "ENOENT";
export const count = <K>(counts: Map<K, number>, key: K, more = 1): void => { counts.set(key, (counts.get(key) ?? 0) + more); };

/** Whether what was found or made is at its path now, reached without a link. */
export async function isAt(path: string, ino: number | undefined): Promise<boolean> {
  const there = await lstat(path).catch(() => undefined);
  return there !== undefined && there.ino === ino && !there.isSymbolicLink() && await realpath(path).catch(() => undefined) === path;
}

/**
 * The files as they are now, those of one window together and in the order in which it wrote them. The latest is looked at
 * first: a window begins a file only after the one before, so whatever is read of one, all that came before it is read too.
 */
export async function savedFiles(folder: string): Promise<Found> {
  const found: Found = { files: [], batches: 0, folders: new Map(), left: new Map() };
  const at = await lstat(folder).catch((error: unknown) => { if (missing(error)) return undefined; throw error; });
  if (!at) return found;
  if (!at.isDirectory()) throw new Linked();
  try {
    const root = await realpath(folder);
    found.folders.set(root, at.ino);
    const batches = await readdir(root);
    for (const batch of batches.filter((name) => BATCH.test(name)).sort()) {
      const folder = await lstat(join(root, batch));
      if (!folder.isDirectory()) { count(found.left, "link"); continue; }
      found.folders.set(join(root, batch), folder.ino);
      found.batches++;
      const names = (await readdir(join(root, batch))).filter((name) => !ORIGINS.test(name)).flatMap((name) => { const [, day, writer, part] = FILE.exec(name) ?? []; if (!writer) count(found.left, "other-file"); return writer ? [{ name, writer, order: `${writer} ${day} ${part!.padStart(9, "0")}` }] : []; });
      const files: SavedFile[] = [];
      for (const { name, writer } of names.sort((a, b) => (a.order < b.order ? 1 : -1))) {
        const path = join(root, batch, name);
        const stats = await lstat(path);
        const why = !stats.isFile() ? "link" : await access(path, constants.R_OK).then(() => undefined, (error: unknown) => { if (missing(error)) throw error; return "unreadable" as const; });
        if (why) count(found.left, why); else files.push({ batch, writer, name, path, size: stats.size, ino: stats.ino });
      }
      found.files.push(...files.reverse());
    }
  } catch (error) { throw missing(error) ? new Changed() : error; }
  return found;
}

/** Whether the folder and every collection that was found are still there. */
export async function stillThere({ folders }: Found): Promise<void> {
  for (const [path, ino] of folders) if (!(await isAt(path, ino))) throw new Changed();
}

/**
 * Gives every whole line of a file to `each`, without its end; `undefined` for one that is too long. Resolves to how many
 * bytes follow the last whole line: one that was being written, or that was cut when Pi ended.
 */
export async function readLines(file: SavedFile, each: (line: Buffer | undefined) => unknown, signal?: AbortSignal): Promise<number> {
  const handle = await open(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch((error: unknown) => { throw missing(error) ? new Changed() : error; });
  try {
    const now = await handle.stat();
    // The folders above it can have been replaced since it was found.
    if (now.ino !== file.ino || now.size < file.size || !(await isAt(file.path, now.ino))) throw new Changed();
    let begun: Buffer[] = [];
    let length = 0;
    for (let at = 0; at < file.size;) {
      signal?.throwIfAborted();
      const piece = Buffer.allocUnsafe(Math.min(PIECE, file.size - at));
      const { bytesRead } = await handle.read(piece, 0, piece.length, at);
      if (!bytesRead) throw new Changed();
      at += bytesRead;
      let from = 0;
      for (let end = piece.indexOf(10); end >= 0 && end < bytesRead; end = piece.indexOf(10, from)) {
        length += end - from;
        await each(length > LINE ? undefined : begun.length ? Buffer.concat([...begun, piece.subarray(from, end)]) : piece.subarray(from, end));
        [begun, length, from] = [[], 0, end + 1];
        // Whatever else the window has to do comes first, a call that waits for its answer among it.
        await new Promise(setImmediate);
      }
      length += bytesRead - from;
      if (length > LINE) begun = []; else if (from < bytesRead) begun.push(piece.subarray(from, bytesRead));
    }
    return length;
  } finally { await handle.close(); }
}

const NAMED = { kind: /^[a-z]{1,20}$/, source: /^s_[0-9a-f]{16}$/, time: /^\d{4}-\d{2}-\d{2}T[\d:.]{8,16}Z$/, event: /^w_[0-9a-f]{16}\.\d{1,16}$/ };
/** A line as the record it is, or why it is none. */
export function recordOf(line: Buffer | undefined, { batch, writer }: SavedFile): Saved | Bad {
  if (!line) return "too-long";
  let record: Saved | null;
  try { record = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line)) as Saved | null; } catch { return "not-json"; }
  if (typeof record !== "object" || record === null || typeof record.v !== "number") return "not-a-record";
  if (record.v !== RECORDS) return "other-format";
  const { kind, source, time, event, n } = record;
  const named = Object.entries({ kind, source, time, event }).every(([name, value]) => typeof value === "string" && NAMED[name as keyof typeof NAMED].test(value));
  if (!named || Number.isNaN(Date.parse(time)) || typeof n !== "number" || record.batch !== batch || record.writer !== writer || !event.startsWith(`${writer}.`)) return "not-a-record";
  return wellFormed(record) ? record : "wrong-shape";
}
