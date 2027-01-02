/**
 * Secrets hidden from text before it goes to a model or into the log. On its own: it knows no permission
 * rule, only text, and the extension uses it where text leaves this computer for a model the user chose (Approve for
 * me, reading a tool's code) and where it stays on disk to be read later. Nothing is replaced by guessing where a quote ends: a command's words come from the shell parser with their
 * places, and every hidden value is a range of the original text, all applied at once.
 *
 * What counts as a secret follows envops (reorx/envops; its design, not its code): a value whose name holds a word such
 * as token, secret or password, unless the name ends in a word of plain settings (`BETTER_AUTH_URL`); a value that
 * starts like a known key; a value with a long random-looking run. Keys in the common forms of their services are
 * found anywhere (gitleaks' rules). A hidden value keeps its first and last two characters when it is long enough to
 * tell which one it was, as envops shows it.
 */
import { forEachChild, parse, type Script, type SyntaxNode } from "unbash";
import {
  FORM_KEYS, FORMS, LINE, MASK, RULES, RUN, SCHEME, URL,
  mask, random, reference, secretKind, secretName, secretOption, secretValue,
  type FormKey,
} from "./classify.ts";

export { FORM_KEYS, FORMS, MASK, RULES, mask, secretKind, secretName, secretOption, type FormKey };

/** A range of the original text and what stands there instead; `form`: a key in its own form, which may span lines. */
export interface Edit { start: number; end: number; text: string; form?: true }
/** The edits that hold: one that overlaps an earlier one is left out, so the first found wins (forms are found first). */
function kept(edits: readonly Edit[]): Edit[] {
  const held: Edit[] = [];
  for (const edit of edits) if (edit.end > edit.start && !held.some((other) => edit.start < other.end && other.start < edit.end)) held.push(edit);
  return held.sort((a, b) => a.start - b.start);
}
/** Where a text runs something inside a value: `$( )`, backquotes, `<( )`. As ranges of the text, none when it cannot be read. */
function running(text: string): { start: number; end: number }[] {
  if (!/\$\(|`|[<>]\(/.test(text)) return [];
  let script: Script & { errors?: readonly unknown[] };
  try { script = parse(text) as Script & { errors?: readonly unknown[] }; } catch { return []; }
  if (script.errors?.length) return [];
  const found: { start: number; end: number }[] = [];
  const visit = (node: SyntaxNode): void => {
    if (RUNS.test(node.type)) found.push({ start: node.pos, end: node.end });
    forEachChild(node, visit);
  };
  visit(script as SyntaxNode);
  return found;
}
/**
 * What a hidden value is made from, when it is printed out: what is given to `echo` and `printf` in an expansion. The
 * program is known by its name, whatever path or `command` and `builtin` come before it. In a word only the literal
 * text goes, part by part as the parser reads it: what runs and what expands stays, and so do the quotes, so that the
 * text still reads as a command. With `value`, the text holds a secret's value: only its expansions are read
 * (`expansionsOf`), and what stands in for an empty variable in them (`${NAME:-…}`), outside what runs, is hidden too.
 */
interface Part { type: string; pos: number; end: number; parts?: Part[] }
/** What the shell puts something in place of (`$X`, `${X:-…}`, `$(…)`, `<(…)`), and of these, what runs something. */
const EXPANDS = /(?:Expansion|Substitution)$/;
const RUNS = /^(?:CommandExpansion|ProcessSubstitution)$/;
/**
 * The expansions of a secret's value, as the parser has them: all of the word's when the word is the value. Else the
 * value begins at `value`, and where it ends is not guessed, as what follows in a script in quotes runs
 * (`"TOKEN=$X;${CMD:-rm} …"`): only the expansions that stand there one after the other are surely the value's, with
 * nothing but quotes between them.
 */
function expansionsOf(script: SyntaxNode, text: string, value: number | "word"): SyntaxNode[] {
  const all: SyntaxNode[] = [];
  const visit = (node: SyntaxNode): void => { if (EXPANDS.test(node.type)) all.push(node); else forEachChild(node, visit); };
  visit(script);
  if (value === "word") return all;
  let next = value;
  return all.filter((node) => {
    const { pos, end } = node as unknown as Part;
    if (pos < next || !/^"*$/.test(text.slice(next, pos))) return false;
    next = end;
    return true;
  });
}
function printed(text: string, from: number, value?: number | "word"): Edit[] {
  let script: Script & { errors?: readonly unknown[] };
  try { script = parse(text) as Script & { errors?: readonly unknown[] }; } catch { return []; }
  if (script.errors?.length) return [];
  const edits: Edit[] = [];
  // A value with a backslash keeps none of its ends: an end could be half of an escape, and the quote after it would no longer close.
  const hideRange = (start: number, end: number) => {
    const said = text.slice(start, end);
    edits.push(said.includes("\\") ? { start: from + start, end: from + end, text: MASK + "\n".repeat((said.match(/\n/g) ?? []).length) } : hiding(from + start, said));
  };
  const hidePart = (part: Part) => {
    if (part.type === "DoubleQuoted") part.parts?.forEach(hidePart);
    else if (part.type === "SingleQuoted") { if (part.end - part.pos > 2) hideRange(part.pos + 1, part.end - 1); }
    else if (part.type === "Literal") hideRange(part.pos, part.end);
    else if (!EXPANDS.test(part.type)) edits.push({ start: from + part.pos, end: from + part.end, text: MASK });
  };
  const hideWord = (word: Part) => {
    if (/^['"]?%[a-z]['"]?$/.test(text.slice(word.pos, word.end))) return;
    if (word.parts) word.parts.forEach(hidePart);
    else hideRange(word.pos, word.end);
  };
  const visit = (node: SyntaxNode, runs = false): void => {
    if (value !== undefined && !runs && node.type === "ParameterExpansion") {
      const { operator, operand } = (node as unknown as { operation?: { operator?: string; operand?: Part } }).operation ?? {};
      if (operand && /^:?[-=+]$/.test(operator ?? "")) hideWord(operand);
    }
    if (node.type === "Command") {
      const { name, suffix = [] } = node as unknown as { name?: Part; suffix?: Part[] };
      const words = [...(name ? [name] : []), ...suffix.filter((word) => word.type === "Word")];
      const spoken = (word: { pos: number; end: number } | undefined) => (word ? text.slice(word.pos, word.end).split("/").at(-1)! : "");
      let first = 0;
      while (/^(?:command|builtin)$/.test(spoken(words[first])) || (first > 0 && spoken(words[first]).startsWith("-"))) first++;
      const program = spoken(words[first]);
      if (/^(?:echo|printf)$/.test(program)) {
        // Only what the program reads as its options stays: every word after them is printed, whatever it starts with.
        const said = (word: Part | undefined) => (word ? text.slice(word.pos, word.end) : "");
        let at = first + 1;
        for (;;) {
          if (program === "echo" ? /^-[neE]+$/.test(said(words[at])) : said(words[at]) === "--") at++;
          else if (program === "printf" && said(words[at]) === "-v") at += 2;
          else break;
        }
        words.slice(at).forEach(hideWord);
      }
    }
    forEachChild(node, (child) => visit(child, runs || RUNS.test(node.type)));
  };
  if (value === undefined) visit(script as SyntaxNode);
  else for (const node of expansionsOf(script as SyntaxNode, text, value)) visit(node);
  return edits;
}
/**
 * The one way a hidden range is made final: what runs stays in view, whatever found the value. An
 * edit around or across an expansion keeps the parts outside it; one inside an expansion, a secret given to what runs,
 * stands. A key in its own form is never cut.
 */
function final(text: string, edits: readonly Edit[], from = 0): Edit[] {
  const spans = (edits.length ? running(text) : []).map((span) => ({ start: from + span.start, end: from + span.end }));
  if (!spans.length) return kept(edits);
  // Before `kept`, so that an edit around an expansion does not take the place of one inside it.
  return kept(edits.flatMap((edit) => {
    const around = spans.filter((span) => span.start < edit.end && edit.start < span.end && !(span.start <= edit.start && edit.end <= span.end)).sort((a, b) => a.start - b.start);
    if (edit.form || !around.length) return [edit];
    const pieces: Edit[] = [];
    let at = edit.start;
    for (const span of around) {
      if (span.start > at) pieces.push({ start: at, end: span.start, text: "" });
      at = Math.max(at, span.end);
    }
    if (at < edit.end) pieces.push({ start: at, end: edit.end, text: "" });
    const slice = (piece: Edit) => text.slice(piece.start - from, piece.end - from);
    const parts = around.flatMap((span) => printed(text.slice(span.start - from, span.end - from), span.start));
    return [...parts, ...pieces.filter((piece) => slice(piece).trim()).map((piece) => hiding(piece.start, slice(piece)))];
  }));
}
/** The edits applied at once. A text that is a command or may hold one goes through `final` first; a file's content never: nothing runs there. */
function apply(text: string, edits: readonly Edit[]): string {
  return kept(edits).reverse().reduce((result, edit) => result.slice(0, edit.start) + edit.text + result.slice(edit.end), text);
}
/** A value hidden whole, what runs in it apart, and secrets given to what runs hidden as in any command. */
const whole = (value: string) => apply(value, final(value, [...commandPlan(value), hiding(0, value)]));
/** A value's range hidden, its line breaks kept so that line numbers stay. */
const hiding = (start: number, value: string): Edit => ({ start, end: start + value.length, text: mask(value.replace(/\n[\s\S]*/, "")) + "\n".repeat((value.match(/\n/g) ?? []).length) });

/** Keys in their common forms, and the secret parts of web addresses, anywhere in a text. */
function formEdits(text: string, from = 0): Edit[] {
  const edits: Edit[] = [];
  for (const form of Object.values(FORMS)) for (const found of text.matchAll(form)) edits.push({ ...hiding(from + found.index, found[0]), form: true });
  for (const found of text.matchAll(URL)) {
    const address = found[0];
    const head = /^[a-z][a-z0-9+.-]*:\/\//i.exec(address)![0];
    const login = /^([^/@\s:]+):([^/@\s]+)@/.exec(address.slice(head.length));
    if (login) edits.push(hiding(from + found.index + head.length + login[1]!.length + 1, login[2]!));
    const rest = address.indexOf("/", head.length);
    if (rest > 0) for (const run of address.slice(rest).matchAll(RUN)) if (random(run[0])) edits.push(hiding(from + found.index + rest + run.index, run[0]));
  }
  return edits;
}
/** The value at the start of a text: quoted, or up to a space, a comma, a semicolon or a comment. */
function valueOf(text: string): { offset: number; value: string } | undefined {
  const quoted = /^(["'])(.*?)\1/.exec(text);
  if (quoted) return { offset: 1, value: quoted[2]! };
  const plain = /^[^\s,;#'"`[\]{}()]+/.exec(text);
  return plain ? { offset: 0, value: plain[0] } : undefined;
}
/** Lines of settings (a here-document, a file): each value whose name or look is a secret's; `named`: whose name is. */
function lineEdits(text: string, from = 0, named = false): Edit[] {
  const edits: Edit[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    const found = LINE.exec(line);
    if (found) {
      const start = found[1]!.length + found[2]!.length * 2 + found[3]!.length + found[4]!.length;
      const value = valueOf(found[5]!);
      if (value && secretValue(found[3]!, value.value) && (!named || secretName(found[3]!))) edits.push(hiding(from + at + start + value.offset, value.value));
    }
    at += line.length + 1;
  }
  return edits;
}

/** A word's text without its quotes, and for each character of it, its place in the word as written. */
function unquote(raw: string): { text: string; at: number[] } {
  let text = "";
  const at: number[] = [];
  let quote = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (quote === "'") { if (c === "'") quote = ""; else { text += c; at.push(i); } continue; }
    if (c === "\\" && i + 1 < raw.length && (quote === "" || /["\\$`]/.test(raw[i + 1]!))) { text += raw[i + 1]; at.push(i + 1); i++; continue; }
    if (c === '"') { quote = quote ? "" : '"'; continue; }
    if (c === "'" && !quote) { quote = "'"; continue; }
    text += c;
    at.push(i);
  }
  return { text, at };
}
/** A range of a word's unquoted text hidden, placed in the original text. */
function wordEdit(word: { pos: number; raw: string; plain: { text: string; at: number[] } }, start: number, value: string): Edit | undefined {
  if (!value) return undefined;
  const first = word.plain.at[start];
  const last = word.plain.at[start + value.length - 1];
  return first === undefined || last === undefined ? undefined : { start: word.pos + first, end: word.pos + last + 1, text: mask(value) };
}
/** A value written in quotes right after `=` (`--password="two words"`): all of it, to its closing quote. */
function quotedAfter(word: Parameters<typeof wordEdit>[0], start: number): string | undefined {
  const at = word.plain.at[start];
  if (at === undefined || at < 2 || word.raw[at - 2] !== "=" || !/["']/.test(word.raw[at - 1]!)) return undefined;
  const close = word.raw.indexOf(word.raw[at - 1]!, at);
  if (close < 0) return undefined;
  let end = start;
  while (end < word.plain.at.length && word.plain.at[end]! < close) end++;
  return word.plain.text.slice(start, end);
}
/**
 * A value that refers to something (`$NAME`, `$(…)`) is no secret itself and stays. What is written out in it can be:
 * what it is given to print (`TOKEN=$(echo …)`), or what stands in for an empty variable (`${TOKEN:-…}`). That is
 * hidden, and what runs stays in view. `start`: where the value begins in the word's plain text, when
 * the word is not all value.
 */
const printedIn = (word: Parameters<typeof wordEdit>[0], start?: number): Edit[] => printed(word.raw, word.pos, start === undefined ? "word" : word.plain.at[start]);
/**
 * `NAME=value`, `--name=value`, and a pair inside the value of another (`--from-literal=password=…`, `--env=API_KEY=…`).
 * The value of an assignment is the rest of its word (`FOO="a b"`); in any other word it ends at a space, so a quoted
 * script or sentence that starts with a pair is not taken whole. `assigned`: the shell itself says that the word is an
 * assignment; after `env` it can also be a script for the program that `env` starts.
 */
function pairEdits(word: Parameters<typeof wordEdit>[0], edits: Edit[], whole = false, assigned = whole): void {
  let offset = 0;
  let rest = word.plain.text;
  for (;;) {
    const found = /^-{0,2}([A-Za-z_][\w.-]*)=/.exec(rest);
    if (!found) return;
    const valueStart = offset + found[0].length;
    const value = whole ? word.plain.text.slice(valueStart) : quotedAfter(word, valueStart) ?? /^\S*/.exec(word.plain.text.slice(valueStart))![0];
    if (secretValue(found[1]!, value)) { const edit = wordEdit(word, valueStart, value); if (edit) edits.push(edit); edits.push(...printedIn(word, assigned ? undefined : valueStart)); return; }
    if (reference(value) && secretName(found[1]!)) { edits.push(...printedIn(word, assigned ? undefined : valueStart)); return; }
    // The assignment is the first pair; one inside its value (`SCRIPT="TOKEN=$X; …"`) is text that can be a script.
    assigned = false;
    offset = valueStart;
    rest = value;
  }
}
const SHELLS = ["bash", "sh", "zsh", "dash", "ksh", "fish"];
/** The shell's own commands whose arguments are assignments, and with `env`, whose first ones are. */
const DECLARES = ["export", "declare", "local", "readonly", "typeset"];
const ASSIGNS = [...DECLARES, "env"];

/** The edits for a command line, from the parser's words; `undefined` when the parser cannot read it. */
function commandEdits(text: string, from = 0, depth = 0): Edit[] | undefined {
  let script: Script & { errors?: readonly unknown[] };
  try { script = parse(text) as Script & { errors?: readonly unknown[] }; } catch { return undefined; }
  if (script.errors?.length) return undefined;
  const edits: Edit[] = [];
  const word = (node: { pos: number; end: number }) => { const raw = text.slice(node.pos, node.end); return { pos: from + node.pos, raw, plain: unquote(raw) }; };
  // The parser's own walk: it enters `$( )`, backquotes and `<( )`, whose places are those of the whole text.
  const visit = (node: SyntaxNode): void => {
    if (node.type === "Assignment") pairEdits(word(node), edits, true);
    if (node.type === "HereDocBody") edits.push(...lineEdits(text.slice(node.pos, node.end), from + node.pos));
    if (node.type === "Command") commandWords(node, word, edits, text, from, depth);
    forEachChild(node, visit);
  };
  visit(script as SyntaxNode);
  // Here too: a script given to a shell is read as this same function reads it, and its quotes hide what runs from the outer text.
  return final(text, edits, from);
}
/** A command's words: pairs, an option and its value, a header, a user and password, and a script run by a shell or ssh. */
function commandWords(command: unknown, word: (node: { pos: number; end: number }) => Parameters<typeof wordEdit>[0], edits: Edit[], text: string, from: number, depth: number): void {
  // The program's word, then the words after it; a redirection's target is no argument.
  const { name, suffix } = command as { name?: { type: string; pos: number; end: number }; suffix?: { type: string; pos: number; end: number }[] };
  const nodes = [...(name ? [name] : []), ...(suffix ?? [])].filter((node) => node?.type === "Word");
  const words = nodes.map(word);
  const program = words[0]?.plain.text.split("/").at(-1) ?? "";
  // A script run by a shell (`bash -c '…'`) or on another computer (`ssh host '…'`), quoted whole: read again as a
  // command, in place, and then not taken as one word. One that cannot be read again (a `$` in double
  // quotes, no quotes) is read word by word like any other, where a value ends at a space.
  const script = (index: number) => (SHELLS.includes(program) && /^-[a-z]*c$/.test(words[index - 1]?.plain.text ?? "")) || (program === "ssh" && index >= 2 && !words[index]!.plain.text.startsWith("-"));
  const reread = new Set<number>();
  if (depth < 3) words.forEach((current, index) => {
    // Single quotes hold the script as written; double quotes only when nothing in them is escaped or expanded.
    const quoted = /^'([^']*)'$/.exec(current.raw) ?? /^"([^"\\$`]*)"$/.exec(current.raw);
    if (!script(index) || !quoted) return;
    const inner = commandEdits(quoted[1]!, current.pos + 1, depth + 1);
    if (!inner) return;
    edits.push(...inner);
    reread.add(index);
  });
  words.forEach((current, index) => {
    if (reread.has(index)) return;
    const next = words[index + 1];
    const plain = current.plain.text;
    // What `export`, `env` and their kind are given are assignments too: their value is the whole rest of the word.
    pairEdits(current, edits, index > 0 && ASSIGNS.includes(program), index > 0 && DECLARES.includes(program));
    // httpie's `Name:value`, no space after the colon (`auth: rotate the keys` is prose).
    const header = /^([\w-]+):(?!\/\/)(\S[\s\S]*)$/.exec(plain);
    if (index > 0 && header && secretName(header[1]!)) { const edit = wordEdit(current, header[1]!.length + 1, header[2]!); if (edit) edits.push(edit); }
    if (!next) return;
    const option = /^--([A-Za-z][\w-]*)$/.exec(plain);
    if (option && secretOption(option[1]!) && !next.plain.text.startsWith("-")) {
      const edit = reference(next.plain.text) ? undefined : wordEdit(next, 0, next.plain.text);
      edits.push(...(edit ? [edit] : printedIn(next)));
    }
    if (plain === "-H" || plain === "--header") {
      const named = /^([^:]+):[ \t]*([\s\S]+)$/.exec(next.plain.text);
      if (named && (secretName(named[1]!.trim()) || secretValue(named[1]!.trim(), named[2]!))) { const edit = wordEdit(next, next.plain.text.length - named[2]!.length, named[2]!); if (edit) edits.push(edit); }
    }
    if ((plain === "-u" || plain === "--user") && next.plain.text.includes(":")) {
      const password = next.plain.text.slice(next.plain.text.indexOf(":") + 1);
      const edit = reference(password) ? undefined : wordEdit(next, next.plain.text.length - password.length, password);
      edits.push(...(edit ? [edit] : printedIn(next)));
    }
  });
  // `--header=Name: value`, `--user=name:password`.
  for (const current of words) {
    const joined = /^--(header|user)=([\s\S]*)$/.exec(current.plain.text);
    if (!joined) continue;
    const start = current.plain.text.length - joined[2]!.length;
    const parts = joined[1] === "header" ? /^([^:]+):[ \t]*([\s\S]+)$/.exec(joined[2]!) : /^([^:]+):([\s\S]+)$/.exec(joined[2]!);
    if (parts && (joined[1] === "user" || secretName(parts[1]!.trim()))) { const edit = wordEdit(current, start + joined[2]!.length - parts[2]!.length, parts[2]!); if (edit) edits.push(edit); }
  }
}

/** Text that is no command, such as a file's content: keys in their forms, web addresses, and lines of settings. */
export function redactText(text: string): string {
  return apply(text, [...formEdits(text), ...lineEdits(text)]);
}
/**
 * A command line, or any text that may hold one (the user's message, a tool's input): keys in their forms, web
 * addresses, and the values of names like secrets, found by the shell parser. Where the parser cannot read the text,
 * only words that stand alone between spaces are read as `NAME=value`, so a value never runs into what follows.
 */
export function redactCommand(text: string): string {
  return apply(text, final(text, commandPlan(text)));
}
/**
 * A user's message, which may hold a command: read as a command is, without the command's one check that a value is the
 * shell's (`commandPlan`). An `&` in a message is a secret's; what runs is the call's, sent apart
 * (`please deploy with TOKEN=&demoOnlySecret42` would otherwise read as two commands).
 */
export function redactMessage(text: string): string {
  return apply(text, final(text, commandPlan(text, true)));
}
/** The last look over a text about to leave, one already read as a command included: keys and lines of settings, what runs left in view. */
export function redactOutgoing(text: string): string {
  return apply(text, final(text, [...formEdits(text), ...lineEdits(text)]));
}
/**
 * What `redactCommand` hides in a text, or `redactMessage` with `message`, as ranges of it: for what puts a name of its
 * own there, and for tests, which hold that no range takes in what runs.
 */
export const hiddenRanges = (text: string, message = false): Edit[] => final(text, commandPlan(text, message));
/** The values in a text's lines of settings whose names are a secret's, as ranges of it, also where the text is a command or a message. */
export const settingRanges = (text: string): Edit[] => final(text, lineEdits(text, 0, true));
function commandPlan(text: string, message = false): Edit[] {
  const parsed = commandEdits(text);
  // A word that stands alone as `NAME=value` is read whatever the parser makes of the text: it may not read it, or drop
  // words without an error (an assignment before a function). Where the parser read the word, its own edit comes first
  // and holds (`kept`). In a command the parser reads, a value with one of the shell's operators in it is no value: the
  // shell ended the word there, and what follows runs (`TOKEN=;pwd` hid `;pwd`). A rule on this
  // look, a patch, chosen by the user over modelling it further; it only ever takes an edit away.
  const words: Edit[] = [];
  for (const found of text.matchAll(/(?<=^|\s)([A-Za-z_][\w.-]*)=([^\s'"`]+)(?=\s|$)/g)) {
    if (!message && parsed && /[;&|<>()]/.test(found[2]!)) continue;
    if (secretValue(found[1]!, found[2]!)) words.push(hiding(found.index + found[1]!.length + 1, found[2]!));
  }
  return [...formEdits(text), ...(parsed ?? []), ...words];
}
/**
 * A tool's input, before it is cut: a value under a key whose name or look is a secret's is hidden, a word after an
 * option named like a secret in a list of arguments too, and every text is read as `redactCommand` reads it.
 */
export function redactInput(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactCommand(value);
  if (typeof value !== "object" || value === null || depth > 8) return value;
  if (Array.isArray(value)) return value.map((item, index) => {
    const option = typeof value[index - 1] === "string" ? /^--?([A-Za-z][\w-]*)$/.exec(value[index - 1] as string) : null;
    return option && secretOption(option[1]!) && typeof item === "string" && !reference(item) ? whole(item) : redactInput(item, depth + 1);
  });
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, typeof item === "string" && secretValue(key, item) ? whole(item) : redactInput(item, depth + 1)]));
}
