/**
 * What permission diagnostics hide before anything is written: what `src/redact` finds, and what it leaves in scripts, web
 * addresses and a few programs' options. A layer of its own, because a change to `src/redact` changes what Approve for me
 * sends, and with it what the user agreed to.
 *
 * A hidden value gets a name made from it with a key of this computer: the same value has the same name in every record,
 * another value has another, and without the key nobody can test a guess. The names are plain words (`SECRET_1f…`), so a
 * command still reads as the same command and can be judged again.
 *
 * This finds common forms and is never complete: a password with no name beside it (`login("bob", "…")`) stays. What
 * cannot be hidden safely is left out, and every loss is said with where it was.
 */
import { createHmac } from "node:crypto";
import { basename, dirname } from "node:path";

import { hiddenRanges, secretName, secretOption, settingRanges } from "../../redact/index.ts";
import { reference, SCHEME, secretValue } from "../../redact/classify.ts";

/** What of a text is kept: its beginning, and its end, where a long command may do what matters. */
export const TEXT = { most: 128 * 1024, end: 32 * 1024, whole: 256 * 1024 } as const;
const DEPTH = 12;
const NODES = 5000;

/** Something a record does not have as it was. `hidden`: names in its place; `cut`: its middle is left out; `omitted`: all of it. */
export interface Loss { at: string; what: "hidden" | "cut" | "omitted" | "items"; count?: number; before?: number; after?: number; why?: string }
/** A text, with its end apart where its middle is left out. */
export type Kept = { text: string; end?: string; length: number } | { omitted: string; length: number };

export interface Names { home: string; user: string; host: string }

const QUOTED = String.raw`(\\{0,3}["'\x60])((?:\\.|(?!\4)[^\\]){1,4000}?)\4`;
/** A quoted value after a name, in any language: `password="…"`, `"token": "…"`, `password: '…'`, `("Authorization", "…")`. */
const NAMED = new RegExp(String.raw`(?<![\w.-])([A-Za-z_][\w.-]{0,80})(\\?["'\x60])?\s{0,5}(:=|=>|={1,3}|!==?|[:,])\s{0,5}(?:[A-Za-z]{1,2}(?=["']))?` + QUOTED, "g");
/** A name and a value in a web address or a form. */
const QUERY = /(?<=[?&;])([\w.-]{1,60})=([^&;\s"'`#<>]+)/g;
const QUERY_NAMES = new Set(["key", "sig", "signature", "session", "sid", "code"]);
/** Options that take a password and do not say so in their name. */
const OPTIONS = [
  /(?<=\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\n;|&]{0,300}\s-p)["']?([^\s"';|&]+)/g,
  /(?<=\bredis-cli\b[^\n;|&]{0,300}\s-a\s{1,3})["']?([^\s"';|&]+)/g,
  /(?<=\bsshpass\s{1,3}-p\s{0,3})["']?([^\s"';|&]+)/g,
  /(?<=\bcurl\b[^\n|&]{0,300}\s(?:-b|--cookie)[\s=]{1,3})(?:"([^"]+)"|'([^']+)'|([^\s"';|&]+))/g,
];
/** A password said in words, with a digit or a sign in it: any other word after "password is" is ordinary speech. */
const SAID = /(?:密码|口令|passwords?|passwd|passphrase|token|secret|api[ _-]?key)\s{0,3}(?:是|为|is|:|：|=)\s{0,3}["'`]?((?=[^\s"'`,，。;；]{0,200}[\d!@#$%^&*])[^\s"'`,，。;；]{4,200})/gi;
/** What a line gives to a secret's name that is code: a type, a name of the program's own, or one that is called. */
const CODE = /^(?:str|string|int|number|bytes|bool|boolean|any|None|null|undefined|true|false|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)$/;
/** What follows the scheme of a header, wherever it is said. */
const HEADER = /\b(?:bearer|basic|token|bot)[ \t]+(?=[^\s"'`,;]{0,200}\d)([^\s"'`,;]{8,})/gi;
/** A long run of encoded text, which can be anything. */
const BLOB = /[A-Za-z0-9+/=_-]{400,}/g;
const EMAIL = /(?<![\w.+-])([\w.+-]{1,64})(?=@(?:[\w-]{1,63}\.){1,5}[A-Za-z]{2,24}(?![\w-]))/g;
const NOT_PEOPLE = new Set(["git", "root", "hg", "svn", "admin", "ubuntu", "noreply"]);
/** An input that says it is a path. */
const PATH_NAME = /^(?:paths?|files?|cwd|dir|directory|folder|root|pattern)$|(?:Path|File|Dir|Directory)$|_(?:path|file|dir)$/;
const OURS = /^(?:SECRET|BLOB|person|user|host)_[0-9a-f]{12}$/;
/** A value that only stands for another: `{token}`, `${TOKEN}`, `%s`. */
const stands = (value: string) => reference(value) || /^(?:\{[^{}]*\}|%[sd]|<[^<>]*>)$/.test(value.replace(SCHEME, ""));
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Range = { start: number; end: number; name: string; kind: "SECRET" | "BLOB" | "person" };

export function createHider(key: string, names: Names) {
  const known = new Map<string, string>();
  /** The name of a value. */
  const nameOf = (kind: string, value: string): string => {
    if (OURS.test(value)) return value;
    const at = `${kind}\0${value}`;
    let name = known.get(at);
    if (!name) {
      if (known.size > 5000) known.clear();
      known.set(at, name = `${kind}_${createHmac("sha256", key).update(at).digest("hex").slice(0, 12)}`);
    }
    return name;
  };
  // A short name of a user is also an ordinary word (`dev`): it goes only where a path names it.
  const words = [[names.user, "user"], [names.host, "host"], [names.host.split(".")[0]!, "host"]].filter(([word]) => word!.length >= 5)
    .map(([word, kind]) => [new RegExp(`(?<![A-Za-z0-9])${literal(word!)}(?![A-Za-z0-9])`, "g"), nameOf(kind!, word!)] as const);
  const home = names.home.length > 1 ? [names.home, `${dirname(names.home).replace(/\/$/, "")}/${nameOf("user", basename(names.home))}`] as const : undefined;
  /** The user's and the computer's name, and the home folder with them, the same way in every text. */
  const plain = (text: string): string => {
    let result = home ? text.replaceAll(home[0], home[1]) : text;
    for (const [word, name] of words) result = result.replace(word, name);
    return result;
  };

  /** What is hidden in a text, first found first. */
  function rangesOf(text: string, message: boolean, before: ReadonlyMap<string, string>): Range[] {
    const found: Range[] = [];
    for (const [value, name] of before) for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + value.length)) found.push({ start: at, end: at + value.length, name, kind: "SECRET" });
    const add = (start: number, value: string, kind: Range["kind"] = "SECRET") => {
      const scheme = kind === "SECRET" ? SCHEME.exec(value)?.[0].length ?? 0 : 0;
      const inside = value.slice(scheme);
      if (inside && !stands(inside) && !OURS.test(inside)) found.push({ start: start + scheme, end: start + value.length, name: nameOf(kind, inside), kind });
    };
    for (const match of text.matchAll(BLOB)) add(match.index, match[0], "BLOB");
    for (const edit of hiddenRanges(text, message)) add(edit.start, text.slice(edit.start, edit.end));
    // A message can be any words, so there only a value with a digit or a sign in it: "Password: required" is none.
    for (const { start, end } of settingRanges(text)) {
      const value = text.slice(start, end);
      if (message ? /[\d!@#$%^&*]/.test(value) : !CODE.test(value) && !/[([]/.test(text[end] ?? "")) add(start, value);
    }
    for (const match of text.matchAll(NAMED)) if (secretName(match[1]!)) add(match.index + match[0].length - match[4]!.length - match[5]!.length, match[5]!);
    for (const match of text.matchAll(QUERY)) if (secretName(match[1]!) || QUERY_NAMES.has(match[1]!.toLowerCase())) add(match.index + match[1]!.length + 1, match[2]!);
    for (const option of OPTIONS) for (const match of text.matchAll(option)) { const value = match.slice(1).find(Boolean)!; add(match.index + match[0].indexOf(value), value); }
    // The full stop of the sentence is no part of it.
    for (const match of text.matchAll(SAID)) add(match.index + match[0].length - match[1]!.length, match[1]!.replace(/\.$/, ""));
    for (const match of text.matchAll(HEADER)) add(match.index + match[0].length - match[1]!.length, match[1]!);
    for (const match of text.matchAll(EMAIL)) if (!NOT_PEOPLE.has(match[1]!.toLowerCase())) add(match.index, match[1]!, "person");
    // The first found holds; one that overlaps it is left out, but what sticks out of it is hidden too.
    const held: Range[] = [];
    for (const range of found.sort((a, b) => a.start - b.start || b.end - a.end)) {
      const last = held.at(-1);
      if (!last || range.start >= last.end) held.push(range);
      else if (range.end > last.end) { last.end = range.end; last.name = nameOf("SECRET", text.slice(last.start, last.end)); }
    }
    return held;
  }

  /**
   * What one record is made with: its texts hidden, and all that was lost. `found`: the values found in this record, hidden
   * wherever else they are in it; made again with those of a first time, it also says of each place that something was hidden.
   */
  function record(found = new Map<string, string>()) {
    const losses: Loss[] = [];
    /** Texts known to be paths on this computer. A folder's random name in one, as in the system's temporary folder, is no secret. */
    const paths = new Set<string>();
    let nodes = 0;
    const lost = (loss: Loss) => { losses.push(loss); };

    function hidden(at: string, text: string, message = false): string {
      const ranges = rangesOf(text, message, found);
      if (ranges.length) lost({ at, what: "hidden", count: ranges.length });
      let result = "";
      let from = 0;
      for (const range of ranges) {
        const value = text.slice(range.start, range.end);
        // Long and mixed enough not to be an ordinary word.
        if (range.kind === "SECRET" && value.length >= 8 && /[^A-Za-z]/.test(value)) found.set(value, range.name);
        result += text.slice(from, range.start) + range.name;
        from = range.end;
      }
      return plain(result + text.slice(from));
    }
    /** A text of any length. Hidden whole and only then cut, between words: what is cut first reads as something else. */
    function text(at: string, value: string, message = false): Kept {
      const { length } = value;
      if (length > TEXT.whole) { lost({ at, what: "omitted", before: length, why: "too-long" }); return { omitted: "too-long", length }; }
      const safe = hidden(at, value, message);
      if (safe.length <= TEXT.most) return { text: safe, length };
      const head = safe.slice(0, TEXT.most - TEXT.end).replace(/\S*$/, "");
      const end = safe.slice(-TEXT.end).replace(/^\S*/, "");
      lost({ at, what: "cut", before: length, after: head.length + end.length });
      return { text: head, end, length };
    }
    /** Any value a tool can be given. */
    function value(at: string, given: unknown, name = "", depth = 0, arePaths = false): unknown {
      if (++nodes > NODES) { if (nodes === NODES + 1) lost({ at, what: "items", why: "too-many" }); return undefined; }
      const isPath = arePaths || PATH_NAME.test(name);
      if ((typeof given === "string" && !isPath && !paths.has(given) && secretValue(name, given) && !OURS.test(given)) || (typeof given === "number" && secretName(name))) {
        lost({ at, what: "hidden", count: 1 });
        if (String(given).length >= 8 && /[^A-Za-z]/.test(String(given))) found.set(String(given), nameOf("SECRET", String(given)));
        return nameOf("SECRET", String(given));
      }
      if (typeof given === "string") { const kept = text(at, given); return "text" in kept && kept.end === undefined ? kept.text : kept; }
      if (typeof given !== "object" || given === null) return typeof given === "bigint" ? String(given) : given;
      if (depth >= DEPTH) { lost({ at, what: "omitted", why: "too-deep" }); return { omitted: "too-deep" }; }
      if (Array.isArray(given)) return given.map((item, index) => {
        const option = typeof given[index - 1] === "string" ? /^--?([A-Za-z][\w-]*)$/.exec(given[index - 1] as string)?.[1] : undefined;
        return value(`${at}[${index}]`, item, option && secretOption(option) ? "password" : "", depth + 1, arePaths);
      });
      return Object.fromEntries(Object.entries(given).map(([key, item]) => [hidden(at, key), value(`${at}.${key}`, item, key, depth + 1, arePaths)]));
    }
    /** The last look over a whole record: a value found in one place is hidden in every other. */
    function finish<T>(made: T): T {
      if (!found.size) return made;
      const every = new RegExp([...found.keys()].sort((a, b) => b.length - a.length).map(literal).join("|"), "g");
      const walk = (one: unknown): unknown => (typeof one === "string" ? one.replace(every, (match) => found.get(match) ?? match)
        : Array.isArray(one) ? one.map(walk)
          : one && typeof one === "object" ? Object.fromEntries(Object.entries(one).map(([key, item]) => [key, walk(item)])) : one);
      return walk(made) as T;
    }
    return {
      text, value, plain, lost, losses, finish,
      /** A value whose texts are all paths, or patterns for them. */
      paths: (at: string, given: unknown) => value(at, given, "", 0, true),
      knowPaths: (known: readonly string[]) => { for (const path of known) paths.add(path); },
    };
  }

  return { record, nameOf, plain };
}

export type Hider = ReturnType<typeof createHider>;
export type RecordHider = ReturnType<Hider["record"]>;
