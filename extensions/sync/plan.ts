/**
 * What one sync does with each file of a target, from three copies known by their hashes: the one last synced (base),
 * this computer's (local) and the target's (remote). Pure: what was read is given, and nothing is read or written here.
 *
 * - A file is synced only while an item takes it. One that leaves every item (the item was removed or skipped here, an
 *   exclude now matches it) is forgotten: its base goes, and neither side is deleted.
 * - With no base, nothing is deleted: a file on one side is copied to the other, and two different copies are a conflict.
 * - More than half of the files deleted on one side waits for a yes, so that a folder that is gone, or a target that
 *   lists nothing, does not delete everything on the other side.
 */
import { clashes, isOwn, joinPath, matches, relativeTo, reservedKey, within } from "./paths.ts";

export interface PlannedItem {
  readonly id: string;
  /** Where it is on this computer: relative to Pi's agent folder, or to the home folder after `~/`. */
  readonly path: string;
  /** Where it is on the target. */
  readonly key: string;
  readonly kind: "file" | "folder";
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  /** Whether it is a JSON file synced by its fields. */
  readonly json: boolean;
}

/** One target as read: hashes by key (remote, base) and by item path (local). */
export interface Observed {
  readonly local: ReadonlyMap<string, string>;
  readonly remote: ReadonlyMap<string, string>;
  readonly base: ReadonlyMap<string, string>;
}

export type Do = "nothing" | "same" | "push" | "pull" | "merge" | "delete-remote" | "delete-local" | "conflict" | "forget" | "clash";
/** Which way a conflict goes: changed on both sides, or deleted on this computer, or deleted on the target. */
export type Why = "changed-both" | "deleted-here" | "deleted-there";

export interface Action {
  readonly item?: string;
  readonly key: string;
  /** Where the file is on this computer; none for a file no item takes. */
  readonly path?: string;
  readonly json?: boolean;
  readonly do: Do;
  readonly why?: Why;
  /** A deletion that waits for a yes. */
  readonly held?: true;
  readonly base?: string;
  readonly local?: string;
  readonly remote?: string;
}

/** The part of the deletions on one side above which they wait for a yes. */
const MAX_DELETE = 0.5;

/** What to do with one file, from its three hashes; `undefined` is a copy that is not there. */
export function decide({ base, local, remote, json }: { base?: string; local?: string; remote?: string; json: boolean }): Do {
  if (local === remote) return local === undefined ? "forget" : base === local ? "nothing" : "same";
  if (base === undefined) return local === undefined ? "pull" : remote === undefined ? "push" : json ? "merge" : "conflict";
  if (local === base) return remote === undefined ? "delete-local" : "pull";
  if (remote === base) return local === undefined ? "delete-remote" : "push";
  return json && local !== undefined && remote !== undefined ? "merge" : "conflict";
}

const why = (local?: string, remote?: string): Why => (local === undefined ? "deleted-here" : remote === undefined ? "deleted-there" : "changed-both");

/** The item that takes `key`, and the file's path on this computer. */
export function owner(items: readonly PlannedItem[], key: string): { item: PlannedItem; path: string } | undefined {
  if (reservedKey(key)) return undefined;
  for (const item of items) {
    if (!within(item.key, key)) continue;
    const rel = relativeTo(item.key, key);
    if (item.kind === "file" ? rel !== "" : rel === "" || !matches(rel, item.include, item.exclude)) continue;
    const path = joinPath(item.path, rel);
    if (isOwn(path)) continue;
    return { item, path };
  }
  return undefined;
}

/** The key of a path on this computer, through the item that takes it. */
function keyOf(items: readonly PlannedItem[], path: string): string | undefined {
  for (const item of items) {
    if (!within(item.path, path)) continue;
    const key = joinPath(item.key, relativeTo(item.path, path));
    if (owner(items, key)?.item === item) return key;
  }
  return undefined;
}

/** Every file's action for one target, in the order of the items, then of the keys. */
export function plan(items: readonly PlannedItem[], seen: Observed): Action[] {
  const local = new Map<string, string>();
  for (const [path, hash] of seen.local) {
    const key = keyOf(items, path);
    if (key !== undefined) local.set(key, hash);
  }
  const keys = [...new Set([...local.keys(), ...seen.remote.keys(), ...seen.base.keys()])];
  const clashing = new Set(clashes(keys.filter((key) => owner(items, key))).flat());
  const actions: Action[] = [];
  for (const key of keys) {
    const base = seen.base.get(key);
    const hashes = { ...(base === undefined ? {} : { base }) };
    const found = owner(items, key);
    if (!found) {
      if (base !== undefined) actions.push({ key, do: "forget", ...hashes });
      continue;
    }
    const [here, there] = [local.get(key), seen.remote.get(key)];
    const all = { ...hashes, ...(here === undefined ? {} : { local: here }), ...(there === undefined ? {} : { remote: there }) };
    const where = { item: found.item.id, key, path: found.path, json: found.item.json };
    if (clashing.has(key)) { actions.push({ ...where, do: "clash", ...all }); continue; }
    const what = decide({ base, local: here, remote: there, json: found.item.json });
    actions.push({ ...where, do: what, ...(what === "conflict" ? { why: why(here, there) } : {}), ...all });
  }
  const place = (action: Action) => (action.item === undefined ? items.length : items.findIndex((item) => item.id === action.item));
  actions.sort((a, b) => place(a) - place(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return hold(actions);
}

/** The deletions on a side that deletes more than half of the files synced last time, marked to wait for a yes. */
function hold(actions: Action[]): Action[] {
  const synced = actions.filter((action) => action.base !== undefined && action.do !== "forget").length;
  const over = (what: Do) => actions.filter((action) => action.do === what).length > synced * MAX_DELETE;
  const held = new Set<Do>((["delete-remote", "delete-local"] as const).filter(over));
  return actions.map((action) => (held.has(action.do) ? { ...action, held: true } : action));
}
