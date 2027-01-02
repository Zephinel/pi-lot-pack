/**
 * `analyzeCommand` receives the words marked with their kind (see `markWords`); the paths it returns
 * keep the mark of the word they were taken from.
 */
/** What one simple command does: built-in tables for read-only, file-changing, network and dangerous commands. */
import { looksLikePath, writtenAsPath } from "./paths.ts";
import { onlySafeSetOptions, runnerOf, runsCode } from "./programs.ts";
import { homeReading, parseShell, unmark, type SimpleCommand } from "./shell.ts";
import {
  INLINE_FLAGS, isKnownProgram, LISTS_ARGUMENTS, namesOnePush, namesOneScript, namesScript, NETWORK,
  NO_PATH_READONLY, PACKAGE_MANAGERS, PATTERN_THEN_PATHS, READS_ARGUMENTS, SCRIPT_RUNNERS,
  scriptAtStart, SHELLS, WRITES_ARGUMENTS,
} from "./script-names.ts";
import type { Access, CommandRule, RuleDecision } from "./types.ts";
import { table } from "./table.ts";

export { changesShell, PATH_STATE, runnerOf, type RunnerUse } from "./programs.ts";
export { isKnownProgram, namesOnePush, namesOneScript, namesScript, scriptAtStart };

export type CommandKind = "readonly" | "file" | "network" | "dangerous" | "wrapper" | "inline-code" | "unknown";

export interface CommandAnalysis {
  kind: CommandKind;
  /**
   * `macos`: the reading of `ls` or `cp` that alone names it, macOS's (true) or GNU's (false) (`MACOS`); a place both
   * readings name in other words is certain.
   */
  paths: { raw: string; access: Access; guessed?: boolean; removes?: true; into?: readonly string[]; macos?: boolean }[];
  /** Why the command cannot be judged from its arguments alone; only an exact rule covers it then. */
  opaque?: string;
  /** Directory the following commands run in, when this command is `cd`. */
  cd?: string;
  /** For unknown commands: an argument mentions a path-like string inside other text. */
  embedded: string[];
}

/**
 * Builtins that only print what the shell knows, with the words that keep them so: `umask` and `ulimit` without a value
 * print the mask and the limits (with one they set them), `jobs -x` runs the command after it, `times` takes no words.
 */
const ONLY_SHOWS: Readonly<Record<string, (words: readonly string[]) => boolean>> = table({
  ":": () => true, help: () => true, whence: () => true, where: () => true,
  times: (words) => words.length === 0,
  jobs: (words) => words.every((word) => /^-[lnprs]+$/.test(word)),
  umask: (words) => words.every((word) => word === "-S" || word === "-p"),
  ulimit: (words) => words.every((word) => /^-[A-Za-z]+$/.test(word)),
});
/** Read-only subcommands whose words are all paths: they take no revisions. */
const GIT_PATHS_ONLY = new Set(["status", "ls-files"]);
const GIT_READONLY = new Set(["status", "diff", "log", "show", "branch", "rev-parse", "remote", "ls-files", "blame", "describe", "shortlog", "check-ignore", "reflog"]);
/** `git reflog` and these read it; `expire` and `delete` change it, and git takes any other word as a reference to show. */
const GIT_REFLOG_READS = new Set(["show", "list", "exists"]);
const GIT_NETWORK = new Set(["push", "pull", "fetch", "clone", "ls-remote", "submodule"]);
/**
 * Builtins that set, mark or remove shell variables, with the options that do nothing more. Any other
 * option is not followed: `-i` evaluates the value, `-n` makes one name stand for another, `-a` reads an array.
 */
const DECLARES: Record<string, RegExp> = table({ export: /^$/, unset: /^-v$/, declare: /^-[xrg]+$/, typeset: /^-[xrg]+$/, local: /^-[xrg]+$/, readonly: /^-[xrg]+$/ });
const WRAPPERS = new Set(["env", "xargs", "nohup", "time", "nice", "timeout", "exec", "command", "builtin", "watch", "eval", "source", "."]);

/**
 * The one entry for shells: a script file run (with options that change nothing about what
 * runs), an inline program (`-c`), or anything else. A word after the script is the script's, not the shell's.
 */
const SHELL_OPTIONS: Record<string, { letters: string; long: readonly string[]; names: readonly string[] }> = table({
  bash: { letters: "euxvnE", long: ["--noprofile", "--norc"], names: ["errexit", "nounset", "pipefail", "xtrace", "verbose", "errtrace"] },
  sh: { letters: "euxvn", long: [], names: ["errexit", "nounset", "xtrace", "verbose"] },
  dash: { letters: "euxvn", long: [], names: ["errexit", "nounset", "xtrace", "verbose"] },
  zsh: { letters: "euxvnf", long: [], names: ["errexit", "nounset", "pipefail", "xtrace", "verbose"] },
  fish: { letters: "", long: [], names: [] }, ksh: { letters: "", long: [], names: [] },
});
/** `checks`: with `-n` the shell only checks the script's syntax. */
export type ShellEntry = { kind: "script"; script: string; at: number; checks?: true } | { kind: "inline"; program: number } | { kind: "other"; stdin: boolean } | undefined;
export function shellEntry(simple: SimpleCommand): ShellEntry {
  const [first = "", ...args] = simple.words;
  const shell = name(unmark(first).text);
  if (!SHELLS.has(shell)) return undefined;
  const known = SHELL_OPTIONS[shell]!;
  const plain = args.map((word) => unmark(word).text);
  let at = 0, checks = false;
  for (; at < plain.length; at++) {
    const word = plain[at]!;
    if (word === "--" && shell !== "fish" && shell !== "ksh") { at++; break; }
    if (known.long.includes(word)) continue;
    const group = /^[-+]([A-Za-z]+)$/.exec(word);
    // `-` reads the program from standard input; any other option not in the table is not followed.
    if (!group && /^[-+]/.test(word)) return { kind: "other", stdin: word === "-" };
    if (!group) break;
    const letters = group[1]!;
    // `-c` and `+c` alike: the next word is the program text (its index among the arguments).
    if (letters.includes("c")) return { kind: "inline", program: at + 1 };
    // `-o name`, also at the end of a group: `-euo pipefail`.
    const withName = letters.endsWith("o");
    const rest = withName ? letters.slice(0, -1) : letters;
    if (![...rest].every((letter) => known.letters.includes(letter))) return { kind: "other", stdin: letters.includes("s") };
    checks ||= rest.includes("n");
    if (withName) {
      const option = plain[at + 1];
      // zsh's `-o stdin` makes it read the program from standard input (R2-a).
      if (option === undefined || !known.names.includes(option)) return { kind: "other", stdin: shell === "zsh" && option === "stdin" };
      at++;
    }
  }
  if (at >= plain.length) return { kind: "other", stdin: true };
  return simple.kinds[at + 1] === "plain" ? { kind: "script", script: args[at]!, at: at + 1, ...(checks ? { checks } : {}) } : { kind: "other", stdin: false };
}

const ALWAYS_DANGEROUS = new Set(["sudo", "sudoedit", "doas", "su", "pkexec", "runuser", "systemd-run", "nsenter", "dd", "shutdown", "reboot", "halt", "mkfs"]);

/** Patterns for text we could not parse. Mirrors the structured checks below. */
const RAW_DANGEROUS = [
  /\brm\s+(?:\S+\s+)*?(?:-[A-Za-z]*[rR]|--recursive)/, /(?<![\w.-])(?:sudo|sudoedit|doas|pkexec|runuser|systemd-run|nsenter)(?![\w.-])/, /\bchmod\s+(?:-R|\S*7[0-7]7\b)/, /\bchown\s+-R/,
  /\bgit\s+reset\s+(?:\S+\s+)*--hard/, /\bgit\s+clean\s+\S*f/,
  /\bgit\s+push\b.*(?:--force|--m[iro]*(?![\w-])|\s-[^\s\-o]*f)/, /\bgit\s+push\b[^;&|\n]*\s["']?\+\S/,
  /\bfind\b.*\s-(?:delete|exec|execdir|ok)\b/, /\|\s*(?:sh|bash|zsh)\b/, /\bdd\s+if=/, /\bmkfs/,
  /with administrator privileges/,
  // Short common words: only where they stand as a command, at the start of the text, after a shell operator, or as a
  // whole quoted string (`os.system("reboot")`, `["su", "-"]`). `sock.shutdown(2)` is a word of a program's own code.
  /(?:^|[;&|(]\s*)(?:su|shutdown|reboot)(?=\s|$)/,
  /["'`]\s*(?:su|shutdown|reboot)(?:\s+(?:-\S*|now|root)[^"'`]*)?["'`]/,
];
export function rawTextIsDangerous(text: string): boolean {
  return RAW_DANGEROUS.some((pattern) => pattern.test(text));
}

const name = (word: string) => word.slice(word.lastIndexOf("/") + 1);
const options = (words: readonly string[]) => words.filter((word) => word.startsWith("-"));
const operands = (words: readonly string[]) => words.filter((word) => !word.startsWith("-"));
const hasShort = (words: readonly string[], letters: string) =>
  words.some((word) => /^-[A-Za-z]+$/.test(word) && [...letters].some((letter) => word.includes(letter)));
const read = (raw: string) => ({ raw, access: "read" as const });
const write = (raw: string) => ({ raw, access: "write" as const });
const removal = (raw: string) => ({ raw, access: "write" as const, removes: true as const });
/** Goes from here and is kept elsewhere: the name leaves its folder, and a link that is moved still leads where it did. */
const moved = (raw: string) => [removal(raw), write(raw)];
/** Where `sources` are put: a file of that name, or, when it is a folder, a name of theirs in it (`into`). */
const landing = (raw: string, sources: readonly string[]) => ({ ...write(raw), into: sources });
/**
 * What `cp` and `mv` take and where it lands: the target folder their options name (GNU's `-t`, read by `readArguments`
 * like any option, joined, grouped or as `--target-directory=`), else the last operand.
 */
function copying(files: readonly string[], folder?: string): { sources: string[]; target?: ReturnType<typeof landing> } {
  const sources = folder === undefined ? files.slice(0, -1) : [...files];
  const place = folder ?? files.at(-1);
  // With nothing to take, nothing is written: not the folder itself (`cp -S a.txt dir/` read GNU's way).
  return { sources, ...(place === undefined || !sources.length ? {} : { target: landing(place, sources) }) };
}

/**
 * The commands read two ways: as macOS's tool reads them and as GNU's does, where the two differ in
 * what an option takes and in where options end. macOS's options, from its manuals and `usage` lines (and cp's `-r`, which its manual leaves out), checked with
 * macOS 27.2.1's /bin/ls and /bin/cp: `flags` take no value, `values` take one (attached or the next word), `long` and
 * its abbreviations take one after `=`; getopt stops at the first operand. GNU's
 * reading is `readArguments` with GNU's options: options anywhere, and it is never dropped (what GNU refuses is not
 * modelled, and keeping a reading only adds facts). `POSIXLY_CORRECT`, which makes GNU stop at the first operand too, is
 * not modelled.
 */
const MACOS: Record<string, { flags: string; values: string; long?: string }> = {
  ls: { flags: "@ABCFGHILOPRSTUWXabcdefghiklmnopqrstuvwxy1%,", values: "D", long: "--color" },
  cp: { flags: "HLPRacfilNnprSsvXx", values: "" },
};
/** The operands macOS's tool reads, or undefined where it refuses the command (an option it does not have, a missing value). */
function macosOperands(command: string, args: readonly string[]): string[] | undefined {
  const grammar = MACOS[command]!;
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    if (word === "--") return args.slice(i + 1);
    if (word === "-" || !word.startsWith("-")) return args.slice(i);
    if (word.startsWith("--")) {
      if (grammar.long === undefined || !grammar.long.startsWith(word.split("=")[0]!)) return undefined;
      continue;
    }
    for (let j = 1; j < word.length; j++) {
      const letter = word[j]!;
      if (grammar.values.includes(letter)) { if (j + 1 === word.length && ++i === args.length) return undefined; break; }
      if (!grammar.flags.includes(letter)) return undefined;
    }
  }
  return [];
}
type Named = { raw: string; access: Access; guessed?: boolean; into?: readonly string[]; macos?: boolean };
/**
 * What the two readings name, together: what one lists or reads is a guess of that reading (it may be a value), certain
 * where the other names the same place too, which is known once the paths are resolved (`addPath`); a write either makes
 * is certain. Without macOS's reading, GNU's alone.
 */
function bothReadings(gnu: readonly Named[], macos: readonly Named[] | undefined): Named[] {
  if (macos === undefined) return [...gnu];
  const alone = (reading: readonly Named[], isMacos: boolean) => reading.map((path) => (path.access === "write" ? path : { ...path, guessed: true, macos: isMacos }));
  return [...alone(gnu, false), ...alone(macos, true)];
}
/** A word taken for a path because it looks like one, where the command does not say what it is. Written as a path, it is one. */
const looksOnly = (raw: string) => (writtenAsPath(unmark(raw).text) ? {} : { guessed: true });
/** A path of a call that is not modelled: it may be read, written or run. */
const guess = (raw: string) => ({ raw, access: "unknown" as const, ...looksOnly(raw) });
const list = (raw: string) => ({ raw, access: "list" as const });
/** The file a command runs. Its arguments stay unknown, also when one of them is that file again. */
const ran = (raw: string) => ({ raw, access: "run" as const, ...looksOnly(raw) });

/**
 * What an option's value is, for the commands we call read-only: text (`data`, `data2` takes two
 * values), a file that is read (`file`), a file that is written (`write`), a program (`exec`), or the folder files
 * are put in (`target`, for cp and mv). `optional` takes a value only when attached with `=`. `unclear` does so in one implementation and
 * takes the next word in another, so without `=` it is not followed. Options not listed take no value.
 * Where macOS's and GNU's tools read an option differently, the command is read both ways (`MACOS`, ls and cp).
 * The roles of the long options were checked against git, BSD grep and the macOS tools.
 */
type Role = "data" | "data2" | "optional" | "unclear" | "file" | "write" | "exec" | "target";
const GREP = { data: "-e --regexp -A -B -C -m --max-count --label --include --exclude --exclude-dir -d -D --binary-files --after-context --before-context", optional: "--color --colour", unclear: "--context", file: "-f --file --exclude-from" };
const OPTION_ROLES: Record<string, Partial<Record<Role, string>>> = table({
  grep: GREP, egrep: GREP, fgrep: GREP,
  rg: {
    data: "-e --regexp -A -B -C -m --max-count -g --glob --iglob -t --type -T --type-not -j --threads -M --max-columns -d --max-depth -r --replace -E --encoding --sort --sortr --color --colors --context --after-context --before-context",
    file: "-f --file --ignore-file", exec: "--pre --hostname-bin",
  },
  jq: { data: "--indent", data2: "--arg --argjson", file: "-f --from-file -L", exec: "--slurpfile --rawfile" },
  sort: { data: "-k --key -t --field-separator -S --buffer-size -T --temporary-directory --parallel --batch-size --sort", file: "--files0-from --random-source", write: "-o --output", exec: "--compress-program" },
  uniq: { data: "-f --skip-fields -s --skip-chars -w --check-chars" },
  head: { data: "-n --lines -c --bytes" }, tail: { data: "-n --lines -c --bytes -s --sleep-interval --pid" },
  cut: { data: "-d --delimiter -f --fields -c --characters -b --bytes --output-delimiter" },
  wc: { file: "--files0-from" },
  du: { data: "-d --max-depth -B --block-size -t --threshold --exclude --time-style", file: "--files0-from -X --exclude-from" },
  // GNU's: macOS's ls is read its own way too (`MACOS`).
  ls: { data: "-I --ignore --hide -w --width -T --tabsize --block-size --format --sort --time --time-style --indicator-style --quoting-style", optional: "--color" },
  stat: { data: "-c --format --printf" },
  tree: { data: "-L -P -I --charset --filelimit --sort --timefmt", write: "-o" },
  less: { write: "-o -O --log-file --LOG-FILE" }, more: {},
  file: { file: "-f --files-from -m --magic-file", exec: "-C --compile" },
  diff: { data: "-U -C -I --ignore-matching-lines -x --exclude -W --width --label -F --show-function-line --tabsize", optional: "--color --unified --context", file: "--from-file --to-file -X --exclude-from" },
  column: { data: "-s --separator -c --output-width -o --output-separator -N -H -R -W -E -O --table-columns" },
  nl: { data: "-b -d -f -h -i -l -n -s -v -w" },
  // GNU: the target folder, and the suffix of a backup. macOS's cp takes `-S` with no value (sparse files), so the word after
  // it is read as a file, which also covers GNU's reading; in a group (`-vSt`) the rest is GNU's suffix. macOS's mv has no
  // `-S`. Any other option with a value takes it after `=` (`--backup=numbered`, `--preserve=mode`).
  cp: { target: "-t --target-directory", data: "-S --suffix", optional: "--parents" }, mv: { target: "-t --target-directory", data: "-S --suffix" },
  touch: { data: "-t -d --date --time -A", file: "-r --reference" }, mkdir: { data: "-m --mode" },
  ln: { target: "-t --target-directory", data: "-S --suffix" }, install: { target: "-t --target-directory", data: "-m --mode -o --owner -g --group -S --suffix -B -f" },
  curl: { data: "-A -b -c -C -d -D -e -E -F -H -K -m -P -Q -r -t -T -u -U -w -x -X -y -Y -z", write: "-o --output" },
  wget: { data: "-a -A -B -D -e -i -I -l -o -P -Q -R -t -T -U -w -X", write: "-O --output-document" },
  git: {
    data: "-n -L -S -G --since --after --until --before --author --committer --grep --date --max-count --skip --diff-filter --word-diff-regex --inter-hunk-context --sort --contains --points-at --merged --no-merged --encoding",
    optional: "-U --unified --format --pretty --stat --abbrev --color --word-diff --find-renames --find-copies --relative --decorate",
    file: "-O --pathspec-from-file", write: "--output", exec: "--ext-diff",
  },
});
const roleCache = new Map<string, Map<string, Role>>();
function roles(command: string): Map<string, Role> {
  let found = roleCache.get(command);
  if (!found) {
    found = new Map();
    for (const [role, names] of Object.entries(OPTION_ROLES[command] ?? {})) for (const option of names.split(" ")) found.set(option, role as Role);
    roleCache.set(command, found);
  }
  return found;
}
/**
 * GNU tools accept any unambiguous beginning of a long option: `--out` is `--output`. We do not
 * work out which option is meant; an abbreviation of an option that takes a value is not followed.
 */
function abbreviates(table: Map<string, Role>, option: string): boolean {
  if (option.length < 3 || table.has(option)) return false;
  for (const known of table.keys()) if (known.startsWith(option)) return true;
  return false;
}

interface Arguments {
  operands: string[];
  /** Files named by options. */
  paths: { raw: string; access: Access }[];
  /** Options with a role that were present, by their listed name. */
  seen: Set<string>;
  /** The folder a `target` option names (cp and mv). */
  target?: string;
  /** The values attached to options that are not followed (`--targ=x`): what they name is not known. */
  unread: string[];
  opaque?: string;
}
/** Splits the arguments of a read-only command into operands and what its options name. */
function readArguments(command: string, args: readonly string[]): Arguments {
  const table = roles(command);
  const result: Arguments = { operands: [], paths: [], seen: new Set(), unread: [] };
  const take = (option: string, role: Role, attached: string | undefined, index: number): number => {
    result.seen.add(option);
    if (role === "exec") { result.opaque ??= `${option} runs a program`; return index; }
    if (role === "optional") return index;
    if (role === "unclear") {
      // Without `=`, one implementation takes the next word as the value and another does not. Both
      // readings only work when that word is a number, and then it is the value or the pattern, never
      // a file we care about: it is skipped and the command asks. Otherwise only "no value" works.
      if (attached !== undefined || !/^\d+$/.test(args[index + 1] ?? "")) return index;
      result.opaque ??= `${option} without = is read differently by different tools`;
      return index + 1;
    }
    const value = attached ?? args[++index];
    if (role === "data2") index++;
    if (value !== undefined && role === "file") result.paths.push(read(value));
    if (value !== undefined && role === "write") result.paths.push(write(value));
    if (value !== undefined && role === "target") result.target = value;
    return index;
  };
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    if (word === "--") { result.operands.push(...args.slice(i + 1)); break; }
    if (word === "-" || !word.startsWith("-")) { result.operands.push(word); continue; }
    if (word.startsWith("--")) {
      const equals = word.indexOf("=");
      const option = equals === -1 ? word : word.slice(0, equals);
      const attached = equals === -1 ? undefined : word.slice(equals + 1);
      const role = table.get(option);
      if (role) i = take(option, role, attached, i);
      else if (abbreviates(table, option)) { result.opaque ??= `${option} is an abbreviated option`; if (attached !== undefined) result.unread.push(attached); }
      // A long option we do not know, with a value that looks like a file: we cannot tell what it does with it.
      else if (attached !== undefined && looksLikePath(attached)) { result.opaque ??= `${option} has a file-like value`; result.unread.push(attached); }
      continue;
    }
    for (let j = 1; j < word.length; j++) {
      const option = `-${word[j]}`;
      const role = table.get(option);
      if (!role) continue;
      i = take(option, role, word.slice(j + 1) || undefined, i);
      break;
    }
  }
  return result;
}

/**
 * A sed script that only filters text: substitutions with any delimiter and the flags g, p, i, I, m, M
 * and a number; y; the commands p d q D G H h g N n P x = l; a, i, c with their text. Anything else
 * (r, w, e, the w and e flags, labels and branches) is not followed.
 */
function plainSedScript(script: string): boolean {
  const address = String.raw`(?:\d+|\$|/(?:\\.|[^/\\\n])*/)`;
  const head = new RegExp(String.raw`[\s;{}]*(?:${address}(?:,(?:\+?\d+|\$|/(?:\\.|[^/\\\n])*/))?)?[ \t]*!?[ \t]*`, "y");
  const tail = /[ \t]*(?:[;}\n]|$)/y;
  let position = 0;
  for (;;) {
    head.lastIndex = position;
    head.exec(script);
    position = head.lastIndex;
    if (position >= script.length) return true;
    const command = script[position]!;
    if (command === "s" || command === "y") {
      const delimiter = script[position + 1];
      if (!delimiter || /[\s\\]/.test(delimiter)) return false;
      let index = position + 2;
      let seen = 0;
      for (; index < script.length && seen < 2; index++) {
        if (script[index] === "\\") index++;
        else if (script[index] === "\n") return false;
        else if (script[index] === delimiter) seen++;
      }
      if (seen < 2) return false;
      if (command === "s") while (index < script.length && /[gpiImM0-9]/.test(script[index]!)) index++;
      position = index;
    } else if ("aic".includes(command)) {
      const end = script.indexOf("\n", position);
      position = end === -1 ? script.length : end;
    } else if ("pdqDGHhgNnPx=l".includes(command)) {
      position++;
      if (command === "q") while (/\d/.test(script[position] ?? "")) position++;
    } else return false;
    tail.lastIndex = position;
    if (!tail.exec(script)) return false;
    position = tail.lastIndex;
  }
}

function sedCommand(args: readonly string[]): CommandAnalysis {
  const scripts: string[] = [];
  const operandWords: string[] = [];
  let inPlace = false;
  let opaque: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    let match: RegExpExecArray | null;
    if (word === "--") { operandWords.push(...args.slice(i + 1)); break; }
    if (word === "-" || !word.startsWith("-")) operandWords.push(word);
    else if (word === "--expression") scripts.push(args[++i] ?? "");
    else if (word.startsWith("--expression=")) scripts.push(word.slice("--expression=".length));
    else if (word === "--in-place" || word.startsWith("--in-place=")) inPlace = true;
    else if (/^--(?:quiet|silent|regexp-extended|posix|null-data|unbuffered|separate|debug|sandbox)$/.test(word)) continue;
    else if ((match = /^-[nErsuz]*e(.*)$/.exec(word))) scripts.push(match[1] || (args[++i] ?? ""));
    else if (/^-[nErsuz]*i/.test(word)) inPlace = true;
    else if (/^-[nErsuz]+$/.test(word)) continue;
    else opaque ??= `sed option ${word}`;
  }
  // BSD `sed -i ''` passes an empty suffix.
  const files = operandWords.filter((word) => word !== "");
  if (!scripts.length) scripts.push(files.shift() ?? "");
  if (!scripts.every((script) => plainSedScript(unmark(script).text))) opaque ??= "a sed script that is more than a plain filter";
  return { kind: inPlace ? "file" : "readonly", paths: files.map((raw) => (inPlace ? write(raw) : read(raw))), embedded: [], opaque };
}
const notNumber = (word: string) => !/^[+-]?\d+[A-Za-z]?$/.test(word);

function embeddedPaths(word: string): string[] {
  return word.match(/~\/[\w./-]+|[\w./-]*\.[\w.-]+/g) ?? [];
}

function dangerous(command: string, args: readonly string[], piped: boolean): boolean {
  if (ALWAYS_DANGEROUS.has(command) || command.startsWith("mkfs")) return true;
  if (command === "rm") return hasShort(args, "rR") || args.includes("--recursive");
  if (command === "chmod") return hasShort(args, "R") || args.includes("--recursive") || args.some((word) => /^[0-7]?7[0-7]7$|^[0-7]?66[67]$|[ao]\+\w*w/.test(word));
  if (command === "chown" || command === "chgrp") return hasShort(args, "R") || args.includes("--recursive");
  if (command === "find") return args.some((word) => /^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/.test(word));
  if (command === "git") {
    const [sub, ...rest] = operands(args);
    if (sub === "reset") return args.includes("--hard");
    if (sub === "clean") return hasShort(args, "f") || args.includes("--force");
    // `-f` also stands among other short options (`-uf`), up to `-o`, which takes the rest as its value. `--mirror` makes the
    // remote the same as here, by force and by deleting; git takes it cut short, and has no other option that starts so.
    if (sub === "push") return args.some((word) => /^-[^-o]*f/.test(word) || word.startsWith("--force") || (word.length > 2 && "--mirror".startsWith(word)) || word.startsWith("+"));
    // `git restore` puts back files in the work tree, and their changes are lost, unless it is told only to take them out of
    // the next commit. `git checkout <name>` names a branch as often as a file: only `--` or `.` say it is files.
    const unstages = (args.includes("--staged") || hasShort(args, "S")) && !args.includes("--worktree") && !hasShort(args, "W");
    if (sub === "checkout" || sub === "restore") return args.includes("--") || rest.includes(".") || (sub === "restore" && !unstages);
    if (sub === "branch") return args.includes("-D");
  }
  return false;
}

/** How deep program text in program text is followed: deeper text is still asked about, and a chain of `eval` stays cheap. */
const PROGRAM_DEPTH = 4;
/**
 * Program text a shell is given, judged by the same parser as a line of its own, so that a word in it is not a command.
 * An unknown program's words are not looked at here: `sh -c 'make reboot'` names a target. (That part is a patch:
 * at the top of a line `carriesDangerous` still does, for `rtk sudo …`.)
 */
function runsDangerous(text: string, depth: number): boolean {
  if (depth >= PROGRAM_DEPTH) return false;
  return parseShell(text).commands.some((inner) => {
    const [first = "", ...args] = inner.words;
    const command = name(unmark(first).text);
    if (dangerous(command, args, inner.piped)) return true;
    return (WRAPPERS.has(command) || SHELLS.has(command)) && analyzeCommand(inner, depth + 1).kind === "dangerous";
  });
}

/** A wrapper or inline program that carries a dangerous command: `command rm -rf x`, `sh -c "rm -rf x"`. */
function carriesDangerous(args: readonly string[], piped: boolean): boolean {
  return rawTextIsDangerous(args.join(" ")) || args.some((word, index) => dangerous(name(word), args.slice(index + 1), piped));
}

/**
 * The standard wrappers that only run the command after them: with their usual options only, they are
 * taken off and the command inside is judged, also by the user's rules. `env` hands its NAME=value words on as
 * assignments, which are judged as any in front of a command. Anything else stays a wrapper not followed.
 */
const STANDARD_WRAPPERS: Record<string, (args: readonly string[]) => number | undefined> = table({
  time: (args) => (args[0] === "-p" ? 1 : args[0]?.startsWith("-") ? undefined : 0),
  nohup: (args) => (args[0]?.startsWith("-") ? undefined : 0),
  // zsh: runs the command after it with its words not expanded as globs (as Claude Code takes it off).
  noglob: () => 0,
  nice: (args) => {
    if (args[0] === "-n" && /^-?\d+$/.test(args[1] ?? "")) return 2;
    if (/^(?:-n?-?\d+|--adjustment=-?\d+)$/.test(args[0] ?? "")) return 1;
    return args[0]?.startsWith("-") ? undefined : 0;
  },
  timeout: (args) => {
    let at = 0;
    for (; args[at]?.startsWith("-"); at++) {
      const option = args[at]!;
      if (option === "-s" || option === "-k") at++;
      else if (!/^(?:--signal=\S+|--kill-after=\S+|--foreground|--preserve-status|-v|--verbose)$/.test(option)) return undefined;
    }
    return /^\d+(?:\.\d+)?[smhd]?$/.test(args[at] ?? "") ? at + 1 : undefined;
  },
  env: (args) => {
    let at = 0;
    while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(args[at] ?? "")) at++;
    // With no command after it, env is no wrapper: it shows the environment.
    return args[at] === undefined || args[at]!.startsWith("-") ? undefined : at;
  },
});

/**
 * git's own options before its subcommand (`git -C dir push`, `git --no-pager log`), as the sandbox reads them for a
 * push (`policy.ts`): `keep` holds the indexes of the words left once they are taken off, `dir` the directory of
 * `-C`, where the rest runs. `hides` says why the options are not followed: `-c` can make git run another program
 * (an alias, a pager, an ssh command), and `--git-dir`, `--work-tree` and the like change which repository it is.
 * `undefined` when there is none.
 */
const GIT_HIDES = new Set(["-c", "--config-env", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--bare", "--super-prefix"]);
const GIT_ALONE = new Set(["--no-pager", "-P", "--paginate", "-p", "--no-optional-locks", "--literal-pathspecs", "--glob-pathspecs", "--noglob-pathspecs", "--icase-pathspecs", "--no-replace-objects"]);
export function gitOptions(words: readonly string[]): { keep: number[]; dir?: string; hides?: string } | undefined {
  if (name(unmark(words[0] ?? "").text) !== "git" || !unmark(words[1] ?? "").text.startsWith("-")) return undefined;
  const keep = [0];
  let dir: string | undefined;
  let at = 1;
  for (; at < words.length; at++) {
    const { text, kind } = unmark(words[at]!);
    if (!text.startsWith("-")) break;
    if (GIT_ALONE.has(text)) continue;
    // Any other option (`--version`, `--help`) is judged as before.
    if (GIT_HIDES.has(text.split("=")[0]!)) return { keep, hides: `git ${text.split("=")[0]} is not followed` };
    if (text !== "-C") return undefined;
    const value = words[at + 1] === undefined ? undefined : unmark(words[at + 1]!);
    if (kind !== "plain" || !value || value.kind !== "plain" || dir !== undefined) return { keep, hides: "git -C with a directory that is not followed" };
    dir = value.text;
    at++;
  }
  for (; at < words.length; at++) keep.push(at);
  return dir === undefined ? { keep } : { keep, dir };
}

/**
 * The command as written, and what each standard wrapper taken off leaves of it, outermost first: rules hold
 * on every one. No rule makes a program a wrapper.
 */
export function unwrapLayers(simple: SimpleCommand): SimpleCommand[] {
  const layers = [simple];
  let current = simple;
  for (;;) {
    const [first = "", ...args] = current.words;
    const skip = current.kinds[0] === "plain" ? STANDARD_WRAPPERS[name(unmark(first).text)]?.(args.map((word) => unmark(word).text)) : undefined;
    // A wildcard or a variable among the wrapper's own words may become several words or none: where its command starts
    // is then not known (`timeout -s * 5 ls`).
    if (skip === undefined || current.kinds.slice(1, skip + 1).some((kind) => kind !== "plain")) return layers;
    // `env NAME=value cmd` hands its assignments on: they are judged as any in front of a command.
    const handed = name(first) === "env" ? args.slice(0, skip).map((word) => unmark(word).text) : [];
    // With no command after it, a wrapper runs nothing (`time`, `nohup`, `timeout 5`): what is left is empty.
    const words = current.words.slice(skip + 1);
    current = {
      ...current, words, kinds: current.kinds.slice(skip + 1), text: words.join(" "),
      assignments: [...current.assignments, ...handed.map((word) => word.split("=")[0]!)],
      values: [...current.values, ...handed.map((word) => word.slice(word.indexOf("=") + 1))],
    };
    layers.push(current);
  }
}



/**
 * A program the core does not know may run the rest of its words as a command (`caffeinate git push`, `stdbuf -o0 git
 * push`, `rtk bypass git push`): the first later word that names a program the core knows, or where a deny or ask rule
 * of the user's matches, starts that command, which is then judged as a runner's. Not a list
 * of wrappers: any unknown program is read this way, and the command inside only ever makes the line stricter. A
 * script given by its path (`./tests/run.sh git push`) runs its own code, so for it only the user's rules start one:
 * a known program among its arguments would undo the scripts rule. `asked` holds the prefixes of the deny and
 * ask rules. A payload in one quoted word, after a wrapper word or built by the program itself is not seen.
 */
export function unknownRunner(words: readonly string[], asked: readonly (readonly string[])[]): { runner: readonly string[]; inner: readonly string[] } | undefined {
  const text = words.map((word) => unmark(word).text);
  const first = text[0] ?? "";
  if (!first || isKnownProgram(first) || SHELLS.has(name(first)) || name(first) in INLINE_FLAGS) return undefined;
  const script = first.includes("/");
  const ruled = (at: number) => asked.some((prefix) => prefix.length > 0 && at + prefix.length <= text.length && prefix.every((word, index) => (index === 0 ? name(text[at]!) : text[at + index]) === word));
  for (let at = 1; at < text.length; at++) {
    const word = text[at]!;
    if (word.startsWith("-") || word.includes("=")) continue;
    if ((!script && isKnownProgram(word)) || ruled(at)) return { runner: words.slice(0, at), inner: words.slice(at) };
  }
  return undefined;
}

// What a word may name: the word itself (an option never looks like a path); what follows `name=` (`--out=x`,
// `out=x`, `PREFIX=x`), only with a name before the `=`, so that a message or an address is not cut at an `=` in it
// (`git commit -m "fix: redirect=/dashboard"`, `open "https://…?file=.env"`), and again in what follows when that
// starts with a name and `=` too (`--from-file=cfg=/etc/hosts`); else what follows a short option's letter when it
// is written as a path (`-o/etc/x`, `-o~/x`, `-o/etc/x=1`), and what follows its letters when that starts with `~` or
// `.` (`-xc~/x`, `-i.env`, `-xf.env`). After letters run together a `/` is not read: `-czf/etc/x` and `-Iinclude/x`
// look alike, and the second names a folder in the project. A lone `/` is a separator (`awk -F/`, `sort -t/`), not
// the root: a rule added to this reading, a patch; `-C/` is not read either.
export function readings(word: string): string[] {
  const named = NAMED.exec(word);
  if (named) return [...new Set([word, word.slice(named[0].length), word.slice(NAMES.exec(word)![0].length)])];
  if (!/^-[A-Za-z]/.test(word)) return [word];
  const attached = word.slice(2);
  const after = /^-[A-Za-z]+([~.].*)/s.exec(word)?.[1];
  return [...new Set([word, writtenAsPath(attached) && unmark(attached).text !== "/" ? attached : word, after ?? word])];
}

/** Programs that run the file they are given, apart from the interpreters whose inline code is known (`INLINE_FLAGS`). */
const RUNS_FILE = new Set(["tsx", "ts-node"]);
/** Interpreters whose first word may name something to do (`node inspect`, `bun test`), not a file: only a path counts there. */
const HAS_SUBCOMMANDS = new Set(["node", "deno", "bun"]);
/** Options of an interpreter that take no value and name no other file: after them the next word is the file it runs. One not here leaves that open. */
const PLAIN_OPTIONS: Record<string, RegExp> = table({
  python: /^-[bBdEiIOPqsSuv]+$/, python3: /^-[bBdEiIOPqsSuv]+$/,
  node: /^--(?:no-warnings|enable-source-maps)$/,
});

/**
 * Which file a command certainly runs: where it stands among the words. The one answer to that question; `undefined` where
 * it is not certain (`python3 -X dev x.py`, `bun run x.ts`, `bash -n x.sh`, a glob), and the file is then an argument like any other, of
 * which nothing is known. That only makes a question say less, it never leaves one out (`judgedUse`).
 */
export function runsFile(simple: SimpleCommand): number | undefined {
  const entry = shellEntry(simple);
  if (entry) return entry.kind === "script" && !entry.checks ? entry.at : undefined;
  const first = unmark(simple.words[0] ?? "").text, program = name(first);
  const interprets = program in INLINE_FLAGS;
  // An interpreter named by its path (`/usr/bin/python3`) is the program that runs, not a file the call touches.
  if (!interprets && !RUNS_FILE.has(program)) return first.includes("/") && simple.kinds[0] === "plain" ? 0 : undefined;
  const next = simple.words.findIndex((word, index) => index > 0 && !PLAIN_OPTIONS[program]?.test(word));
  const word = simple.words[next];
  if (word === undefined || word.startsWith("-") || simple.kinds[next] !== "plain") return undefined;
  // The first word after options is the file, whatever it looks like (`python3 pre-commit`, `php artisan`), but not where it may be a subcommand.
  return (interprets && !HAS_SUBCOMMANDS.has(program)) || looksLikePath(word) ? next : undefined;
}

export function analyzeCommand(simple: SimpleCommand, depth = 0): CommandAnalysis {
  const [first = "", ...args] = simple.words;
  const command = name(first);
  const none: CommandAnalysis = { kind: "unknown", paths: [], embedded: [] };
  if (!first) return { ...none, kind: "readonly" };
  // git's options before its subcommand: the rest is judged as if they were not there, in the directory of `-C`.
  const git = gitOptions(simple.words);
  if (git?.hides) return { ...none, opaque: git.hides, paths: args.filter(looksLikePath).map(guess) };
  if (git) {
    const words = git.keep.map((index) => simple.words[index]!);
    const inner = analyzeCommand({ ...simple, words, kinds: git.keep.map((index) => simple.kinds[index]!), text: words.join(" ") });
    const dir = git.dir;
    if (dir === undefined) return inner;
    const relative = (raw: string) => !/^[/~]/.test(unmark(raw).text);
    if ([...inner.paths.map((path) => path.raw), ...inner.embedded].some((raw) => relative(raw) && unmark(raw).kind !== "plain")) return { ...none, opaque: "git -C with a path that is not followed", paths: args.filter(looksLikePath).map(guess) };
    const at = (raw: string) => (relative(raw) ? `${dir}/${unmark(raw).text}` : raw);
    // git reads its repository there; any other subcommand may change it (commit, stash), as an unknown command is taken.
    const repository = inner.kind === "readonly" ? read(dir) : guess(dir);
    return { ...inner, paths: [repository, ...inner.paths.map((path) => ({ ...path, raw: at(path.raw) }))], embedded: inner.embedded.map(at) };
  }
  if (dangerous(command, args, simple.piped)) return { ...none, kind: "dangerous", paths: args.filter(looksLikePath).map(command === "rm" ? removal : write) };
  // A builtin whose words are code, or that changes what later words run: not followed, as eval is (see `runsCode`).
  if (runsCode(command, args)) return { ...none, opaque: "a builtin that runs or defines code", paths: args.filter(looksLikePath).map(guess) };
  // A shell: what reaches its standard input runs, unless it runs a script file and the input is only the
  // script's data. Any other shell form is not followed.
  const entry = shellEntry(simple);
  if (entry?.kind === "other") {
    const input = simple.piped || simple.heredoc === true || simple.redirects.some((redirect) => !redirect.write);
    if (input && entry.stdin) return { ...none, kind: "dangerous" };
    if (carriesDangerous(args, simple.piped)) return { ...none, kind: "dangerous" };
    return { ...none, opaque: "a shell with options that are not followed", paths: args.filter(looksLikePath).map(guess) };
  }
  // `test -f a`, `[ -d src ]`, `[[ -e x ]]`: a unary file test only looks at a name; any other test is not followed.
  if (command === "test" || command === "[") {
    const operandsOf = command === "[" ? (args.at(-1) === "]" ? args.slice(0, -1) : undefined) : args;
    const test = operandsOf && (operandsOf[0] === "!" ? operandsOf.slice(1) : operandsOf);
    if (test && test.length === 2 && /^-[efdrwxsLh]$/.test(test[0]!)) return { ...none, kind: "readonly", paths: [list(test[1]!)] };
    return { ...none, opaque: "a test that is not a file test" };
  }
  // `export NAME=value` sets a variable and touches no file: the value is not a path. A variable that changes which program runs is caught where assignments are judged.
  const declares = DECLARES[command];
  if (declares) {
    // A value with $ or a backquote may be evaluated, even quoted (an integer variable such as OPTIND does).
    const plain = args.every((word) => (/^[-+]/.test(word) ? declares.test(word) : /^[A-Za-z_][A-Za-z0-9_]*(?:=[^$`]*)?$/s.test(unmark(word).text)));
    return plain ? { ...none, kind: "readonly" } : { ...none, opaque: `${command} with an option or a name that is not followed` };
  }
  const wrapper = WRAPPERS.has(command);
  // Where the program text of `sh -c "…"` or `node -e "…"` stands: it is asked about as a program, and is not a path.
  const program = wrapper ? -1 : entry?.kind === "inline" ? entry.program : entry ? 0 : args.findIndex((word) => INLINE_FLAGS[command]?.has(word)) + 1;
  if (wrapper || program > 0) {
    const code = entry?.kind === "inline" ? args[program] : command === "eval" ? args.join(" ") : undefined;
    const kind = carriesDangerous(args, simple.piped) || (code !== undefined && runsDangerous(unmark(code).text, depth)) ? "dangerous" : wrapper ? "wrapper" : "inline-code";
    // `python3 x.py -c y`: the option is the script's, but the line is still taken for inline code.
    const runs = wrapper ? undefined : runsFile(simple);
    return { ...none, kind, paths: args.flatMap((word, index): Named[] => (index === program ? [] : index + 1 === runs ? [ran(word)] : looksLikePath(word) ? [guess(word)] : [])) };
  }

  // `set -euo pipefail`: options that only make a script stop on errors or print what runs.
  if (command === "set" && onlySafeSetOptions(args)) return { ...none, kind: "readonly" };
  // Asking a program on the PATH for its version runs nothing else.
  if (args.length === 1 && args[0] === "--version" && !first.includes("/")) return { ...none, kind: "readonly" };

  if (command === "cd") {
    const word = args[0] ?? "~";
    // The decoded target is for the checks and for `cd`; the path keeps the word as it came, mark included, and is read
    // as the folder that `cd` is followed to: a quoted `~` as the home folder.
    const { text: target, kind } = unmark(word);
    // Only `cd` and `cd <path>` are followed; options, `-`, `~-`, `~user` and globs are not.
    const followed = args.length <= 1 && kind === "plain" && simple.assignments.length === 0 && !target.startsWith("-") && !/^~[^/]/.test(target);
    return { kind: "readonly", paths: followed ? [list(homeReading(word))] : [], cd: target, embedded: [], opaque: followed ? undefined : "a cd that is not followed" };
  }
  if (NO_PATH_READONLY.has(command)) return { ...none, kind: "readonly" };
  if (ONLY_SHOWS[command]?.(args.map((word) => unmark(word).text))) return { ...none, kind: "readonly" };
  if (command === "sed") return sedCommand(args);
  if (command === "find") {
    const end = args.findIndex((word) => word.startsWith("-") || word === "!" );
    const roots = end === -1 ? args : args.slice(0, end);
    return { ...none, kind: "readonly", paths: (roots.length ? roots : ["."]).map(list) };
  }

  const parsed = readArguments(command, args);
  /** Read-only unless one of its options writes a file. */
  const reader = (paths: { raw: string; access: Access }[]): CommandAnalysis => {
    const all = [...paths, ...parsed.paths];
    return { ...none, kind: all.some((item) => item.access === "write") ? "file" : "readonly", paths: all, opaque: parsed.opaque };
  };
  if (command === "uniq") {
    // `uniq input output`: the second operand is written.
    return reader(parsed.operands.filter(notNumber).map((file, index) => (index === 1 ? write(file) : read(file))));
  }
  if (READS_ARGUMENTS.has(command)) return reader(parsed.operands.filter(notNumber).map(read));
  if (command === "ls") {
    // ls lists the folder it runs in when it is given none, in either reading.
    const listed = (words: readonly string[]) => (words.length ? words : ["."]).map(list);
    const theirs = macosOperands("ls", args);
    return reader(bothReadings(listed(parsed.operands), theirs && listed(theirs)));
  }
  if (LISTS_ARGUMENTS.has(command)) return reader((parsed.operands.length || command === "basename" || command === "dirname" ? parsed.operands : ["."]).map(list));
  if (PATTERN_THEN_PATHS.has(command)) {
    const explicitPattern = ["-e", "--regexp", "-f", "--file", "--from-file"].some((option) => parsed.seen.has(option));
    const rest = parsed.operands.slice(explicitPattern ? 0 : 1);
    const recursive = command === "rg" || hasShort(args, "rR") || args.includes("--recursive");
    return reader((rest.length || !recursive ? rest : ["."]).map(read));
  }
  if (command === "git") {
    if (args[0] === "-C" || args[0]?.startsWith("--git-dir") || args[0]?.startsWith("--work-tree")) return unknownCommand(simple);
    const [sub, ...rest] = parsed.operands;
    if (sub && GIT_NETWORK.has(sub)) return { ...none, kind: "network" };
    if (sub === "branch" && (rest.length > 0 || options(args).some((word) => !/^(-a|-r|-v|-vv|--list|--all|--remotes|--show-current)$/.test(word)))) return unknownCommand(simple);
    if (sub === "remote" && rest.length > 0) return unknownCommand(simple);
    if (sub === "reflog" && rest[0] !== undefined && !GIT_REFLOG_READS.has(rest[0])) return unknownCommand(simple);
    if (!sub || !GIT_READONLY.has(sub)) return unknownCommand(simple);
    // `check-ignore` is asked about names; it opens none of them.
    if (sub === "check-ignore") return reader([read("."), ...rest.map(list)]);
    // `git <cmd> [<revision>…] [--] [<path>…]` says what a word is. After `--`, after `<revision>:`, and with
    // `--no-index`, it is a file; so is every word of a subcommand that takes no revisions (`status`, `ls-files`).
    // A file's word is a path whatever it looks like (`docs`). Otherwise a word before `--` is a revision, no path
    // at all; with no `--`, git itself would have to look whether `docs/topic` is a branch or a file: a guess.
    const split = args.indexOf("--");
    const files = new Set(split === -1 ? [] : args.slice(split + 1));
    const onlyPaths = GIT_PATHS_ONLY.has(sub) || args.includes("--no-index");
    return reader([read("."), ...rest.flatMap((word) => {
      if (onlyPaths || files.has(word)) return [read(word)];
      if (word.includes(":")) return [read(word.slice(word.indexOf(":") + 1))];
      if (!looksLikePath(word)) return [];
      if (writtenAsPath(unmark(word).text)) return [read(word)];
      return split === -1 ? [{ ...read(word), guessed: true }] : [];
    })]);
  }

  // What is removed is marked as such: `rmdir`, `rm`, `unlink`, and what `trash` and `mv` take away.
  if (command === "rmdir" || command === "rm" || command === "unlink") return { ...none, kind: "file", paths: operands(args).map(removal) };
  if (command === "trash") return { ...none, kind: "file", paths: operands(args).flatMap(moved) };
  if (WRITES_ARGUMENTS.has(command)) return { ...none, kind: "file", paths: [...parsed.operands.map(write), ...parsed.paths] };
  if (command === "mv" || command === "cp") {
    // GNU's `--parents` puts each file under its whole path: not modelled (rare, GNU's only), so read as not followed.
    if (parsed.seen.has("--parents")) parsed.opaque ??= "--parents puts each file under its whole path";
    // An option that is not followed (an abbreviation, `--target=x`): which word is a source and which the target is not
    // known, so every word is a guess, and only an exact rule covers the line.
    if (parsed.opaque) return { ...none, kind: "file", paths: [...parsed.operands, ...(parsed.target === undefined ? [] : [parsed.target]), ...parsed.unread].map(guess), opaque: parsed.opaque };
    const copy = ({ sources, target }: ReturnType<typeof copying>) => [...(command === "mv" ? sources.flatMap(moved) : sources.map(read)), ...(target ? [target] : [])];
    if (command === "mv") return { ...none, kind: "file", paths: copy(copying(parsed.operands, parsed.target)) };
    const macos = macosOperands("cp", args);
    const theirs = macos && copying(macos);
    // macOS copies what is in a folder written with a final slash, not the folder: into the target itself (`cp -R x/ .git/`).
    const contents = theirs?.target && theirs.sources.some((word) => unmark(word).text.endsWith("/")) ? [write(theirs.target.raw)] : [];
    return { ...none, kind: "file", paths: bothReadings(copy(copying(parsed.operands, parsed.target)), theirs && [...copy(theirs), ...contents]) };
  }

  const sub = operands(args)[0];
  if (NETWORK.has(command) || (sub !== undefined && PACKAGE_MANAGERS[command]?.has(sub))) {
    return { ...none, kind: "network", paths: args.filter(looksLikePath).map(unmodelled(first, args)) };
  }

  // A program we do not know may run what follows it (rtk, uv run, mise exec…): a dangerous command among its
  // arguments is dangerous, and a rule that allows the program does not let it through.
  if (carriesDangerous(args, simple.piped)) return { ...none, kind: "dangerous", paths: args.filter(looksLikePath).map(guess) };
  return unknownCommand(simple);
}

/** A name before `=`: an option's (`--out=`, `-o=`) or a word's (`out=`, `PREFIX=`); a message or an address has none. */
const NAMED = /^-{0,2}[A-Za-z_][\w.-]*=/;
/** Names and `=` one after another (`--from-file=cfg=`): only what follows the last is read again, not every step. */
const NAMES = /^-{0,2}[A-Za-z_][\w.-]*=(?:[A-Za-z_][\w.-]*=)*/;

/**
 * What a saved rule for the scripts of a folder is about: the script given to a shell, or the program itself where it is
 * named by its path, an interpreter too (`.venv/bin/python -m pytest`), whatever file that then runs.
 */
export function ruledByFolder(simple: SimpleCommand): string | undefined {
  const entry = shellEntry(simple), first = simple.words[0] ?? "";
  if (entry) return entry.kind === "script" ? entry.script : undefined;
  return simple.kinds[0] === "plain" && first.includes("/") ? first : undefined;
}

/**
 * The words of a command that needs a rule which name what it certainly changes. A protected file among them is asked
 * about as changed, and the command then runs where the change works; what is not named here is only possibly changed.
 */
function changed(first: string, args: readonly string[]): readonly string[] {
  const { operands, paths, target } = readArguments(name(first), args);
  switch (name(first)) {
    // The mode or the owner, which stands before the files, does not look like a path.
    case "chmod": case "chown": case "chgrp": return operands;
    // A program of the project may have this name (`./install`).
    case "ln": case "install": return first.includes("/") ? [] : [copying(operands, target).target?.raw ?? ""];
    case "git": return operands[0] === "mv" || (operands[0] === "rm" && !args.includes("--cached")) ? operands.slice(1) : [];
    default: return paths.filter(({ access }) => access === "write").map(({ raw }) => raw);
  }
}
/** What a word of such a command names. */
function unmodelled(first: string, args: readonly string[]): (raw: string) => Named {
  const certain = changed(first, args);
  return (raw) => (certain.includes(raw) ? { ...guess(raw), access: "write" } : guess(raw));
}

/** A command we do not model: every path-like argument counts, including `--flag=value` values. */
function unknownCommand(simple: SimpleCommand): CommandAnalysis {
  const [first = "", ...args] = simple.words;
  const runs = runsFile(simple), named = unmodelled(first, args);
  const paths = simple.words.flatMap((word, index): Named[] => {
    // Of a file that is run only the word itself is; whatever else the word may name is unknown as in any other word.
    if (index === runs) return [ran(word), ...(index === 0 ? [] : readings(word).filter((value) => value !== word && looksLikePath(value)).map(guess))];
    // A program named by its path is a file that runs, also one that then runs another (`./node_modules/.bin/tsx x.ts`).
    if (index === 0) return !first.includes("/") || name(first) in INLINE_FLAGS || SHELLS.has(name(first)) ? [] : [simple.kinds[0] === "plain" ? ran(word) : guess(word)];
    return readings(word).filter(looksLikePath).map(named);
  });
  const embedded = args.filter((word) => !looksLikePath(word) || /\s|[('"]/.test(word)).flatMap(embeddedPaths);
  return { kind: "unknown", paths, embedded };
}



const MULTI_COMMAND = new Set(["git", "npm", "pnpm", "yarn", "bun", "cargo", "go", "docker", "gh", "kubectl", "brew", "pip", "pip3", "make", "npx", "uv"]);
/** The narrow rule we offer to remember: `git commit`, not `git`. */
export function suggestPrefix(words: readonly string[], whole = false): string[] {
  // `git -C . push` is remembered as `git push`, which the rules also see in it (`unwrapLayers`).
  const git = gitOptions(words);
  if (git && !git.hides && git.keep.length > 1) return suggestPrefix(git.keep.map((index) => words[index]!));
  // A runner and the narrow rule for what it runs.
  const run = runnerOf(words);
  if (run && "inner" in run) {
    // Word for word, as `whole`: what the runner runs is judged on its own, which knows where its script is.
    const inner = suggestPrefix(run.inner, true);
    const cut = inner.findIndex((word) => word.startsWith("-"));
    return [...run.runner, ...(cut === -1 ? inner : inner.slice(0, cut))];
  }
  const [first = "", second, third] = words;
  const command = name(first);
  if (SHELLS.has(command) || INLINE_FLAGS[command] || first.includes("/")) return (whole ? undefined : scriptAtStart(words)) ?? [...words];
  // `npm run build` is remembered as itself: `npm run` alone would cover every script of the project, which is any code
  // its package.json names (Codex never suggests it).
  if (SCRIPT_RUNNERS.has(command) && second === "run" && third && !third.startsWith("-")) return [first, second, third];
  // A push that names its branch is remembered as itself: `git push` alone also covers one that deletes a branch. Only
  // where each word is a plain name: a rule is saved, and an address or an option can hold a password.
  if (namesOnePush(words) && words.every((word) => /^[\w./:-]+$/.test(word))) return [...words];
  return MULTI_COMMAND.has(command) && second && !second.startsWith("-") ? [first, second] : [first];
}

/** Whether `suggestPrefix` names the command by its program and subcommands, not by the whole line (a shell, inline code, a path). */
export function prefixNamesCommand(words: readonly string[]): boolean {
  const run = runnerOf(words);
  if (run && "inner" in run) return prefixNamesCommand(run.inner);
  const first = words[0] ?? "";
  const command = name(first);
  return !(SHELLS.has(command) || INLINE_FLAGS[command] || first.includes("/"));
}


/**
 * Whether a rule that allows commands by how they start changes nothing: every line it covers is judged the same without
 * it, since a dangerous command and one that is not followed are asked about before an allow by prefix counts. The
 * pages do not offer such a rule. True only where no later word can undo it: the prefix judged as a whole command would
 * also refuse rules that work (`bash` for `bash x.sh`, `timeout`, `git restore` for `git restore --staged x`). In
 * doubt it is false: a rule that does nothing is then offered, rather than one that works refused.
 */
export function allowChangesNothing(prefix: readonly string[]): boolean {
  const words = unwrapLayers({ words: [...prefix], kinds: prefix.map(() => "plain"), assignments: [], values: [], redirects: [], piped: false, text: prefix.join(" ") }).at(-1)!.words;
  const [first = "", ...args] = words;
  const command = name(first);
  const git = gitOptions(words);
  // `git -C` still waits for its directory.
  if (git?.hides) return words.at(-1) !== "-C";
  if (git) return allowChangesNothing(git.keep.map((index) => words[index]!));
  // `git restore` is dangerous until `--staged` follows; no other word takes a danger away.
  if (dangerous(command, args, false) && dangerous(command, [...args, "--staged"], false)) return true;
  if (runsCode(command, args)) return true;
  if (WRAPPERS.has(command)) return !(command in STANDARD_WRAPPERS);
  // Program text (`bash -c`, `node -e`), as the judgement itself finds it. A runner (`rtk set`) is left as working: it
  // is asked about itself, so a rule for it counts where what it runs is harmless.
  return analyzeCommand({ words, kinds: words.map(() => "plain"), assignments: [], values: [], redirects: [], piped: false, text: words.join(" ") }).kind === "inline-code";
}

/**
 * How one command starts, as the user types it, in the words a rule is matched by: read by the parser that reads the
 * lines, so that a quoted word stays one word. Undefined for anything but one plain command: several, a redirection, a
 * variable, a setting in front, or an empty word. A wildcard is kept: a rule matches it as it is written.
 */
export function typedPrefix(typed: string): string[] | undefined {
  const { commands, complex } = parseShell(typed);
  const [only] = commands;
  if (complex || !only || commands.length > 1 || only.redirects.length || only.assignments.length || only.heredoc || only.next === "&") return undefined;
  return only.words.length && only.words.every((word) => word !== "") ? only.words : undefined;
}

/** Strongest matching user rule: deny beats ask beats allow. */
export function matchCommandRules(rules: readonly CommandRule[], words: readonly string[], line: string): RuleDecision | undefined {
  return strongestRule(matchingRules(rules, words, line).map((rule) => rule.decision));
}

/** The rules that hold for a command: an exact rule by the line, a prefix rule by the words it starts with. */
export function matchingRules(rules: readonly CommandRule[], words: readonly string[], line: string): CommandRule[] {
  return rules.filter((rule) => (rule.exact !== undefined
    ? rule.exact.trim() === line.trim()
    : rule.scripts === undefined && rule.prefix !== undefined && rule.prefix.length > 0 && rule.prefix.every((word, index) => words[index] === word)
      && (rule.decision !== "allow" || words.length === rule.prefix.length || !namesOnePush(rule.prefix))));
}

/** Of several rules' decisions, the most careful: deny, then ask, then allow. */
export function strongestRule(decisions: readonly (RuleDecision | undefined)[]): RuleDecision | undefined {
  const rank = { allow: 0, ask: 1, deny: 2 } as const;
  return decisions.reduce<RuleDecision | undefined>((found, next) => (next !== undefined && (found === undefined || rank[next] > rank[found]) ? next : found), undefined);
}

/** The ids of the allow rules among `rules`, once each. */
export function allowIds(rules: readonly CommandRule[]): string[] {
  return [...new Set(rules.flatMap((rule) => (rule.decision === "allow" && rule.id !== undefined ? [rule.id] : [])))];
}
