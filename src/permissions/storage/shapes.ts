/**
 * The form of every settings file, in one table: the saved settings (checked whole), the grants, and an
 * imported file are all checked here. A reader of the grants keeps deciding what a part that cannot be read means (* a rule is left out, a folder is blocked, an exception is not read); this table only says what can be read and, for an
 * import, what could not (`Problem`). A part of the grants that cannot be read stays in the file: the readers never
 * write it away.
 */

/** What Pi does instead of using a part it cannot read; `copy.ts` says it in words. */
export type Then = "left-out" | "blocked" | "protected" | "default" | "off" | "ignored" | "together" | "careful";
/**
 * What is wrong with it. `several`: more than one of fields that exclude each other, such as `exact` and `prefix`.
 * `repeated`: the same thing listed again in its list, otherwise.
 */
export type Why = "unknown" | "wrong" | "missing" | "several" | "not-an-entry" | "repeated";
/** What an entry of a list is, as the pages call it; the shape of each kind of entry says it (`Shape.names`). */
export type Kind = "folder" | "command" | "tool" | "protected" | "exception";
/** What is wrong with an entry, as `problemsOf` finds it: one field, or for `missing`/`several` of fields that exclude each other, those fields. */
export interface Found {
  field?: string;
  fields?: readonly string[];
  why: Why;
  /** The entry by its kind and the field that names it; absent when that field cannot be read either. */
  named?: { kind: Kind; key: string; name: string };
  /** The value written, for one that is not valid: what to look for in the file. */
  value?: unknown;
  /** For a value not valid where only some are: those it may be. For a field not known: the fields the entry knows. */
  allowed?: readonly unknown[];
  known?: readonly string[];
}

/** One part of a settings file that has a problem, where it is, and what happens until it is fixed. */
export interface Problem extends Found {
  /** The file, as the disk knows it. */
  file: string;
  /** Where in the file: the keys and list places down to the entry (`["commands", 2]`). */
  at: readonly (string | number)[];
  then: Then;
}

type Check = (value: unknown) => boolean;
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text: Check = (value) => typeof value === "string" && value !== "";
const flag: Check = (value) => typeof value === "boolean";
const number: Check = (value) => typeof value === "number" && Number.isFinite(value);
/** A list of text, possibly empty. */
const names: Check = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
/** A list of words, at least one. */
const words: Check = (value) => names(value) && (value as unknown[]).length > 0;
/** Carries its values, so a problem can say what may be written. */
const oneOf = (...values: readonly unknown[]): Check & { values: readonly unknown[] } => Object.assign((value: unknown) => values.includes(value), { values });
const date: Check = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));
const absolute: Check = (value) => typeof value === "string" && value.startsWith("/");

/**
 * An entry's fields, which of them it needs, and of which it has exactly one. `names`: for an entry of a list, what it
 * is and the fields that name it, the first that can be read used, so that a problem names it.
 */
export interface Shape {
  fields: Readonly<Record<string, Check>>;
  needs?: readonly string[];
  exactlyOne?: readonly string[];
  names?: { kind: Kind; by: readonly string[] };
}

const DECISION = oneOf("allow", "ask", "deny");
export const LEVEL = oneOf("pass", "relaxed", "balanced", "strict");
export const FOLDER: Shape = { fields: { path: text, access: oneOf("read-and-change", "read-only", "blocked") }, needs: ["path", "access"], names: { kind: "folder", by: ["path"] } };
export const COMMAND_RULE: Shape = { fields: { exact: text, prefix: words, scripts: absolute, decision: DECISION }, needs: ["decision"], exactlyOne: ["exact", "prefix", "scripts"], names: { kind: "command", by: ["exact", "prefix", "scripts"] } };
export const TOOL_RULE: Shape = { fields: { tool: text, decision: DECISION, pathFields: names, readFields: names, source: text, schema: text, params: names }, needs: ["tool", "decision"], names: { kind: "tool", by: ["tool"] } };
/** An exception written with the date it ends. */
export const EXCEPTION: Shape = { fields: { pattern: text, expiresAt: date }, needs: ["pattern"], names: { kind: "exception", by: ["pattern"] } };
/** The agreement, which is Approve for me's switch: written whole by its question. */
export const ANSWERING: Shape = { fields: { provider: text, model: text, sends: text }, needs: ["provider", "model", "sends"] };
/** The delegate's own fields; `answering` is checked on its own. */
export const DELEGATE: Shape = { fields: { answering: isRecord, bar: oneOf("high", "medium", "low"), quiet: flag } };
export const SANDBOX: Shape = {
  fields: { enabled: flag, keep: names, writable: names, domains: names, outside: names, groups: names, allSites: flag, sshAgent: flag, guided: flag, inPass: flag },
};

/** The fields a file may hold at its top, beside those of a bucket of rules. */
export const BUCKET_KEYS = ["directories", "commands", "tools", "files", "secrets", "exceptions", "level", "usedAt"] as const;
export const BUCKET_FIELDS: Readonly<Record<string, Check>> = { level: LEVEL, usedAt: number };

/** What names an entry of its shape: the first of its naming fields that can be read, a list of words read as one. */
function nameOf(item: Record<string, unknown>, shape: Shape): Found["named"] {
  for (const key of shape.names?.by ?? []) {
    const value = item[key];
    if (shape.fields[key]?.(value)) return { kind: shape.names!.kind, key, name: Array.isArray(value) ? value.join(" ") : String(value) };
  }
  return undefined;
}

/**
 * What is wrong with an entry, field by field, each with the entry's name and a value that is not valid; nothing when it
 * can be read as written.
 */
export function problemsOf(item: unknown, shape: Shape): Found[] {
  if (!isRecord(item)) return [{ why: "not-an-entry" }];
  const named = nameOf(item, shape);
  const found: Found[] = [];
  for (const [field, value] of Object.entries(item)) {
    const check = Object.hasOwn(shape.fields, field) ? shape.fields[field] : undefined;
    // What is written is kept too, so the page can show the key and its value.
    if (!check) found.push({ field, why: "unknown", value, known: Object.keys(shape.fields) });
    else if (!check(value)) found.push({ field, why: "wrong", value, ...("values" in check ? { allowed: (check as { values: readonly unknown[] }).values } : {}) });
  }
  for (const field of shape.needs ?? []) if (item[field] === undefined) found.push({ field, why: "missing" });
  if (shape.exactlyOne) {
    const given = shape.exactlyOne.filter((field) => item[field] !== undefined);
    if (given.length === 0) found.push({ fields: shape.exactlyOne, why: "missing" });
    else if (given.length > 1) found.push({ fields: given, why: "several" });
  }
  return named ? found.map((problem) => ({ ...problem, named })) : found;
}

/** The problems of an entry, placed in a file; one per field, so the user sees each reason. */
export function placed(file: string, at: readonly (string | number)[], found: readonly Found[], then: Then): Problem[] {
  return found.map((problem) => ({ file, at, ...problem, then }));
}

/** A value that is not valid where it is, such as a list that is not a list, or a name that is not text: with what is written. */
export function wrongValue(file: string, at: readonly (string | number)[], then: Then, value: unknown): Problem[] {
  return placed(file, at, [{ why: "wrong", ...(value !== undefined ? { value } : {}) }], then);
}

/**
 * Where a place in a file is, in the parts the user knows: the rules of a project or of this session in the grants file,
 * then the keys and entries below. The grants file's layout is known here, not where the place is put in words.
 */
export function placeOf(at: readonly (string | number)[]): { within?: { project: string } | { session: true }; keys: readonly (string | number)[] } {
  if (at[0] === "projects" && at.length > 1) return { within: { project: String(at[1]) }, keys: at.slice(2) };
  if (at[0] === "sessions" && at.length > 1) return { within: { session: true }, keys: at.slice(2) };
  return { keys: at };
}

/** The keys at the top of a file that it does not know: ignored, and named. */
export function unknownKeys(file: string, at: readonly (string | number)[], value: Record<string, unknown>, known: readonly string[]): Problem[] {
  return Object.keys(value).filter((key) => !known.includes(key)).map((key) => ({ file, at: [...at, key], why: "unknown" as const, value: value[key], known, then: "ignored" as const }));
}
