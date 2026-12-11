/** The decision core's door to the disk: link resolution, glob expansion, what is a folder, and whether CDPATH is set. */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";

import { getAgentDir, VERSION } from "@earendil-works/pi-coding-agent";

import type { Environment } from "../../src/permissions/evaluate/types.ts";

/**
 * Resolves links. What it learns is kept only for the one call being judged: a link can be pointed
 * somewhere else between two calls, and the next call must see where it points now.
 */
/**
 * Where `path` leads when the system cannot resolve it: one name at a time, as the kernel does, so `link/..` is the parent of
 * the link's target. At most 40 links, as the system allows. A name that is not there or cannot be read counts as itself.
 */
function followLinks(path: string): string {
  const rest = path.split("/");
  let current = "/";
  for (let links = 0; rest.length;) {
    const name = rest.shift()!;
    if (!name || name === ".") continue;
    if (name === "..") { current = dirname(current); continue; }
    const here = join(current, name);
    let target: string | undefined;
    try { if (lstatSync(here).isSymbolicLink()) target = readlinkSync(here); } catch { /* as itself */ }
    if (target === undefined) { current = here; continue; }
    if (++links > 40) return join(here, ...rest);
    if (isAbsolute(target)) current = "/";
    rest.unshift(...target.split("/"));
  }
  return current;
}

function resolver(): (path: string) => string {
  const links = new Map<string, string>();
  return (path) => {
    const known = links.get(path);
    if (known !== undefined) return known;
    let resolved = path;
    // What the system cannot resolve, the links are followed by hand: it may not be readable (a sandbox refuses it, a
    // folder is closed), or a link may lead to what does not exist yet, which a write would create there
    // (security audit C1). A plain new file comes out as itself, in its folder as the disk knows it.
    try { resolved = realpathSync.native(path); } catch { resolved = followLinks(path); }
    links.set(path, resolved);
    return resolved;
  };
}

const segmentPattern = (segment: string) => new RegExp(`^${/^[*?[]/.test(segment) ? "(?!\\.)" : ""}${
  segment.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\[!/g, "[^").replace(/\*+/g, "[^/]*").replace(/\?/g, "[^/]")}$`);

/** Expands like the shell: a leading wildcard skips hidden names, `**` is `*`. `undefined` when it cannot. */
function glob(pattern: string): readonly string[] | undefined {
  try {
    let found = ["/"];
    for (const segment of pattern.split("/").filter(Boolean)) {
      const next: string[] = [];
      if (!/[*?[]/.test(segment)) {
        for (const directory of found) next.push(directory === "/" ? `/${segment}` : `${directory}/${segment}`);
      } else {
        const matcher = segmentPattern(segment);
        for (const directory of found) {
          let names: string[];
          try { names = readdirSync(directory); } catch { continue; }
          for (const name of names) if (matcher.test(name)) next.push(directory === "/" ? `/${name}` : `${directory}/${name}`);
        }
      }
      found = next;
      if (!found.length) return [];
    }
    // A literal segment after a wildcard may name something that is not there. A link that leads nowhere is there: the shell
    // lists it, and a write goes through it.
    const there = (path: string) => { try { lstatSync(path); return true; } catch { return false; } };
    // A slash at the end keeps folders only, links to them too, and stays on the word, as the shell passes it.
    if (pattern.endsWith("/")) return found.filter((path) => { try { return statSync(path).isDirectory(); } catch { return false; } }).map((path) => `${path}/`).sort();
    return found.filter(there).sort();
  } catch {
    return undefined;
  }
}

/** Whether a path is a folder, through links; `undefined` when it is not there or cannot be read. */
function isDirectory(path: string): boolean | undefined {
  try { return statSync(path).isDirectory(); } catch { return undefined; }
}

/** Whether a path itself is a symbolic link; `undefined` when it is not there or cannot be read. */
function isSymbolicLink(path: string): boolean | undefined {
  try { return lstatSync(path).isSymbolicLink(); } catch { return undefined; }
}

/**
 * How long, and over how many files, a look at what Pi's grep would read may run; past either, the search is asked about.
 * Measured with ripgrep 15.2.0 on an M-series Mac: this repository, 364 files, 11 to 21 ms; a folder of 38 projects,
 * 33,026 files, 137 ms; `~/.pi/agent`, 48,916 files, 102 ms; the home folder, 741,907 files, 5.2 s. The look blocks
 * while it runs, as the judgement is synchronous.
 */
export const SEARCH_LIMITS = { ms: 1000, files: 100_000 } as const;
/** A judgement and the call that goes on right after it see one listing. */
const SEARCH_KEPT_MS = 2000;
const listings = new Map<string, { at: number; files: readonly string[] | undefined }>();

/** Pi from 1.5.1 runs ripgrep in the folder searched and drops a leading `./` from the glob; 1.5.0 runs it in Pi's own folder (#11807). */
export function rootedAtSearch(version: string): boolean {
  const [major = 0, minor = 0, patch = 0] = version.split(/[.-]/).map(Number);
  return major !== 1 ? major > 1 : minor !== 5 ? minor > 5 : patch >= 1;
}

/** The ripgrep Pi's grep runs: Pi's own copy where it has one, else the one on the PATH (`getToolPath`). */
function ripgrep(): string {
  const own = join(getAgentDir(), "bin", "rg");
  return existsSync(own) ? own : "rg";
}

/** Escapes a name for a ripgrep glob. */
const literal = (name: string) => name.replace(/[\\[\]{}*?!,]/g, "\\$&");

/** Pi's grep as the Pi of `version` runs it (`grep.ts`): `--no-config --hidden`, the model's glob, no links followed. */
/** `ms`: the time limit of a listing; 0 for none, which only tests use, so that what they see does not depend on how busy the machine is. */
export function searchFor(version: string, ms: number = SEARCH_LIMITS.ms): NonNullable<Environment["search"]> {
  const rooted = rootedAtSearch(version);
  return {
    files(root, glob, fresh = false) {
      const given = glob && rooted ? glob.replace(/^(!?)(?:\.\/)+/, "$1") : glob;
      const key = `${rooted}\0${process.cwd()}\0${root}\0${given ?? ""}`;
      const now = Date.now();
      const known = listings.get(key);
      if (known && !fresh && now - known.at < SEARCH_KEPT_MS) return known.files;
      let files: readonly string[] | undefined;
      try {
        const run = spawnSync(ripgrep(), ["--files", "--null", "--no-config", "--hidden", ...(given ? ["--glob", given] : []), "--", rooted ? "." : root], {
          cwd: rooted ? root : process.cwd(), encoding: "utf8", timeout: ms, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
        });
        // 1: nothing found. 2: something could not be read, and Pi's grep may still show what it found before.
        if (!run.error && (run.status === 0 || run.status === 1)) {
          const names = run.stdout.split("\0").filter(Boolean);
          if (names.length <= SEARCH_LIMITS.files) files = names.map((name) => (isAbsolute(name) ? name : join(root, name)));
        }
      } catch { /* not known */ }
      for (const [old, entry] of listings) if (now - entry.at >= SEARCH_KEPT_MS) listings.delete(old);
      listings.set(key, { at: now, files });
      return files;
    },
    // From 1.5.1 a glob is matched against the path below the folder searched, and a slash anywhere in it anchors it there
    // (`/` matches nothing else). 1.5.0 matches it against the path below its own folder, or the whole path elsewhere.
    leavingOut(root, found) {
      if (rooted) return [...found.map((file) => literal(relative(root, file))), "/"];
      const here = process.cwd();
      return found.map((file) => `**/${literal(file.startsWith(`${here}/`) ? relative(here, file) : file.slice(1))}`);
    },
  };
}

/**
 * `temporary`: the temporary directories, resolved. `version`: the Pi whose grep is judged; the one that runs.
 * `searchMs`: the time limit of a listing (`searchFor`).
 */
export function environmentFor(cwd: string, home: string = homedir(), temporary?: readonly string[], version: string = VERSION, searchMs?: number): Environment {
  return { cwd, home, realpath: resolver(), glob, isDirectory, isSymbolicLink, cdpathSet: Boolean(process.env.CDPATH), search: searchFor(version, searchMs), ...(temporary ? { temporary } : {}) };
}
