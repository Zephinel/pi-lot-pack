/** The rules as they are stored: their kinds, the changes a user can make, and one scope's worth of them. */
import type { DelegateSettings } from "../delegate/settings.ts";
import type { CommandRule, DirectoryRule, Level, RuleDecision, ToolRule, Suggestion } from "../evaluate/types.ts";
import { entryId, type NotSaved } from "../storage/document.ts";
import { BUCKET_FIELDS, BUCKET_KEYS, COMMAND_RULE, EXCEPTION, FOLDER, isRecord, placed, problemsOf, TOOL_RULE, unknownKeys, wrongValue, type Found, type Problem, type Shape, type Then } from "../storage/shapes.ts";

export { isRecord };

export type Scope = "session" | "project" | "global";

/** A tool rule as stored: `source` and `schema` are the identity it was given for. */
export interface StoredToolRule {
  tool: string;
  decision: RuleDecision;
  pathFields?: string[];
  /** Those of `pathFields` the tool only reads or lists; the rest count as written. An older rule has none. */
  readFields?: string[];
  source?: string;
  schema?: string;
  /** The tool's parameter names when it was allowed, to say what changed later. */
  params?: string[];
}

/**
 * A rule a question offered. For a tool it carries what the tool was when the question was judged:
 * the rule that comes of it is for that tool, whole, wherever and whenever it is stored. Nothing
 * that stores a rule looks the tool up again; that is how a rule could be put together from two tools.
 */
export type Offered = Suggestion & { readFields?: string[]; source?: string; schema?: string; params?: string[] };

/** Binds an offered tool rule to the tool it is offered for. */
export const offeredFor = (suggestion: Suggestion, identity: { source: string; schema: string; params: string[] } | undefined): Offered =>
  (suggestion.kind === "tool" && identity ? { ...suggestion, source: identity.source, schema: identity.schema, params: identity.params } : suggestion);

/**
 * Whether an offer is still for the tool as it is. One that is not must not be stored: rules are kept
 * by the tool's name, so it would take the place of a decision made about the tool as it is now.
 */
export function stillFor(offered: Offered, identify: (ruleName: string) => { source: string; schema: string } | undefined): boolean {
  if (offered.kind !== "tool") return true;
  const now = identify(offered.tool);
  return now?.source === offered.source && now?.schema === offered.schema;
}

/** The rule an offer stands for. Every page and the gate make their rules here. */
export function ruleOf(offered: Offered, decision: RuleDecision = "allow"): RuleInput {
  if (offered.kind === "command") return { type: "command", prefix: [...offered.prefix], decision };
  if (offered.kind === "command-exact") return { type: "command", exact: offered.text, decision };
  // To refuse a directory is to refuse all of it, whichever of reading or changing was asked about.
  if (offered.kind === "directory") return { type: "directory", path: offered.path, access: decision === "deny" ? "blocked" : offered.access };
  // A directory's scripts are decided as asked.
  if (offered.kind === "scripts") return { type: "command", scripts: offered.path, decision };
  const { source, schema, params } = offered;
  return { type: "tool", tool: offered.tool, decision, ...(offered.pathFields ? { pathFields: [...offered.pathFields] } : {}), ...(offered.readFields?.length ? { readFields: [...offered.readFields] } : {}), ...(source !== undefined ? { source } : {}), ...(schema !== undefined ? { schema } : {}), ...(params ? { params: [...params] } : {}) };
}

/**
 * Whether a stored tool rule still applies to the tool as it is now: it was given to this source,
 * and an allow was given to this shape of its parameters. Used by the gate and by the tools page.
 */
export function toolRuleApplies(rule: StoredToolRule, identity: { source: string; schema: string } | undefined): boolean {
  if (!identity) return true;
  if (rule.source && rule.source !== identity.source) return false;
  return !(rule.decision === "allow" && rule.schema !== undefined && rule.schema !== identity.schema);
}

const STRENGTH: Record<RuleDecision, number> = { allow: 0, ask: 1, deny: 2 };
/**
 * How evaluation takes a folder's entries (`zoneOf`): folders are grants, so blocked refuses, else the widest
 * grant holds, whichever entry, scope or spelling gives it.
 */
const ACCESS_TAKEN: Record<DirectoryRule["access"], number> = { "read-only": 0, "read-and-change": 1, blocked: 2 };
/** Of one folder listed several times, the one evaluation takes. */
export const takenFolder = (values: DirectoryRule[]): DirectoryRule => values.reduce((most, one) => (ACCESS_TAKEN[one.access] > ACCESS_TAKEN[most.access] ? one : most));

/**
 * One entry for each thing a list names, as the file's writes treat the entries of one id as one place (a
 * folder listed twice was two rows of one identity, and the page opened the other one; the settings file's folders
 * too). Equal ones fold; differing ones become what `careful` makes of them, which is what
 * evaluation takes of them, so that the page shows what applies and nothing changes what is decided; each after the
 * first is named as a problem in `problems`.
 */
export function oneOfEach<T>(found: readonly { value: T; at: (string | number)[] }[], idOf: (value: T) => string, careful: (values: T[]) => T, file: string, problems: Problem[], named?: (value: T) => Found["named"], then: Then = "together"): T[] {
  const groups = new Map<string, { value: T; at: (string | number)[] }[]>();
  for (const one of found) { const id = idOf(one.value); groups.set(id, [...(groups.get(id) ?? []), one]); }
  return [...groups.values()].map((group) => {
    if (group.every((one) => JSON.stringify(one.value) === JSON.stringify(group[0]!.value))) return group[0]!.value;
    for (const one of group.slice(1)) { const name = named?.(one.value); problems.push(...placed(file, one.at, [{ why: "repeated", ...(name ? { named: name } : {}) }], then)); }
    return careful(group.map((one) => one.value));
  });
}
/**
 * One rule per tool for `evaluate()`. Where scopes disagree the more careful answer wins: refuse over
 * always-ask over allow. Among equals the later one, which is the narrower scope, supplies the path fields, and which of them are only read goes with them.
 */
export function mergeToolRules(rules: readonly StoredToolRule[]): ToolRule[] {
  const merged = new Map<string, ToolRule>();
  for (const { tool, decision, pathFields, readFields } of rules) {
    const known = merged.get(tool);
    if (!known || STRENGTH[decision] >= STRENGTH[known.decision]) {
      const onlyRead = pathFields ? readFields : known?.readFields;
      merged.set(tool, { tool, decision, pathFields: pathFields ?? known?.pathFields, ...(onlyRead ? { readFields: onlyRead } : {}) });
    }
  }
  return [...merged.values()];
}

export type RuleInput =
  /** One protected configuration file that may be written. */
  | { type: "file"; path: string }
  /** A path pattern that is never opened, and a pattern that is exempt from that. Global only. */
  | { type: "secret"; pattern: string }
  /** With `expiresAt` (an ISO date), it holds until then. */
  | { type: "exception"; pattern: string; expiresAt?: string }
  | ({ type: "directory" } & DirectoryRule)
  | ({ type: "command" } & CommandRule)
  | ({ type: "tool" } & StoredToolRule);

export type Change =
  | { kind: "add" | "remove"; scope: Scope; rule: RuleInput }
  | { kind: "level"; level: Level; session?: boolean }
  /** Ends a session-only level; the saved one applies again. */
  | { kind: "reset-level" }
  | { kind: "forget" }
  /** The first-run question was shown for this project: it is asked once per project, not once ever. */
  | { kind: "asked"; project: string }
  /**
   * The approve-for-me delegate's settings, saved with the global decisions: the fields the user set, each
   * written as chosen over what the file holds then; the others stay as they are there, also another Pi's.
   */
  | { kind: "delegate"; settings: Partial<DelegateSettings> }
  /**
   * Names put on or taken off the list an assignment may set without changing the judgement (scope table 2.1), saved with
   * the global decisions: applied to the list as the file holds it then, so another Pi's names stay.
   */
  | { kind: "assignable"; add?: readonly string[]; remove?: readonly string[] };

export interface ChangeResult {
  /** False when the change could not be written; it still holds for this session. */
  saved: boolean;
  error?: NotSaved;
  /**
   * What it was to change is not as it was shown: another window changed it meanwhile. Nothing was changed,
   * here or in the file, and the change does not hold for this session either.
   */
  changed?: true;
}

export interface Bucket {
  directories: DirectoryRule[];
  commands: CommandRule[];
  tools: StoredToolRule[];
  files?: string[];
  secrets?: string[];
  /** Exceptions without an end. */
  exceptions?: string[];
  /** Exceptions with an end: they count until `at` (milliseconds), written as `expiresAt`. */
  expiring?: { pattern: string; expiresAt: string; at: number }[];
  level?: Level;
  usedAt?: number;
}

/** One rule with where it is kept, for the settings page. `policy` means the hand-written file. */
export const emptyBucket = (): Bucket => ({ directories: [], commands: [], tools: [] });
/** A folder's access as a file holds it. A value that is not one of the three, or none, blocks the folder: a mistake never opens one. */
export const folderAccess = (value: unknown): DirectoryRule["access"] => (value === "read-and-change" || value === "read-only" ? value : "blocked");

/** What a file's bucket of rules gives: what can be used, and what cannot. */
export interface ReadBucket { bucket: Bucket; problems: Problem[] }

/**
 * Reads one scope's rules as a file holds them, by the shapes of `storage/shapes.ts`. What cannot be read is never
 * read wider: a command or tool rule is left out whole (keeping the rest would read `["git", 42]` as `git`),
 * a folder is blocked, a listed name that is not text is left out. `file` and `at` say where the bucket is, for the
 * user; the keys a file may also hold at that place are `alsoKnown`.
 */
export function readBucket(value: unknown, file = "", at: readonly (string | number)[] = [], alsoKnown: readonly string[] = []): ReadBucket {
  const raw = isRecord(value) ? value : {};
  const problems: Problem[] = value === undefined || isRecord(value) ? [] : placed(file, at, [{ why: "not-an-entry" }], "left-out");
  problems.push(...unknownKeys(file, at, raw, [...BUCKET_KEYS, ...alsoKnown]));
  const entries = (key: string): { item: unknown; at: (string | number)[] }[] => {
    if (raw[key] === undefined) return [];
    if (!Array.isArray(raw[key])) { problems.push(...wrongValue(file, [...at, key], "left-out", raw[key])); return []; }
    return (raw[key] as unknown[]).map((item, index) => ({ item, at: [...at, key, index] }));
  };
  /** The entries of a list that can be read as written, with where each is; the others are named, with what Pi does instead. */
  const readable = (key: string, shape: Shape, then: Then) => entries(key).filter(({ item, at: where }) => {
    const found = problemsOf(item, shape);
    problems.push(...placed(file, where, found, then));
    return !found.length;
  }).map(({ item, at: where }) => ({ item: item as Record<string, unknown>, at: where }));
  const oneEach = <T>(found: readonly { value: T; at: (string | number)[] }[], key: string, careful: (values: T[]) => T, named?: (value: T) => Found["named"], then?: Then) =>
    oneOfEach(found, (value) => entryId(key, value) ?? JSON.stringify(value), careful, file, problems, named, then);
  const bucket: Bucket = { directories: [], commands: [], tools: [] };
  // A folder is blocked when anything about it cannot be read, as long as it says which folder.
  const folders: { value: DirectoryRule; at: (string | number)[] }[] = [];
  for (const { item, at: where } of entries("directories")) {
    const found = problemsOf(item, FOLDER);
    const path = isRecord(item) && typeof item.path === "string" && item.path ? item.path : undefined;
    problems.push(...placed(file, where, found, path ? "blocked" : "left-out"));
    if (path) folders.push({ value: { path, access: found.length ? "blocked" : folderAccess((item as Record<string, unknown>).access) }, at: where });
  }
  bucket.directories = oneEach(folders, "directories", takenFolder, (value) => ({ kind: "folder", key: "path", name: value.path }));
  // A command rule is named by its place only: its text may hold what should not be shown.
  bucket.commands = oneEach(readable("commands", COMMAND_RULE, "left-out").map(({ item, at: where }) => {
    const decision = item.decision as RuleDecision;
    return { value: item.exact !== undefined ? { exact: item.exact as string, decision } : item.scripts !== undefined ? { scripts: item.scripts as string, decision } : { prefix: item.prefix as string[], decision }, at: where };
  }), "commands", (values) => values.reduce((most, one) => (STRENGTH[one.decision] > STRENGTH[most.decision] ? one : most)));
  bucket.tools = oneEach(readable("tools", TOOL_RULE, "left-out").map(({ item, at: where }) => ({ value: {
    tool: item.tool as string, decision: item.decision as RuleDecision,
    ...(item.pathFields !== undefined ? { pathFields: item.pathFields as string[] } : {}),
    ...(item.readFields !== undefined ? { readFields: item.readFields as string[] } : {}),
    ...(item.source !== undefined ? { source: item.source as string } : {}),
    ...(item.schema !== undefined ? { schema: item.schema as string } : {}),
    ...(item.params !== undefined ? { params: item.params as string[] } : {}),
  } as StoredToolRule, at: where })), "tools", (values) => {
    // A refusal holds for every version of the tool; an allow or a question that cannot be told apart asks, as nothing
    // looser may come from another place either.
    const most = values.reduce((top, one) => (STRENGTH[one.decision] > STRENGTH[top.decision] ? one : top));
    return { tool: most.tool, decision: most.decision === "deny" ? "deny" : "ask" };
    // Evaluation takes a tool's rule by the version of the tool, which reading cannot know: this is more careful.
  }, (value) => ({ kind: "tool", key: "tool", name: value.tool }), "careful");
  for (const key of ["files", "secrets"] as const) {
    const listed = entries(key);
    if (raw[key] === undefined) continue;
    bucket[key] = listed.filter(({ item, at: where }) => {
      if (typeof item === "string" && item) return true;
      problems.push(...wrongValue(file, where, "left-out", item));
      return false;
    }).map(({ item }) => item as string);
  }
  // An exception is a pattern, or a pattern with the date it ends. One that cannot be read is not used: the
  // path stays protected.
  if (raw.exceptions !== undefined) {
    bucket.exceptions = [];
    const expiring: { value: { pattern: string; expiresAt: string; at: number }; at: (string | number)[] }[] = [];
    for (const { item, at: where } of entries("exceptions")) {
      if (typeof item === "string" && item) { bucket.exceptions.push(item); continue; }
      const found = isRecord(item) ? problemsOf(item, EXCEPTION) : [{ why: "not-an-entry" as const }];
      if (found.length || typeof item === "string") { problems.push(...(typeof item === "string" ? wrongValue(file, where, "protected", item) : placed(file, where, found, "protected"))); continue; }
      const exception = item as { pattern: string; expiresAt?: string };
      if (exception.expiresAt === undefined) bucket.exceptions.push(exception.pattern);
      else expiring.push({ value: { pattern: exception.pattern, expiresAt: exception.expiresAt, at: Date.parse(exception.expiresAt) }, at: where });
    }
    // One pattern is one entry: written twice, it holds while any of them does, so until the latest end.
    const ended = oneOfEach(expiring, (value) => value.pattern, (values) => values.reduce((latest, one) => (one.at > latest.at ? one : latest)), file, problems, (value) => ({ kind: "exception", key: "pattern", name: value.pattern }));
    bucket.exceptions = [...new Set(bucket.exceptions)];
    if (ended.length) bucket.expiring = ended.filter((one) => !bucket.exceptions!.includes(one.pattern));
  }
  for (const key of ["level", "usedAt"] as const) {
    if (raw[key] === undefined) continue;
    if (BUCKET_FIELDS[key]!(raw[key])) (bucket as unknown as Record<string, unknown>)[key] = raw[key];
    else problems.push(...wrongValue(file, [...at, key], "default", raw[key]));
  }
  return { bucket, problems };
}
/** A command rule's key; the kinds added later extend it, so that the keys of older rules stay as they were. */
const commandKey = (rule: CommandRule) => JSON.stringify([rule.exact ?? null, rule.prefix ?? null, ...(rule.scripts !== undefined ? [rule.scripts] : [])]);
export const ruleKey = (rule: RuleInput): string => `${rule.type}:${rule.type === "directory" || rule.type === "file" ? rule.path : rule.type === "command" ? commandKey(rule) : rule.type === "tool" ? rule.tool : rule.pattern}`;

const sameRule = (left: RuleInput, right: RuleInput): boolean => {
  if (left.type === "directory" && right.type === "directory") return left.path === right.path;
  if (left.type === "command" && right.type === "command") return commandKey(left) === commandKey(right);
  return left.type === "tool" && right.type === "tool" && left.tool === right.tool;
};

/** Adds a rule, replacing one with the same key, or removes it. */
export function edit(bucket: Bucket, kind: "add" | "remove", rule: RuleInput): void {
  if (rule.type === "file" || rule.type === "secret" || rule.type === "exception") {
    const key = rule.type === "file" ? "files" : rule.type === "secret" ? "secrets" : "exceptions";
    const value = rule.type === "file" ? rule.path : rule.pattern;
    bucket[key] = [...(bucket[key] ?? []).filter((item) => item !== value), ...(kind === "add" ? [value] : [])];
    if (rule.type === "exception" && bucket.expiring) bucket.expiring = bucket.expiring.filter((item) => item.pattern !== value);
    return;
  }
  const { type, ...body } = rule;
  const key = type === "directory" ? "directories" : type === "command" ? "commands" : "tools";
  const items = bucket[key] as unknown as Record<string, unknown>[];
  const kept = items.filter((item) => !sameRule({ type, ...item } as RuleInput, rule));
  if (kind === "add") kept.push(body);
  (bucket as unknown as Record<string, unknown>)[key] = kept;
}

/**
 * Where a `switch` over the kinds of change has handled them all: a kind added later and left out of one fails to
 * compile there, instead of falling into another kind's branch.
 */
export function unreachable(change: never): never {
  throw new Error(`a kind of change this version does not know: ${JSON.stringify(change)}`);
}
