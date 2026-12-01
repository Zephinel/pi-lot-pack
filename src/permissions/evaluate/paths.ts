/** Path resolution, glob matching and zones. Pure apart from the injected `realpath`. */
import { DEFAULT_CONFIG_PATHS, TRUSTED_ONLY } from "./defaults.ts";
import { unmark } from "./shell.ts";
import type { Access, Environment, PathFact, Rules, Zone } from "./types.ts";

export function expandHome(value: string, home: string): string {
  if (value === "~") return home;
  return value.startsWith("~/") ? `${home}/${value.slice(2)}` : value;
}

/**
 * Resolves an absolute POSIX path one component at a time, the way the kernel does:
 * `link/..` is the parent of the link's target, not of the link.
 */
export function resolveAbsolute(absolute: string, env: Environment): string {
  let current = "/";
  for (const part of absolute.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") current = current.slice(0, current.lastIndexOf("/")) || "/";
    else current = env.realpath(current === "/" ? `/${part}` : `${current}/${part}`);
  }
  return current;
}

/** Absolute but not yet resolved, without empty and `.` segments: what a glob pattern is handed to `Environment.glob` as. */
export function absolutize(raw: string, cwd: string, env: Environment): string {
  const expanded = expandHome(raw, env.home);
  const absolute = expanded.startsWith("/") ? expanded : `${cwd}/${expanded}`;
  return `/${absolute.split("/").filter((part) => part && part !== ".").join("/")}`;
}

export function resolvePath(raw: string, cwd: string, env: Environment): string {
  return resolveAbsolute(absolutize(raw, cwd, env), env);
}

export function contains(directory: string, candidate: string): boolean {
  return candidate === directory || candidate.startsWith(directory === "/" ? "/" : `${directory}/`);
}

const globCache = new Map<string, RegExp>();
/** `**` spans directories, `*` and `?` stay inside one segment. Case-insensitive on purpose. */
export function globMatches(pattern: string, path: string, home: string): boolean {
  const key = `${home}\u0000${pattern}`;
  let regex = globCache.get(key);
  if (!regex) {
    const expanded = expandHome(pattern, home);
    let source = "";
    for (let i = 0; i < expanded.length; i++) {
      const char = expanded[i]!;
      if (char === "*" && expanded[i + 1] === "*") {
        if (expanded[i + 2] === "/") { source += "(?:.*/)?"; i += 2; }
        else { source += ".*"; i += 1; }
      } else if (char === "*") source += "[^/]*";
      else if (char === "?") source += "[^/]";
      else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
    regex = new RegExp(`^${expanded.startsWith("/") ? "" : "(?:.*/)?"}${source}$`, "i");
    globCache.set(key, regex);
  }
  return regex.test(path);
}


/**
 * What protection a pattern gives: its match, and, for a pattern that ends in a slash and has a name in it, that name and
 * what is in it (security audit B9). A bare `.env` stays one name: a virtual environment may be called so.
 * Only protection widens this way: an exception must open no more than it names.
 */
function protects(pattern: string, path: string, home: string): boolean {
  if (globMatches(pattern, path, home)) return true;
  const folder = pattern.replace(/\/+$/, "");
  if (folder === pattern || !/[^/*?~]/.test(folder)) return false;
  return globMatches(folder, path, home) || globMatches(`${folder}/**`, path, home);
}

/** A folder's protection holds for the folder too: replaced whole, what is in it changes (`mv scripts .git/hooks`). */
function namesConfig(pattern: string, path: string, home: string): boolean {
  return globMatches(pattern, path, home) || (pattern.endsWith("/**") && globMatches(pattern.slice(0, -3), path, home));
}
/**
 * The folders on the way to what a built-in pattern protects (`.git`, on the way to `.git/config`): written whole, they write what
 * is protected in them (a tree copied or unpacked there, a `.git` file that points git elsewhere). Each
 * prefix that ends on a name, more than `~` or `**`. Only the built-in patterns: one of the user's under `/Users/…` makes
 * no folder of theirs protected. A folder an inner `**` stands for (a submodule's under `.git/modules`) is not one.
 */
function containers(pattern: string): string[] {
  const parts = pattern.split("/");
  return parts.slice(1, -1).flatMap((part, index) => (/[*?[]/.test(part) ? [] : [parts.slice(0, index + 2).join("/")]));
}
function protectsConfig(pattern: string, path: string, home: string): boolean {
  return namesConfig(pattern, path, home) || (DEFAULT_CONFIG_PATHS.includes(pattern) && containers(pattern).some((folder) => globMatches(folder, path, home)));
}
/**
 * A path's zone, and whether it is protected configuration only as a folder on the way to it: no pattern names it as
 * resolved or as written (a dotfile reached through a link is named), so an answer about it is not remembered.
 */
export function zoned(resolved: string, access: Access, rules: Rules, env: Environment, written: string): { zone: Zone; container?: true } {
  const zone = zoneOf(resolved, access, rules, env, written);
  const named = (path: string) => rules.configPaths.some((pattern) => namesConfig(pattern, path, env.home));
  return zone === "config" && !named(resolved) && !named(written) ? { zone, container: true } : { zone };
}

function secretHere(path: string, rules: Rules, env: Environment): boolean {
  return rules.secrets.some((pattern) => protects(pattern, path, env.home)) && !rules.secretExceptions.some((pattern) => globMatches(pattern, path, env.home));
}

/** The path as it was written, links left as they are: absolute, `..` taken away by the letter. */
export function writtenPath(raw: string, cwd: string, env: Environment): string {
  const parts: string[] = [];
  for (const part of absolutize(raw, cwd, env).split("/")) { if (part === "..") parts.pop(); else if (part) parts.push(part); }
  return `/${parts.join("/")}`;
}

/**
 * Protected when the resolved path is, or the path as written: `~/.ssh` may be a link into a dotfiles folder (as in Claude
 * Code). Each form is judged on its own, so an exception on one form never opens the other, and a link cannot widen it.
 */
export function isSecret(resolved: string, rules: Rules, env: Environment, written?: string): boolean {
  return secretHere(resolved, rules, env) || (written !== undefined && secretHere(written, rules, env));
}

/** Zone of an already resolved path. Secrets win, then protected configuration when written. */
export function zoneOf(resolved: string, access: Access, rules: Rules, env: Environment, written?: string): Zone {
  if (access !== "list" && isSecret(resolved, rules, env, written)) return "secret";
  // A refused directory is refused for everything in it, also for its names, and whatever directory Pi may work in lies around or inside it.
  const holding = rules.directories.filter((directory) => contains(resolveAbsolute(expandHome(directory.path, env.home), env), resolved));
  if (holding.some((directory) => directory.access === "blocked")) return "refused";
  if (access === "write" && !rules.configExceptions?.includes(resolved)) {
    const matched = rules.configPaths.filter((pattern) => protectsConfig(pattern, resolved, env.home) || (written !== undefined && protectsConfig(pattern, written, env.home)));
    if (matched.length && !(matched.every((pattern) => TRUSTED_ONLY.includes(pattern)) && onlyTemporary(resolved, holding, env))) return "config";
  }
  // A built-in shared rule (/tmp) gives way to any folder the user or the baseline set inside it.
  const own = holding.filter((directory) => !directory.shared);
  const deciding = own.length ? own : holding;
  if (deciding.some((directory) => directory.access === "read-and-change")) return "trusted";
  if (deciding.length) return "readonly";
  // Below every folder of the user's: only what no rule speaks of. A file it names, whose real place was judged above, or a
  // folder's names; never reading a whole folder, as a search that follows a link inside it leaves every path unseen.
  const opens = access === "list" || (access === "read" && env.isDirectory?.(resolved) !== true);
  return opens && env.loadedSkills?.some((path) => contains(path, resolved)) ? "readonly" : "outside";
}

/**
 * What keeps `read` from a path: a secret, or a folder the user refused. Whatever else reads a file is judged by this
 * too: a search of Pi's grep, a path in another tool's input. Not a rule about a tool: it is about the file.
 */
export function protection(resolved: string, rules: Rules, env: Environment, written?: string): "secret" | "refused" | undefined {
  const zone = zoneOf(resolved, "read", rules, env, written);
  return zone === "secret" || zone === "refused" ? zone : undefined;
}

export function pathFact(raw: string, access: Access, cwd: string, rules: Rules, env: Environment, spelledCwd = cwd): PathFact {
  const resolved = resolvePath(raw, cwd, env);
  return { raw, resolved, access, ...zoned(resolved, access, rules, env, writtenPath(raw, spelledCwd, env)) };
}

/** Whether a value is written the way only a path is: from the root, from home, or from here. */
export const writtenAsPath = (value: string): boolean => /^(?:~\/|\.\.?\/|\/(?!\/))/.test(value);

/** A word that plausibly names a file: used for arguments of commands we do not model. */
export function looksLikePath(marked: string): boolean {
  const word = unmark(marked).text;
  if (!word || word.startsWith("-")) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(word)) return false;
  return word.includes("/") || word.startsWith(".") || word.startsWith("~") || /\.[A-Za-z0-9]{1,8}$/.test(word);
}

/** The static directory part of a glob such as `src/*.ts`. */
export function globBase(word: string): string {
  const star = word.search(/[*?[]/);
  if (star === -1) return word;
  const slash = word.lastIndexOf("/", star);
  return slash === -1 ? "." : word.slice(0, slash) || "/";
}

/**
 * Whether only temporary folders hold a path: it is inside one (the system's, `/tmp`, the session's), and no folder
 * of the user's inside a temporary folder holds it (`/tmp/proj`, where Pi may be started and load its `.pi`).
 */
function onlyTemporary(resolved: string, holding: readonly { path: string }[], env: Environment): boolean {
  const temporary = (env.temporary ?? []).map((directory) => resolveAbsolute(directory, env)).filter((directory) => contains(directory, resolved));
  if (!temporary.length) return false;
  // The folder Pi works in is the user's, also inside /tmp: Pi loads its .pi once the user trusts it.
  const cwd = resolveAbsolute(env.cwd, env);
  if (contains(cwd, resolved) && !temporary.includes(cwd) && temporary.some((folder) => contains(folder, cwd))) return false;
  return !holding.some((directory) => {
    const path = resolveAbsolute(expandHome(directory.path, env.home), env);
    return !temporary.includes(path) && temporary.some((folder) => contains(folder, path));
  });
}

/** Whether the only folders that hold a path are the built-in read-only baseline: no folder the user set. */
export function onlyBaseline(resolved: string, rules: Rules, env: Environment): boolean {
  const holding = rules.directories.filter((directory) => contains(resolveAbsolute(expandHome(directory.path, env.home), env), resolved));
  return holding.length > 0 && holding.every((directory) => directory.baseline === true);
}

/** Whether the only folders that hold a path are built-in ones shared with other programs (`/tmp`): no folder the user set. */
export function onlyShared(resolved: string, rules: Rules, env: Environment): boolean {
  const holding = rules.directories.filter((directory) => contains(resolveAbsolute(expandHome(directory.path, env.home), env), resolved));
  return holding.length > 0 && holding.every((directory) => directory.shared === true);
}
