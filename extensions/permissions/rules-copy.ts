/**
 * How rules are named in words, and what an export or an import of them says, kept apart from `copy.ts` for
 * room, as `sandbox-copy.ts` is. `copy.ts` takes it in; a test fails on wording written
 * anywhere but the copy files.
 */
import { namesOnePush } from "../../src/permissions/evaluate/script-names.ts";
import type { Level, RuleDecision } from "../../src/permissions/evaluate/types.ts";
import type { RuleInput } from "../../src/permissions/rules/store.ts";
import { fromHome } from "../shared/paths.ts";

const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export const ACCESS = { "read-and-change": "read and change", "read-only": "read only", blocked: "blocked" } as const;
/** A rule's decision, one word each, the same on every page (allow, ask and deny, not a second set of words). */
export const DECIDED = { allow: "allow", ask: "ask", deny: "deny" } as const;
/** A rule in one line, for a list of what changed. */
export const ruleLine = (rule: RuleInput): string => (rule.type === "directory" ? `folder ${rule.path} (${ACCESS[rule.access]})`
  : rule.type === "command" ? (`command ${rule.exact !== undefined ? `exactly \`${rule.exact}\`` : `\`${(rule.prefix ?? []).join(" ")}\``}: ${DECIDED[rule.decision]}`)
  : rule.type === "tool" ? `tool ${rule.tool}: ${DECIDED[rule.decision]}`
  : rule.type === "secret" ? `never open: ${rule.pattern}` : rule.type === "exception" ? `open anyway: ${rule.pattern}` : `file ${rule.path}`);
/** A rule for commands by what it covers, the same on every page: "rule for commands starting with "git push"". One that allows a single push covers that alone. */
export const ruleFor = (rule: { prefix?: readonly string[]; exact?: string; scripts?: string; decision?: RuleDecision }, home?: string) => (rule.exact !== undefined ? `rule for the command "${rule.exact}"`
  : rule.decision === "allow" && rule.prefix && namesOnePush(rule.prefix) ? `rule for the command "${rule.prefix.join(" ")}"`
  : rule.scripts !== undefined ? `rule for scripts in ${fromHome(rule.scripts, home)}` : `rule for commands starting with "${(rule.prefix ?? []).join(" ")}"`);
export const describeCommand = (rule: { prefix?: readonly string[]; exact?: string; scripts?: string }) => (rule.exact !== undefined ? `exactly: ${rule.exact}`
  : rule.scripts !== undefined ? `scripts in ${rule.scripts}` : (rule.prefix ?? []).join(" "));

/**
 * The permission modes, from the most relaxed to the strictest, each with what it does (a mode with a
 * name, as other permission tools have, reads more clearly than a row about "commands you have not allowed before").
 */
export const LEVEL_CHOICES: { level: Level; short: string; help: string; recommended?: true }[] = [
  // As Pi runs without this extension, for a computer with nothing important on it; the name turns Gandalf's line around.
  { level: "pass", short: "You Shall Pass", help: "Run everything without asking, except what your rules deny." },
  { level: "relaxed", short: "Relaxed", help: "Run simple commands in folders that you allow, and ask about the rest." },
  { level: "balanced", short: "Balanced", help: "Ask before running commands that no rule allows.", recommended: true },
  { level: "strict", short: "Strict", help: "Deny commands and tools that no rule allows." },
];
export const levelShort = (level: Level) => LEVEL_CHOICES.find((choice) => choice.level === level)!.short;

export const rulesText = {
  transfer: {
    defaultFile: "pi-permissions.json",
    exported: (file: string, dated: number) => `Saved your rules to ${file}. Rules for one project or one session${dated ? `, and ${dated} file permission${dated === 1 ? "" : "s"} with an end date,` : ""} were not saved.`,
    toolChanged: (tool: string) => `the rule for the tool ${tool} changes, including which of its inputs are treated as file paths or as only read`,
    notCopied: (file: string) => `${file} could not be copied before the import. Nothing changed.`,
    notWritten: (file: string, denied: boolean) => `${file} could not be written. ${denied ? "Permission to write it was denied." : "Make sure that its folder exists and that the path is not a folder."}`,
    whichFile: "Which file? Run /permissions import <file>.",
    notRead: (file: string) => `${file} could not be read. Nothing changed.`,
    notJson: (file: string) => `${file} is not valid JSON. Look for missing or extra commas or brackets, then try again. Nothing changed.`,
    notRules: (file: string) => `${file} does not come from /permissions export, so no rules can be read from it. Nothing changed.`,
    unreadable: (file: string, lines: readonly string[]) => `${file} could not be imported because ${lines.length === 1 ? "one of its rules has" : "some of its rules have"} a problem.\n${lines.join("\n")}\nNothing changed.`,
    same: (file: string) => `Nothing changed. Your rules already match ${file}.`,
    directory: (path: string, access: "read-and-change" | "read-only") => (access === "read-and-change" ? `Pi can read ${path} and change files there` : `Pi can read ${path}`),
    exception: (pattern: string) => `Pi can open ${pattern}, even though it looks like a file with passwords or keys`,
    command: (rule: { prefix?: readonly string[]; exact?: string }) => `\`${describeCommand(rule)}\` runs without asking`,
    tool: (tool: string) => `the tool ${tool} runs without asking`,
    freed: { unrefused: "is no longer denied", unasked: "now runs without asking", asked: "now asks you each time, instead of being denied", unruled: "no longer has an ask rule" },
    commandFreed: (rule: { prefix?: readonly string[]; exact?: string }, how: "unrefused" | "unasked" | "asked" | "unruled") => `\`${describeCommand(rule)}\` ${rulesText.transfer.freed[how]}`,
    toolFreed: (tool: string, how: "unrefused" | "unasked" | "asked") => `the tool ${tool} ${rulesText.transfer.freed[how]}`,
    unprotected: (pattern: string) => `Pi can now open ${pattern}`,
    unrefused: (path: string) => `${path} is no longer blocked`,
    // Leaving strict changes every call that no rule decides, a tool's as much as a command's; going on to relaxed changes commands.
    level: (from: Level, to: Level) => (to === "pass" ? ["Pi runs everything without asking, except what your rules deny"]
      : [...(from === "strict" ? ["Pi asks, instead of denying, about commands and extension tools that no rule allows"] : []), ...(to === "relaxed" ? ["simple commands that no rule allows run without asking"] : [])]),
    confirmTitle: "Load these rules?",
    confirmBody: (looser: readonly string[]) => `These rules let Pi do more than it can now:\n${looser.map((line) => `  - ${line}`).join("\n")}\n\nA copy of your current rules is kept.`,
    needsYes: (looser: readonly string[]) => `${looser.length ? `These rules let Pi do more than it can now:\n${looser.map((line) => `  - ${line}`).join("\n")}\n` : ""}Nothing changed. This session cannot show a question. To load them without confirming, for example from a script, run /permissions import <file> --yes.`,
    cancelled: "Nothing changed.",
    changed: (file: string) => `${file} was not imported because your rules changed in another Pi window, or in their files, during the import. Try the import again.`,
    leftOut: (paths: readonly string[]) => (paths.length === 0 ? "" : paths.length === 1 ? ` Not loaded because it is too broad to allow all at once: ${paths[0]}.` : ` Not loaded because they are too broad to allow all at once: ${list(paths)}.`),
    // Says what the import did, rule by rule, so that one which only takes rules away is seen to have worked.
    imported: (file: string, done: { added: readonly RuleInput[]; removed: readonly RuleInput[]; level?: Level }, copies: readonly string[], saved: boolean) => {
      const list = (heading: string, mark: string, rules: readonly RuleInput[]) => (rules.length ? [heading, ...rules.slice(0, 8).map((rule) => `  ${mark} ${ruleLine(rule)}`), ...(rules.length > 8 ? [`  ${mark} and ${rules.length - 8} more`] : [])] : []);
      return [
        `Imported ${file}: ${done.added.length} added or changed, ${done.removed.length} removed.`,
        ...list("Added or changed:", "+", done.added), ...list("Removed:", "-", done.removed),
        ...(done.level ? [`Permission mode: ${levelShort(done.level)}.`] : []),
        ...(copies.length ? ["A copy of your rules from before this import:", ...copies.map((copy) => `  ${copy}`)] : []),
        ...(saved ? [] : ["These imported rules could not be saved. They apply only to this session."]),
      ].join("\n");
    },
  },
};
