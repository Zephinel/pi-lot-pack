/**
 * A JSON file synced by its fields, such as Pi's settings.json. The fields say which top-level keys are synced (all
 * but some, or only some); with `keepLocalPackages`, the entries of `packages` that are local paths stay on this computer.
 *
 * Each side is reduced to its view: the synced keys only. Three views (the last synced one, this computer's, the
 * target's) are merged key by key, and `packages` package by package, so that changes on the two sides to different
 * keys, or to different packages, are both kept. A key outside the view is left as each side has it: leaving a key out
 * never removes it anywhere, also not when it was synced before.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export interface JsonFields {
  /** `omit`: every key is synced but these; `pick`: only these are. */
  readonly mode: "omit" | "pick";
  readonly keys: readonly string[];
  /** Whether the entries of `packages` that are local paths stay on this computer. */
  readonly keepLocalPackages: boolean;
}

export type Prefer = "local" | "remote";
export type Merged = { merged: JsonObject } | { conflicts: string[] };

const PACKAGES = "packages";

/** What Pi installs from; any other source is a path on this computer. */
const REMOTE_SOURCES = ["npm:", "git:", "github:", "http:", "https:", "ssh:", "builtin:"];

const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a package entry, text or an object with `source`, is a local path. */
export function isLocalPackage(entry: unknown): boolean {
  const source = isObject(entry) ? entry.source : entry;
  return typeof source === "string" && !REMOTE_SOURCES.some((prefix) => source.trim().startsWith(prefix));
}

/** What names a package: its source, written as text or as an object's `source`; anything else by its whole text. */
const packageId = (entry: Json): string => {
  const source = isObject(entry) ? entry.source : entry;
  return typeof source === "string" ? `source:${source}` : `other:${JSON.stringify(entry)}`;
};

/** The text of `value` with the keys of every object in order: two values with the same meaning have the same text. */
export function viewText(value: Json): string {
  const sorted = (one: Json): Json => (Array.isArray(one) ? one.map(sorted)
    : isObject(one) ? Object.fromEntries(Object.keys(one).sort().map((key) => [key, sorted(one[key]!)])) : one);
  return JSON.stringify(sorted(value));
}

const same = (a: Json | undefined, b: Json | undefined): boolean => (a === undefined || b === undefined ? a === b : viewText(a) === viewText(b));

/** `text` as a JSON object, or `undefined` when it is not one. */
export function parseObject(text: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(text.replace(/^﻿/, ""));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Whether `key` is synced. */
const synced = (fields: JsonFields, key: string): boolean => fields.keys.includes(key) === (fields.mode === "pick");

/** The packages, each once, without the local ones when they stay here. */
function sharedPackages(fields: JsonFields, list: Json[]): Json[] {
  const seen = new Set<string>();
  return list.filter((entry) => {
    if (fields.keepLocalPackages && isLocalPackage(entry)) return false;
    const id = packageId(entry);
    return seen.has(id) ? false : (seen.add(id), true);
  });
}

/** The view of `object`: its synced keys, `packages` without what stays here. */
export function project(fields: JsonFields, object: JsonObject): JsonObject {
  const view: JsonObject = {};
  for (const [key, value] of Object.entries(object)) {
    if (!synced(fields, key)) continue;
    view[key] = key === PACKAGES && Array.isArray(value) ? sharedPackages(fields, value) : value;
  }
  return view;
}

/** One value merged from three: the side that changed wins; both changed differently is a conflict unless one is preferred. */
function mergeValue(base: Json | undefined, local: Json | undefined, remote: Json | undefined, prefer?: Prefer): { value: Json | undefined } | "conflict" {
  if (same(local, remote) || same(remote, base)) return { value: local };
  if (same(local, base)) return { value: remote };
  return prefer ? { value: prefer === "local" ? local : remote } : "conflict";
}

/** Whether the packages that `a` and `b` both have are in the same order in each. */
function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  const inA = new Set(a), inB = new Set(b);
  const [one, two] = [a.filter((id) => inB.has(id)), b.filter((id) => inA.has(id))];
  return one.every((id, at) => id === two[at]);
}

/**
 * The packages merged one by one. Their order is merged too: the side that moved packages gives the order, so that the
 * same three lists give the same order on every computer; when both or neither moved them, the side the user chose,
 * else this computer's. Those added on the other side come after the package they follow there.
 */
function mergePackages(base: Json[] | undefined, local: Json[], remote: Json[], prefer?: Prefer): Json[] | "conflict" {
  const byId = (list: Json[] | undefined) => new Map((list ?? []).map((entry) => [packageId(entry), entry]));
  const [was, here, there] = [byId(base), byId(local), byId(remote)];
  const result = new Map<string, Json>();
  for (const id of new Set([...here.keys(), ...there.keys()])) {
    const merged = mergeValue(was.get(id), here.get(id), there.get(id), prefer);
    if (merged === "conflict") return "conflict";
    if (merged.value !== undefined) result.set(id, merged.value);
  }
  const before = [...was.keys()];
  const [movedHere, movedThere] = [!sameOrder([...here.keys()], before), !sameOrder([...there.keys()], before)];
  // Moved on one side, that side's order; on both or neither, the side the user chose, as a value changed on both sides is.
  const theirs = movedHere === movedThere ? prefer === "remote" : movedThere;
  const [first, second] = theirs ? [there, here] : [here, there];
  const order = [...first.keys()].filter((id) => result.has(id));
  let after = -1;
  for (const id of second.keys()) {
    if (!result.has(id)) continue;
    const at = order.indexOf(id);
    if (at === -1) order.splice(++after, 0, id);
    else after = at;
  }
  return order.map((id) => result.get(id)!);
}

/**
 * The three views merged. `base` is the view last synced, `undefined` when this computer has never synced the file:
 * then a key on one side only is taken, and different values of one key are a conflict.
 */
export function merge(base: JsonObject | undefined, local: JsonObject, remote: JsonObject, prefer?: Prefer): Merged {
  const merged: JsonObject = {};
  const conflicts: string[] = [];
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const [b, l, r] = [base?.[key], local[key], remote[key]];
    if (key === PACKAGES && Array.isArray(l) && Array.isArray(r) && (b === undefined || Array.isArray(b))) {
      const list = mergePackages(b, l, r, prefer);
      if (list === "conflict") conflicts.push(key);
      else merged[key] = list;
      continue;
    }
    const value = mergeValue(b, l, r, prefer);
    if (value === "conflict") conflicts.push(key);
    else if (value.value !== undefined) merged[key] = value.value;
  }
  return conflicts.length ? { conflicts } : { merged };
}

/** This computer's local packages put back among the merged ones, each after the package it followed. */
function withLocalPackages(local: Json[], merged: Json[]): Json[] {
  const result: Json[] = [];
  let next = 0;
  for (const entry of local) {
    if (isLocalPackage(entry)) { result.push(entry); continue; }
    const at = merged.findIndex((one, index) => index >= next && packageId(one) === packageId(entry));
    if (at === -1) continue;
    result.push(...merged.slice(next, at + 1));
    next = at + 1;
  }
  return [...result, ...merged.slice(next)];
}

/** `object` with its synced keys as `merged` says: its other keys stay, in their order; new keys come after them. */
function apply(fields: JsonFields, object: JsonObject, merged: JsonObject, keepLocal: boolean): JsonObject {
  const result: JsonObject = {};
  for (const [key, value] of Object.entries(object)) {
    if (!synced(fields, key)) { result[key] = value; continue; }
    const next = key === PACKAGES && keepLocal && Array.isArray(value) ? localPackagesWith(fields, value, merged[key]) : merged[key];
    if (next !== undefined) result[key] = next;
  }
  for (const [key, value] of Object.entries(merged)) if (!(key in result) && !(key in object)) result[key] = value;
  return result;
}

function localPackagesWith(fields: JsonFields, local: Json[], merged: Json | undefined): Json[] | undefined {
  if (!fields.keepLocalPackages) return Array.isArray(merged) ? merged : undefined;
  const list = withLocalPackages(local, Array.isArray(merged) ? merged : []);
  return list.length || merged !== undefined ? list : undefined;
}

/** This computer's file after the merge: its keys of its own and its local packages stay. */
export const applyLocal = (fields: JsonFields, local: JsonObject, merged: JsonObject): JsonObject => apply(fields, local, merged, true);

/** The target's file after the merge: keys this computer does not sync keep the target's values. */
export const applyRemote = (fields: JsonFields, remote: JsonObject | undefined, merged: JsonObject): JsonObject => apply(fields, remote ?? {}, merged, false);

/** `object` as Pi writes settings (two spaces, no final newline), with a final newline when `like` had one. */
export const render = (object: JsonObject, like?: string): string => JSON.stringify(object, null, 2) + (like?.endsWith("\n") ? "\n" : "");
