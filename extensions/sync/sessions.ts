/**
 * Pi's session files, as sync reads, compares and merges them. Pure: the text is given, nothing is read or written here.
 *
 * Pi only appends to a session file, and continues from its last line. Two computers that worked on one session have
 * each kept every line they saw, so the merge is the union of the lines, and never drops one. The merged file is written
 * in an order that the set of lines alone decides (the canonical order), so two computers that hold the same lines write
 * the same bytes, whatever order their own files had:
 *
 * - each entry comes after its parent, and of the entries that could come next, the one with the earlier
 *   (`timestamp`, id) comes first; with clocks that agree, this is the order of the time the entries were written;
 * - the last line is the end Pi continues from: the end of the branch that went on last (`latest`).
 */
import { createHash } from "node:crypto";

import { cleanPath, SESSIONS_KEY } from "./paths.ts";

/** The only session format read. Pi rewrites an older file to it when it opens one, and sync takes it after that. */
const VERSION = 3;

/** One entry of a session file: its line as it was written, and what sync needs of it. */
export interface Entry {
  readonly text: string;
  readonly id: string;
  readonly parentId: string | null;
  /** The time in `timestamp`, in milliseconds. */
  readonly time: number;
  /** Whether the session went on with it (`goesOn`). */
  readonly goesOn: boolean;
}

export interface Session {
  /** The first line. */
  readonly header: string;
  readonly id: string;
  readonly cwd: string;
  /** The latest time of the header and of every entry, in milliseconds: what the file's modification time is set to. */
  readonly latest: number;
  /** In the file's order. */
  readonly entries: readonly Entry[];
}

/**
 * Why a file is not used: its key on a target is not a session's, or names another session or folder than its header does; its last line is not written to the end yet (Pi may be writing it); it has no session header
 * first; its format is not the one read; or an entry is not one Pi could have written: no id, two of one id, a parent
 * that is not an earlier line, or a label or a compaction that points to no entry.
 */
export type Unread = "name" | "unfinished" | "no-header" | "version" | "broken";

export type Read = { readonly ok: true; readonly session: Session } | { readonly ok: false; readonly why: Unread };

/**
 * Whether the session went on with an entry: something was said, summed up or marked. The rest is what Pi and its
 * extensions write into a session that is only opened (a model, a thinking level, the system prompt, what an extension
 * keeps), or what says nothing of where it goes on (its name, what a call used). An entry of a kind not known counts.
 */
const goesOn = (value: Record<string, unknown>): boolean => (value.type === "message"
  ? (value.message as { role?: unknown } | undefined)?.role !== "system"
  : !["thinking_level_change", "model_change", "custom", "session_info", "usage"].includes(value.type as string));

const timeOf = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : Number.NaN);

/**
 * A session file's text, read as Pi reads it: a line that is not JSON, or is `null`, `false`, `0` or `""`, is passed over,
 * as Pi passes it over. Nothing is repaired.
 */
export function readSession(text: string): Read {
  if (text !== "" && !text.endsWith("\n")) return { ok: false, why: "unfinished" };
  const parsed: { text: string; value: Record<string, unknown> }[] = [];
  for (const line of text.split("\n")) {
    let value: unknown;
    try { value = JSON.parse(line); } catch { continue; }
    // Any other value Pi takes as a line: one that is not an object has no type, and is no entry Pi wrote.
    if (value) parsed.push({ text: line, value: value as Record<string, unknown> });
  }
  const [first, ...rest] = parsed;
  if (!first || first.value.type !== "session" || typeof first.value.id !== "string") return { ok: false, why: "no-header" };
  if (first.value.version !== VERSION) return { ok: false, why: "version" };
  const headerTime = timeOf(first.value.timestamp);
  if (typeof first.value.cwd !== "string" || Number.isNaN(headerTime)) return { ok: false, why: "broken" };

  const seen = new Set<string>();
  const entries: Entry[] = [];
  let latest = headerTime;
  for (const { text: line, value } of rest) {
    const { type, id, parentId } = value;
    const time = timeOf(value.timestamp);
    if (typeof type !== "string" || type === "session" || typeof id !== "string" || seen.has(id) || Number.isNaN(time)) return { ok: false, why: "broken" };
    // Pi walks up the parents with no check for a loop: a parent must be a line before the entry.
    if (parentId !== null && !seen.has(parentId as string)) return { ok: false, why: "broken" };
    seen.add(id);
    entries.push({ text: line, id, parentId: parentId as string | null, time, goesOn: goesOn(value) });
    latest = Math.max(latest, time);
  }
  // A label and a compaction name an entry that must be there; they are not its parent, so it may come later. A branch
  // summary's `fromId` is where it came from, which may be `"root"` or an entry of the session it was branched from.
  for (const { value } of rest) {
    if (value.type === "label" && !seen.has(value.targetId as string)) return { ok: false, why: "broken" };
    if (value.type === "compaction" && !seen.has(value.firstKeptEntryId as string)) return { ok: false, why: "broken" };
    if (value.type === "branch_summary" && typeof value.fromId !== "string") return { ok: false, why: "broken" };
  }
  return { ok: true, session: { header: first.text, id: first.value.id, cwd: first.value.cwd, latest, entries } };
}

/**
 * Two copies of one session: the same lines (nothing is written, and the file Pi wrote stays as it is); the union of
 * their lines, in the canonical order, with which side lacks lines; or a conflict, when a line of one id, the header
 * included, differs between them, and the user chooses a side.
 */
export type Merged =
  | { readonly do: "same" }
  | { readonly do: "merge"; readonly text: string; readonly session: Session; readonly newHere: boolean; readonly newThere: boolean }
  | { readonly do: "conflict"; readonly ids: readonly string[] };

/** The header's place among the ids of a conflict. */
export const HEADER = "session";

export function mergeSessions(here: Session, there: Session): Merged {
  if (here.header !== there.header) return { do: "conflict", ids: [HEADER] };
  const theirs = new Map(there.entries.map((entry) => [entry.id, entry]));
  const conflicts = here.entries.filter((entry) => theirs.has(entry.id) && theirs.get(entry.id)!.text !== entry.text).map((entry) => entry.id);
  if (conflicts.length > 0) return { do: "conflict", ids: conflicts.sort() };
  const ours = new Set(here.entries.map((entry) => entry.id));
  const newHere = there.entries.some((entry) => !ours.has(entry.id));
  const newThere = here.entries.some((entry) => !theirs.has(entry.id));
  if (!newHere && !newThere) return { do: "same" };
  const union = [...here.entries, ...there.entries.filter((entry) => !ours.has(entry.id))];
  const session = { ...here, latest: Math.max(here.latest, there.latest), entries: canonical(union) };
  return { do: "merge", text: render(session), session, newHere, newThere };
}

/** A session as a file: its header, and its entries in the order they have. */
const render = (session: Session): string => [session.header, ...session.entries.map((entry) => entry.text)].join("\n") + "\n";

/** A session as a file, in the canonical order: as a target holds it. */
export const canonicalText = (session: Session): string => render(session.entries.length ? { ...session, entries: canonical(session.entries) } : session);

/** Whether `a` comes before `b` where either could come next: the earlier time, then the smaller id. */
const before = (a: Entry, b: Entry): boolean => a.time < b.time || (a.time === b.time && a.id < b.id);
/** Whether `a` is written after `b`: the later time, then, as the canonical order has it, the smaller id. */
const later = (a: Entry, b: Entry): boolean => a.time > b.time || (a.time === b.time && a.id < b.id);

/**
 * Where the session went on last, and the end of that branch. Of the entries the session went on with (`goesOn`) that
 * none other followed, it is the one written last; its branch ends at itself, or at what was written after it that the
 * session did not go on with. So an earlier copy that was only opened later, on another computer, does not take Pi
 * back, and where the clocks of two computers disagree, what followed an entry still comes after it. `entries` has
 * each entry after its parent.
 */
function latest(entries: readonly Entry[]): { readonly chosen: string | null; readonly end: Entry; readonly at: ReadonlyMap<string, string | null> } {
  /** For each entry, the entry the session last went on with there: itself, or the nearest above it. */
  const at = new Map<string, string | null>();
  const followed = new Set<string | null>();
  const parents = new Set<string | null>();
  for (const entry of entries) {
    const above = entry.parentId === null ? null : at.get(entry.parentId)!;
    parents.add(entry.parentId);
    if (entry.goesOn) followed.add(above);
    at.set(entry.id, entry.goesOn ? entry.id : above);
  }
  const last = (some: readonly Entry[]): Entry => some.reduce((best, entry) => (later(entry, best) ? entry : best));
  const ends = entries.filter((entry) => entry.goesOn && !followed.has(entry.id));
  const chosen = ends.length ? last(ends).id : null;
  return { chosen, at, end: last(entries.filter((entry) => !parents.has(entry.id) && at.get(entry.id) === chosen)) };
}

/** `entries`, each after its parent, in the canonical order. Each parent is in `entries`, and there is one at least. */
function canonical(entries: readonly Entry[]): Entry[] {
  const chosen = latest(entries).end;
  const children = new Map<string | null, Entry[]>();
  for (const entry of entries) {
    if (entry === chosen) continue;
    const siblings = children.get(entry.parentId);
    if (siblings) siblings.push(entry);
    else children.set(entry.parentId, [entry]);
  }
  const order: Entry[] = [];
  // The entries that could come next, in order; the first goes next. Few wait at once: one for each branch.
  const ready = [...(children.get(null) ?? [])].sort((a, b) => (before(a, b) ? -1 : 1));
  while (ready.length > 0) {
    const next = ready.shift()!;
    order.push(next);
    for (const child of children.get(next.id) ?? []) {
      const at = ready.findIndex((waiting) => before(child, waiting));
      ready.splice(at === -1 ? ready.length : at, 0, child);
    }
  }
  order.push(chosen);
  // Every parent is there, so every entry was reached; a line left out would be a line lost.
  if (order.length !== entries.length) throw new Error("A session's entries do not make a tree");
  return order;
}

/** What marks where a session goes on, where its last line is of another branch: an entry Pi keeps and never sends to a model. */
const MARK = "pi-lot-pack.sync.end";

/** The mark to add after `entries`, where the last of them is of another branch than the one the session went on in last. */
function markAfter(entries: readonly Entry[], { chosen, end, at }: ReturnType<typeof latest>): string | undefined {
  if (!entries.length || at.get(entries.at(-1)!.id) === chosen) return undefined;
  const id = `sync-${createHash("sha256").update(end.id).digest("hex").slice(0, 16)}`;
  return JSON.stringify({ type: "custom", id, parentId: end.id, timestamp: new Date(end.time).toISOString(), customType: MARK });
}

/** Whether Pi, which goes on from a session's last line, goes on where the session went on last. */
export const endsRight = ({ entries }: Session): boolean => !entries.length || markAfter(entries, latest(entries)) === undefined;

/**
 * The lines to add at the end of this computer's file `here` so that it has every line of `there`, each after its
 * parent. Pi goes on from the last line: where that would be a branch the session did not go on with last, a mark
 * comes after it, on the branch it did. Two computers that add a mark at one entry add the same line. `ahead`: the
 * entry the session now goes on at, where it was not here. `split`: one side had gone on last in another branch than that.
 * `undefined` when a line of one id differs.
 */
export function missingLines(here: Session, there: Session): { readonly lines: readonly string[]; readonly ahead?: string; readonly split: boolean } | undefined {
  const merged = mergeSessions(here, there);
  if (merged.do === "conflict") return undefined;
  const ours = new Set(here.entries.map((entry) => entry.id));
  const missing = there.entries.filter((entry) => !ours.has(entry.id));
  const all = [...here.entries, ...missing];
  if (!all.length) return { lines: [], split: false };
  const ends = latest(all);
  const { chosen } = ends;
  const lines = missing.map((entry) => entry.text);
  const mark = markAfter(all, ends);
  if (mark !== undefined) lines.push(mark);
  const byId = new Map(all.map((entry) => [entry.id, entry]));
  const path = new Set<string | null>([null]);
  for (let id = chosen; id !== null; id = byId.get(id)!.parentId) path.add(id);
  return {
    lines,
    ...(chosen !== null && !ours.has(chosen) ? { ahead: chosen } : {}),
    split: [here, there].some(({ entries }) => entries.length > 0 && !path.has(latest(entries).chosen)),
  };
}

/** The folder Pi keeps the sessions of the working folder `cwd` in, as Pi names it (`getDefaultSessionDir`). */
export const folderOf = (cwd: string): string => `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;

/** A session's key on a target, split: the folder Pi keeps a project's sessions in, and the file's name and its id. */
export interface SessionKey {
  readonly folder: string;
  readonly file: string;
  readonly id: string;
}

// Pi's folder for the sessions of a project: its folder's path, with each `/`, `\` and `:` made `-`, between `--`.
const FOLDER = /^--.*--$/;
// Pi's name for a session file: the time it was made, with `:` and `.` made `-`, then `_`, its id and `.jsonl`.
const FILE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\.jsonl$/;

/** A key a target lists as a session's, or `undefined` when it is not one: `_sync/sessions/<folder>/<file>`. */
export function sessionKey(key: string): SessionKey | undefined {
  if (cleanPath(key) !== key || !key.startsWith(`${SESSIONS_KEY}/`)) return undefined;
  const parts = key.slice(SESSIONS_KEY.length + 1).split("/");
  if (parts.length !== 2) return undefined;
  const [folder, file] = parts as [string, string];
  const id = FILE.exec(file)?.[1];
  return FOLDER.test(folder) && id !== undefined ? { folder, file, id } : undefined;
}

/** A session's key on a target. */
export const keyOf = (folder: string, file: string): string => `${SESSIONS_KEY}/${folder}/${file}`;

/**
 * A file a target holds at `key`, read: a key that is no session's, a header of another session, or of a session of
 * another working folder than the folder it is in, is not used.
 */
export function readAt(key: string, text: string): Read {
  const name = sessionKey(key);
  if (name === undefined) return { ok: false, why: "name" };
  const got = readSession(text);
  return got.ok && (got.session.id !== name.id || folderOf(got.session.cwd) !== name.folder) ? { ok: false, why: "name" } : got;
}

/** What a list of sessions shows of one: the folder Pi worked in, its name or else its first message from the user, and its latest time. */
export interface Described {
  readonly cwd?: string;
  readonly title?: string;
  /** In milliseconds. */
  readonly time?: number;
}

/** The text of a message's content: a string, or its text parts. */
const textOf = (content: unknown): string => (typeof content === "string"
  ? content
  : Array.isArray(content) ? content.flatMap((part) => (part && part.type === "text" && typeof part.text === "string" ? [part.text] : [])).join(" ") : "");

/**
 * A session file's text, read as Pi reads it for its own list of sessions: the latest name a `session_info` entry gave
 * (an empty one clears it), else the first message from the user with text. A file that is not a session gives nothing.
 */
export function describeSession(text: string): Described {
  let cwd: string | undefined;
  let name: string | undefined;
  let first: string | undefined;
  let time = Number.NaN;
  let header = false;
  for (const line of text.split("\n")) {
    let entry: Record<string, unknown>;
    try { entry = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    if (!entry || typeof entry !== "object") continue;
    const at = timeOf(entry.timestamp);
    if (!header) {
      if (entry.type !== "session") return {};
      header = true;
      const trimmed = typeof entry.cwd === "string" ? entry.cwd.trim() : "";
      if (trimmed) cwd = trimmed;
      time = at;
      continue;
    }
    if (!Number.isNaN(at)) time = Number.isNaN(time) ? at : Math.max(time, at);
    if (entry.type === "session_info") name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : undefined;
    const message = entry.message as { role?: unknown; content?: unknown } | undefined;
    if (first === undefined && entry.type === "message" && message?.role === "user") {
      const said = textOf(message.content).replace(/\s+/g, " ").trim();
      if (said) first = said;
    }
  }
  const title = name ?? first;
  return { ...(cwd !== undefined ? { cwd } : {}), ...(title !== undefined ? { title } : {}), ...(Number.isNaN(time) ? {} : { time }) };
}

/** The time a session's file name starts with, as Pi names it (`2026-12-01T00-00-00-000Z_<id>.jsonl`); none when it does not. */
export function timeOfFile(file: string): number | undefined {
  const found = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z_/.exec(file);
  if (!found) return undefined;
  const time = Date.parse(`${found[1]}T${found[2]}:${found[3]}:${found[4]}.${found[5]}Z`);
  return Number.isNaN(time) ? undefined : time;
}
