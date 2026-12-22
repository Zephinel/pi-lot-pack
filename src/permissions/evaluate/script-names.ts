/**
 * Lightweight program tables and script-prefix helpers shared with copy formatting, the gate and `commands.ts`,
 * kept free of `unbash` so extension load does not pull in the full command analyser or shell parser.
 */
import { runnerOf } from "./programs.ts";
import { table } from "./table.ts";

/** Why a line is asked about when the parser reported an error or failed; the question says so. */
export const UNREADABLE = "the command could not be read";

export const NO_PATH_READONLY = new Set(["pwd", "date", "which", "echo", "printf", "true", "false", "whoami", "uname", "id", "type", "sleep", "pgrep"]);
export const READS_ARGUMENTS = new Set([
  "cat", "head", "tail", "wc", "file",
  "diff", "cmp", "sort", "uniq", "cut", "nl", "tac", "column", "less", "more",
]);
/** Commands that show names and sizes, not contents. */
export const LISTS_ARGUMENTS = new Set(["ls", "stat", "du", "tree", "basename", "dirname", "realpath"]);
export const PATTERN_THEN_PATHS = new Set(["grep", "egrep", "fgrep", "rg", "jq"]);
export const WRITES_ARGUMENTS = new Set(["mkdir", "touch", "rmdir", "tee"]);
export const NETWORK = new Set(["curl", "wget", "ssh", "scp", "sftp", "rsync", "nc", "ncat", "telnet", "ftp", "gh"]);
export const PACKAGE_MANAGERS: Record<string, ReadonlySet<string>> = table({
  npm: new Set(["install", "i", "ci", "add", "update", "upgrade", "publish", "uninstall", "remove", "audit", "outdated", "view"]),
  pnpm: new Set(["install", "i", "add", "update", "upgrade", "publish", "remove", "dlx"]),
  yarn: new Set(["install", "add", "upgrade", "publish", "remove", "dlx"]),
  bun: new Set(["install", "add", "update", "remove", "x"]),
  pip: new Set(["install", "download"]), pip3: new Set(["install", "download"]), uv: new Set(["add", "sync", "pip"]),
  brew: new Set(["install", "upgrade", "update", "tap", "reinstall"]),
  apt: new Set(["install", "update", "upgrade"]), "apt-get": new Set(["install", "update", "upgrade"]),
  cargo: new Set(["install", "add", "publish", "update", "fetch"]),
  go: new Set(["get", "install"]), gem: new Set(["install", "update"]),
  docker: new Set(["pull", "push", "login"]),
});
export const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh"]);

export const INLINE_FLAGS: Record<string, ReadonlySet<string>> = table({
  python: new Set(["-c"]), python3: new Set(["-c"]), node: new Set(["-e", "--eval", "-p", "--print"]),
  ruby: new Set(["-e"]), perl: new Set(["-e", "-E"]), php: new Set(["-r"]), deno: new Set(["eval"]), bun: new Set(["-e", "--eval"]),
});

const KNOWN = new Set([
  ...READS_ARGUMENTS, ...LISTS_ARGUMENTS, ...PATTERN_THEN_PATHS, ...WRITES_ARGUMENTS, ...NO_PATH_READONLY, ...NETWORK, ...SHELLS,
  ...Object.keys(PACKAGE_MANAGERS), ...Object.keys(INLINE_FLAGS),
  "git", "sed", "find", "rm", "unlink", "trash", "mv", "cp", "make",
]);

const name = (word: string) => word.slice(word.lastIndexOf("/") + 1);

/** A program this core knows: after an unknown one, it suggests that the unknown one runs it. */
export const isKnownProgram = (word: string): boolean => KNOWN.has(name(word));

/** A word that names a file, written out: no option, nothing the shell expands. */
const namesFile = (word: string) => /^[\w.~+@/-]+$/.test(word) && !word.startsWith("-") && (word.includes("/") || /\.[A-Za-z0-9]{1,8}$/.test(word));

/**
 * The words that say which script a command runs, when they come first: `python3 tools/gen.py`, `bash run.sh`, `./run.sh`.
 * A rule stops there, because only the arguments change from one run to the next. Saved, it trusts the file as it is then
 * (as a rule without arguments always did). An option before the file, or a known program named by its path, is not this.
 */
export function scriptAtStart(words: readonly string[]): string[] | undefined {
  const [first = "", second] = words;
  const command = name(first);
  if (SHELLS.has(command) || INLINE_FLAGS[command]) return second !== undefined && namesFile(second) ? [first, second] : undefined;
  return first.includes("/") && namesFile(first) && !isKnownProgram(first) ? [first] : undefined;
}

/** Whether a saved prefix is exactly such a script: its arguments are not part of it. */
export function namesScript(prefix: readonly string[]): boolean {
  const run = runnerOf(prefix), words = run && "inner" in run ? run.inner : prefix;
  return scriptAtStart(words)?.length === words.length;
}

/**
 * A push that names what it pushes (`git push origin main`). Allowed, a rule for it holds for those words alone, not for
 * what starts with them: one word more deletes the branch (`--delete`) or another one (`:old`), or pushes more (`--tags`).
 */
export const namesOnePush = (words: readonly string[]): boolean =>
  words[0] === "git" && words[1] === "push" && words.slice(2).filter((word) => !word.startsWith("-")).length > 1;

/** Package managers whose `run` runs a script of the project by name. */
export const SCRIPT_RUNNERS = new Set(["npm", "pnpm", "yarn", "bun"]);
/** A rule for one script of the project by name, as offered for `npm run build`. */
export const namesOneScript = (prefix: readonly string[]): boolean => prefix.length === 3 && SCRIPT_RUNNERS.has(prefix[0]!) && prefix[1] === "run";
