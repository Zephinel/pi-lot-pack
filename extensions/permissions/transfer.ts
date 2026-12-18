/**
 * Export and import. The file holds what is kept for good: the level, and the rules that are not tied to a
 * project or a session. An import makes the rules those
 * of the file; before anything is written it works out what would let Pi do more than now, so that
 * this can be shown and agreed to once. Wording comes from `copy.ts`.
 */
import { copyFile, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Layout } from "../../src/permissions/storage/layout.ts";

import type { Level } from "../../src/permissions/evaluate/types.ts";
import { allowChangesNothing } from "../../src/permissions/evaluate/commands.ts";
import { hasControl, tooBroad } from "../../src/permissions/rules/directories.ts";
import { edit, emptyBucket, isRecord, readBucket, ruleKey, type Bucket, type Change, type ChangeResult, type RuleInput } from "../../src/permissions/rules/model.ts";
import type { RulesStore, Seen, Snapshot } from "../../src/permissions/rules/store.ts";
import type { Problem } from "../../src/permissions/storage/shapes.ts";
import { text } from "./copy.ts";

const KIND = "pi-permissions";
/** From the strictest to You Shall Pass: a step to the right lets Pi do more. */
const LEVELS: readonly Level[] = ["strict", "balanced", "relaxed", "pass"];

/** What travels: the saved rules, not a project's rules and not a session's, and not those with an end date. */
const lasting = (snapshot: Snapshot) => snapshot.entries.filter((entry) => entry.scope === "global" && entry.until === undefined);
const kept = (snapshot: Snapshot): RuleInput[] => lasting(snapshot).map((entry) => entry.rule);
const STRENGTH = { allow: 0, ask: 1, deny: 2 } as const;
/** Exceptions with an end date stay behind: the file has no way to say when they end, and would make them last. */
export const dated = (snapshot: Snapshot): number => snapshot.entries.filter((entry) => entry.until !== undefined).length;

export function exportText(snapshot: Snapshot): string {
  const rules = emptyBucket();
  for (const rule of kept(snapshot)) if (rule.type !== "file") edit(rules, "add", rule);
  return `${JSON.stringify({ kind: KIND, version: 1, level: snapshot.savedLevel, rules }, null, 2)}\n`;
}

const rulesOf = (bucket: Bucket): RuleInput[] => [
  ...bucket.directories.map((rule) => ({ type: "directory" as const, ...rule })),
  ...bucket.commands.map((rule) => ({ type: "command" as const, ...rule })),
  ...bucket.tools.map((rule) => ({ type: "tool" as const, ...rule })),
  ...(bucket.secrets ?? []).map((pattern) => ({ type: "secret" as const, pattern })),
  ...(bucket.exceptions ?? []).map((pattern) => ({ type: "exception" as const, pattern })),
];

export interface ImportPlan {
  changes: Change[];
  /** Directories the file names that are never allowed whole, as with `/permissions trust`; they are left out. */
  refused: string[];
  /** One line for each thing Pi could do after the import and cannot do now. */
  looser: string[];
}

/**
 * `resolve` turns a directory as written into the one it is. `"not-json"` when the text cannot be read at all,
 * `undefined` when it is not a file of rules, and what cannot be read when a rule of it cannot: a file that is
 * damaged is not half a file of rules, since an import also takes away what the file does not hold.
 */
export function planImport(snapshot: Snapshot, content: string, home: string, resolve: (path: string) => string, file = ""): ImportPlan | "not-json" | { unreadable: Problem[] } | undefined {
  let data: unknown;
  try { data = JSON.parse(content); } catch { return "not-json"; }
  if (!isRecord(data) || data.kind !== KIND || data.version !== 1 || !isRecord(data.rules) || !LEVELS.includes(data.level as Level)) return undefined;
  if (!["directories", "commands", "tools"].every((key) => Array.isArray((data.rules as Record<string, unknown>)[key]))) return undefined;
  const read = readBucket(data.rules, file, ["rules"]);
  // A file of rules holds no `files`, `level` or `usedAt` of its own.
  const stray = ["files", "level", "usedAt"].filter((key) => (data.rules as Record<string, unknown>)[key] !== undefined).map((key) => ({ file, at: ["rules", key], why: "unknown" as const, then: "left-out" as const }));
  // A folder's path with a line break is several pasted lines that were saved as one, not a folder.
  const broken = (data.rules.directories as unknown[]).flatMap((item, index) => (isRecord(item) && typeof item.path === "string" && hasControl(item.path) ? [{ file, at: ["rules", "directories", index], field: "path", value: item.path, why: "wrong" as const, then: "left-out" as const }] : []));
  if (read.problems.length || stray.length || broken.length) return { unreadable: [...read.problems, ...stray, ...broken] };
  // A directory is judged, stored and shown as what it really is.
  const named = rulesOf(read.bucket).map((rule) => (rule.type === "directory" ? { ...rule, path: resolve(rule.path) } : rule));
  const tooWide = (rule: RuleInput) => rule.type === "directory" && tooBroad(rule.path, home);
  // Two rules for one thing, such as a folder written as itself and through a link: the later one is what a save keeps, so it
  // is what the plan is made from, and what the user is asked about is what happens.
  const wanted = [...new Map(named.filter((rule) => !tooWide(rule)).map((rule) => [ruleKey(rule), rule])).values()];
  const refused = named.filter(tooWide).map((rule) => (rule as { path: string }).path);
  const level = data.level as Level;
  const same = (left: RuleInput, right: RuleInput) => JSON.stringify(left) === JSON.stringify(right);
  // Compared in one spelling: a directory is kept as `~/notes` and comes in as the path it is.
  const spelled = (rule: RuleInput): RuleInput => (rule.type === "directory" ? { ...rule, path: resolve(rule.path) } : rule);
  // A saved rule is compared as spelled and taken away as it is kept: the two differ for `~/notes`, and for a link that moved.
  // Every saved rule is the user's to replace: a deny written by hand before is one of them, and what goes with
  // it is listed below. An exception with an end date stays: the file has no way to say when it ends.
  const asKept = new Map<RuleInput, RuleInput>();
  const saved = lasting(snapshot).map((entry) => { const rule = spelled(entry.rule); asKept.set(rule, entry.rule); return rule; });
  // What is added is what the file wants and is not saved already; what is taken away is what the file does not want.
  const add = wanted.filter((rule) => !saved.some((other) => same(rule, other)));
  const remove = saved.filter((rule) => !wanted.some((other) => same(other, rule)));
  const before = saved;
  const after = [...saved.filter((rule) => !remove.includes(rule) && !add.some((other) => ruleKey(other) === ruleKey(rule))), ...add];
  const page = text.transfer;
  /** An allow rule for these commands does nothing, so without a rule, or with that one, they still do not run freely. */
  const idle = (rule: RuleInput) => rule.type === "command" && rule.prefix !== undefined && allowChangesNothing(rule.prefix);
  const strict = (rule: RuleInput) => (rule.type === "command" || rule.type === "tool" ? STRENGTH[rule.decision] : 0);
  // A directory is judged by what holds for it in the end, as a call into it is judged: every rule of the settings
  // file and of the saved decisions that is for it or for a directory around it. Refused wins, then read and
  // change, then read only; with none it is asked about. A step that way is looser, whichever rule went or came:
  // a refusal lifted from a directory frees the ones inside it, and a rule for one inside a refused directory frees nothing.
  const standing = (rules: readonly RuleInput[], path: string): "blocked" | "asked" | "read-only" | "read-and-change" => {
    const held = rules.flatMap((rule) => (rule.type === "directory" && (path === rule.path || path.startsWith(`${rule.path === "/" ? "" : rule.path}/`)) ? [rule.access] : []));
    return held.includes("blocked") ? "blocked" : held.includes("read-and-change") ? "read-and-change" : held.includes("read-only") ? "read-only" : "asked";
  };
  const RANK = { blocked: 0, asked: 1, "read-only": 2, "read-and-change": 3 } as const;
  const ruled = [...new Set([...before, ...after].flatMap((rule) => (rule.type === "directory" ? [rule.path] : [])))];
  const directories = ruled.flatMap((path) => {
    const [was, is] = [standing(before, path), standing(after, path)];
    return RANK[is] <= RANK[was] ? [] : [...(was === "blocked" ? [page.unrefused(path)] : []), ...(is === "asked" ? [] : [page.directory(path, is as "read-and-change" | "read-only")])];
  });
  const looser = [
    ...directories,
    // What a rule that is new or changed lets Pi do that the rules of the same name did not.
    ...add.flatMap((rule): string[] => {
      const old = before.filter((other) => ruleKey(other) === ruleKey(rule));
      if (rule.type === "directory") return [];
      if (rule.type === "exception") return [page.exception(rule.pattern)];
      if (rule.type !== "command" && rule.type !== "tool") return [];
      // Refused, asked about, allowed: a step that way is looser, and so is a tool rule that changes anything but its answer.
      const was = old.length ? Math.max(...old.map(strict)) : STRENGTH.ask;
      const step = strict(rule) < was;
      if (rule.type === "command" && rule.decision === "allow" && idle(rule)) return !old.length || !step ? [] : [page.commandFreed(rule, was === STRENGTH.deny ? "unrefused" : "unruled")];
      if (rule.type === "command") return !step ? [] : rule.decision === "allow" ? [page.command(rule)] : [page.commandFreed(rule, "asked")];
      const otherwiseSame = old.some((other) => same({ ...other, decision: rule.decision } as RuleInput, rule));
      if (!old.length) return step ? [page.tool(rule.tool)] : [];
      return !otherwiseSame ? [page.toolChanged(rule.tool)] : !step ? [] : rule.decision === "allow" ? [page.tool(rule.tool)] : [page.toolFreed(rule.tool, "asked")];
    }),
    // What goes away and leaves nothing of its name behind.
    ...remove.filter((rule) => !after.some((other) => ruleKey(other) === ruleKey(rule))).flatMap((rule) => (rule.type === "secret" ? [page.unprotected(rule.pattern)]

      : (rule.type === "command" || rule.type === "tool") && rule.decision !== "allow" ? [rule.type === "tool" ? page.toolFreed(rule.tool, rule.decision === "deny" ? "unrefused" : "unasked") : page.commandFreed(rule, rule.decision === "deny" ? "unrefused" : idle(rule) ? "unruled" : "unasked")] : [])),
    ...(LEVELS.indexOf(level) > LEVELS.indexOf(snapshot.savedLevel) ? page.level(snapshot.savedLevel, level) : []),
  ];
  const changes: Change[] = [
    ...remove.map((rule): Change => ({ kind: "remove", scope: "global", rule: asKept.get(rule) ?? rule })),
    ...add.map((rule): Change => ({ kind: "add", scope: "global", rule })),
    ...(level !== snapshot.savedLevel ? [{ kind: "level", level } as Change] : []),
  ];
  return { changes, looser, refused };
}

/** What an import does, rule by rule, for the lines that report it. */
export function done(plan: ImportPlan): { added: RuleInput[]; removed: RuleInput[]; level?: Level } {
  const rules = (kind: "add" | "remove") => plan.changes.flatMap((change) => (change.kind === kind ? [change.rule] : []));
  const added = rules("add");
  // A rule that is replaced is taken away and put back: it is listed once, as changed.
  const removed = rules("remove").filter((rule) => !added.some((other) => ruleKey(other) === ruleKey(rule)));
  const level = plan.changes.flatMap((change) => (change.kind === "level" ? [change.level] : []))[0];
  return { added, removed, ...(level ? { level } : {}) };
}

/** Writes the file; given a directory, writes into it under `name`. Returns where it was written. */
export async function writeExport(file: string, snapshot: Snapshot, name: string): Promise<string> {
  const target = await stat(file).then((info) => (info.isDirectory() ? join(file, name) : file), () => file);
  await writeFile(target, exportText(snapshot), "utf8");
  return target;
}

export const readImport = (file: string): Promise<string | undefined> => readFile(file, "utf8").catch(() => undefined);

/**
 * Copies the saved settings, which hold what is kept for good, beside their copy. Returns where the copy is; with no
 * saved settings there is none. `{ failed }` names the file when it is there and could not be copied.
 */
export async function backup(layout: Layout, stamp: string): Promise<string[] | { failed: string }> {
  const file = layout.snapshot;
  if (!await stat(file).then(() => true, (error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return false; throw error; }).catch(() => true)) return [];
  const copy = join(layout.root, `settings.before-import-${stamp}.json`);
  return await copyFile(file, copy).then(() => [copy], () => ({ failed: file }));
}

/**
 * The whole plan as one change, saved in one step: the level and the rules are in the saved settings, so all of
 * it is saved or none of it is; what was not saved holds for this session.
 * `since`: what the plan was made from; when one of its places holds something else by now, nothing is done.
 */
export const applyImport = (rules: RulesStore, plan: ImportPlan, since?: Seen): Promise<ChangeResult> => rules.apply(plan.changes, since);
