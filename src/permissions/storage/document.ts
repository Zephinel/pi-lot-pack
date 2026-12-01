/**
 * The one way anything this extension keeps is changed. A change is a list of writes, each about one thing in one
 * file: a key of an object set or taken away, or one entry of a list, known by its id, put in or taken out. The same
 * function applies them to what a file holds on disk, under its lock, and to what this window holds in memory; nothing
 * else touches the content of a file. What a write does not name stays as it is: another Pi's choices, and what this
 * version cannot read.
 *
 * The layout below is the only place that says how a file is laid out: which keys hold lists, how an entry of each is
 * known, and what a list starts as when the file holds none.
 */
import { readFileSync } from "node:fs";

import { DEFAULT_ASSIGNABLE } from "../evaluate/variables.ts";
import { isRecord } from "./shapes.ts";
import { lockedSync, replaceSync } from "./files.ts";

/** One thing in a file: the keys down to it, and for an entry of a list, its id. */
export interface Place {
  /** Object keys from the top of the file; with `entry`, the last one names the list. */
  path: readonly string[];
  entry?: string;
}
/** A thing set to a value, or taken away (`value` undefined). `by` adds to a number instead. */
export type Write = Place & { value?: unknown; by?: number };

/** A command rule's id: what it matches, as the store has always keyed it. */
const commandId = (item: Record<string, unknown>) => JSON.stringify([item.exact ?? null, item.prefix ?? null, ...(item.scripts !== undefined ? [item.scripts] : [])]);
/**
 * How an entry of each list is known, by the list's key; an entry it cannot tell (not even its id can be read) has
 * none and is never matched, so it stays. A list of names is known by the names.
 */
const LISTS: Readonly<Record<string, (item: unknown) => string | undefined>> = {
  directories: (item) => (isRecord(item) && typeof item.path === "string" ? item.path : undefined),
  commands: (item) => (isRecord(item) ? commandId(item) : undefined),
  tools: (item) => (isRecord(item) && typeof item.tool === "string" ? item.tool : undefined),
  items: (item) => (isRecord(item) && typeof item.tool === "string" ? item.tool : undefined),
  // An exception is its pattern, with an end date or without.
  exceptions: (item) => (typeof item === "string" ? item : isRecord(item) && typeof item.pattern === "string" ? item.pattern : undefined),
  ...Object.fromEntries(["files", "secrets", "assignable", "ignored", "keep", "writable", "domains", "outside", "groups"]
    .map((key) => [key, (item: unknown) => (typeof item === "string" ? item : undefined)])),
};
/** What a list is when the file holds none: the variable list starts from the default names (scope table 2.1). */
const STARTS: Readonly<Record<string, readonly unknown[]>> = { assignable: DEFAULT_ASSIGNABLE };

/** The id of an entry of the list `key`, as the layout tells it. */
export const entryId = (key: string, item: unknown): string | undefined => LISTS[key]?.(item);

/**
 * Why a save was not done: the file holds something Pi cannot read where a write goes (text where a list should
 * be), or what the writes make of the saved settings fails their check. The file is left as it is; `copy.ts`
 * says it in words.
 */
export const UNWRITABLE = "unwritable";
/** Why a file cannot be read or saved to: it is not valid JSON. `copy.ts` says it in words. */
export const NOT_JSON = "not-json";
/**
 * Why a save was not done, as the user is told it: one of these and nothing else, so that no raw error (a system
 * message, a path, a parser's quote of the file) ever reaches the screen. `denied`: the system did not let
 * the file be written; `paused`: the saved settings cannot be used now; `newer`: they are of a newer storage
 * format; `other`: anything else.
 */
export type NotSaved = "busy" | typeof UNWRITABLE | typeof NOT_JSON | "denied" | "paused" | "newer" | "other";
export function notSavedOf(caught: unknown): NotSaved {
  const message = caught instanceof Error ? caught.message : String(caught);
  if (message === "busy" || message === UNWRITABLE || message === NOT_JSON || message === "paused" || message === "newer") return message;
  const code = (caught as { code?: unknown } | null)?.code;
  return code === "EACCES" || code === "EPERM" || code === "EROFS" ? "denied" : "other";
}
/** The object at `path`, made where it is missing; with `over`, also where something else is in the way. */
function objectAt(document: Record<string, unknown>, path: readonly string[], over: boolean): Record<string, unknown> | undefined {
  let at = document;
  for (const key of path) {
    if (at[key] === undefined || (over && !isRecord(at[key]))) at[key] = {};
    if (!isRecord(at[key])) return undefined;
    at = at[key] as Record<string, unknown>;
  }
  return at;
}

/**
 * Applies writes to a file's content, in order, in place, and returns those it could not apply: a write whose place is
 * held by something that is not what the layout says (text where a list should be, a list where an object should).
 * On disk such a write is not done and the save fails, so that what is there stays for the user to see. In
 * memory (`over`) it is done over what is in the way, so that the choice holds for this session. An entry put in
 * replaces the one with its id, and goes last, as rules always have.
 */
export function applyWrites(document: Record<string, unknown>, writes: readonly Write[], over = false): Write[] {
  const skipped: Write[] = [];
  for (const write of writes) {
    const key = write.path.at(-1);
    const parent = key === undefined ? undefined : objectAt(document, write.path.slice(0, -1), over);
    if (key === undefined || !parent) { skipped.push(write); continue; }
    if (write.entry === undefined) {
      if (write.by !== undefined) parent[key] = (typeof parent[key] === "number" ? parent[key] as number : 0) + write.by;
      else if (write.value === undefined) delete parent[key];
      else parent[key] = structuredClone(write.value);
      continue;
    }
    if (parent[key] !== undefined && !Array.isArray(parent[key])) {
      if (!over) { skipped.push(write); continue; }
      delete parent[key];
    }
    const list = Array.isArray(parent[key]) ? parent[key] as unknown[] : [...(STARTS[key] ?? [])];
    const kept = list.filter((item) => entryId(key, item) !== write.entry);
    if (write.value !== undefined) kept.push(structuredClone(write.value));
    parent[key] = kept;
  }
  return skipped;
}

/**
 * What a file holds at a place, as text to compare; `null` when nothing. For an entry, every entry with its id, as a
 * write to it replaces them all: a second one added to the file since is a change there too. A
 * list the file holds none of counts as the list it starts as.
 */
export function valueAt(document: Record<string, unknown>, place: Place): string | null {
  let at: unknown = document;
  const keys = place.entry === undefined ? place.path : place.path.slice(0, -1);
  for (const key of keys) { if (!isRecord(at)) return null; at = at[key]; }
  if (place.entry === undefined) return at === undefined ? null : JSON.stringify(at);
  const key = place.path.at(-1)!;
  const list = isRecord(at) ? (at[key] === undefined ? STARTS[key] ?? [] : at[key]) : [];
  const found = Array.isArray(list) ? list.filter((item) => entryId(key, item) === place.entry) : [];
  return found.length ? JSON.stringify(found) : null;
}
/**
 * Whether `document` holds at the place of `write` what `seen` held there: what the write was chosen from is still so.
 * Something taken away that is gone already is as good as taken away.
 */
export const asSeen = (document: Record<string, unknown>, seen: Record<string, unknown>, write: Write): boolean =>
  valueAt(document, write) === valueAt(seen, write) || (write.value === undefined && write.by === undefined && valueAt(document, write) === null);
/** True of a document that holds at each place written what `seen` held there. */
export const holdsAsSeen = (seen: Record<string, unknown>, writes: readonly Write[]) => (document: Record<string, unknown>): boolean => writes.every((write) => asSeen(document, seen, write));
/** What a write leaves at its place, as `valueAt` reads it back. */
export const writtenAt = (write: Write): string | null => (write.value === undefined ? null : JSON.stringify(write.entry === undefined ? write.value : [write.value]));

/** The same place, written as one text, to tell whether two writes are about the same thing. */
export const placeKey = (file: string, place: Place): string => JSON.stringify([file, place.path, place.entry ?? null]);

/** A JSON file's object; none when there is no file. Text that is not an object throws, so that it is never written over. */
export function documentOf(text: string | undefined): Record<string, unknown> {
  if (text === undefined) return {};
  let value: unknown;
  // The parser's own message quotes the file's text, which may hold a key: only what is wrong is said.
  try { value = JSON.parse(text); } catch { throw new Error(NOT_JSON); }
  if (!isRecord(value)) throw new Error("not a JSON object");
  return value;
}

/** How a save treats one file: the writes, and what goes with them. */
export interface Part {
  file: string;
  writes: readonly Write[];
  version?: true;
  also?: (document: Record<string, unknown>) => readonly Write[];
}

/**
 * What a part makes of a file's text: the text to write (`undefined`: none) and what the file then holds. It throws
 * before anything is written when the file cannot take the writes (`UNWRITABLE`).
 */
export function changeOf(part: Part, text: string | undefined): { next?: string; after: Record<string, unknown> } {
  const document = documentOf(text);
  // A write the file cannot take where it goes fails the save; nothing of it is written.
  if (applyWrites(document, part.writes).length) throw new Error(UNWRITABLE);
  if (part.also) applyWrites(document, part.also(document));
  if (part.version) document.version = 1;
  const next = `${JSON.stringify(document, null, 2)}\n`;
  return { next: next === text ? undefined : next, after: document };
}

/**
 * Writes to a file as Pi writes its settings (`withLock` in Pi's settings-manager.ts): in one synchronous step,
 * under the lock every Pi uses, it reads what the file holds, applies only these writes to it, and puts the new text in
 * its place. What a write does not name stays as it is: another window's choices, and what this version cannot read.
 * Returns what the file holds after. Throws when the lock cannot be had (`busy`), the file cannot be read or written, or
 * cannot take the writes; then the file is as it was.
 */
export function save(part: Part): Record<string, unknown> {
  return lockedSync(part.file, () => {
    let text: string | undefined;
    try { text = readFileSync(part.file, "utf8"); } catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; }
    const change = changeOf(part, text);
    if (change.next !== undefined) replaceSync(part.file, change.next);
    return change.after;
  });
}
