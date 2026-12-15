/**
 * The shell's `pi`: a function in the user's shell settings that runs the step before Pi starts (`prelaunch.ts`), then
 * Pi itself, once, with its arguments as they were given.
 *
 * - With `-c`, `--continue`, `-r` or `--resume`, it fetches in the background and waits for it, by its own count, at
 *   most about 10 s: on a share that hangs, the fetch can be stuck where no signal reaches it. Only a fetch seen to end
 *   gives its exit code; one that succeeded gives its batch to the install, otherwise the install takes only Pi's staging.
 *   Without them, it only installs. The script missing, failing or late: Pi starts all the same.
 * - zsh (`${ZDOTDIR:-$HOME}/.zshrc`) and bash (`~/.bashrc`, and a line that reads it in the file a login shell reads
 *   when that file does not) only. Before it writes, a new interactive shell says what `pi` is: an alias or a function
 *   from any file, and nothing is written. After, new shells say again, a login and an interactive one: only when each
 *   finds this function is it set, otherwise what was written goes.
 * - Each block is between a start and an end line, and taking it away leaves the file as it was.
 */
import { execFile } from "node:child_process";
import { readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

import { shellWord } from "./launcher.ts";

const START = "# >>> pi-lot-pack sync >>>";
const END = "# <<< pi-lot-pack sync <<<";
/** In the function's text, and so in what a shell says of it: how a shell is seen to have this one. */
const TOKEN = "pi_lot_pack_sync";
/** How long a new shell may take to say what `pi` is. */
const PROBE_MS = 10_000;

/**
 * The function, for the script at `entry`. It waits for the fetch `steps` times 0.1 s.
 */
export function piFunction(entry: string, steps = 100): string {
  return [
    START,
    "# Pi-lot Pack's sync: pi -c and pi -r first take this project's Pi sessions from your other computers.",
    "pi() {",
    `  local ${TOKEN} ${TOKEN}_arg ${TOKEN}_id ${TOKEN}_dir ${TOKEN}_wait`,
    `  ${TOKEN}=${shellWord(entry)}`,
    `  if [ -x "$${TOKEN}" ]; then`,
    `    for ${TOKEN}_arg in "$@"; do`,
    `      case "$${TOKEN}_arg" in`,
    "        --) break ;;",
    "        -c|--continue|-r|--resume)",
    `          ${TOKEN}_dir=$(mktemp -d "\${TMPDIR:-/tmp}/pi-lot-pack-sync.XXXXXX" 2>/dev/null) || break`,
    // In a subshell of its own: the interactive shell neither waits for it nor says it ended.
    `          ( ( "$${TOKEN}" fetch -- "$@" >"$${TOKEN}_dir/id"; echo "$?" >"$${TOKEN}_dir/done" ) </dev/null >/dev/null 2>&1 & )`,
    `          ${TOKEN}_wait=0`,
    `          while [ ! -s "$${TOKEN}_dir/done" ] && [ "$${TOKEN}_wait" -lt ${steps} ]; do`,
    "            sleep 0.1",
    `            ${TOKEN}_wait=$((${TOKEN}_wait + 1))`,
    "          done",
    `          if [ "$(cat "$${TOKEN}_dir/done" 2>/dev/null)" = 0 ]; then ${TOKEN}_id=$(cat "$${TOKEN}_dir/id" 2>/dev/null); fi`,
    `          rm -rf "$${TOKEN}_dir"`,
    "          break ;;",
    "      esac",
    "    done",
    `    "$${TOKEN}" apply \${${TOKEN}_id:+"$${TOKEN}_id"} -- "$@" </dev/null >/dev/null 2>&1`,
    "  fi",
    '  command pi "$@"',
    "}",
    END,
  ].join("\n");
}

/** The line, in the file a bash login shell reads, that reads `~/.bashrc`. */
const READS_BASHRC = [START, 'if [ -f "$HOME/.bashrc" ]; then . "$HOME/.bashrc"; fi', END].join("\n");

export type Shell = { readonly kind: "zsh" | "bash"; readonly path: string } | { readonly kind: "other"; readonly name: string };

/** The user's shell, by `SHELL`. */
export function shellOf(env: NodeJS.ProcessEnv): Shell {
  const path = env.SHELL ?? "";
  const name = basename(path);
  return name === "zsh" || name === "bash" ? { kind: name, path } : { kind: "other", name };
}

const home = (env: NodeJS.ProcessEnv) => env.HOME ?? homedir();
const zshrc = (env: NodeJS.ProcessEnv) => join(env.ZDOTDIR || home(env), ".zshrc");
const bashrc = (env: NodeJS.ProcessEnv) => join(home(env), ".bashrc");
/** The file the function goes into. */
export const settingsFileOf = (shell: { kind: "zsh" | "bash" }, env: NodeJS.ProcessEnv): string => (shell.kind === "zsh" ? zshrc(env) : bashrc(env));
/** The files a bash login shell reads, in its order: it reads the first that is there. */
const loginFiles = (env: NodeJS.ProcessEnv) => [".bash_profile", ".bash_login", ".profile"].map((name) => join(home(env), name));

// The files.

// The files are read and written byte for byte, one character for each byte: what is not UTF-8 in them stays as it was.
const read = (file: string): Promise<string | undefined> => readFile(file).then((bytes) => bytes.toString("latin1"), (error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return undefined;
  throw error;
});

/**
 * Writes `text` to `file` where it really is (a link to the user's own settings stays a link), as a whole, with its
 * mode; `undefined` takes the file away.
 */
async function put(file: string, text: string | undefined): Promise<void> {
  const real = await realpath(file).catch(() => file);
  if (text === undefined) { await rm(real); return; }
  // A new file gets the usual mode.
  const mode = await stat(real).then((stats) => stats.mode & 0o777, () => undefined);
  const unfinished = join(dirname(real), `.${basename(real)}.pi-lot-pack-${process.pid}`);
  try {
    await writeFile(unfinished, Buffer.from(text, "latin1"), { mode });
    await rename(unfinished, real);
  } catch (error) {
    await rm(unfinished, { force: true });
    throw error;
  }
}

/** Puts `block` at the end of `file`: after a line of its own in a file that is there, alone in a new one. */
async function append(file: string, block: string): Promise<void> {
  const was = await read(file);
  // The block's own text as UTF-8 bytes, a path in it included.
  const bytes = Buffer.from(block, "utf8").toString("latin1");
  await put(file, was === undefined ? `${bytes}\n` : `${was}\n${bytes}\n`);
}

/** A block, with the line break `append` put before it, or at the start of the file, and the one after it. */
const BLOCK = new RegExp(`(^|\\n)${START}\\n[\\s\\S]*?\\n${END}(\\n|$)`);

/** Takes the block away from `file`: the file is as it was before `append`, or gone when `append` made it; whether there was one. */
async function removeFrom(file: string): Promise<boolean> {
  const was = (await read(file)) ?? "";
  const found = BLOCK.exec(was);
  if (!found) return false;
  const before = was.slice(0, found.index);
  const after = was.slice(found.index + found[0].length);
  // A last line without a line break, and the lines added after the block, stay lines of their own.
  const left = before + (before !== "" && !before.endsWith("\n") && after !== "" ? "\n" : "") + after;
  await put(file, left === "" && found[1] === "" ? undefined : left);
  return true;
}

// What a new shell says of `pi`.

export type Seen = "this" | "alias" | "function" | "other";

/** What `pi` is in a new interactive shell, a login one when `login`; `undefined` when the shell did not say. */
export function probe(shell: { kind: "zsh" | "bash"; path: string }, login: boolean, env: NodeJS.ProcessEnv): Promise<Seen | undefined> {
  const script = shell.kind === "zsh"
    ? "print -r -- '<<pi>>'; whence -w pi; functions pi; print -r -- '<<pi>>'"
    : "printf '%s\\n' '<<pi>>'; type -t pi; declare -f pi; printf '%s\\n' '<<pi>>'";
  return new Promise((done) => {
    execFile(shell.path, [...(login ? ["-l"] : []), "-i", "-c", script], { env, timeout: PROBE_MS, maxBuffer: 1 << 20 }, (_error, stdout) => {
      const parts = String(stdout).split("<<pi>>\n");
      if (parts.length < 3) { done(undefined); return; }
      const said = parts[1]!;
      // zsh says `pi: function`, bash `function`.
      const kind = said.split("\n")[0]!.replace(/^pi: /, "");
      done(kind === "alias" ? "alias" : kind === "function" ? (said.includes(TOKEN) ? "this" : "function") : "other");
    });
  });
}

/** Takes away what was written to `files`. */
async function undo(files: readonly string[]): Promise<void> {
  for (const file of files) await removeFrom(file).catch(() => undefined);
}

/** What each new shell says: zsh's interactive and login shells; bash's interactive and login shells. */
const probeAll = (shell: { kind: "zsh" | "bash"; path: string }, env: NodeJS.ProcessEnv) => Promise.all([probe(shell, false, env), probe(shell, true, env)]);

export type SetUp =
  /** New shells run the function; `files` were written. */
  | { readonly done: "set"; readonly files: readonly string[] }
  /** New shells ran it already. */
  | { readonly done: "already" }
  /** Not this shell. */
  | { readonly done: "unsupported" }
  /** `pi` is an alias or a function of the user's own. */
  | { readonly done: "taken" }
  /** A new shell did not say, or did not find the function after it was written: what was written went. */
  | { readonly done: "not-found" }
  /** The settings file could not be written. */
  | { readonly done: "unwritable"; readonly file: string };

/** Puts the function for the script at `entry` into the user's shell settings. */
export async function setUpShell(entry: string, env: NodeJS.ProcessEnv): Promise<SetUp> {
  const shell = shellOf(env);
  if (shell.kind === "other") return { done: "unsupported" };
  const before = await probeAll(shell, env);
  if (before.every((seen) => seen === "this")) return { done: "already" };
  if (before.some((seen) => seen === "alias" || seen === "function")) return { done: "taken" };
  const file = settingsFileOf(shell, env);
  const written: string[] = [];
  let trying = file;
  try {
    // Already there, as when a login shell does not read it: only the line that reads it is missing.
    if (!(await read(file))?.includes(`${START}\n`)) {
      await append(file, piFunction(entry));
      written.push(file);
    }
    let [interactive, login] = await probeAll(shell, env);
    if (shell.kind === "bash" && login !== "this") {
      trying = loginFiles(env)[0]!;
      for (const one of loginFiles(env)) if (await read(one) !== undefined) { trying = one; break; }
      await append(trying, READS_BASHRC);
      written.push(trying);
      [interactive, login] = await probeAll(shell, env);
    }
    if (interactive === "this" && login === "this") return { done: "set", files: written };
  } catch {
    await undo(written);
    return { done: "unwritable", file: trying };
  }
  await undo(written);
  return { done: "not-found" };
}

/** Takes the function, and the line that reads `~/.bashrc`, away from the user's shell settings; the files that changed. */
export async function removeShell(env: NodeJS.ProcessEnv): Promise<string[]> {
  const files = [zshrc(env), bashrc(env), ...loginFiles(env)];
  const changed: string[] = [];
  for (const file of files) if (await removeFrom(file)) changed.push(file);
  return changed;
}
