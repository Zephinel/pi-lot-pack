/**
 * The list of a target's items, kept on the target at `MANIFEST_KEY`, so that each computer that connects finds them.
 * It is read from the target, which is less trusted than this computer: every item is checked here, and one that is not
 * usable is left out with the reason while the others sync. An item's path is relative to Pi's agent folder, or to the
 * home folder after `~/` (`paths.ts`), so a target can name no file outside the two; its key on the target is the same
 * as its path. An item in the home folder is never turned on by itself on another computer (`pages.ts`).
 *
 * A change is one step (add an item, remove one), made on the latest list: a list another computer changed meanwhile is
 * read again and the step made on it, so that neither change is lost.
 */
import { anyCase, cleanPath, isOwn, overlap, reservedKey } from "./paths.ts";
import type { JsonFields } from "./transform.ts";

export interface Item {
  readonly id: string;
  readonly path: string;
  readonly key: string;
  readonly kind: "file" | "folder";
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly json?: JsonFields;
}

/** Why an item is left out. */
export type ItemProblem = "id" | "path" | "own" | "kind" | "json" | "globs" | "taken-id" | "overlap";

export interface Manifest {
  readonly items: readonly Item[];
  readonly problems: readonly { readonly id: string; readonly why: ItemProblem }[];
  /** The entries as written, usable or not: written back as they are, so that nothing another computer wrote is lost. */
  readonly entries: readonly unknown[];
  /** Whether the file is not a list of items at all. */
  readonly unusable?: true;
}

const VERSION = 1;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** A list of globs: not there, or at least one, none empty. An empty list would read as "every file". */
const isGlobs = (value: unknown): value is string[] | undefined => value === undefined || (Array.isArray(value) && value.length > 0 && value.every((one) => typeof one === "string" && one.length > 0));

function readFields(value: unknown): JsonFields | undefined | false {
  if (value === undefined) return undefined;
  if (!isRecord(value) || (value.mode !== "omit" && value.mode !== "pick") || !Array.isArray(value.keys)
    || !value.keys.every((key) => typeof key === "string") || typeof value.keepLocalPackages !== "boolean") return false;
  return { mode: value.mode, keys: value.keys as string[], keepLocalPackages: value.keepLocalPackages };
}

/** One entry as an item, or why it is not one. */
export function readItem(entry: unknown): Item | ItemProblem {
  if (!isRecord(entry) || typeof entry.id !== "string" || !ID.test(entry.id)) return "id";
  const path = cleanPath(entry.path);
  // `~` alone would be the whole home folder, the Pi folder in it.
  if (path === undefined || reservedKey(path) || path === "~") return "path";
  if (isOwn(path)) return "own";
  if (entry.kind !== "file" && entry.kind !== "folder") return "kind";
  const json = readFields(entry.json);
  if (json === false || (json && (entry.kind !== "file" || path.endsWith(".jsonc")))) return "json";
  if (!isGlobs(entry.include) || !isGlobs(entry.exclude)) return "globs";
  return {
    id: entry.id, path, key: path, kind: entry.kind,
    ...(entry.include ? { include: entry.include as string[] } : {}),
    ...(entry.exclude ? { exclude: entry.exclude as string[] } : {}),
    ...(json ? { json } : {}),
  };
}

const idOf = (entry: unknown): string => (isRecord(entry) && typeof entry.id === "string" ? entry.id : "");

/** The items of `entries`, each checked, and those left out with the reason. */
function fromEntries(entries: readonly unknown[]): Manifest {
  const read = entries.map((entry) => ({ entry, item: readItem(entry) }));
  const problems: { id: string; why: ItemProblem }[] = [];
  const usable = read.filter((one): one is { entry: unknown; item: Item } => {
    if (typeof one.item === "string") { problems.push({ id: idOf(one.entry), why: one.item }); return false; }
    return true;
  });
  const left = new Map<Item, ItemProblem>();
  for (const [at, { item }] of usable.entries()) {
    for (const { item: other } of usable.slice(at + 1)) {
      if (item.id === other.id) { left.set(item, "taken-id"); left.set(other, "taken-id"); }
      else if (overlapAnyCase(item.path, other.path)) { left.set(item, "overlap"); left.set(other, "overlap"); }
    }
  }
  for (const [item, why] of left) problems.push({ id: item.id, why });
  return { items: usable.map((one) => one.item).filter((item) => !left.has(item)), problems, entries };
}

/** The list in `text`; a file that is not one gives no items and says so. */
export function readManifest(text: string): Manifest {
  let data: unknown;
  try { data = JSON.parse(text); } catch { data = undefined; }
  if (!isRecord(data) || data.v !== VERSION || !Array.isArray(data.items)) return { items: [], problems: [], entries: [], unusable: true };
  return fromEntries(data.items);
}

/** An empty list, for a target that has none yet. */
export const emptyManifest = (): Manifest => fromEntries([]);

/** The entry written for `item`: its key is its path, so it is not written. */
function entryOf(item: Item): Record<string, unknown> {
  const { key: _key, ...entry } = item;
  return entry;
}

/** Whether two paths overlap in any letter case: on many computers `Agents` and `agents` are one folder. */
const overlapAnyCase = (a: string, b: string): boolean => overlap(anyCase(a), anyCase(b));

/** The list with `items` added (one or several, in one step), or what of one of them another item already has. */
export function addItem(manifest: Manifest, items: Item | Omit<Item, "key"> | readonly (Item | Omit<Item, "key">)[]): Manifest | { readonly taken: "id" | "path" } {
  let entries = manifest.entries;
  // Every entry's path, also of those left out: an item over them would be left out with them.
  let paths = manifest.entries.map((entry) => cleanPath(isRecord(entry) ? entry.path : undefined)).filter((path): path is string => path !== undefined);
  for (const item of Array.isArray(items) ? items : [items]) {
    if (entries.some((entry) => idOf(entry) === item.id)) return { taken: "id" };
    if (paths.some((path) => overlapAnyCase(path, item.path))) return { taken: "path" };
    entries = [...entries, entryOf({ ...item, key: item.path })];
    paths = [...paths, item.path];
  }
  return fromEntries(entries);
}

/** The list without the item `id`. */
export const removeItem = (manifest: Manifest, id: string): Manifest => fromEntries(manifest.entries.filter((entry) => idOf(entry) !== id));

/** The list as it is written on the target. */
export const renderManifest = (manifest: Manifest): string => `${JSON.stringify({ v: VERSION, items: manifest.entries }, null, 2)}\n`;
