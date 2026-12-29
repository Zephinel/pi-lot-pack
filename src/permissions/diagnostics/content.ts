/**
 * Which file content permission diagnostics keep: what a computer later runs, or reads to decide what to run. Without it, a
 * script that is written and then started could not be told from any other. Of every other file only the length is kept.
 *
 * Told from the call alone, its path and what it writes: no file is opened. A list, so it misses some; a file it misses is
 * said to be left out, never to be harmless.
 */
import { basename, extname } from "node:path";

const SCRIPTS = new Set([
  ".sh", ".bash", ".zsh", ".fish", ".ksh", ".command", ".tool", ".ps1", ".bat", ".cmd", ".py", ".pyw", ".rb", ".pl", ".php", ".lua", ".tcl", ".awk", ".r", ".jl",
  ".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".applescript", ".scpt", ".groovy", ".gradle", ".kts", ".sql",
]);
/** Files whose content decides what runs, by name. */
const NAMES = new RegExp(`^(?:${[
  "package\\.json", "(?:GNU)?[Mm]akefile", ".+\\.mk", "[Jj]ustfile", "(?:Docker|Container)file(?:\\..+)?", ".+\\.[Dd]ockerfile", "(?:docker-)?compose(?:\\..+)?\\.ya?ml",
  "Jenkinsfile", "\\.gitlab-ci\\.yml", "azure-pipelines\\.yml", "\\.travis\\.yml", "[Tt]askfile\\.ya?ml", "Rakefile", "Gemfile", "Procfile(?:\\..+)?", "Vagrantfile", "Brewfile",
  "lefthook\\.ya?ml", "\\.pre-commit-config\\.yaml", "\\.lintstagedrc(?:\\..+)?", "\\.huskyrc(?:\\..+)?", "(?:turbo|nx|deno|lerna)\\.jsonc?", "pyproject\\.toml", "setup\\.cfg", "tox\\.ini", "noxfile\\.py",
  "CMakeLists\\.txt", "meson\\.build", "BUILD(?:\\.bazel)?", "\\.envrc", "mise\\.toml", "\\.mise\\.toml", "\\.tool-versions", "crontab", ".+\\.(?:service|timer|plist)",
  "\\.(?:zshrc|zprofile|zshenv|bashrc|bash_profile|profile|bash_aliases)", "config\\.fish", "\\.gitconfig", "\\.gitattributes",
].join("|")})$`);
/** And by the folder they are in. */
const FOLDERS = /(?:^|\/)(?:\.github\/(?:workflows|actions)|\.circleci|\.husky|\.githooks|\.git\/hooks)\/|(?:^|\/)\.git\/config$|(?:^|\/)\.vscode\/(?:tasks|launch)\.json$|(?:^|\/)(?:cron\.(?:d|daily|hourly|weekly|monthly))\//;
/** Of a whole `package.json`, what runs something. */
const PACKAGE = ["scripts", "bin", "main", "husky", "lint-staged", "simple-git-hooks", "pre-commit", "workspaces", "gypfile", "packageManager"];
/** The inputs of `write` and `edit` that hold a file's text, as Pi and its common replacements name them. */
const TEXTS = new Set(["content", "oldText", "newText", "old_text", "new_text", "old_string", "new_string", "oldString", "newString", "old_str", "new_str", "insert", "patch", "diff"]);

export type Runs = "script" | "config";
/** Why this file's content is kept, if it is. `text`: what is written, for a script known only by its first line. */
export function runsCode(path: string, text = ""): Runs | undefined {
  const name = basename(path);
  if (SCRIPTS.has(extname(name).toLowerCase()) || text.startsWith("#!")) return "script";
  return NAMES.test(name) || FOLDERS.test(path) ? "config" : undefined;
}

const lines = (text: string) => text.split("\n").length;
/** What is left of a text that is not kept. */
export interface LeftOut { omitted: "file-content" | "secret-file"; length: number; lines: number }

/**
 * The input of a call that writes a file, with the text that is not kept left out. `secret`: the file is one Pi must never
 * open, so nothing of it is kept. `kept`: why its text is, for the record.
 */
export function writtenInput(input: unknown, path: string, secret: boolean): { input: unknown; kept?: Runs; part?: "runs-something"; left: LeftOut[] } {
  const left: LeftOut[] = [];
  let kept: Runs | undefined;
  let part: "runs-something" | undefined;
  const textOf = (key: string, text: string): unknown => {
    const why = secret ? undefined : runsCode(path, text);
    if (!why) { const out: LeftOut = { omitted: secret ? "secret-file" : "file-content", length: text.length, lines: lines(text) }; left.push(out); return out; }
    kept = why;
    if (key !== "content" || basename(path) !== "package.json") return text;
    try {
      const whole = JSON.parse(text) as Record<string, unknown>;
      part = "runs-something";
      return JSON.stringify(Object.fromEntries(PACKAGE.filter((name) => Object.hasOwn(whole, name)).map((name) => [name, whole[name]])), null, 2);
    } catch { return text; }
  };
  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value !== "object" || value === null || depth > 4) return value;
    if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, typeof item === "string" && TEXTS.has(key) ? textOf(key, item) : walk(item, depth + 1)]));
  };
  const made = walk(input, 0);
  return { input: made, left, ...(kept ? { kept } : {}), ...(part ? { part } : {}) };
}
