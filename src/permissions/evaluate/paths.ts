/** Path resolution, glob matching and zones. Pure apart from the injected `realpath`. */
import { DEFAULT_CONFIG_PATHS, TRUSTED_ONLY } from "./defaults.ts";
import { unmark } from "./shell.ts";
import { judgedUse } from "./need.ts";
import type { Access, DirectoryRule, Environment, PathFact, Rules, Zone } from "./types.ts";

export function expandHome(value: string, home: string): string {
  if (value === "~") return home;
  return value.startsWith("~/") ? `${home}/${value.slice(2)}` : value;
}

/** Per-environment path resolution cache: lives only for one call's `Environment` so symlink changes between calls are always seen. */
const resolvedPaths = new WeakMap<Environment, Map<string, string>>();
function pathCache(env: Environment): Map<string, string> {
  let cache = resolvedPaths.get(env);
  if (!cache) { cache = new Map(); resolvedPaths.set(env, cache); }
  return cache;
}

/**
 * Resolves an absolute POSIX path one component at a time, the way the kernel does:
 * `link/..` is the parent of the link's target, not of the link.
 */
export function resolveAbsolute(absolute: string, env: Environment): string {
  const cache = pathCache(env);
  const hit = cache.get(absolute);
  if (hit !== undefined) return hit;
  const len = absolute.length;
  const lastSlash = absolute.lastIndexOf("/");
  if (lastSlash > 0 && lastSlash < len - 1) {
    const leaf = absolute.slice(lastSlash + 1);
    if (leaf !== "." && leaf !== "..") {
      const parent = cache.get(absolute.slice(0, lastSlash));
      if (parent !== undefined) {
        const resolved = env.realpath(parent === "/" ? `/${leaf}` : `${parent}/${leaf}`);
        cache.set(absolute, resolved);
        return resolved;
      }
    }
  }
  let current = "/";
  let clean = absolute.charCodeAt(0) === 47;
  let prefix = "";
  let i = clean ? 1 : 0;
  while (i < len) {
    let next = absolute.indexOf("/", i);
    if (next === -1) next = len;
    const partLen = next - i;
    if (partLen === 0 || (partLen === 1 && absolute.charCodeAt(i) === 46)) {
      clean = false;
    } else if (partLen === 2 && absolute.charCodeAt(i) === 46 && absolute.charCodeAt(i + 1) === 46) {
      clean = false;
      current = current.slice(0, current.lastIndexOf("/")) || "/";
    } else {
      const part = absolute.slice(i, next);
      current = env.realpath(current === "/" ? `/${part}` : `${current}/${part}`);
      if (clean) {
        prefix = `${prefix}/${part}`;
        if (!cache.has(prefix)) cache.set(prefix, current);
      }
    }
    i = next + 1;
  }
  cache.set(absolute, current);
  return current;
}

/** Absolute but not yet resolved, without empty and `.` segments: what a glob pattern is handed to `Environment.glob` as. */
export function absolutize(raw: string, cwd: string, env: Environment): string {
  const expanded = expandHome(raw, env.home);
  const absolute = expanded.startsWith("/") ? expanded : `${cwd}/${expanded}`;
  if (!absolute.includes("//") && !absolute.includes("/.") && !absolute.endsWith("/")) return absolute;
  return `/${absolute.split("/").filter((part) => part && part !== ".").join("/")}`;
}

export function resolvePath(raw: string, cwd: string, env: Environment): string {
  return resolveAbsolute(absolutize(raw, cwd, env), env);
}

export function contains(directory: string, candidate: string): boolean {
  return candidate === directory || candidate.startsWith(directory === "/" ? "/" : `${directory}/`);
}

function globBody(expanded: string): string {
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
  return source;
}
function globSource(pattern: string, home: string): string {
  const expanded = expandHome(pattern, home);
  return `^(?:${expanded.startsWith("/") ? "" : "(?:.*/)?"}${globBody(expanded)})$`;
}

const globCache = new Map<string, RegExp>();
/** `**` spans directories, `*` and `?` stay inside one segment. Case-insensitive on purpose. */
export function globMatches(pattern: string, path: string, home: string): boolean {
  const key = `${home}\u0000${pattern}`;
  let regex = globCache.get(key);
  if (!regex) {
    regex = new RegExp(globSource(pattern, home), "i");
    globCache.set(key, regex);
  }
  return regex.test(path);
}

const protectSetCache = new WeakMap<readonly string[], Map<string, RegExp | null>>();
function compiledProtects(patterns: readonly string[], home: string): RegExp | null {
  let byHome = protectSetCache.get(patterns);
  if (!byHome) { byHome = new Map(); protectSetCache.set(patterns, byHome); }
  let regex = byHome.get(home);
  if (regex === undefined) {
    if (!patterns.length) regex = null;
    else {
      const sources: string[] = [];
      for (const pattern of patterns) {
        sources.push(globSource(pattern, home));
        const folder = pattern.replace(/\/+$/, "");
        if (folder !== pattern && /[^/*?~]/.test(folder)) {
          sources.push(globSource(folder, home), globSource(`${folder}/**`, home));
        }
      }
      regex = new RegExp(sources.join("|"), "i");
    }
    byHome.set(home, regex);
  }
  return regex;
}

const globSetCache = new WeakMap<readonly string[], Map<string, RegExp | null>>();
function compiledGlobs(patterns: readonly string[], home: string): RegExp | null {
  let byHome = globSetCache.get(patterns);
  if (!byHome) { byHome = new Map(); globSetCache.set(patterns, byHome); }
  let regex = byHome.get(home);
  if (regex === undefined) {
    regex = patterns.length ? new RegExp(patterns.map((pattern) => globSource(pattern, home)).join("|"), "i") : null;
    byHome.set(home, regex);
  }
  return regex;
}

/** A folder's protection holds for the folder too: replaced whole, what is in it changes (`mv scripts .git/hooks`). */
const naming = (pattern: string): string[] => (pattern.endsWith("/**") ? [pattern, pattern.slice(0, -3)] : [pattern]);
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
const protecting = (pattern: string): string[] => [...naming(pattern), ...(DEFAULT_CONFIG_PATHS.includes(pattern) ? containers(pattern) : [])];
const protectingAny = new WeakMap<readonly string[], Map<string, RegExp>>();
/**
 * Whether a list of patterns can protect a path at all, in one expression with one start: most paths are nothing of the
 * kind, and a wildcard can name thousands of them. Where it holds, each pattern is looked at.
 */
function mayProtect(patterns: readonly string[], path: string, home: string): boolean {
  let byHome = protectingAny.get(patterns);
  if (!byHome) { byHome = new Map(); protectingAny.set(patterns, byHome); }
  let any = byHome.get(home);
  if (!any) {
    any = new RegExp(`^(?:.*/)?(?:${patterns.flatMap(protecting).map((form) => globBody(expandHome(form, home).replace(/^\*\*\//, ""))).join("|")})$`, "i");
    byHome.set(home, any);
  }
  return any.test(path);
}
/**
 * Where a path is, and whether it is protected configuration, as resolved or as written (a dotfile reached through a
 * link). `container`: only as a folder on the way to it, which no pattern names, so an answer about it is not remembered.
 */
export function zoned(resolved: string, access: Access, rules: Rules, env: Environment, written: string): Pick<PathFact, "zone" | "config" | "agreed"> {
  const zone = zoneOf(resolved, access, rules, env, written);
  const places = [...new Set([resolved, written])].filter((path) => mayProtect(rules.configPaths, path, env.home));
  const matches = (forms: (pattern: string) => string[], pattern: string) => places.some((path) => forms(pattern).some((form) => globMatches(form, path, env.home)));
  const matched = places.length ? rules.configPaths.filter((pattern) => matches(protecting, pattern)) : [];
  if (zone === "secret" || zone === "refused" || !matched.length || (matched.every((pattern) => TRUSTED_ONLY.includes(pattern)) && onlyTemporary(resolved, resolvedDirectories(rules.directories, env), env))) return { zone };
  const config = { config: rules.configPaths.some((pattern) => matches(naming, pattern)) ? "named" as const : "container" as const, ...(rules.configExceptions?.includes(resolved) ? { agreed: true as const } : {}) };
  const use = judgedUse({ access, ...config }, env.sandboxHolds);
  // To run a protected script of a loaded skill takes a rule or an answer that names it (`need`), not its folder, which is
  // open to be read.
  const at = use === "run" && inLoadedSkill(resolved, env) ? "read" : use;
  return { zone: at === access ? zone : zoneOf(resolved, at, rules, env, written), ...config };
}

/** Whether a path is what no exception opens: what this extension collected about the calls themselves. */
export const keptClosed = (path: string, rules: Pick<Rules, "ownSecrets">, home: string): boolean => !!rules.ownSecrets?.length && compiledProtects(rules.ownSecrets, home)?.test(path) === true;

function secretHere(path: string, rules: Rules, env: Environment): boolean {
  const secrets = compiledProtects(rules.secrets, env.home);
  if (!secrets || !secrets.test(path)) return false;
  if (keptClosed(path, rules, env.home)) return true;
  const exceptions = compiledGlobs(rules.secretExceptions, env.home);
  return !(exceptions && exceptions.test(path));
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
  return secretHere(resolved, rules, env) || (written !== undefined && written !== resolved && secretHere(written, rules, env));
}

interface ResolvedDir { readonly directory: DirectoryRule; readonly resolved: string }
const dirCaches = new WeakMap<Environment, WeakMap<readonly DirectoryRule[], readonly ResolvedDir[]>>();
function resolvedDirectories(directories: readonly DirectoryRule[], env: Environment): readonly ResolvedDir[] {
  let byRules = dirCaches.get(env);
  if (!byRules) { byRules = new WeakMap(); dirCaches.set(env, byRules); }
  let cached = byRules.get(directories);
  if (!cached) {
    cached = directories.map((directory) => ({ directory, resolved: resolveAbsolute(expandHome(directory.path, env.home), env) }));
    byRules.set(directories, cached);
  }
  return cached;
}

/** Zone of an already resolved path. Secrets win. */
export function zoneOf(resolved: string, access: Access, rules: Rules, env: Environment, written?: string): Zone {
  if (access !== "list" && isSecret(resolved, rules, env, written)) return "secret";
  // A refused directory is refused for everything in it, also for its names, and whatever directory Pi may work in lies around or inside it.
  const dirs = resolvedDirectories(rules.directories, env);
  let hasBlocked = false;
  let hasOwn = false;
  let hasOwnTrusted = false;
  let hasSharedTrusted = false;
  let hasAny = false;
  for (const { directory, resolved: dirPath } of dirs) {
    if (!contains(dirPath, resolved)) continue;
    hasAny = true;
    if (directory.access === "blocked") { hasBlocked = true; break; }
    if (!directory.shared) {
      hasOwn = true;
      if (directory.access === "read-and-change") hasOwnTrusted = true;
    } else if (directory.access === "read-and-change") {
      hasSharedTrusted = true;
    }
  }
  if (hasBlocked) return "refused";
  // A built-in shared rule (/tmp) gives way to any folder the user or the baseline set inside it.
  if (hasOwn ? hasOwnTrusted : hasSharedTrusted) return "trusted";
  if (hasAny) return "readonly";
  if (access === "list" || access === "read") {
    const open = openInPi(resolved, rules, env);
    if (open === "read" || open === access) return "readonly";
  }
  // Below every folder of the user's: only what no rule speaks of. A file it names, whose real place was judged above, or a
  // folder's names; never reading a whole folder, as a search that follows a link inside it leaves every path unseen.
  const opens = access === "list" || (access === "read" && env.isDirectory?.(resolved) !== true);
  return opens && inLoadedSkill(resolved, env) ? "readonly" : "outside";
}
const inLoadedSkill = (resolved: string, env: Environment): boolean => env.loadedSkills?.some((path) => contains(path, resolved)) === true;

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
function onlyTemporary(resolved: string, dirs: readonly ResolvedDir[], env: Environment): boolean {
  const temporary = (env.temporary ?? []).map((directory) => resolveAbsolute(directory, env)).filter((directory) => contains(directory, resolved));
  if (!temporary.length) return false;
  // The folder Pi works in is the user's, also inside /tmp: Pi loads its .pi once the user trusts it.
  const cwd = resolveAbsolute(env.cwd, env);
  if (contains(cwd, resolved) && !temporary.includes(cwd) && temporary.some((folder) => contains(folder, cwd))) return false;
  return !dirs.some(({ resolved: path }) => contains(path, resolved) && !temporary.includes(path) && temporary.some((folder) => contains(folder, path)));
}

/** What of Pi's own files is open at a path: to be read, only to have its name listed (anywhere else in Pi's folder), or nothing. */
function openInPi(resolved: string, rules: Rules, env: Environment): "read" | "list" | undefined {
  if (!rules.pi) return undefined;
  if (rules.pi.reads.some((path) => contains(path, resolved))) return "read";
  return contains(resolveAbsolute(expandHome(rules.pi.folder, env.home), env), resolved) ? "list" : undefined;
}

/**
 * The same, where nothing else opens the path. A program that is not known to only read may change the folder it runs in,
 * so for it such a folder is what it is without that: outside.
 */
export function openedByPi(resolved: string, rules: Rules, env: Environment): "read" | "list" | undefined {
  const open = openInPi(resolved, rules, env);
  return open && zoneOf(resolved, "list", { ...rules, pi: undefined }, env) === "outside" ? open : undefined;
}

/** Whether the only folders that hold a path are the built-in read-only baseline: no folder the user set. */
export function onlyBaseline(resolved: string, rules: Rules, env: Environment): boolean {
  let hasAny = false;
  for (const { directory, resolved: dirPath } of resolvedDirectories(rules.directories, env)) {
    if (!contains(dirPath, resolved)) continue;
    if (directory.baseline !== true) return false;
    hasAny = true;
  }
  return hasAny;
}

/** Whether the only folders that hold a path are built-in ones shared with other programs (`/tmp`): no folder the user set. */
export function onlyShared(resolved: string, rules: Rules, env: Environment): boolean {
  let hasAny = false;
  for (const { directory, resolved: dirPath } of resolvedDirectories(rules.directories, env)) {
    if (!contains(dirPath, resolved)) continue;
    if (directory.shared !== true) return false;
    hasAny = true;
  }
  return hasAny;
}
