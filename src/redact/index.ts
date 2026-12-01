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

export const MASK = "******";

/** Name parts that make a value a secret, and pairs of parts (envops' list, read by parts so `AUTHOR` is not `AUTH`). */
const SECRET_PARTS = ["token", "secret", "password", "passwd", "passphrase", "pwd", "credential", "credentials", "cookie", "authorization", "auth", "private", "salt", "signing", "dsn", "apikey", "accesskey"];
const SECRET_PAIRS = [["api", "key"], ["access", "key"], ["secret", "key"], ["client", "secret"], ["auth", "token"]];
/** Whole names: envops reads `PWD` anywhere in a name, so the shell's `OLDPWD` stays out of the sandbox as before. */
const SECRET_WORDS = ["pgpassword", "oldpwd"];
/** A name that ends in one of these is plain configuration (envops' list, with a few more found in real commands). */
const PLAIN_ENDINGS = ["url", "uri", "endpoint", "host", "port", "domain", "path", "file", "dir", "name", "version", "region", "mode", "telemetry", "tracing", "enabled", "timeout", "ttl", "type", "method", "provider"];
/** How a known key starts (envops). */
const KEY_START = /^(?:sk-|sk_|pk_|rk_|ghp_|gho_|ghs_|github_pat_|glpat-|xox[baprs]-|AKIA[0-9A-Z]|eyJ[A-Za-z0-9_-]+\.)/;
/** A long run of letters and digits, random when it mixes both with high entropy (envops). */
const RUN = /[A-Za-z0-9]{20,}/g;
const ENTROPY = 3.5;

/** Keys in the common forms of their services, whole (gitleaks' rules); nothing looser, no entropy rule. */
export const FORMS = {
  github: /\bgh[pousr]_[0-9a-zA-Z]{36}\b/g,
  githubToken: /\bgithub_pat_\w{82}\b/g,
  aws: /\b(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}\b/g,
  anthropic: /\bsk-ant-(?:api03|admin01)-[a-zA-Z0-9_-]{93}AA(?![a-zA-Z0-9_-])/g,
  openai: /\bsk-(?:(?:proj|svcacct|admin)-(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})T3BlbkFJ(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})|[a-zA-Z0-9]{20}T3BlbkFJ[a-zA-Z0-9]{20})(?![A-Za-z0-9_-])/g,
  slack: /\bxox(?:b-[0-9]{10,13}-[0-9]{10,13}[a-zA-Z0-9-]*|[pe](?:-[0-9]{10,13}){3}-[a-zA-Z0-9-]{28,34})/g,
  jwt: /\bey[a-zA-Z0-9]{17,}\.ey[a-zA-Z0-9/_-]{17,}\.(?:[a-zA-Z0-9/_-]{10,}={0,2})?/g,
  // To its end line; a key cut before it, only its first line and the lines of key that follow (a search
  // for the first line alone is no key, and what runs after it stays).
  privateKey: /-----BEGIN[ A-Z0-9_-]{0,100}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END[ A-Z0-9_-]{0,100}PRIVATE KEY(?: BLOCK)?-----/gi,
  privateKeyCut: /-----BEGIN[ A-Z0-9_-]{0,100}PRIVATE KEY(?: BLOCK)?-----(?:\r?\n[A-Za-z0-9+/=]{16,})+/gi,
} as const;
export type FormKey = keyof typeof FORMS;
export const FORM_KEYS = Object.keys(FORMS) as FormKey[];
/** A web address; its password and random-looking runs are hidden, its scheme, host and port stay (envops). */
const URL = /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s'"<>`]+/gi;
/** An authorization scheme before its token: the scheme stays. */
const SCHEME = /^(?:bearer|basic|token|bot)[ \t]+/i;
/** A line of settings: `NAME=value`, `name: value`, `name = value`, also after `export` or a list's `- `. */
const LINE = /^([ \t]*(?:export[ \t]+|-[ \t]+)?)(["']?)([A-Za-z_][\w.-]*)\2([ \t]*(?:=|:(?!\/\/))[ \t]*)(.*)$/;

/** Everything that decides what is hidden, as data, for a fingerprint of it. */
export const RULES = {
  SECRET_PARTS, SECRET_PAIRS, SECRET_WORDS, PLAIN_ENDINGS, MASK, ENTROPY,
  patterns: [...Object.entries(FORMS), ["keyStart", KEY_START], ["run", RUN], ["url", URL], ["scheme", SCHEME], ["line", LINE], ["wholeUrl", /^([a-z][a-z0-9+.-]{0,31}:\/\/)(?:([^/@\s]+)@)?([^/?#\s]*)(.*)$/i]].map(([key, rule]) => [key, String(rule)]),
};

const partsOf = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_.\-\s]+/).filter(Boolean);
/** Whether a name, of a variable, a setting, a header or an input, holds a secret (`SECRET_KEY_BASE`, not `BETTER_AUTH_URL`). */
export function secretName(name: string): boolean {
  if (SECRET_WORDS.includes(name.toLowerCase())) return true;
  const parts = partsOf(name);
  if (!parts.length || PLAIN_ENDINGS.includes(parts.at(-1)!)) return false;
  return parts.some((part) => SECRET_PARTS.includes(part)) || parts.some((part, index) => SECRET_PAIRS.some(([a, b]) => part === a && parts[index + 1] === b));
}
/** Whether an option followed by its value takes a secret: by its last part, so `--password-stdin` and `--auth-type` do not. */
export function secretOption(name: string): boolean {
  const parts = partsOf(name);
  const last = parts.at(-1);
  return last !== undefined && (SECRET_PARTS.includes(last) || SECRET_PAIRS.some(([a, b]) => b === last && parts.at(-2) === a));
}
const entropy = (text: string) => { const counts = new Map<string, number>(); for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1); let e = 0; for (const n of counts.values()) { const p = n / text.length; e -= p * Math.log2(p); } return e; };
const random = (run: string) => /\d/.test(run) && /[A-Za-z]/.test(run) && entropy(run) >= ENTROPY;
/** A reference to a variable or a command's output, in a text that a shell or a tool reads still, is no secret. */
const reference = (value: string) => /^\$/.test(value);
const WHOLE_URL = /^([a-z][a-z0-9+.-]{0,31}:\/\/)(?:([^/@\s]+)@)?([^/?#\s]*)(.*)$/i;
const randomIn = (text: string) => [...text.matchAll(RUN)].some(([run]) => random(run!));
/**
 * Why a value given to a name is a secret, if it is, in envops' order (`looks_like_secret`, `display_value`): a web
 * address only for its password or a random run after its host; then a value that starts like a known key, a name that
 * says so (a password of digits too), or a random-looking value. `random` is no secret the user set by name (a tool's
 * own state, such as mise's `__MISE_DIFF`). The sandbox leaves such variables out (scope table 8.6); text sent to a
 * model has them hidden.
 */
export function secretKind(name: string, value: string, evaluated = false): "url" | "token" | "name" | "random" | undefined {
  // An environment variable's value is the text itself: a `$` in it was never a reference.
  if (!value || (!evaluated && reference(value))) return undefined;
  const url = WHOLE_URL.exec(value);
  if (url) return (url[2] !== undefined && url[2].includes(":")) || randomIn(url[4] ?? "") ? "url" : undefined;
  if (KEY_START.test(value)) return "token";
  if (secretName(name)) return "name";
  if (/^\d+$/.test(value)) return undefined;
  return randomIn(value) ? "random" : undefined;
}
/** Whether a value is hidden as a whole: a web address is not, only its secret parts are (`formEdits`). */
const secretValue = (name: string, value: string) => { const kind = secretKind(name, value); return kind !== undefined && kind !== "url"; };
/** A value hidden: its scheme kept, and its first and last two characters when it is long enough (envops). */
export function mask(value: string): string {
  const scheme = SCHEME.exec(value);
  if (scheme) return scheme[0] + mask(value.slice(scheme[0].length));
  return value.length >= 12 ? `${value.slice(0, 2)}${MASK}${value.slice(-2)}` : MASK;
}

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
    if (node.type === "CommandExpansion" || node.type === "ProcessSubstitution") found.push({ start: node.pos, end: node.end });
    forEachChild(node, visit);
  };
  visit(script as SyntaxNode);
  return found;
}
/**
 * What a hidden value is made from, when it is printed out: what is given to `echo` and `printf` in an expansion. The
 * program is known by its name, whatever path or `command` and `builtin` come before it. In a word only the literal
 * text goes, part by part as the parser reads it: what runs and what expands stays, and so do the quotes, so that the
 * text still reads as a command.
 */
interface Part { type: string; pos: number; end: number; parts?: Part[] }
function printed(text: string, from: number): Edit[] {
  let script: Script & { errors?: readonly unknown[] };
  try { script = parse(text) as Script & { errors?: readonly unknown[] }; } catch { return []; }
  if (script.errors?.length) return [];
  const edits: Edit[] = [];
  // A value with a backslash keeps none of its ends: an end could be half of an escape, and the quote after it would no longer close.
  const hideRange = (start: number, end: number) => {
    const value = text.slice(start, end);
    edits.push(value.includes("\\") ? { start: from + start, end: from + end, text: MASK + "\n".repeat((value.match(/\n/g) ?? []).length) } : hiding(from + start, value));
  };
  const hidePart = (part: Part) => {
    if (part.type === "DoubleQuoted") part.parts?.forEach(hidePart);
    else if (part.type === "SingleQuoted") { if (part.end - part.pos > 2) hideRange(part.pos + 1, part.end - 1); }
    else if (part.type === "Literal") hideRange(part.pos, part.end);
    else if (!/(?:Expansion|Substitution)$/.test(part.type)) edits.push({ start: from + part.pos, end: from + part.end, text: MASK });
  };
  const hideWord = (word: Part) => {
    if (/^['"]?%[a-z]['"]?$/.test(text.slice(word.pos, word.end))) return;
    if (word.parts) word.parts.forEach(hidePart);
    else hideRange(word.pos, word.end);
  };
  const visit = (node: SyntaxNode): void => {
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
    forEachChild(node, visit);
  };
  visit(script as SyntaxNode);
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
/** Lines of settings (a here-document, a file): each value whose name or look is a secret's. */
function lineEdits(text: string, from = 0): Edit[] {
  const edits: Edit[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    const found = LINE.exec(line);
    if (found) {
      const start = found[1]!.length + found[2]!.length * 2 + found[3]!.length + found[4]!.length;
      const value = valueOf(found[5]!);
      if (value && secretValue(found[3]!, value.value)) edits.push(hiding(from + at + start + value.offset, value.value));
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
 * `NAME=value`, `--name=value`, and a pair inside the value of another (`--from-literal=password=…`, `--env=API_KEY=…`).
 * The value of an assignment is the rest of its word (`FOO="a b"`); in any other word it ends at a space, so a quoted
 * script or sentence that starts with a pair is not taken whole.
 */
function pairEdits(word: Parameters<typeof wordEdit>[0], edits: Edit[], whole = false): void {
  let offset = 0;
  let rest = word.plain.text;
  for (;;) {
    const found = /^-{0,2}([A-Za-z_][\w.-]*)=/.exec(rest);
    if (!found) return;
    const valueStart = offset + found[0].length;
    const value = whole ? word.plain.text.slice(valueStart) : quotedAfter(word, valueStart) ?? /^\S*/.exec(word.plain.text.slice(valueStart))![0];
    if (secretValue(found[1]!, value)) { const edit = wordEdit(word, valueStart, value); if (edit) edits.push(edit); return; }
    offset = valueStart;
    rest = value;
  }
}
const SHELLS = ["bash", "sh", "zsh", "dash", "ksh", "fish"];
/** Commands whose arguments are assignments. */
const ASSIGNS = ["export", "env", "declare", "local", "readonly", "typeset"];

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
    pairEdits(current, edits, index > 0 && ASSIGNS.includes(program));
    // httpie's `Name:value`, no space after the colon (`auth: rotate the keys` is prose).
    const header = /^([\w-]+):(?!\/\/)(\S[\s\S]*)$/.exec(plain);
    if (index > 0 && header && secretName(header[1]!)) { const edit = wordEdit(current, header[1]!.length + 1, header[2]!); if (edit) edits.push(edit); }
    if (!next) return;
    const option = /^--([A-Za-z][\w-]*)$/.exec(plain);
    if (option && secretOption(option[1]!) && !next.plain.text.startsWith("-") && !reference(next.plain.text)) { const edit = wordEdit(next, 0, next.plain.text); if (edit) edits.push(edit); }
    if (plain === "-H" || plain === "--header") {
      const named = /^([^:]+):[ \t]*([\s\S]+)$/.exec(next.plain.text);
      if (named && (secretName(named[1]!.trim()) || secretValue(named[1]!.trim(), named[2]!))) { const edit = wordEdit(next, next.plain.text.length - named[2]!.length, named[2]!); if (edit) edits.push(edit); }
    }
    if ((plain === "-u" || plain === "--user") && next.plain.text.includes(":")) {
      const password = next.plain.text.slice(next.plain.text.indexOf(":") + 1);
      if (!reference(password)) { const edit = wordEdit(next, next.plain.text.length - password.length, password); if (edit) edits.push(edit); }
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
/** What `redactCommand` hides in a text, as ranges of it: for tests, which hold that no range takes in what runs. */
export const hiddenRanges = (text: string): Edit[] => final(text, commandPlan(text));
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
