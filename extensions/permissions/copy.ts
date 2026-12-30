/**
 * Every word the user reads, in one place. No other file of the extension holds user-facing text;
 * a test checks that. Reasons are keyed by the closed set of reason codes, never by free text.
 * Plain words only: nothing here should need the user to learn a concept of this extension first.
 */
import { words as shared } from "../shared/copy.ts";
import { fromHome } from "../shared/paths.ts";
import type { AuditLogSummary, CommandRun } from "../../src/permissions/audit-log.ts";
import type { Access, Decision, Facts, Level, Reason, RuleDecision, Said, Suggestion } from "../../src/permissions/evaluate/types.ts";
import { namesScript, UNREADABLE } from "../../src/permissions/evaluate/script-names.ts";
import { neverAssignable } from "../../src/permissions/evaluate/variables.ts";
import type { Offered } from "../../src/permissions/rules/model.ts";
import type { Paused, RuleEntry, Snapshot } from "../../src/permissions/rules/store.ts";
import { secretKind } from "../../src/permissions/sandbox/environment.ts";
import type { NotSaved } from "../../src/permissions/storage/document.ts";
import type { Told } from "../../src/permissions/system-error.ts";
import type { Category, Item } from "../../src/permissions/verdict-start.ts";
import { placeOf, type Kind, type Problem } from "../../src/permissions/storage/shapes.ts";
import { clock, delegateText } from "./delegate-copy.ts";
import { diagnosticsText } from "./diagnostics-copy.ts";
import { sandboxText } from "./sandbox-copy.ts";
import { ACCESS, DECIDED, describeCommand, LEVEL_CHOICES, levelShort, ruleFor, rulesText } from "./rules-copy.ts";

export { LEVEL_CHOICES, ruleFor } from "./rules-copy.ts";
export { categoryOf, type Category, type Choice, type SessionOffer } from "../../src/permissions/verdict-start.ts";
/** A count with its noun: 1 command, 2 commands. */
const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** Strips a trailing period so a reason fits inside parentheses without double punctuation. */
const trimDot = (value: string) => value.replace(/\.+$/, "");
const capitalize = (value: string) => (value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : value);
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const removal = (does: "removes" | "possibly removes") => `It ${does} files in /tmp, where other programs also keep their files.`;
export const WHY: Record<Reason, string> = {
  "pass-mode": "The permission mode is You Shall Pass, so Pi ran it without asking.",
  "secret-path": "It uses a file that can hold passwords or keys.",
  "user-deny-rule": "One of your rules denies this.",
  "deny-rule-guess": "It looks like it runs a command that one of your rules denies.",
  "shared-removal": removal("removes"),
  "dangerous-command": "This command can do damage that is hard to undo, such as deleting files or running code from the internet.",
  "protected-config": "Pi, git or your shell reads this file to decide what to run.",
  "user-ask-rule": "One of your rules says to ask you about this each time.",
  "user-allow-rule": "One of your rules allows this.",
  "inside-directory": "It uses only files in the folders that you let Pi use.",
  "readonly-command": "It only reads.",
  "outside-directories": "It uses files outside the folders that you let Pi use.",
  "readonly-directory": "It possibly changes files in a folder where you let Pi only read.",
  "network-command": "It can use the network or install something.",
  "complex-shell": "The command is too complex to tell what it does.",
  "no-command-rule": "No rule covers this command yet.",
  "protected-use": "It uses a file or folder that tells Pi, git or your shell what to run. The command does not show if it runs something there or only reads it. The sandbox stops changes there.",
  "no-tool-rule": "No rule covers this tool yet.",
  "secret-guess": "One of its inputs looks like a file with passwords or keys, or a path in a blocked folder. Allowing this call lets the tool open that path.",
  "unseen-search": "It searches a folder whose files could not all be checked. The search possibly reads files with passwords or keys.",
  "builtin-tool": "It is one of Pi's own tools.",
  "relaxed-simple-command": "It is a simple command that uses only files in the folders that you let Pi use.",
  sandbox: "It runs in the sandbox, which limits the folders that it can change and the sites that it can reach.",
  "session-folders": "It names only files in the folders that you let Pi use, and you allowed such commands for this session.",
};

/** No surer than it is known: what is given to a program or a tool that Pi does not know is only possibly changed. */
const changes = (uses: readonly Access[]) => (uses.includes("write") ? "changes" : "possibly changes");
const changesProtected = (uses: readonly Access[]) => `It ${changes(uses)} a file or folder that tells Pi, git or your shell what to run.`;

type Known = Partial<Pick<Facts, "complex" | "settings">>;
/**
 * One reason, with what the call does with the files it is about: a command asked about only for the settings it starts
 * with names them. `facts.complex`: why the line was not understood; a parser failure is named as such.
 */
const sentence = ({ reason, uses }: Said, facts: Known): string => {
  if (reason === "complex-shell" && facts.complex === UNREADABLE) return "The command could not be read, so what it does is not clear.";
  if (reason === "complex-shell" && facts.settings?.length) return settingsWhy(facts.settings);
  if (reason === "outside-directories" && uses.length) {
    const does = [...(uses.includes("run") ? ["runs a file"] : []), ...(uses.includes("write") || uses.includes("unknown") ? [`${changes(uses)} files`] : [])];
    return `It ${does.length ? list(does) : uses.includes("read") ? "reads files" : "reads file names"} outside the folders that you let Pi use.`;
  }
  if (reason === "shared-removal" && uses.includes("unknown") && !uses.includes("write")) return removal("possibly removes");
  if (reason === "readonly-directory" && uses.length) return `It ${changes(uses)} files in a folder where you let Pi only read.`;
  if (reason === "protected-config" && uses.length && !uses.includes("write")) return changesProtected(uses);
  return WHY[reason];
};
/** Why Pi asks, from the reason and all that the call gives to say (`Decision.says`). Without that, no more than that it uses files is said. */
export const why = (reason: Reason, facts: Known = {}, says: readonly Said[] = []): string => {
  const own = says.find((each) => each.reason === reason) ?? { reason, uses: [] };
  const has = (of: Reason) => says.some((each) => each.reason === of);
  if (reason === "protected-config" || says.length < 2 || !(has("protected-use") || has("protected-config"))) return sentence(own, facts);
  // Where a protected file is used, nothing the call does is left out. That one is or may be changed is a question of its
  // own (`protected-config`), and runs outside the sandbox: what the sandbox stops is not said beside it.
  return [own, ...says.filter((each) => each !== own)].filter((each) => each.reason !== "no-command-rule" && !(each.reason === "protected-use" && has("protected-config")))
    .map((each) => (each.reason === "protected-config" ? changesProtected(each.uses) : sentence(each, facts))).join(" ");
};
/** The names a command sets that are not on the list: those that change what programs load or run are said to. */
const settingsWhy = (names: readonly string[]): string => {
  const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return names.some(neverAssignable) ? `It sets ${list}, which can change what programs load or run.` : `It sets ${list}. ${names.length === 1 ? "This variable is" : "These variables are"} not on your allowed list yet.`;
};

const short = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** A long path keeps its end, which is the part that tells directories apart. */
const shortPath = (path: string, max = 48) => (path.length > max ? `…${path.slice(path.length - max + 1)}` : path);

/**
 * A pattern of file names in words where it is a common one: any .env file, any .pem file,
 * any file named .env.something, instead of the glob. Others are shown as written.
 */
export const plainPattern = (pattern: string): string => {
  const name = pattern.startsWith("**/") ? pattern.slice(3) : undefined;
  if (!name || /[/?[\]{}]/.test(name)) return pattern;
  if (/^\*\.[^*]+$/.test(name)) return `every ${name.slice(1)} file`;
  if (/^[^*]+\.\*$/.test(name)) return `every file named ${name.slice(0, -1)}something`;
  return name.includes("*") ? pattern : `every ${name} file`;
};

/** A day as `YYYY-MM-DD`, in this computer's time. */
const day = (time: number): string => { const at = new Date(time); return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`; };


/**
 * Where in a settings file: whose rules, then its keys as written, so they can be found there, and entries counted from
 * one. An entry that can be named is named instead of counted.
 */
/**
 * Text from a settings file shown in a problem: a key, a field, a name or a value. One that looks secret is not shown
 * (a key pasted where a name belongs would otherwise be on the screen).
 */
// Judged without the spaces around it: a key pasted with one before it is a key all the same.
const looksSecret = (text: string, field = "") => secretKind(field, text.trim()) !== undefined;
/**
 * A name that is a key by its form: a token's prefix, a URL with a password. A folder, a tool or a pattern is shown on
 * the pages by its name anyway, and paths often hold long random runs (a temporary folder, a hash), so a run alone does
 * not hide one.
 */
const nameLooksSecret = (name: string) => { const kind = secretKind("", name.trim()); return kind === "token" || kind === "url"; };
/** A field or key as written, in quotes; one whose name looks secret is not named. */
const fieldName = (name: string) => (looksSecret(name) ? "a field whose name looks secret" : `"${name}"`);

function placeIn(problem: Problem, home: string | undefined): string {
  return placeSteps(problem, home).join(", ");
}
/** Where in the file, step by step: whose rules, the keys, an entry by its name or its place. */
function placeSteps(problem: Problem, home: string | undefined): string[] {
  const { within, keys } = placeOf(problem.at);
  const whose = !within ? [] : "project" in within ? [`the rules for the project ${fromHome(within.project, home)}`] : ["this session's rules"];
  // A named entry stands in for its list and its place in it; a command rule is counted, as its text may hold a token
  //.
  // A name that looks secret is counted too.
  const entry = problem.named && problem.named.kind !== "command" && !nameLooksSecret(problem.named.name) && typeof keys.at(-1) === "number" ? keys.length - 1 : -1;
  const steps = keys.flatMap((step, index) => (index === entry - 1 ? [] : index === entry ? [ENTRY[problem.named!.kind](problem.named!, home)]
    : [typeof step === "number" ? `entry ${step + 1}` : fieldName(step)]));
  return [...whose, ...steps];
}
/** Fields as written in the file, each in quotes. */
const quoted = (fields: readonly string[]) => fields.map((name) => `"${name}"`).join(", ");
/**
 * A value as written in the file, cut short when long (a key pasted where a name belongs was
 * shown): an object or a list by its kind and size only; a text that looks secret, judged whole, not at all.
 */
const written = (value: unknown, field = ""): string => {
  const one = (item: unknown) => (typeof item === "string" && looksSecret(item, field) ? "…" : JSON.stringify(item) ?? String(item));
  const scalar = (item: unknown) => item === null || ["string", "number", "boolean"].includes(typeof item);
  // A list of plain values shows each, so the wrong one can be found in the file.
  const json = Array.isArray(value) ? (value.every(scalar) ? `[${value.map(one).join(",")}]` : value.length ? `a list of ${value.length}` : "an empty list")
    : typeof value === "object" && value !== null ? "an object"
      : typeof value === "string" && looksSecret(value, field) ? "a value that looks secret" : one(value);
  return json.length > 60 ? `${json.slice(0, 59)}…` : json;
};
/** What is wrong, with the field and the value written where they are known. */
const PROBLEM_WHY: Record<Problem["why"], (problem: Problem) => string> = {
  unknown: ({ field }) => (field ? `${fieldName(field)} is not a known field.` : "this is not a known setting."),
  wrong: ({ field, value }) => (value === undefined ? (field ? `${fieldName(field)} does not have a valid value.` : "its value is not valid.")
    : field ? `${fieldName(field)} is ${written(value, field)}, which is not a valid value.` : `${written(value)} is not a valid value.`),
  missing: ({ field, fields }) => (fields ? `it needs one of ${quoted(fields)}.` : `it needs "${field}".`),
  several: ({ fields }) => (fields ? `only one of ${quoted(fields)} can be given.` : "only one of these can be given."),
  "not-an-entry": () => "it is not written in the right form.",
  repeated: () => "it is listed more than once with different values.",
};
/** An entry by what it is and the field that names it, as the pages say it; every kind a shape names has its words. */
const ENTRY: Record<Kind, (named: NonNullable<Problem["named"]>, home: string | undefined) => string> = {
  folder: ({ name }, home) => `folder ${fromHome(name, home)}`,
  command: ({ key, name }, home) => `the ${ruleFor(key === "exact" ? { exact: name } : key === "scripts" ? { scripts: name } : { prefix: [name] }, home)}`,
  tool: ({ name }) => `the rule for the tool ${name}`,
  protected: ({ name }) => `the protected files ${name}`,
  exception: ({ name }) => `the exception for ${name}`,
};
/**
 * One part of an imported file that has a problem, as one sentence: the file, where, what is wrong. An entry that
 * can be named is named, a folder by its path, a rule by its tool or command, rather than counted.
 */
export function problemText(problem: Problem, home: string | undefined): string {
  const place = placeIn(problem, home);
  return `${fromHome(problem.file, home)}${place ? `, ${place}` : ""}: ${PROBLEM_WHY[problem.why](problem)}`;
}

/**
 * A tool's inputs in its question: one line each, its name and value. A text of several lines shows
 * its first, marked as cut; `whole` keeps every line, under its name. Values are the tool's own; no word here is ours.
 */
export function inputLines(input: unknown, whole = false): string[] {
  if (input === undefined) return [];
  const entries = typeof input === "object" && input !== null && !Array.isArray(input) ? Object.entries(input) : [["", input] as const];
  const width = entries.reduce((most, [name]) => Math.max(most, name.length), 0);
  return entries.flatMap(([name, value]) => {
    const lines = (typeof value === "string" ? value : JSON.stringify(value) ?? String(value)).split(/\r?\n/);
    const label = name ? `${name.padEnd(width)}  ` : "";
    if (!whole) return [`${label}${lines[0]}${lines.length > 1 ? "…" : ""}`];
    return [`${label}${lines[0]}`, ...lines.slice(1).map((line) => `${" ".repeat(label.length)}${line}`)];
  });
}

/** How long a call ran, in words. */
const lasted = (ms: number) => {
  const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;
  if (ms < 100) return "less than 0.1 seconds";
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return plural(seconds, "second");
  const whole = Math.round(seconds);
  const left = whole % 60;
  return left ? `${plural(Math.floor(whole / 60), "minute")} ${plural(left, "second")}` : plural(whole / 60, "minute");
};
/** A list in a sentence: the first three, and how many others. */
const listed = (items: readonly string[], more = 0) => {
  const others = items.length + more - 3;
  if (others > 0) return `${items.slice(0, 3).join(", ")} and ${others} more`;
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] ?? "";
};
/**
 * A command in the sandbox's words: where it ran, and how it ended. A nonzero code says only the code, because it
 * does not mean that the sandbox blocked it; no record of a block says nothing, because it does not prove that there was none.
 */
const commandRan = (run: CommandRun, ms: number, home: string | undefined) => {
  // Without the sandbox mode there is no sandbox to be in or out of: the files of passwords and keys were closed.
  const where = run.where === "inside" ? " in the sandbox" : run.where === "outside" ? " outside the sandbox" : "";
  const time = `Ran${where} for ${lasted(ms)}`;
  const ending = run.end === "exited" ? `${time} and exited with code ${run.code}.`
    : run.end === "timed-out" ? `${time} and timed out.`
    : run.end === "cancelled" ? `${time} and was cancelled.`
    : run.end === "not-started" ? `Could not start${where}.`
    : `Started${where}. The result is not known.`;
  const paths = (run.blockedPaths ?? []).map((path) => fromHome(path, home));
  const blocked = [...paths, ...(run.blockedSites ?? [])];
  const left = (run.more?.blockedPaths ?? 0) + (run.more?.blockedSites ?? 0);
  return [
    ending,
    run.where === "secrets-closed" && run.end !== "not-started" ? "Password and key files were blocked from this command." : "",
    run.opened?.length ? `The sandbox opened ${listed(run.opened.map((path) => fromHome(path, home)), run.more?.opened)} for this command.` : "",
    run.sites?.length ? `The sandbox allowed ${listed(run.sites, run.more?.sites)} while it ran.` : "",
    blocked.length ? `The sandbox reports that it blocked ${listed(blocked, left)}.` : "",
  ].filter(Boolean).join(" ");
};

/** A decision as the log keeps it, for the pages that list them. */
interface Decided { time: string; outcome: string; by: string; summary: string }
/** Who decided, in a word, for a list of decisions. */
const WHO: Record<string, string> = { user: "you", rule: "rule", default: "default", delegate: "model", pass: "pass mode", sandbox: "sandbox", error: "error" };
/** How the user answered, by the answer the log keeps. */
export const ANSWERED: Record<string, string> = {
  once: "you allowed it once", session: "you allowed it for this session", always: "you allowed it from now on",
  scripts: "you allowed it and the scripts stored with it", look: "you allowed it once and asked for a model to read its code",
  assignable: "you allowed this command and let future commands start with the same variable names",
  approved: "you allowed it when Pi asked",
  sandbox: "you allowed it and turned on the sandbox for this session",
  folders: "you allowed it and other commands that name only the folders that you let Pi use, for this session",
  deny: "you denied it", "deny-stop": "you denied it and stopped Pi", no: "you denied it", cancel: "you closed the question without an answer",
};
/** How it was decided without the user. */
const DECIDED_BY: Record<string, string> = {
  rule: "one of your rules decided", default: "the default settings decided", delegate: "Approve for me answered for you",
  pass: "the permission mode was You Shall Pass, so it ran without asking",
  sandbox: "the sandbox allowed it", error: "an error occurred, so it was blocked",
};
const two = (value: number) => String(value).padStart(2, "0");
/** How a protected file's refusal was decided, in words. */
const SECRET = "Pi does not open files with passwords or keys unless you allow one";
/** The first line of a call, and how many it has: the log says so for one it kept cut short. */
const firstLine = (summary: string, count?: number) => { const lines = summary.split("\n"); return lines.length < 2 && !count ? summary : `${lines[0]} … (${count ?? lines.length} lines)`; };
/** The day of a time, on this computer: today, yesterday, or month and day. */
function dayOf(iso: string, now: number): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const today = new Date(now);
  const yesterday = new Date(now - 24 * 60 * 60 * 1000);
  return at.toDateString() === today.toDateString() ? "today" : at.toDateString() === yesterday.toDateString() ? "yesterday" : `${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** What a remembered answer would cover, in the words of the option. */
export function subject(suggestion: Suggestion | undefined): string {
  if (!suggestion) return "this";
  if (suggestion.kind === "command") return `\`${short(suggestion.prefix.join(" "))}\``;
  if (suggestion.kind === "command-exact") return "this exact command";
  if (suggestion.kind === "directory") return `${suggestion.access === "read-and-change" ? "reading and changing files in" : "reading"} ${shortPath(suggestion.path)}`;
  if (suggestion.kind === "scripts") return `the scripts in ${shortPath(suggestion.path)}`;
  return `the tool ${suggestion.tool}`;
}

const isCommand = (suggestion: Suggestion) => suggestion.kind === "command" || suggestion.kind === "command-exact";

/** What a rule would cover, with nothing cut short. */
const inFull = (suggestion: Suggestion): string => (suggestion.kind === "command" ? `\`${suggestion.prefix.join(" ")}\`` : suggestion.kind === "command-exact" ? "this exact command"
  : suggestion.kind === "directory" ? `${suggestion.access === "read-and-change" ? "reading and changing files in" : "reading"} ${suggestion.path}`
  : suggestion.kind === "scripts" ? `the scripts in ${suggestion.path}` : `the tool ${suggestion.tool}`);

/** One line per rule an answer would store, each in full: the options themselves are fixed words. */
export function remembered(suggestion: Suggestion | undefined, more: readonly Suggestion[] = [], files: readonly string[] = []): string[] {
  if (files.length) return files.map((file) => `changes to ${file}, for this session only`);
  if (!suggestion) return [];
  return [suggestion, ...more].map((item) => (item.kind === "command" ? `the command ${inFull(item)}${namesScript(item.prefix) ? ", with any arguments" : ""}` : inFull(item)));
}

/** An answer's words. Fixed: what it covers is said above the options, whatever its length. `offers`: what the question offers to remember; `files`: the protected files it is about. */
export function labelFor(item: Item, { category, offers, files }: { category: Category; offers: readonly Offered[]; files: readonly string[] }): string {
  switch (item.choice) {
    case "once": return "Allow once";
    case "deny": return "Deny";
    case "session": return category !== "config" ? "Allow for this session" : files.length > 1 ? "Allow changes to these files for this session" : "Allow changes to this file for this session";
    // Commands are remembered for the project, everything else for good.
    case "always": return offers.every(isCommand) ? "Always allow in this project" : offers.some(isCommand) ? "Always allow (commands: this project only)" : "Always allow";
    case "scripts": return `Always allow scripts from ${item.save.length > 1 ? "these folders" : "this folder"} in this project`;
    case "look": return "Allow once, and let a model read its code to suggest a rule";
    case "assignable": return `Allow, and let commands start with ${list(item.names)}`;
    case "sandbox": return "Allow, and turn on the sandbox for this session";
    case "folders": return "Allow commands that name only the folders that you let Pi use, for this session";
  }
}

export function title(category: Category, { facts: { tool }, says }: { readonly facts: Pick<Facts, "tool">; readonly says?: readonly Said[] }): string {
  if (category === "dangerous") return "Pi wants to run a dangerous command";
  if (category === "command") return "Pi wants to run a command";
  if (category === "config") return says?.some((each) => each.reason === "protected-config" && each.uses.includes("write")) ? "Pi wants to change a file that controls what runs later" : "Pi wants to use a file that controls what runs later";
  if (category === "path") return tool === "bash" ? "Pi wants to run a command outside the folders that you let Pi use" : tool === "read" ? "Pi wants to read a file outside the folders that you let Pi use" : tool === "write" || tool === "edit" ? "Pi wants to change a file outside the folders that you let Pi use" : `Pi wants to use the tool ${tool} outside the folders that you let Pi use`;
  return `Pi wants to use the tool ${tool}`;
}

export const LEVELS: readonly Level[] = LEVEL_CHOICES.map((choice) => choice.level);
export const HELP = [
  "Permissions",
  "",
  "When Pi needs your permission, it asks you. Your answer can be remembered for this session, for this project, or always.",
  "",
  "/permissions: what is set now",
  "/permissions help: this text",
  "/permissions level <pass|relaxed|balanced|strict> [--session] [--yes]: set the permission mode. pass is You Shall Pass, which runs everything without asking (after you confirm once)",
  "/permissions pass-sandbox [on|off] [--session]: run commands in the sandbox in You Shall Pass, or not. Without on or off, it switches between on and off",
  "/permissions trust [path] [--read-only]: let Pi work in a folder without asking you",
  "/permissions untrust [path]: remove a folder that you added with trust",
  "/permissions forget: remove what you allowed for this session only",
  "/permissions tools: rules for tools that extensions add",
  "/permissions log: what was allowed or blocked recently, and why",
  "/permissions delegate [off]: let a model that you choose answer for you, or turn that off",
  "/permissions diagnostics [on|off|status|export|clear]: save details of permission decisions on this computer, export them, or delete them",
  "/permissions export [file]: save your rules to a file",
  "/permissions import <file> [--yes]: load the rules from such a file",
  "",
  "--session (level, pass-sandbox): The change holds only for this session and is not saved. Without it, the change is saved for every session.",
  "--read-only (trust): Pi can read the folder, but cannot change anything in it.",
  "--yes (level pass, import): The change is made without confirming. Where this session cannot show a question, such as in print or JSON mode, nothing changes without it.",
  "",
  "Files with passwords or keys, such as .env and ~/.ssh, stay blocked unless you allow one.",
  "Pi asks before a dangerous command, unless one of your rules denies it.",
  "In You Shall Pass, Pi opens those files and runs those commands without asking. Only your deny rules still block them.",
].join("\n");

/** The text status: what a person needs to see, without hashes or internal names. */
/** What questions allowed for this session in place of a rule: the commands that name only the folders, a sandbox turned on. */
export function statusText(snapshot: Snapshot, written: AuditLogSummary, forSession: { folders?: boolean; sandbox?: boolean } = {}): string {
  const { rules, session } = snapshot;
  const said = (level: Level) => levelShort(level);
  const level = snapshot.sessionLevel ? `${said(snapshot.sessionLevel)} for this session (saved: ${said(snapshot.savedLevel)})` : said(rules.level);
  const lines = [`Permission mode: ${level}`];
  if (snapshot.paused) lines.push(text.settings.paused(snapshot.paused));
  const folders = rules.directories.map((item) => `  ${item.path}  ${ACCESS[item.access]}`);
  // What is open of Pi's own is one line, not one for each of its folders.
  if (rules.pi?.reads.length) folders.push(`  Pi's own files and earlier sessions in this folder  ${ACCESS["read-only"]}`);
  lines.push("Folders:", ...(folders.length ? folders : ["  none"]));
  lines.push(`Rules: ${rules.commands.length} for commands, ${rules.tools.length} for tools`);
  const granted = [
    ...session.directories.map((item) => `  folder ${item.path} (${ACCESS[item.access]})`),
    ...session.commands.map((item) => `  command ${item.exact !== undefined ? `exactly \`${item.exact}\`` : `\`${(item.prefix ?? []).join(" ")}\``}`),
    ...session.tools.map((item) => `  tool ${item.tool}`),
    ...(session.files ?? []).map((file) => `  file ${file}`),
    ...(forSession.folders ? ["  commands that name only the folders that you let Pi use"] : []),
    ...(forSession.sandbox ? ["  the sandbox, turned on"] : []),
  ];
  lines.push("Allowed for this session only:", ...(granted.length ? granted : ["  nothing"]));
  if (written.lost) lines.push(text.page.logLost(written.lost));
  if (snapshot.saveError) lines.push(text.page.saveError(snapshot.saveError));
  if (snapshot.readError) lines.push(text.page.readError);
  return lines.join("\n");
}

/**
 * Why a save was not done, one sentence for each of the closed set of reasons: no raw error reaches the screen
 *.
 */
const SAVE_FAILED: Record<NotSaved, string> = {
  busy: "Another Pi window was saving at the same time.",
  unwritable: "The file that stores this choice has a problem, so it was not changed.",
  "not-json": "The file that stores this choice is not valid JSON, so it was not changed.",
  denied: "Permission to write the permission settings was denied. Make sure that the permission settings folder is writable, then try again.",
  paused: "Your saved permission settings cannot be read. To fix this, open /permissions.",
  newer: "Your permission settings are in a newer format that this version cannot read.",
  other: "The permission settings could not be written. Make sure that the permission settings folder is writable, then try again.",
};
/** Why the saved settings cannot be used, as the end of a sentence. */
const pausedWhy = (why: Paused, owner: "your" | "the user's"): string => ({
  unreadable: `${owner} saved permission settings cannot be read.`,
  lost: `${owner} saved permission settings are missing.`,
  newer: `${owner} permission settings are in a newer format that this version cannot read.`,
})[why];
/** What the user does about it. */
const PAUSED_FIX: Record<Paused, string> = {
  unreadable: "To fix this, open /permissions.",
  lost: "To fix this, open /permissions.",
  newer: "Start Pi with the version that saved them.",
};
/** Said on every page when what was chosen changed in another Pi window before it was done. */
const CHANGED = shared.page.changed;

export const text = {
  entry: {
    /** Over a note in the chat. */
    noteTitle: "Your note for Pi",
    commandDescription: "Permission status and settings",
    saveFailed: "That choice was not saved. It applies only to this session. In a new session, Pi asks again.",
    /**
     * A change written to some of its files and not others, which could not be put back: what holds is what the
     * files say now, and the page shows it.
     */
    cannotJudge: "This call was blocked because an error occurred while checking permissions.",
    /** A call refused while the saved settings cannot be used: for the model and the user alike. */
    paused: (why: Paused) => `This call was blocked because ${pausedWhy(why, "the user's")} ${why === "newer" ? "Ask the user to start Pi with the version that saved them." : "Ask the user to open /permissions."}`,
  },
  /** The saved settings and their copy. */
  settings: {
    /** Said once when the copy held anything else and was made again from the saved settings. */
    restored: (copy: string, aside: string) => `The file ${copy} did not match your saved permission settings, so it was restored. The changed file was kept as ${aside}. To change settings, use /permissions.`,
    copyNotUpdated: (copy: string) => `Your choice was saved. However, the file ${copy} could not be updated, so it still shows the previous settings.`,
    /** Said once when found, and at the top of the page while it lasts. */
    paused: (why: Paused) => `${capitalize(pausedWhy(why, "your"))} Every tool call is blocked until this is fixed. ${PAUSED_FIX[why]}`,
    pageTitle: "Your permission settings cannot be used",
    startAgainSure: "Start again with the default settings? Your rules, Approve for me and the sandbox settings return to the defaults.",
    restore: "Restore the last saved settings",
    restoreHelp: "Use the copy that was saved with your last change.",
    startAgain: "Start again with the default settings",
    startAgainHelp: "Your rules, Approve for me and the sandbox settings return to the defaults. The old file stays on this computer.",
    notRecovered: "That did not work. Your permission settings were not changed.",
    recovered: "Your permission settings can be used again.",
  },
  /** The one quiet status line; each part is shown only while it applies. */
  status: {
    prefix: "permissions",
    paused: "tool calls blocked (settings cannot be read)",
    pass: "you shall pass (nothing is asked)",
    level: (level: Level) => `${levelShort(level).toLowerCase()} mode`,
    sessionLevel: (level: Level) => `this session: ${levelShort(level).toLowerCase()} mode`,
    saveError: "a choice was not saved",
    readError: "some settings could not be read",
    logLost: "the log could not be written",
    delegate: { answering: (answered: number) => `approve for me on${answered ? ` (${answered} answered)` : ""}`, changed: "approve for me off (what it sends changed)" },
    /** More than one problem at once, in one part of the status. */
    problems: (problems: readonly string[]) => problems.join(", "),
    looking: (tools: readonly string[]) => (!tools.length ? "" : tools.length === 1 ? `reading ${tools[0]}'s code` : `reading the code of ${list(tools)}`),
    sandbox: "sandbox on", sandboxForSession: "sandbox on for this session",
    folders: "commands that name only the folders that you let Pi use run without asking (this session)",
    sandboxOff: (why?: Told) => `sandbox not running${why ? ` (${trimDot(why)})` : ""}`,
    sandboxPaused: "sandbox paused until your next message", sandboxHeld: (rules: readonly string[]) => `sandbox paused (cannot enforce ${rules.length === 1 ? "rule" : "rules"} for ${list(rules)})`,
  },
  site: sandboxText.site,
  sandbox: sandboxText.sandbox,
  prompt: {
    schemaChanged: (before: readonly string[] | undefined, now: readonly string[] | undefined) => {
      const added = before && now ? now.filter((name) => !before.includes(name)) : [];
      const gone = before && now ? before.filter((name) => !now.includes(name)) : [];
      const detail = [added.length ? `added: ${added.join(", ")}` : "", gone.length ? `removed: ${gone.join(", ")}` : ""].filter(Boolean).join(", ");
      return `This tool's inputs changed after you allowed it${detail ? ` (${detail})` : ""}.`;
    },
    /** A question asked once more because what it was about changed while it was open. */
    askedAgain: "This call changed while the previous question was open. Your previous answer was not used.",
    fromScript: shared.prompt.fromScript, inFolder: shared.prompt.inFolder, covers: shared.prompt.covers,
    scriptHead: (file: string) => `The first lines of ${file}:`,
    choose: shared.prompt.choose, scroll: shared.prompt.scroll, sayWhy: shared.prompt.sayWhy, addNote: shared.prompt.addNote, stop: shared.prompt.stop,
    // One of the user's allow rules held for the command, and the call is still asked about: the reason line above says why.
    // Two facts, not a cause: another rule of the user's can hold for it too.
    overruled: (rule: string, confirm: boolean) => `Your ${rule} is set to allow. Pi still asks ${confirm ? "you to confirm this command" : "about this command"}.`,
    /** From the third time it is asked; counted from the log, so no day is named. */
    habit: (what: string, times: number, alwaysLabel = "Always allow") => `You chose “Allow once” for ${what} ${times} times. “${alwaysLabel}” stops this question.`,
    // In a plain dialog, where no key but Enter answers (RPC): the same two, as the last options.
    noteOption: "Allow once, and add a note…", sayWhyOption: "Deny, and tell Pi why…", stopOption: "Deny, and stop what Pi is doing",
    /** With what is being allowed, its first line; Esc goes back to the question. */
    noteTitle: (what: string, help: string = shared.prompt.noteHelp) => `Add a note for Pi. ${help}\n\n${what}`,
    /** For a call that Pi makes again once it is allowed. */
    noteFirst: "Pi reads your note, then makes this call again.",
    /** With what is being denied, its first line; Esc goes back to the question. */
    whyTitle: (what: string) => `Tell Pi why you deny this. Pi reads your answer before it continues.\n\n${what}`,
  },
  /** What each word after a command does, in the list of completions. */
  argumentHelp: {
    ...Object.fromEntries(LEVEL_CHOICES.map((choice) => [choice.level, choice.help])),
    "--session": "Only for this session. Without it, the change is saved for every session",
    "--yes": "Without confirming, for example from a script",
    on: "Run commands in the sandbox in You Shall Pass",
    off: "Run commands without the sandbox in You Shall Pass",
    delegateOff: "Turn Approve for me off",
  } as Record<string, string>,
  commands: [
    { value: "help", label: "help", description: "Help with permissions and these commands" },
    { value: "level ", label: "level", description: "Set the permission mode (pass, relaxed, balanced or strict)" },
    { value: "pass-sandbox ", label: "pass-sandbox", description: "Run commands in the sandbox in You Shall Pass, or not" },
    { value: "trust ", label: "trust", description: "Let Pi work in a folder without asking (--read-only for read only)" },
    { value: "untrust ", label: "untrust", description: "Remove a folder that you added with trust" },
    { value: "forget", label: "forget", description: "Remove what you allowed for this session only" },
    { value: "tools", label: "tools", description: "Rules for tools that extensions add" },
    { value: "log", label: "log", description: "What was allowed or blocked recently, and why" },
    { value: "delegate", label: "delegate", description: "Let a model that you choose answer permission questions for you" },
    { value: "diagnostics", label: "diagnostics", description: "Save details of permission decisions on this computer" },
    { value: "export ", label: "export", description: "Save your rules to a file" },
    { value: "import ", label: "import", description: "Load rules from a file that you exported" },
  ],
  transfer: rulesText.transfer,
  command: {
    unknown: (command: string) => `There is no command \`/permissions ${command}\`.`,
    unknownOption: (command: string, option: string) => `\`/permissions ${command}\` does not take ${option}. Nothing changed.`,
    notOneLine: "Write one `/permissions` command at a time, on one line and without hidden characters. Nothing changed.",
    /** After the saved mode changed, while this session has its own. */
    sessionLevelStays: (level: Level) => ` This session still uses ${levelShort(level)} mode. To end that, open /permissions.`,
    passNeedsYes: "You Shall Pass needs your confirmation, and this session cannot show a question. Nothing changed. To turn it on without confirming, for example from a script, run /permissions level pass --yes.",
    passCancelled: "Nothing changed.",
    chooseOne: (values: readonly string[]) => `Choose one of: ${values.join(", ")}.`,
    passSandboxSet: (on: boolean, session: boolean, saved: boolean, enabled: boolean, running: boolean) => `Sandbox in You Shall Pass${session ? " for this session" : ""}: ${on ? "on" : "off"}.${saved ? "" : " This was not saved. It applies only to this session."}${on && !enabled ? " The sandbox is off, so this applies after you turn it on in /permissions." : on && !running ? " The sandbox is not running, so commands still run outside it." : ""}`,
    levelSet: (level: Level, session: boolean, saved: boolean, sessionLevel?: Level) => `Permission mode${session ? " for this session" : ""}: ${levelShort(level)}.${saved ? "" : " This was not saved. It applies only to this session."}${!session && sessionLevel && sessionLevel !== level ? text.command.sessionLevelStays(sessionLevel) : ""}`,
    forgotten: "What you allowed for this session only was removed. Pi asks again next time.",
    untrusted: (path: string) => `Removed the permission for ${path}. Other folder settings can still let Pi work there.`,
    notListed: (path: string) => `${path} was not on the list.`,
    toolsHeading: "Tools that you set:",
    toolLine: (tool: string, decision: RuleDecision) => `  ${tool}: ${decision}`,
    none: "  none",
    logHeading: "What was allowed or blocked recently, newest first:",
    logNone: "  nothing yet",
  },
  trust: {
    notOneLine: "The folder was not added because its path has a line break or another hidden character.",
    tooBroad: (path: string) => `You cannot allow all of ${path} because it is too broad or holds passwords and keys. Choose a folder inside it.`,
    confirmTitle: "Are you sure?",
    confirmBody: (path: string, access: "read-and-change" | "read-only") => `Other programs also use ${path}, for example as a temporary folder. Let Pi ${access === "read-and-change" ? "read and change" : "read"} everything in it without asking?`,
    notAdded: (path: string, canAsk: boolean) => `${path} was not added.${canAsk ? "" : " It needs your confirmation, but this session cannot show a question."}`,
    stillRefused: (path: string, refused: string, saved: boolean, added = true) => `${added ? `Added ${path}. However, Pi still cannot work there` : `Pi cannot work in ${path}`} because ${refused === path ? `${path} is blocked` : `it is inside ${refused}, which is blocked`}. To allow access, remove ${refused} in /permissions → Folders Pi can work in.${saved ? "" : " This was not saved. It applies only to this session."}`,
    added: (path: string, access: "read-and-change" | "read-only", saved: boolean) => `Pi can now ${access === "read-and-change" ? "read and change" : "read"} files in ${path} without asking.${saved ? "" : " This was not saved. It applies only to this session."}`,
  },
  setup: {
    whereTitle: "Where can Pi read and change files without asking you?",
    thisDirectory: (path: string) => `This folder: ${path}`,
    wholeRepository: (path: string) => `The whole project: ${path}`,
    nowhere: "Nowhere yet: ask me each time",
    levelTitle: "What should Pi do when no rule covers a command or tool?\nPi asks before a dangerous command, such as deleting a whole folder, unless a rule denies it. Files with passwords or keys stay blocked unless you allow one. In You Shall Pass, Pi opens those files and runs those commands without asking.",
    /** Asked once before You Shall Pass takes effect, from the page, the guide or the command. */
    passTitle: "Run everything without asking?",
    passYes: "Yes, run everything without asking", passNo: "No, keep my current mode",
    /** `sandboxed`: commands run in the sandbox in it. */
    passBody: (sandboxed: boolean) => sandboxed
      ? "In You Shall Pass, Pi runs every command and tool without asking you. Commands run in the sandbox. Pi can still run a command outside the sandbox without asking. That command can delete files, read passwords or keys, or change files outside the folders that you let Pi use. Only your rules that deny something still block it. Use this mode only on a computer with nothing important on it."
      : "In You Shall Pass, Pi runs every command and tool without asking you. This includes commands that delete files, read passwords or keys, or change files outside the folders that you let Pi use. Only your rules that deny something still block it. Commands do not run in the sandbox. Use this mode only on a computer with nothing important on it.",
    /** Under the editor until the guide has run. */
    pending: "When you send your first message, Pi asks which folder it can work in.",
    /** After the first run's one question: where the rest is. */
    firstDone: "Pi asks before it runs a command that no rule allows. To change this, or to let Pi use more folders, open /permissions.",
  },
  /** Pi's own yes-or-no question, drawn in the extension's one view (`screen.ts`): its answers, as Pi words them. */
  screen: shared.screen,
  page: {
    title: "Permissions",
    back: shared.page.back, again: shared.page.again, changed: CHANGED, changedRows: shared.page.changedRows,
    keys: shared.page.keys,
    /**
     * Doing the same to several at once. The actions are shown before anything is ticked, with how
     * many are, so the page does not move when the first is ticked; choosing one is "Change" and then the choices on a
     * page of their own, not one row per choice.
     */
    batch: {
      ...shared.page.batch,
      remove: (count: number) => `Remove selected (${count})`,
      change: (count: number) => `Change selected (${count})…`,
      changeTitle: (names: readonly string[]) => (names.length === 1
        ? `Change 1 selected item to:\n\n${names[0]}`
        : `Change ${names.length} selected items to:\n\n${[...names].sort().join(", ")}`),
      /** Said in place of the keys when one of these is chosen and none of the ticked ones can be changed here. */
      allFixed: "You cannot change the selected items. They are built in.",
      fixed: (count: number) => (count === 1 ? "1 item did not change. It is built in." : `${count} items did not change. They are built in.`),
    },
    close: shared.page.close,
    remove: "Remove",
    yes: "Yes", no: "No",
    where: { "built-in": "built in", global: "all projects", project: "this project", session: "this session" } satisfies Record<RuleEntry["scope"], string>,
    access: ACCESS,
    decision: DECIDED satisfies Record<RuleDecision, string>,
    decisionChoices: { allow: "Allow", ask: "Ask", deny: "Deny" } satisfies Record<RuleDecision, string>,
    toolDefault: "not set",
    levelShort,
    /** A mode in its list: the one in use, and the one recommended, are said. */
    levelChoice: (choice: { short: string; recommended?: true }, current: boolean) => `${choice.short}${current ? "  ✓ current" : ""}${choice.recommended ? "  recommended" : ""}`,
    describeCommand,
    /** The groups of the main page. */
    groups: { decides: "How Pi decides", uses: "What Pi can use", happened: "What happened" },
    fixedBuiltIn: "This item is built in. You cannot remove it.",
    sessionLevelNote: (level: Level) => `For this session only: ${levelShort(level)} mode`,
    readError: "The rules saved for projects and sessions could not be read. For now, the previous rules apply.",
    saveError: (error: NotSaved) => `A choice was not saved. It applies only to this session. ${SAVE_FAILED[error]}`,
    settingNotSaved: "That setting was not saved. It applies only to this session. New sessions use the existing setting.",
    toolChangedValue: "not set · asks again because the tool changed",
    /** An answer saved over a rule that was saved while its question was open. */
    answerReplaced: "Your answer was saved. It replaced a setting that changed while the question was open.",
    toolChanged: (tool: string) => `The tool ${tool} changed after Pi asked you about it. Nothing was saved, and Pi asks you again about the changed tool.`,
    logLost: (count: number) => `${count} log ${count === 1 ? "entry" : "entries"} could not be written. This does not change what is allowed or blocked.`,
    rows: {
      level: "Permission mode",
      levelHelp: "How strictly Pi treats commands and tools that no rule allows.",
      directories: "Folders Pi can work in",
      directoriesHelp: "Pi can read or change files here without asking, unless other rules say no.",
      commands: "Rules for commands",
      commandsHelp: "Rules that allow, ask about or deny commands.",
      tools: "Tools from extensions",
      /** All the tools the page lists, then how many are set, set for this session only, and not set (Pi asks). */
      toolsValue: (all: number, saved: number, session: number, notSet: number, suggested = 0) => (all === 0 ? "0 tools" : `${all} ${all === 1 ? "tool" : "tools"} · ${saved} set${session ? ` · ${session} for this session` : ""}${notSet ? ` · ${notSet} not set` : ""}${suggested ? ` · ${suggested} suggested by a model` : ""}`),
      toolsHelp: "Tools that other extensions add. For each one, choose allow, ask or deny.",
      protected: "Passwords and keys",
      // The same rules the page lists, each once: those the user added, and those built in.
      protectedValue: (added: number, builtIn: number) => `${added} added by you · ${builtIn} built in`,
      protectedHelp: "Files such as .env and SSH keys. Blocked by default unless you allow one.",
      session: "Allowed for this session only",
      sessionHelp: "What you allowed for this session only. A new session starts without these.",
      log: "Recent decisions",
      logValue: (count: number) => `${count} in the last 7 days`,
      logHelp: "What was allowed or blocked, and why. Choose one to inspect or allow it.",
      delegate: "Approve for me",
      delegateValues: { off: "off", on: "on" },
      /** Off because what it sends changed since the user agreed: as the page and the status line say it. */
      delegateChanged: "off (what it sends changed)",
      delegateHelp: "A model that you choose answers routine permission questions for you.",
      sandbox: "Sandbox",
      sandboxValues: ["off", "on"],
      sandboxPassing: "on, but not used in You Shall Pass",
      sandboxUnavailable: "macOS only",
      sandboxHelp: "macOS only. Limits what commands can change and reach, so Pi asks less.",
      sandboxChanged: (on: boolean, saved: boolean, failure?: Told) => (!saved ? "The sandbox setting was not saved." : !on ? "Sandbox off." : failure ? `Sandbox on, but it is not running (${trimDot(failure)}).` : "Sandbox on."),
    },
    directories: {
      title: "Folders Pi can work in without asking",
      // What Pi may do first, in a column of its own, so that a long path cut at the screen's edge never hides it.
      // A long path keeps its end, which tells folders apart, and where the setting holds stays in view.
      line: (path: string, access: "read-and-change" | "read-only" | "blocked", where: string) => `${ACCESS[access].padEnd(15)}  ${shortPath(path, 40)}  (${where})`,
      /** A folder's own page: the whole path, then what Pi may do there and where that holds. */
      about: (path: string, access: "read-and-change" | "read-only" | "blocked", where: string) => `${path}\n${ACCESS[access].charAt(0).toUpperCase()}${ACCESS[access].slice(1)} · ${where}`,
      makeReadOnly: "Let Pi only read here",
      allowChanges: "Let Pi also change files here",
      add: "Add a folder…",
      which: "Which folder?",
      whatMay: (path: string) => `What can Pi do in ${path}?`,
      readAndChange: "Read and change files",
      onlyRead: "Only read files",
    },
    protected: {
      title: "Passwords and keys",
      // What it does first, in a column of its own.
      never: (pattern: string, where: string) => `${"Never open".padEnd(15)}  ${plainPattern(pattern)}  (${where})`,
      except: (pattern: string, where: string) => `${"Open anyway".padEnd(15)}  ${plainPattern(pattern)}  (${where})`,
      noneYet: "None added yet",
      /** The built-in rules, on a page of their own: they cannot be removed, so they are not in the list to tick. */
      builtIn: (count: number) => `See the ${count} built-in rules…`,
      builtInPage: (lines: readonly string[]) => ["These built-in rules apply by default. To let Pi open a matching file anyway, add an exception under “Let Pi open some of these anyway”.", "", ...lines].join("\n"),
      builtInLine: (open: boolean, pattern: string) => `${(open ? "Open anyway" : "Never open").padEnd(15)}  ${plainPattern(pattern)}`,
      folderAndAll: (folder: string) => `${folder} and everything in it`,
      add: "Add files Pi must never open…",
      addInput: "A file name, or a pattern such as **/*.pem (every .pem file) or ~/secrets/** (everything in ~/secrets)",
      addException: "Let Pi open some of these anyway…",
      exceptionInput: "A file that Pi can open anyway, for example **/.env.test (every .env.test file)",
      exceptionConfirmTitle: "Let Pi open these files?",
      exceptionConfirmBody: (pattern: string) => `Pi can then open files that match ${pattern}.`,
      /** An exception with an end date: where it applies, and until when, or that it ended. */
      whereUntil: (where: string, until: number, now: number) => `${where}, ${until > now ? `until ${day(until)}` : `ended ${day(until)}`}`,
      endsLine: (until: number, now: number) => (until > now ? `Pi can open these files until the end of ${day(until)}.` : `This ended on ${day(until)}. Pi does not open these files.`),
      day,
      setEnd: "Set an end date…",
      changeEnd: "Change the end date…",
      removeEnd: "Remove the end date",
      endInput: "The last day that Pi can open these files (YYYY-MM-DD)",
      endInvalid: (typed: string) => `${typed} is not a valid date. Type the date as YYYY-MM-DD, for example 2026-12-31.`,
      endPast: (typed: string) => `${typed} is in the past. Type a later date.`,
    },
    commands: {
      title: "Rules for commands",
      line: (rule: { prefix?: readonly string[]; exact?: string }, decision: string, where: string) => `${describeCommand(rule)}   ${decision}   (${where})`,
      add: "Add a rule…",
      addInput: "How the command starts, for example: npm run",
      startingWith: (typed: string) => `Commands starting with "${typed}"`,
      notOneCommand: (typed: string) => `${typed} cannot be used as a rule. Type how one command starts, without variables, redirections or signs that join commands, such as && and |.`,
      // Where Allow is not among the choices.
      cannotAllow: "You can choose Ask or Deny, but not Allow. An allow rule has no effect on these commands because they are dangerous, or too complex to tell what they do.",
      // On the page of a rule for a push that names its branch, or one typed so.
      allowsOnePush: "Allow covers only this command, with nothing after it. Ask and Deny cover every command that starts with it.",
      noEffect: (decision: string) => `${decision} (no effect)`,
      // An allow rule that, in the log, held only for commands that Pi still asked about.
      stillAsked: (decision: string) => `${decision} (asked every time it matched)`,
      inLog: (allowed: number, asked: number) => `In the log, ${allowed ? `this rule let ${counted(allowed, "command")} run without asking` : "this rule did not let any command run without asking"}. Pi still asked about ${counted(asked, allowed ? "other command" : "command")} that it matched.`,
      lastAsked: (summary: string) => `Last command asked about: ${summary}`,
      notAllowed: (count: number) => (count === 1 ? "1 rule did not change because an allow rule has no effect on its commands." : `${count} rules did not change because an allow rule has no effect on their commands.`),
      inProject: "Change where it applies (now: this project)",
      everywhere: "Change where it applies (now: all projects)",
      // Names a command can set in front of it (`CI=1 npm test`) without a question for them.
      variables: (count: number) => `Environment variables a command can start with (${count})`,
      variablesTitle: "Environment variables a command can start with\n\nA command can start with environment variables, such as “CI=1 npm test”. These variables do not trigger a permission question on their own. Other variable names still trigger a question.",
      addVariable: "Add a variable…", variableInput: "Environment variable name, for example: CI", variableInvalid: (name: string) => `${name} is not a valid variable name. Use letters, digits and _, and do not start with a digit.`, variableNever: (name: string) => `${name} can change how programs run, so you cannot add it here. When Pi asks about a command that sets ${name}, you can allow that exact command once.`,
    },
    tools: {
      title: "Tools from extensions",
      note: "“Folders Pi can work in” and “Rules for commands” control Pi's own tools.",
      nothing: "No other extension added a tool to Pi in this session.",
      line: (name: string, value: string) => `${name}   ${value}`,
      sessionOnly: (value: string) => `${value} · this session only`,
      /** A tool's page: its name, with what a model suggests for it, the first sentence of what it says it does, and what applies now. */
      about: (name: string, description: string | undefined, now: string, suggested = "", failed?: string) => {
        const said = description?.trim().split(/(?<=[.!?])\s/)[0]?.slice(0, 160);
        return [`${name}${suggested}`, ...(said ? [said] : []), "", `Now: ${now}`, ...(failed ? [failed] : [])].join("\n");
      },
      /** A choice on a tool's page, worded as elsewhere: capitalised. */
      choice: (value: string) => `${value.charAt(0).toUpperCase()}${value.slice(1)}`,
    },
    session: {
      title: "What you allowed for this session only",
      level: (level: Level) => `Permission mode: ${levelShort(level)}`,
      useSaved: "Return to your saved permission mode?",
      forgetAll: "Remove all of these",
      nothing: "Nothing yet",
      folders: "Commands that name only the folders that you let Pi use",
      sandbox: "The sandbox, turned on",
      directory: (path: string, access: "read-and-change" | "read-only" | "blocked") => `folder ${path} (${ACCESS[access]})`,
      command: (rule: { prefix?: readonly string[]; exact?: string }) => `command ${describeCommand(rule)}`,
      tool: (tool: string) => `tool ${tool}`,
      file: (path: string) => `file ${path}`,
    },
    log: {
      title: "Recent decisions, newest first",
      nothing: "Nothing has been decided yet",
      /**
       * A decision on one line: its day, the time, what happened, who decided, and the call. The day
       * only on the first of each day; a command of several lines says how many.
       */
      line: (entry: Decided & { reason?: string; lines?: number }, now = Date.now(), sameDay = false) => `${(sameDay ? "" : dayOf(entry.time, now)).padEnd(9)}  ${clock(entry.time)}  ${entry.outcome === "allow" ? "allowed" : "blocked"}  ${(entry.reason === "secret-path" ? "protected" : entry.reason?.startsWith("tool-set:") ? "tool set" : WHO[entry.by] ?? entry.by).padEnd(9)}  ${firstLine(entry.summary, entry.lines)}`,
      /** Whether two decisions are of the same day, as the list shows it. */
      sameDay: (left: string, right: string, now = Date.now()) => dayOf(left, now) === dayOf(right, now),
      /** A blocked one stands out in a list of them. */
      style: (line: string, paint: (color: string, text: string) => string) => line.replace("  blocked  ", `  ${paint("error", "blocked")}  `),
      /** The first line of a decision's page: when, what happened, and how it was decided, in words. */
      headline: (entry: Decided & { answer?: string; reason?: string }, now = Date.now()) => {
        const day = dayOf(entry.time, now);
        const when = [capitalize(day), clock(entry.time)].filter(Boolean).join(" ");
        const how = entry.by === "user" ? ANSWERED[entry.answer ?? ""] ?? "you answered"
          : entry.reason === "secret-path" ? SECRET
            : entry.reason?.startsWith("tool-set:") ? "the tool set blocked it"
              : DECIDED_BY[entry.by] ?? "decided without asking";
        return `${when} · ${entry.outcome === "allow" ? "allowed" : "blocked"} · ${how}`;
      },
      /** Why a logged call was allowed or blocked, covering standard Reason codes, sandbox site checks, and tool-set blocks. */
      why: (reason?: string): string => {
        // An entry may have no reason: its page shows what it has.
        if (!reason) return "";
        if (Object.hasOwn(WHY, reason)) return WHY[reason as Reason];
        if (reason === "sandbox-site") return "A command in the sandbox tried to reach a site that is not on the sandbox's list.";
        if (reason.startsWith("tool-set:")) {
          const toolSet = reason.slice("tool-set:".length);
          return toolSet ? `The tool set "${toolSet}" does not allow this call.` : "The tool set in use does not allow this call.";
        }
        return reason;
      },
      /** How the call ran, on one line of a decision's page: only what is known. */
      ran: (result: { ms: number; error: boolean; command?: CommandRun }, home: string | undefined) => (result.command ? commandRan(result.command, result.ms, home) : `Ran for ${lasted(result.ms)}${result.error ? " and ended with an error" : ""}.`),
      alwaysAllow: (suggestion: Suggestion) => `Always allow ${subject(suggestion)}${isCommand(suggestion) ? " in this project" : ""}`,
      /** What the question offered for a line of several commands, all at once, as the question did. */
      alwaysAllowAll: (all: readonly Suggestion[]) => (all.every(isCommand) ? "Always allow all of this in this project" : all.some(isCommand) ? "Always allow all of this (commands: this project only)" : "Always allow all of this"),
      allSaved: "Saved. All of this is allowed without asking.",
      /** A protected file that was blocked: the way to let Pi open it, through the same question as on its page. */
      openAnyway: (path: string) => `Let Pi open ${path} anyway…`,
      openInProject: (path: string) => `Let Pi open ${path} in this project anyway…`,
      remembered: (suggestion: Suggestion, inProject: boolean) => `Saved. ${capitalize(subject(suggestion))} ${suggestion.kind === "scripts" ? "are" : "is"} allowed without asking${inProject ? " in this project" : ""}.`,
    },
  },
  delegate: delegateText.delegate,
  investigation: delegateText.investigation,
  diagnostics: diagnosticsText,
};
