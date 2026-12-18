/**
 * The one place the shell parser (`unbash`) is used. It turns a command line into the simple commands
 * the decision core reads, joined by `;`, `&&`, `||`, `|`, `&` and new lines, with quotes, redirections and
 * heredocs. Only the static forms of scope table section 1 are read; any other node (an expansion, a
 * substitution, a subshell or group, a loop, a function, a here-string), or a parse error at any depth, makes
 * the line `complex`, which the caller never lets through without an exact rule.
 */
import { forEachChild, parse as unbash } from "unbash";
import type { Assignment, Command, CommandNode, PipelineNode, Redirection, Script, Statement, TestExpression, Word, WordPart } from "unbash";
import { table } from "./table.ts";

export interface Redirect {
  target: string;
  write: boolean;
  /** Set when the target contains an unquoted wildcard. */
  glob?: true;
  /** Set when the target is a word the reader does not follow. */
  unfollowed?: true;
}

import { homeReading, MARK_OF, MARKS, TILDE, unmark, type WordKind } from "./marks.ts";
export { homeReading, unmark, type WordKind };

export const markWords = (command: SimpleCommand): string[] => command.words.map((word, index) => {
  const kind = command.kinds[index] ?? "plain";
  if (command.tildes?.has(word)) return word + TILDE;
  return kind === "plain" && !MARKS[word.at(-1) ?? ""] ? word : word + MARK_OF[kind];
});

export interface SimpleCommand {
  words: string[];
  /** The kind of each word, by position. */
  kinds: WordKind[];
  /**
   * The command's plain words whose leading `~` was quoted or escaped (`"~/x"`, `'~/x'`, `\~/x`), which the shell does
   * not expand: the program gets the text `~/x`. By text, so that a command cut from this one keeps it; a text that
   * another word of the command has too, written otherwise, is not among them.
   */
  tildes?: ReadonlySet<string>;
  /** Names of the `NAME=value` words in front of the command; the whole command when it is only assignments. */
  assignments: string[];
  /** The literal value of each assignment, by position (the scope table's whitelist looks at some values). */
  values: string[];
  redirects: Redirect[];
  /** True when this command reads the previous command's output through a pipe. */
  piped: boolean;
  /** The operator that follows this command: `;`, `&&`, `||`, `|` or `&`. */
  next?: string;
  /** True when a heredoc is this command's input. */
  heredoc?: boolean;
  /**
   * Set for a command read inside a region that is not followed (a substitution, a group, a function body,
   * a loop): which region. Its `cd` moves no directory outside the region.
   */
  scope?: number;
  text: string;
}

export interface ParsedShell {
  commands: SimpleCommand[];
  /**
   * Set when a part of the line is not understood, other than a word with quoted wildcards (which evaluates nothing):
   * a relative or ~ path then never refuses, as in Claude Code, which asks where it cannot parse.
   */
  unsettled?: true;
  /** Why the text is not fully understood, if it is not. */
  complex?: string;
}

import { UNREADABLE } from "./script-names.ts";
export { UNREADABLE };

/** The unary file tests that only look at a name (Q10): with an optional `!` and one literal operand. */
const FILE_TESTS = new Set(["-e", "-f", "-d", "-r", "-w", "-x", "-s", "-L", "-h"]);
/** `$?`, `$!`, `$$` and `$#` stand for a number, never for a path or a command. */
const NUMBER = /^\$[?!$#]$/;

/**
 * What a reading found. `complex` is the first reason the line is not fully understood. Reading goes on
 * after it, as the old reader did: the words and commands still seen (also inside a substitution or a
 * group) are kept, so that a literal secret anywhere on the line is still refused.
 */
interface Reading { complex?: string; out: SimpleCommand[]; scope?: number; regions: number; unsettled?: true }
/** Reads what is inside a region that is not followed, as a region of its own. */
const inRegion = (reading: Reading, read: () => void) => {
  const outer = reading.scope;
  reading.scope = ++reading.regions;
  try { read(); } finally { reading.scope = outer; }
};
const QUOTED_WILDCARDS = "a wildcard next to quoted wildcard characters";
const unread = (reading: Reading, reason: string) => {
  reading.complex ??= reason;
  if (reason !== QUOTED_WILDCARDS) reading.unsettled = true;
};

const WORD_REASONS: Record<string, string> = table({
  ParameterExpansion: "a variable", CommandExpansion: "a command substitution", ArithmeticExpansion: "arithmetic expansion",
  ProcessSubstitution: "process substitution", BraceExpansion: "brace expansion", ExtendedGlob: "an extended glob",
  AnsiCQuoted: "a quoting form that is not followed", LocaleString: "a quoting form that is not followed",
});

/**
 * A word as the shell passes it on, and its kind. A word with anything but the static forms is `unfollowed`. Only a
 * plain word tells whether its leading `~` was quoted or escaped (`tilde`).
 */
function readWord(word: Word, reading: Reading): { value: string; kind: WordKind; tilde?: boolean } {
  if (!word.parts) return { value: word.value, kind: "plain", tilde: word.text.startsWith("\\~") };
  let value = "";
  let glob = false;
  let followed = true;
  // A wildcard character that was quoted or escaped. Next to a live wildcard in the same word the
  // pattern can no longer be written down as one plain string, so such a word is not followed.
  let quotedWildcard = false;
  const quoted = (text: string) => { if (/[*?[\]]/.test(text)) quotedWildcard = true; };
  const part = (item: WordPart, inQuotes: boolean): void => {
    switch (item.type) {
      case "Literal": value += item.value; if (inQuotes || item.text !== item.value) quoted(item.value); return;
      case "SingleQuoted": value += item.value; quoted(item.value); return;
      case "DoubleQuoted": for (const child of item.parts) part(child, true); return;
      case "Glob": glob = true; value += item.text; return;
      case "SimpleExpansion":
        if (NUMBER.test(item.text)) { value += item.text; return; }
        followed = false; unread(reading, "a variable"); value += item.text; return;
      default: {
        followed = false;
        unread(reading, WORD_REASONS[item.type] ?? "a word that is not followed");
        value += item.text;
        // What a substitution runs is read too: its literal paths still count.
        const script = (item as { script?: Script }).script;
        if (script) inRegion(reading, () => { for (const statement of script.commands) readStatement(statement, reading); });
      }
    }
  };
  for (const item of word.parts) part(item, false);
  if (glob && quotedWildcard) { unread(reading, QUOTED_WILDCARDS); return { value, kind: "unfollowed" }; }
  if (!followed) return { value, kind: "unfollowed" };
  if (glob) return { value, kind: "glob" };
  const first = word.parts[0]!;
  const quotedTilde = first.type === "SingleQuoted" || first.type === "DoubleQuoted" ? value.startsWith("~") : first.text.startsWith("\\~");
  return { value, kind: "plain", tilde: quotedTilde };
}

const errorsAnywhere = (script: Script & { errors?: readonly unknown[] }): boolean => {
  let found = Boolean(script.errors?.length);
  const visit = (node: unknown): void => {
    if (found || !node || typeof node !== "object") return;
    const errors = (node as { errors?: readonly unknown[] }).errors;
    if ((node as { type?: string }).type === "Script" && errors?.length) { found = true; return; }
    forEachChild(node as never, visit as never);
  };
  forEachChild(script as never, visit as never);
  return found;
};

/** Reads a command line. `parser` is for tests, which hand in one that throws (rdy-01). */
export function parseShell(text: string, parser: (text: string) => Script & { errors?: readonly unknown[] } = unbash): ParsedShell {
  const reading: Reading = { out: [], regions: 0 };
  let script: Script & { errors?: readonly unknown[] };
  try { script = parser(text); } catch { return { commands: [], complex: UNREADABLE, unsettled: true }; }
  try {
    if (errorsAnywhere(script)) unread(reading, UNREADABLE);
    for (const statement of script.commands) readStatement(statement, reading);
  } catch {
    unread(reading, UNREADABLE);
  }
  return { commands: reading.out, ...(reading.complex ? { complex: reading.complex } : {}), ...(reading.unsettled ? { unsettled: true as const } : {}) };
}

function readStatement(statement: Statement, reading: Reading): void {
  const node = statement.command;
  if (node.type === "AndOr") node.commands.forEach((item, index) => readPipeline(item, reading, node.operators[index]));
  else readPipeline(node, reading, undefined);
  const last = reading.out.at(-1);
  if (last && last.next === undefined) last.next = statement.background ? "&" : ";";
}

function readPipeline(node: PipelineNode, reading: Reading, after: string | undefined): void {
  const { out } = reading;
  if (node.type !== "Pipeline") { readCommandNode(node, reading, false, []); if (after && out.length) out.at(-1)!.next = after; return; }
  // `time` is a prefix of the pipeline in the parser; it is read as the wrapper it is (section 3).
  const lead: string[] = [];
  for (const prefix of node.prefixes) {
    if (prefix.type === "Negation") unread(reading, "a negated command");
    else if (prefix.endOfOptions) unread(reading, "time with options that are not followed");
    else lead.push("time", ...(prefix.posix ? ["-p"] : []));
  }
  // `time` alone is a command too (it times nothing): dropped, a line with it would seem to hold one command less.
  if (!node.commands.length && lead.length) out.push({ words: lead, kinds: lead.map(() => "plain"), assignments: [], values: [], redirects: [], piped: false, text: lead.join(" "), ...(reading.scope ? { scope: reading.scope } : {}) });
  node.commands.forEach((item, index) => {
    readCommandNode(item, reading, index > 0, index === 0 ? lead : []);
    if (index < node.commands.length - 1 && out.length) out.at(-1)!.next = "|";
  });
  if (after && out.length) out.at(-1)!.next = after;
}

const NODE_REASONS: Record<string, string> = table({
  Subshell: "subshell or grouping", BraceGroup: "subshell or grouping", If: "a condition", For: "a loop", ArithmeticFor: "a loop",
  While: "a loop", Select: "a loop", Case: "a case statement", Function: "a function", Coproc: "a coprocess",
  ArithmeticCommand: "arithmetic", Redirected: "a redirected group", TestCommand: "a test that is not a file test",
});

function readCommandNode(node: CommandNode, reading: Reading, piped: boolean, lead: string[]): void {
  if (node.type === "Command") { reading.out.push(readCommand(node, reading, piped, lead)); return; }
  if (node.type === "TestCommand") { const test = readTest(node.expression, reading, piped, lead); if (test) { reading.out.push(test); return; } }
  unread(reading, NODE_REASONS[node.type] ?? "a construct that is not followed");
  // The commands inside are still read, each on its own, for what they name.
  const visit = (child: unknown): void => {
    if (!child || typeof child !== "object") return;
    if ((child as { type?: string }).type === "Statement") { readStatement(child as Statement, reading); return; }
    forEachChild(child as never, visit as never);
  };
  inRegion(reading, () => forEachChild(node as never, visit as never));
}

/** `[[ -f a ]]` and `[[ ! -d src ]]`, read as `test -f a`; any other test is not followed (Q10, st-20 to st-22). */
function readTest(expression: TestExpression, reading: Reading, piped: boolean, lead: string[]): SimpleCommand | undefined {
  let negated = false;
  let inner = expression;
  if (inner.type === "TestNot" && inner.negations.length === 1) { negated = true; inner = inner.operand; }
  if (inner.type !== "TestUnary" || !FILE_TESTS.has(inner.operator)) return undefined;
  const operand = readWord(inner.operand, reading);
  if (operand.kind !== "plain") return undefined;
  const words = [...lead, "test", ...(negated ? ["!"] : []), inner.operator, operand.value];
  return { words, kinds: words.map(() => "plain"), assignments: [], values: [], redirects: [], piped, text: words.join(" "), ...(reading.scope ? { scope: reading.scope } : {}) };
}

function readCommand(node: Command, reading: Reading, piped: boolean, lead: string[]): SimpleCommand {
  const words: string[] = [...lead];
  const kinds: WordKind[] = lead.map(() => "plain");
  const assignments: string[] = [];
  const values: string[] = [];
  const redirects: Redirect[] = [];
  let heredoc = false;
  const redirection = (item: Redirection) => {
    if (item.type === "HereString") { unread(reading, "a here-string"); if (item.target) readWord(item.target, reading); return; }
    if (item.type === "HereDoc") {
      // With a quoted closing word the text is taken as it is; otherwise it must hold no expansion.
      if (!item.delimiter || !item.closing || item.descriptor || (!item.delimiter.quoted && item.body.parts?.some((part) => part.type !== "Literal"))) unread(reading, "heredoc");
      heredoc = true;
      return;
    }
    if (item.descriptor?.type === "FileDescriptorVariable") unread(reading, "a redirection that is not followed");
    if (!item.target) { unread(reading, "redirection without a target"); return; }
    const target = readWord(item.target, reading);
    // `2>&1`, `>&2` and `>&-` duplicate or close a descriptor; they touch no file.
    if ((item.operator === ">&" || item.operator === "<&") && target.kind === "plain" && /^(\d+|-)$/.test(target.value)) return;
    const redirect: Redirect = { target: target.value, write: item.operator !== "<" };
    if (target.kind === "glob") redirect.glob = true;
    if (target.kind === "unfollowed") redirect.unfollowed = true;
    redirects.push(redirect);
  };
  /** A value of an assignment: a literal, never a pattern or an expansion. */
  const literal = (item: Assignment): string => {
    if (item.append || item.index || item.value.type !== "Word") { unread(reading, "a value that may be evaluated"); return ""; }
    const { value, kind } = readWord(item.value, reading);
    if (kind !== "plain") unread(reading, "a value that may be evaluated");
    return value;
  };
  for (const item of node.prefix) {
    if (item.type === "Assignment") { assignments.push(item.name); values.push(literal(item)); }
    else redirection(item);
  }
  const quoted = new Set<string>();
  const bare = new Set<string>();
  const word = (item: Word) => {
    const read = readWord(item, reading);
    words.push(read.value);
    kinds.push(read.kind);
    (read.tilde ? quoted : bare).add(read.value);
  };
  if (node.name) word(node.name);
  for (const item of node.suffix) {
    if (item.type === "Word") word(item);
    // An argument of export and its kin: `NAME=value`, with a literal value.
    else if (item.type === "Assignment") { words.push(`${item.name}=${literal(item)}`); kinds.push("plain"); }
    else redirection(item);
  }
  const tildes = new Set([...quoted].filter((text) => !bare.has(text)));
  return { words, kinds, ...(tildes.size ? { tildes } : {}), assignments, values, redirects, piped, ...(heredoc ? { heredoc: true } : {}), text: words.join(" "), ...(reading.scope ? { scope: reading.scope } : {}) };
}
