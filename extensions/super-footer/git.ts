/**
 * The working tree's state from `git status`, read in the background, never while drawing. One run at
 * a time; a request while one runs asks for one more after it; a result from before `dispose` or from an older request
 * is dropped. A failed or cut-off run makes the state unknown, which the footer shows as nothing.
 */

export interface GitState {
  readonly ahead: number;
  readonly behind: number;
  readonly staged: number;
  readonly modified: number;
  readonly untracked: number;
  readonly conflicts: number;
  /** Lines added and removed since the last commit, when `git.lines` asked for them. */
  readonly added?: number;
  readonly removed?: number;
}

/**
 * `git status` in a repository Pi was only opened in: no permission check sees this command, so nothing the repository
 * configures may run a program. Without `--no-optional-locks` it would take `index.lock` from the
 * user's own git. fsmonitor is a program the repository can name; so are the clean and process programs of its filters,
 * which `filterOverrides` switches off; `--ignore-submodules=all` keeps git out of submodules, whose configs could name
 * the same.
 */
export const GIT_ARGS = ["--no-lazy-fetch", "--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch", "--untracked-files=normal", "--ignore-submodules=all"] as const;
/**
 * Lists every filter program with where it is set, includes followed. Reading the config runs nothing.
 * `--no-lazy-fetch` (git 2.44 on): a partial clone missing an object does not fetch it, which would run the repository's
 * `core.sshCommand` or `credential.helper`; an older git refuses the option, and the state stays unknown.
 */
export const FILTER_ARGS = ["--no-lazy-fetch", "config", "--show-scope", "--includes", "--get-regexp", "^filter\\..+\\.(clean|process)$"] as const;
/** A filter name that `-c filter.<name>.clean=` can name exactly: git cuts `-c` at its first `=`. */
const PLAIN_NAME = /^[A-Za-z0-9._-]+$/;
/** Where the user's own settings live: their filters (git-lfs and the like) stay on, or their files would read as changed. */
const USER_SCOPES = new Set(["global", "system"]);

/**
 * `-c` options that empty the filter programs the repository sets (its own config, a worktree's, or a file they
 * include), from the output of `FILTER_ARGS`: lines of `<scope>\tfilter.<name>.<clean|process> <program>`.
 */
export function filterOverrides(output: string): string[] | undefined {
  const overrides = new Set<string>();
  for (const line of output.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const scope = line.slice(0, tab);
    const key = line.slice(tab + 1).split(" ")[0] ?? "";
    const found = /^filter\.(.+)\.(?:clean|process)$/i.exec(key);
    if (!found || USER_SCOPES.has(scope)) continue;
    // A name `-c` cannot spell would not be switched off: then git status does not run at all.
    if (!PLAIN_NAME.test(found[1]!)) return undefined;
    overrides.add(`filter.${found[1]}.clean=`).add(`filter.${found[1]}.process=`);
  }
  return [...overrides].flatMap((setting) => ["-c", setting]);
}

/** The status command for a repository whose filters `FILTER_ARGS` listed; undefined when it must not run. */
export function statusArgs(filters: string): string[] | undefined {
  const overrides = filterOverrides(filters);
  return overrides && [...overrides, ...GIT_ARGS];
}

/**
 * The trusted folder `cwd` is in, if any: git status runs only there, as powerline-gitstatus's
 * `trusted_paths` and the git list's advice on CVE-2022-24765 have it. `~` is the home folder; `real` resolves links,
 * so a link into a trusted folder counts as that folder and a link out of one does not.
 */
/** What `locateRepository` reads: whether a path is a folder or a file, and a file's text. */
export interface RepositoryFiles {
  kind(path: string): "folder" | "file" | undefined;
  read(path: string): string | undefined;
}

const parent = (path: string) => path.replace(/\/[^/]*$/, "") || "/";
const joinPath = (base: string, path: string) => (path.startsWith("/") ? path : `${base.replace(/\/$/, "")}/${path}`);

/**
 * The repository git would use from `cwd`, as git finds it: the nearest `.git` going up, a `.git` file's `gitdir:`, and
 * that folder's `commondir` (a worktree's shared folder, whose config git reads). Trust is checked on all of them, not
 * on `cwd`: a trusted folder inside an untrusted repository is not trusted (last round of the phase 2 review).
 * Undefined when there is none, or when a `.git` file cannot be read.
 */
export function locateRepository(cwd: string, files: RepositoryFiles): { readonly root: string; readonly folders: readonly string[] } | undefined {
  for (let at = cwd; ; at = parent(at)) {
    const dotGit = joinPath(at, ".git");
    const kind = files.kind(dotGit);
    if (kind === "folder") return { root: at, folders: [dotGit] };
    if (kind === "file") {
      const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(files.read(dotGit) ?? "")?.[1];
      if (!pointer) return undefined;
      const gitDir = joinPath(at, pointer);
      const common = files.read(joinPath(gitDir, "commondir"))?.trim();
      return { root: at, folders: [gitDir, ...(common ? [joinPath(gitDir, common)] : [])] };
    }
    if (at === "/") return undefined;
  }
}

export function trustedFolder(cwd: string, trusted: readonly string[], home: string | undefined, real: (path: string) => string = (path) => path): string | undefined {
  const here = real(cwd);
  for (const folder of trusted) {
    const expanded = folder === "~" ? home : folder.startsWith("~/") && home ? `${home}${folder.slice(1)}` : folder;
    if (!expanded || !expanded.startsWith("/")) continue;
    const root = real(expanded).replace(/\/+$/, "") || "/";
    if (here === root || here.startsWith(root === "/" ? "/" : `${root}/`)) return folder;
  }
  return undefined;
}
export const GIT_TIMEOUT = 3000;
export const GIT_MAX_BUFFER = 1024 * 1024;
/** Requests closer than this run once. */
const QUIET = 300;
/** After a run that took longer than `SLOW`, the next waits `SLOW_QUIET`: a large repository is not read on every edit. */
const SLOW = 1000;
const SLOW_QUIET = 5000;

/**
 * `git diff --numstat HEAD`, for `git.lines`, with the same protection as status: no external diff program, no text
 * conversion program, no submodules.
 */
export const LINES_ARGS = ["--no-lazy-fetch", "--no-optional-locks", "-c", "core.fsmonitor=false", "diff", "--numstat", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "HEAD"] as const;

/** Lines added and removed, from `--numstat`; a binary file (`-`) counts none. */
export function parseNumstat(output: string): { added: number; removed: number } {
  let added = 0, removed = 0;
  for (const line of output.split("\n")) {
    const [plus = "", minus = ""] = line.split("\t");
    added += Number.parseInt(plus, 10) || 0;
    removed += Number.parseInt(minus, 10) || 0;
  }
  return { added, removed };
}

/** `git status --porcelain=v2 --branch` read into counts. */
export function parseStatus(output: string): GitState {
  let ahead = 0, behind = 0, staged = 0, modified = 0, untracked = 0, conflicts = 0;
  for (const line of output.split("\n")) {
    if (line.startsWith("# branch.ab ")) {
      const [, , up = "+0", down = "-0"] = line.split(" ");
      ahead = Math.abs(Number.parseInt(up, 10)) || 0;
      behind = Math.abs(Number.parseInt(down, 10)) || 0;
    } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
      const [index = ".", tree = "."] = line.slice(2, 4);
      if (index !== ".") staged += 1;
      if (tree !== ".") modified += 1;
    } else if (line.startsWith("u ")) conflicts += 1;
    else if (line.startsWith("? ")) untracked += 1;
  }
  return { ahead, behind, staged, modified, untracked, conflicts };
}

export interface GitRun {
  readonly stdout: string;
  readonly code: number;
  readonly killed: boolean;
  readonly truncated: boolean;
  /** The output of `LINES_ARGS`, when it ran and succeeded. */
  readonly lines?: string;
}

export interface GitOptions {
  run(signal: AbortSignal): Promise<GitRun>;
  /** Told when the state changed. */
  changed(): void;
  later?: (work: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
  now?: () => number;
}

const same = (a: GitState | undefined, b: GitState | undefined) => JSON.stringify(a) === JSON.stringify(b);

export function createGitStatus(options: GitOptions) {
  const later = options.later ?? ((work, ms) => setTimeout(work, ms));
  const cancel = options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const now = options.now ?? Date.now;
  let state: GitState | undefined;
  let timer: unknown;
  let controller: AbortController | undefined;
  let running = false;
  let again = false;
  let quiet = QUIET;
  let generation = 0;
  let stopped = false;

  const run = async () => {
    timer = undefined;
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    const mine = generation;
    controller = new AbortController();
    const start = now();
    let next: GitState | undefined;
    try {
      const result = await options.run(controller.signal);
      next = result.killed || result.truncated || result.code !== 0 ? undefined : { ...parseStatus(result.stdout), ...(result.lines === undefined ? {} : parseNumstat(result.lines)) };
    } catch {
      next = undefined;
    }
    running = false;
    if (stopped || mine !== generation) return;
    quiet = now() - start > SLOW ? SLOW_QUIET : QUIET;
    if (!same(next, state)) {
      state = next;
      options.changed();
    }
    if (again) { again = false; request(); }
  };

  function request(): void {
    if (stopped || timer !== undefined) return;
    timer = later(() => { void run(); }, quiet);
  }

  return {
    get state(): GitState | undefined { return state; },
    request,
    /** Leaving the repository or its trust: forget what was read, drop a run still going and one waiting to start. */
    clear(): void {
      generation += 1;
      controller?.abort();
      if (timer !== undefined) cancel(timer);
      timer = undefined;
      again = false;
      if (state !== undefined) { state = undefined; options.changed(); }
    },
    dispose(): void {
      stopped = true;
      generation += 1;
      if (timer !== undefined) cancel(timer);
      timer = undefined;
      controller?.abort();
    },
  };
}

export type GitStatus = ReturnType<typeof createGitStatus>;
