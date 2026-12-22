/**
 * What a look at a tool's code may read: the directories the user confirmed, and in them
 * nothing under `node_modules` or `.git`, and no file the user's rules keep secret. A path is judged by
 * where it really is, so a link that points out of the directories reads nothing. Pi's own read, ls and
 * find tools do the reading; these are the file operations they are given.
 */
import { access, lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";

export interface ReadScope {
  /** The confirmed directories, as they really were when the user said yes (see `fixRoots`). */
  roots: readonly string[];
  /** Whether the user's rules keep this file secret. */
  secret: (absolute: string) => boolean;
  /** What the model is told about a path it may not read, in the words of `model-copy.ts`: modules here say nothing themselves. */
  refused: (absolute: string) => string;
}

/** Directories that are never read: other people's code, and the history of the package. In any case, as many disks ignore it. */
const LEFT_OUT = new Set(["node_modules", ".git"]);
const leftOut = (name: string) => LEFT_OUT.has(name.toLowerCase());

const real = (path: string) => realpath(path).catch(() => undefined);

/**
 * The confirmed directories as they really are at the moment of the yes. From then on only these are read:
 * a link put in their place later does not move what was confirmed.
 */
export async function fixRoots(roots: readonly string[]): Promise<string[]> {
  return (await Promise.all(roots.map(real))).filter((root): root is string => root !== undefined);
}

/** Whether a path is in one of the confirmed directories, and not under one that is left out. */
function inRoots(scope: ReadScope, path: string): boolean {
  return scope.roots.some((root) => (path === root || path.startsWith(`${root}${sep}`)) && !relative(root, path).split(sep).some(leftOut));
}

/** The path as it really is, when it may be read; otherwise undefined. */
async function inside(scope: ReadScope, absolute: string): Promise<string | undefined> {
  const target = await real(absolute);
  if (target === undefined || scope.secret(absolute) || scope.secret(target)) return undefined;
  return inRoots(scope, target) ? target : undefined;
}

/**
 * Why a path that cannot be opened cannot, when it would really be in the directories: `lstat`'s own error (`ENOENT`
 * when it is not there, as Pi's own tools take it; a link to nothing is there). Where it would really be is the nearest
 * folder above it that is there, as it really is, and the names below it: a link that points out leads out, whether
 * or not its target is there. Otherwise undefined: nothing is said about a place that may not be read.
 */
async function failure(scope: ReadScope, absolute: string): Promise<Error | undefined> {
  const error = await lstat(absolute).then(() => undefined, (failed: Error) => failed);
  if (error === undefined || scope.secret(absolute)) return undefined;
  const names: string[] = [];
  let above = absolute;
  do {
    names.unshift(basename(above));
    above = dirname(above);
  } while (above !== dirname(above) && !(await lstat(above).then(() => true, () => false)));
  const folder = await real(above);
  if (folder === undefined) return undefined;
  const would = join(folder, ...names);
  return inRoots(scope, would) && !scope.secret(would) ? error : undefined;
}

/**
 * The path as it really is, when it may be read. A path that may not be read is refused. A path that cannot be opened
 * where it could be read fails with the file system's own error: `ENOENT` makes Pi's tools try its other spellings.
 */
async function allowed(scope: ReadScope, absolute: string): Promise<string> {
  const target = await inside(scope, absolute);
  if (target !== undefined) return target;
  const error = await failure(scope, absolute);
  if (error !== undefined) throw error;
  throw new Error(scope.refused(absolute));
}

/** The entries of a directory that may be read, by name; a directory left out has no entries. */
async function entries(scope: ReadScope, directory: string): Promise<{ name: string; path: string; directory: boolean }[]> {
  const shown: { name: string; path: string; directory: boolean }[] = [];
  for (const name of (await readdir(directory)).sort()) {
    if (leftOut(name)) continue;
    const path = join(directory, name);
    const target = await inside(scope, path);
    if (target === undefined) continue;
    shown.push({ name, path, directory: (await stat(target).catch(() => undefined))?.isDirectory() === true });
  }
  return shown;
}

export function readOperations(scope: ReadScope) {
  return {
    readFile: async (absolute: string) => readFile(await allowed(scope, absolute)),
    access: async (absolute: string) => access(await allowed(scope, absolute)),
  };
}

export function lsOperations(scope: ReadScope) {
  return {
    exists: async (absolute: string) => (await inside(scope, absolute)) !== undefined,
    stat: async (absolute: string) => stat(await allowed(scope, absolute)),
    readdir: async (absolute: string) => (await entries(scope, await allowed(scope, absolute))).map((entry) => entry.name),
  };
}

/** `**`, `*`, `?`, `{a,b}` and `[…]`, as the find tool's patterns use them. */
export function globPattern(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === "*" && pattern[i + 1] === "*") {
      const slash = pattern[i + 2] === "/";
      source += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") source += "[^/]*";
    else if (c === "?") source += "[^/]";
    else if (c === "{") { const end = pattern.indexOf("}", i); if (end < 0) { source += "\\{"; continue; } source += `(?:${pattern.slice(i + 1, end).split(",").map((part) => part.replace(/[.+^$()|\\]/g, "\\$&").replace(/\*/g, "[^/]*")).join("|")})`; i = end; }
    else if (c === "[") { const end = pattern.indexOf("]", i); if (end < 0) { source += "\\["; continue; } source += pattern.slice(i, end + 1); i = end; }
    else source += c.replace(/[.+^$()|\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

export function findOperations(scope: ReadScope) {
  return {
    exists: async (absolute: string) => (await inside(scope, absolute)) !== undefined,
    /** Every file under `cwd` that may be read and matches, as paths relative to `cwd`. */
    glob: async (pattern: string, cwd: string, options: { ignore: string[]; limit: number }) => {
      await allowed(scope, cwd);
      const match = globPattern(pattern.includes("/") ? pattern : `**/${pattern}`);
      const ignore = options.ignore.map(globPattern);
      const found: string[] = [];
      const seen = new Set<string>();
      const walk = async (directory: string): Promise<void> => {
        const here = await real(directory);
        if (here === undefined || seen.has(here)) return;
        seen.add(here);
        for (const entry of await entries(scope, directory)) {
          if (found.length >= options.limit) return;
          const path = relative(cwd, entry.path).split(sep).join("/");
          if (ignore.some((test) => test.test(path) || test.test(`${path}/`))) continue;
          if (entry.directory) await walk(entry.path);
          else if (match.test(path)) found.push(path);
        }
      };
      await walk(cwd);
      return found;
    },
  };
}

/** The packages Pi gives every extension (Pi's packages.md): any tool uses them, so they are no dependency worth reading. */
const HOST_PACKAGES = new Set(["@earendil-works/pi-ai", "@earendil-works/pi-agent-core", "@earendil-works/pi-coding-agent", "@earendil-works/pi-tui", "typebox"]);

/** The dependencies named in a result that are the tool's own, not Pi's. */
export const ownDependencies = (names: readonly string[]) => names.filter((name) => !HOST_PACKAGES.has(name));

const synthetic = (path: string) => path.startsWith("builtin:") || path.startsWith("<");

/** The directory of a tool's code: its package's base directory, else the nearest `package.json` above its file. */
export async function packageDirOf(info: { path?: string; baseDir?: string }): Promise<string | undefined> {
  if (!info.path || synthetic(info.path)) return undefined;
  if (info.baseDir) return real(info.baseDir);
  const file = await real(info.path);
  if (file === undefined) return undefined;
  for (let directory = dirname(file); ; directory = dirname(directory)) {
    if (await stat(join(directory, "package.json")).then((found) => found.isFile(), () => false)) return directory;
    if (dirname(directory) === directory) return dirname(file);
  }
}

/** Where a dependency named in a result lives, found the way Node finds it from the package. */
export async function dependencyDir(from: string, name: string): Promise<string | undefined> {
  if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) || name.startsWith(".")) return undefined;
  for (let directory = from; ; directory = dirname(directory)) {
    const candidate = join(directory, "node_modules", name);
    if (await stat(candidate).then((found) => found.isDirectory(), () => false)) return real(candidate);
    if (dirname(directory) === directory) return undefined;
  }
}
