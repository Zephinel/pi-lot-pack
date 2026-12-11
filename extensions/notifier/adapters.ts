/**
 * Adapters: how the notifier hears an extension that does not speak its protocol. An adapter is a file of data, one per
 * extension: which events of that extension's own on Pi's event bus are which notifications, and which say that a
 * dialog of its own opened or closed. Loaded, an adapter is as if the extension had declared its events and sent
 * `notify` and `dialog` itself (`protocol.ts`): the same rules, the same page, the same sounds. No extension is named in
 * this code: the notifier ships adapters for the extensions of its own pack (`adapters/`), and the user keeps theirs in
 * `pi-lot-pack/notifier-adapters/`, made with the skill `/skill:notifier`. One of the user's takes the place of a
 * shipped one with the same source.
 *
 *   { "v": 1, "source": "todo",
 *     "events": [{ "id": "todo.all-done", "name": "All tasks done", "when": "every task is done", "on": "todo:changed", "match": { "left": 0 }, "message": "{count} tasks" }],
 *     "dialogs": [{ "on": "todo:page", "match": { "open": true }, "open": true }, { "on": "todo:page", "match": { "open": false }, "open": false }] }
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { packageFolder } from "../shared/folder.ts";
import { isPart } from "./events.ts";
import { isRecord } from "./notifier-utils.ts";
import { TEXT_MAX, VERSION, type DeclareDropKind } from "./protocol.ts";

/** The adapters that come with the notifier. */
export const SHIPPED_FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), "adapters");
/** The user's adapters. */
export const userAdaptersFolder = (): string => path.join(packageFolder(), "notifier-adapters");

/** The largest adapter file read; a larger one is not an adapter. */
const FILE_MAX = 64 * 1024;
/** The longest event name on the bus, and the longest path to a field. */
const CHANNEL_MAX = 128;
const PATH = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;
const PATH_MAX = 128;

type Value = string | number | boolean | null;
/**
 * Fields of what the extension sent, by path, and the value each must have, or one of the values. `null` is also a
 * field that is not there: JSON has no other way to say "missing", and an extension often leaves out a field it has no
 * value for.
 */
export type Match = Readonly<Record<string, Value | readonly Value[]>>;

export interface AdapterEvent {
  /** Its place in the file's `events`, for what is said about it. */
  readonly at: number;
  readonly id: string;
  readonly name?: string;
  readonly when?: string;
  /** The extension's event on the bus. */
  readonly on: string;
  readonly match?: Match;
  /** Templates: `{path}` is that field of what the extension sent. */
  readonly title?: string;
  readonly message?: string;
}

export interface AdapterDialog {
  readonly on: string;
  readonly match?: Match;
  readonly open: boolean;
}

/** Why an adapter file or folder cannot be used; rendered in copy.ts so no raw OS code or unguarded copy reaches the UI. */
export type AdapterIssue =
  | { readonly kind: "not-json" }
  | { readonly kind: "wrong-version" }
  | { readonly kind: "bad-source" }
  | { readonly kind: "source-mismatch"; readonly name: string }
  | { readonly kind: "bad-lists" }
  | { readonly kind: "folder-broken-link" }
  | { readonly kind: "folder-unreadable" }
  | { readonly kind: "too-big"; readonly kilobytes: number }
  | { readonly kind: "unreadable" };

/** Why an entry inside an adapter was dropped; rendered in copy.ts. */
export type DroppedEntry =
  | { readonly section: "events"; readonly at: number; readonly kind: "bad-event" | DeclareDropKind; readonly limit?: number }
  | { readonly section: "dialogs"; readonly at: number; readonly kind: "bad-dialog" };

export interface Adapter {
  readonly source: string;
  readonly origin: "shipped" | "yours";
  readonly file: string;
  readonly events: readonly AdapterEvent[];
  readonly dialogs: readonly AdapterDialog[];
  /** The entries left out, by their place, and why. */
  readonly dropped: readonly DroppedEntry[];
  /** A file of the user's used in place of the adapter of the same name that comes with the notifier: the events that one sends. */
  readonly replaces?: readonly string[];
}

/** A file that is not an adapter: its name, whose it is, and why. */
export interface AdapterProblem {
  readonly name: string;
  readonly origin: "shipped" | "yours";
  readonly file: string;
  readonly why: AdapterIssue;
  readonly replaces?: readonly string[];
}

const isValue = (value: unknown): value is Value => value === null || ["string", "number", "boolean"].includes(typeof value);

function readMatch(value: unknown): Match | undefined | false {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return false;
  for (const [key, wanted] of Object.entries(value)) {
    if (key.length > PATH_MAX || !PATH.test(key)) return false;
    if (!isValue(wanted) && !(Array.isArray(wanted) && wanted.length > 0 && wanted.every(isValue))) return false;
  }
  return value as Match;
}

const isChannel = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= CHANNEL_MAX && !/\s/.test(value);
const isTemplate = (value: unknown) => value === undefined || (typeof value === "string" && value.length <= TEXT_MAX * 2);

/** An adapter read from `text`, or why it is not one. */
export function readAdapter(text: string, name: string, origin: Adapter["origin"], file: string): Adapter | AdapterIssue {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return { kind: "not-json" }; }
  if (!isRecord(data) || data.v !== VERSION) return { kind: "wrong-version" };
  if (!isPart(data.source)) return { kind: "bad-source" };
  if (data.source !== name) return { kind: "source-mismatch", name };
  const events: AdapterEvent[] = [];
  const dialogs: AdapterDialog[] = [];
  const dropped: DroppedEntry[] = [];
  const list = (key: string) => (data as Record<string, unknown>)[key] === undefined ? [] : Array.isArray((data as Record<string, unknown>)[key]) ? (data as Record<string, unknown[]>)[key] : undefined;
  const given = list("events");
  const shut = list("dialogs");
  if (!given || !shut) return { kind: "bad-lists" };
  for (const [at, entry] of given.entries()) {
    const match = isRecord(entry) ? readMatch(entry.match) : false;
    if (!isRecord(entry) || typeof entry.id !== "string" || !isChannel(entry.on) || match === false || !isTemplate(entry.title) || !isTemplate(entry.message)
      || (entry.name !== undefined && typeof entry.name !== "string") || (entry.when !== undefined && typeof entry.when !== "string")) {
      dropped.push({ section: "events", at, kind: "bad-event" });
      continue;
    }
    events.push({ at, id: entry.id, on: entry.on, ...(match ? { match } : {}), ...pick(entry, ["name", "when", "title", "message"]) });
  }
  for (const [at, entry] of shut.entries()) {
    const match = isRecord(entry) ? readMatch(entry.match) : false;
    if (!isRecord(entry) || !isChannel(entry.on) || match === false || typeof entry.open !== "boolean") {
      dropped.push({ section: "dialogs", at, kind: "bad-dialog" });
      continue;
    }
    dialogs.push({ on: entry.on, open: entry.open, ...(match ? { match } : {}) });
  }
  return { source: data.source, origin, file, events, dialogs, dropped };
}

function pick(entry: Record<string, unknown>, keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(keys.filter((key) => typeof entry[key] === "string").map((key) => [key, entry[key] as string]));
}

function readFolder(folder: string, origin: Adapter["origin"]): { adapters: Adapter[]; problems: AdapterProblem[] } {
  const adapters: Adapter[] = [];
  const problems: AdapterProblem[] = [];
  let entries: string[];
  try {
    entries = fs.readdirSync(folder).filter((entry) => entry.endsWith(".json") && !entry.startsWith(".")).sort();
  } catch (error) {
    // No folder is no adapter; a folder that cannot be read is said, not taken for an empty one.
    const code = (error as NodeJS.ErrnoException).code;
    // A link to a folder that is not there (a synced folder that moved) is the user's adapters gone, not none.
    let link = false;
    try { link = fs.lstatSync(folder).isSymbolicLink(); } catch { /* no folder */ }
    if (code === "ENOENT" && link) problems.push({ name: path.basename(folder), origin, file: folder, why: { kind: "folder-broken-link" } });
    else if (code !== "ENOENT") problems.push({ name: path.basename(folder), origin, file: folder, why: { kind: "folder-unreadable" } });
    return { adapters, problems };
  }
  for (const entry of entries) {
    const name = entry.slice(0, -".json".length);
    const file = path.join(folder, entry);
    try {
      const text = readSmall(file);
      if (text === undefined) { problems.push({ name, origin, file, why: { kind: "too-big", kilobytes: FILE_MAX / 1024 } }); continue; }
      const read = readAdapter(text, name, origin, file);
      if ("kind" in read) problems.push({ name, origin, file, why: read });
      else adapters.push(read);
    } catch {
      problems.push({ name, origin, file, why: { kind: "unreadable" } });
    }
  }
  return { adapters, problems };
}

/**
 * A plain file of an adapter's size, read through one opening: not a folder or a pipe, and never more than the limit,
 * also when the file is replaced or grows while it is read. `undefined` when it is not one.
 */
function readSmall(file: string): string | undefined {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  try {
    if (!fs.fstatSync(fd).isFile()) return undefined;
    const buffer = Buffer.alloc(FILE_MAX + 1);
    let length = 0;
    for (let read; length < buffer.length && (read = fs.readSync(fd, buffer, length, buffer.length - length, null)) > 0;) length += read;
    return length > FILE_MAX ? undefined : buffer.toString("utf8", 0, length);
  } finally {
    fs.closeSync(fd);
  }
}

/** The adapters there are: the user's, and those shipped that no adapter of the user's takes the place of. */
export function loadAdapters(shipped = SHIPPED_FOLDER, yours = userAdaptersFolder()): { adapters: Adapter[]; problems: AdapterProblem[] } {
  const own = readFolder(yours, "yours");
  const theirs = readFolder(shipped, "shipped");
  // A file of the user's takes the place of a shipped one by its name, also when it cannot be read: it was meant to.
  const taken = new Set([...own.adapters.map((adapter) => adapter.source), ...own.problems.map((problem) => problem.name)]);
  const fromPack = new Map<string, readonly string[]>([...theirs.problems.map((problem) => [problem.name, []] as const), ...theirs.adapters.map((adapter) => [adapter.source, adapter.events.map((event) => event.id)] as const)]);
  const replacing = <T,>(item: T, name: string): T => (fromPack.has(name) ? { ...item, replaces: fromPack.get(name)! } : item);
  return {
    adapters: [...own.adapters.map((adapter) => replacing(adapter, adapter.source)), ...theirs.adapters.filter((adapter) => !taken.has(adapter.source))],
    problems: [...own.problems.map((problem) => replacing(problem, problem.name)), ...theirs.problems.filter((problem) => !taken.has(problem.name))],
  };
}

/** The field of `data` at `at` (`a.b`), when there is one. */
function field(data: unknown, at: string): unknown {
  let value: unknown = data;
  for (const part of at.split(".")) {
    if (!isRecord(value) || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

/** Whether what the extension sent has every field `match` asks for. */
export function matches(match: Match | undefined, data: unknown): boolean {
  if (!match) return true;
  return Object.entries(match).every(([at, wanted]) => {
    const value = field(data, at);
    const same = (one: Value) => (one === null ? value === null || value === undefined : one === value);
    return Array.isArray(wanted) ? wanted.some(same) : same(wanted as Value);
  });
}

/**
 * Whether what the extension sent has the fields `match` looks at, whatever their values: an event of the form the
 * adapter was written for. Its entries skip many such events on purpose (a run that is still going); an event without
 * those fields says that the extension changed what it sends. A field that may be missing (`null` among its values)
 * says nothing either way.
 */
export function shaped(match: Match | undefined, data: unknown): boolean {
  if (!match) return true;
  return Object.entries(match).every(([at, wanted]) => {
    const values = Array.isArray(wanted) ? wanted : [wanted];
    return values.includes(null) || field(data, at) !== undefined;
  });
}

/** `template` with each `{path}` as that field of `data`: text, a number or yes/no; nothing for anything else. */
export function fill(template: string | undefined, data: unknown): string | undefined {
  if (template === undefined) return undefined;
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (_whole, at: string) => {
    const value = field(data, at);
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "";
  });
}
