/**
 * This computer's side of the sync: the files of an item, read and hashed, and written back.
 *
 * - Links are followed, as Pi follows them: an item that is itself a link (a settings file kept in another folder), and a
 *   link inside a folder item, to a file or a folder. A name from a target leads a write out of its item only through
 *   such a link, which is already on this computer; the sync makes no links. A delete of a file that is itself a link
 *   removes the link, not what it leads to.
 * - Where a file really is decides, not its path in the item (`refused`), for what is read and for what is written: the
 *   sync's own files never sync, Pi's sessions sync only by themselves (`session-run.ts`), Pi's settings only as
 *   `settings.json`, and an item in the home folder (`~/…`) never reaches into the Pi folder or holds it. What is refused is said, and left alone on both sides.
 * - A link to a folder or file that the item already syncs, through itself or through another link, is said and not
 *   followed: no file syncs twice.
 * - A file is written or deleted only when it still has the bytes read before, and its old content goes to the trash
 *   first. Changed meanwhile, it is left for the next sync.
 * - Pi's settings.json is written as Pi writes it: in place, under Pi's lock on the same path, which Pi waits for.
 */
import { createHash } from "node:crypto";
import { realpathSync, writeFileSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import lockfile from "proper-lockfile";

import type { Item } from "./manifest.ts";
import { anyCase, below, cleanPath, diagnosticsPaths, inHome, isOwn, isSystemFile, isUnfinished, joinPath, leavesOut, localPath, matches, ownFolder, sessionsFolder, settingsPath, unfinishedIn } from "./paths.ts";
import { parseObject, project, viewText, type JsonObject } from "./transform.ts";

/** Pi's own settings, relative to the agent folder: written under Pi's lock. */
const PI_SETTINGS = "settings.json";
/** How Pi waits for its settings lock: ten tries, 20 ms apart. The sync waits the same, and holds it only to write. */
const PI_LOCK_TRIES = 10;
const PI_LOCK_WAIT_MS = 20;

export const sha256 = (data: Uint8Array | string): string => createHash("sha256").update(data).digest("hex");

export interface LocalFile {
  /** What the sync compares: of the synced fields for a JSON file synced by its fields, of the bytes otherwise. */
  readonly hash: string;
  /** Of the bytes: what a write back compares, so that no change made meanwhile is lost. */
  readonly exact: string;
  readonly bytes: Uint8Array;
  /** The file read as JSON, for a JSON file synced by its fields. */
  readonly object?: JsonObject;
}

export type LocalProblem = "link" | "not-json" | "name" | "unreadable" | "pi-folder" | "own" | "diagnostics" | "sessions" | "settings";

export interface Scanned {
  /** By the item's path of each file (in the agent folder, or after `~/`). */
  readonly files: Map<string, LocalFile>;
  readonly problems: { path: string; why: LocalProblem }[];
}

/** The hash the sync compares for `bytes` of `item`, with the file as JSON; `undefined` when it should be JSON and is not. */
export function hashOf(item: Pick<Item, "json">, bytes: Uint8Array): { hash: string; object?: JsonObject } | undefined {
  if (!item.json) return { hash: sha256(bytes) };
  const object = parseObject(new TextDecoder().decode(bytes));
  return object ? { hash: sha256(viewText(project(item.json, object))), object } : undefined;
}

const missing = (error: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

async function readMaybe(file: string): Promise<Uint8Array | null> {
  try { return await readFile(file); } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

/** The real path of `file`: of the nearest folder above it that is there, with the rest after it. */
export function realOf(file: string): string {
  const rest: string[] = [];
  for (let at = file; ; at = dirname(at)) {
    try { return join(realpathSync.native(at), ...rest); } catch { /* not there yet */ }
    if (dirname(at) === at) return file;
    rest.unshift(basename(at));
  }
}

/**
 * Why the file or folder at `path` of an item, really at `real`, is not synced; `undefined` when it is. The sync's own
 * files and permission diagnostics never sync, Pi's sessions only by themselves, Pi's settings only as `settings.json` (which is written under Pi's
 * lock), and an item in the home folder never reaches into the Pi folder or holds it.
 */
function refused(places: Places, path: string, real: string): Refused | undefined {
  if (places.own.some((own) => below(own, real) !== undefined)) return "own";
  if (places.diagnostics.some((kept) => below(anyCase(kept), anyCase(real)) !== undefined)) return "diagnostics";
  if (inHome(path) && (below(places.agent, real) !== undefined || below(real, places.agent) !== undefined)) return "pi-folder";
  if (below(places.sessions, real) !== undefined) return "sessions";
  // In any letter case: a name not there yet that a system without letter case would take for it.
  if (path !== PI_SETTINGS && anyCase(real) === anyCase(places.settings)) return "settings";
  return undefined;
}

type Refused = "own" | "diagnostics" | "pi-folder" | "sessions" | "settings";

/** Where the Pi folder, the sync's own files, Pi's sessions and Pi's settings really are: each also through links. */
interface Places { readonly agent: string; readonly own: readonly string[]; readonly diagnostics: readonly string[]; readonly sessions: string; readonly settings: string }
const placesOf = (agentDir: string): Places => ({
  agent: realOf(agentDir),
  own: [realOf(ownFolder(agentDir)), realOf(settingsPath(agentDir))],
  diagnostics: diagnosticsPaths(agentDir).map(realOf),
  sessions: realOf(sessionsFolder(agentDir)),
  settings: realOf(join(agentDir, PI_SETTINGS)),
});

/** Why the item path `path` is not synced where it really is on this computer (`refused`); `undefined` when it is. */
export const refusedAt = (agentDir: string, path: string): Refused | undefined => refused(placesOf(agentDir), path, realOf(localPath(agentDir, path)));

/** The files of `item` on this computer. An item that is not here has none. */
export async function scanItem(agentDir: string, item: Item): Promise<Scanned> {
  const files = new Map<string, LocalFile>();
  const problems: Scanned["problems"] = [];
  const add = async (path: string, file: string) => {
    let bytes: Uint8Array | null;
    try { bytes = await readMaybe(file); } catch { problems.push({ path, why: "unreadable" }); return; }
    if (bytes === null) return;
    const hashed = hashOf(item, bytes);
    if (!hashed) { problems.push({ path, why: "not-json" }); return; }
    files.set(path, { ...hashed, exact: sha256(bytes), bytes });
  };
  const at = localPath(agentDir, item.path);
  // Also for an item not made yet: what comes from the location would be written there.
  const real = realOf(at);
  const places = placesOf(agentDir);
  const why = refused(places, item.path, real);
  if (why) { problems.push({ path: item.path, why }); return { files, problems }; }
  let root;
  try { root = await stat(at); } catch (error) {
    // Not there is an item not made yet. A link to nothing (a drive that is not connected), a link to itself or a
    // folder that cannot be opened is not an item that was removed: it is said, and the item is left as it is.
    if (!missing(error) || await throughBrokenLink(at)) problems.push({ path: item.path, why: "unreadable" });
    return { files, problems };
  }
  if (item.kind === "file") {
    if (root.isFile()) await add(item.path, at);
    else problems.push({ path: item.path, why: "unreadable" });
    return { files, problems };
  }
  if (!root.isDirectory()) { problems.push({ path: item.path, why: "unreadable" }); return { files, problems }; }
  /**
   * What is read, by real paths: the folders (the item, and each folder a link led to) and the files. The item's own
   * files and folders are read first, then the links, by name: a link to what is already read is said and not followed,
   * so that no file syncs twice, and which one syncs does not depend on the order in which the folder lists them.
   */
  const roots = [real];
  const links: { raw: string; name: string; path: string; here: string }[] = [];
  const walk = async (rel: string, folderReal: string): Promise<void> => {
    const folder = rel ? join(at, rel) : at;
    let entries;
    try { entries = await readdir(folder, { withFileTypes: true }); } catch {
      problems.push({ path: rel ? joinPath(item.path, rel) : item.path, why: "unreadable" });
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const raw = rel ? `${rel}/${entry.name}` : entry.name;
      const name = cleanPath(raw);
      const path = name === undefined ? undefined : joinPath(item.path, name);
      if ((path !== undefined && isOwn(path)) || isUnfinished(entry.name) || isSystemFile(entry.name)) continue;
      if (name === undefined || path === undefined) { problems.push({ path: joinPath(item.path, raw), why: "name" }); continue; }
      const here = join(folder, entry.name);
      if (entry.isSymbolicLink()) { links.push({ raw, name, path, here }); continue; }
      await visit(raw, name, path, here, join(folderReal, entry.name), entry.isDirectory(), entry.isFile());
    }
  };
  const visit = async (raw: string, name: string, path: string, here: string, to: string, folder: boolean, file: boolean, linked = false) => {
    if (folder ? leavesOut(name, item.include, item.exclude) : !(file && matches(name, item.include, item.exclude))) return;
    const why = refused(places, path, to);
    if (why) problems.push({ path, why });
    else if (folder) {
      // Only a folder that is read: another link to one that is not synced is said for the same reason.
      if (linked) roots.push(to);
      await walk(raw, to);
    }
    else if (read.has(to)) problems.push({ path, why: "link" });
    else { read.add(to); await add(path, here); }
  };
  /** The real paths of the files read. */
  const read = new Set<string>();
  await walk("", real);
  // Links found while following links are added to the end, and followed in turn.
  for (let next = 0; next < links.length; next++) {
    const { raw, name, path, here } = links[next]!;
    let to: string;
    let target;
    try { [target, to] = [await stat(here), realpathSync.native(here)]; } catch { problems.push({ path, why: "unreadable" }); continue; }
    const folder = target.isDirectory();
    if (folder && leavesOut(name, item.include, item.exclude)) continue;
    // What is not synced is said as such first, whatever else leads to it.
    const why = refused(places, path, to);
    if (why) { problems.push({ path, why }); continue; }
    // A folder already read, one in it or one that holds it.
    if (folder && roots.some((root) => below(root, to) !== undefined || below(to, root) !== undefined)) { problems.push({ path, why: "link" }); continue; }
    await visit(raw, name, path, here, to, folder, target.isFile(), true);
  }
  return { files, problems };
}

/** Whether `file`, which is not there, is reached through a link to nothing. */
async function throughBrokenLink(file: string): Promise<boolean> {
  for (let at = file; dirname(at) !== at; at = dirname(at)) {
    try { if (!(await lstat(at)).isSymbolicLink()) continue; } catch { continue; }
    try { await stat(at); } catch { return true; }
  }
  return false;
}

/** Refuses to write or delete `path` where it really is, when it is not synced (`refused`). */
function writable(agentDir: string, path: string, file: string): void {
  const why = refused(placesOf(agentDir), path, realOf(file));
  if (why) throw new Error(`${path} is not synced (${why})`);
}

/** Copies what is at `file` into the trash, under `path`. */
async function toTrash(trash: string, path: string, bytes: Uint8Array): Promise<void> {
  const copy = join(trash, ...path.split("/"));
  await mkdir(dirname(copy), { recursive: true });
  await writeFile(copy, bytes);
}

/** Runs `work` under Pi's lock on its settings file, taken as Pi takes it: on the path itself, tried again while Pi holds it. */
async function withPiLock<T>(file: string, work: () => Promise<T>): Promise<T> {
  let release: (() => void) | undefined;
  for (let attempt = 1; !release; attempt++) {
    try { release = lockfile.lockSync(file, { realpath: false }); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ELOCKED" || attempt === PI_LOCK_TRIES) throw error;
      await new Promise((done) => setTimeout(done, PI_LOCK_WAIT_MS));
    }
  }
  try { return await work(); } finally { release(); }
}

export interface WriteHooks {
  /** Called just before the bytes are written, for a test to look at the moment. */
  readonly beforeWrite?: () => void;
}

/**
 * Writes `bytes` to `path` when the file still has the bytes with hash `expected` (`null`: when there is no
 * file). Its old content goes to `trash` first. Returns whether it was written.
 */
export async function writeLocal(agentDir: string, path: string, bytes: Uint8Array, expected: string | null, trash: string, hooks: WriteHooks = {}): Promise<boolean> {
  const file = localPath(agentDir, path);
  writable(agentDir, path, file);
  const write = async (): Promise<boolean> => {
    const current = await readMaybe(file);
    if ((current === null ? null : sha256(current)) !== expected) return false;
    if (current !== null) await toTrash(trash, path, current);
    hooks.beforeWrite?.();
    if (path === PI_SETTINGS) {
      writeFileSync(file, bytes);
      return true;
    }
    // A file item can be a link: the file it points to is written, and the link stays.
    let target = file;
    try { target = realpathSync(file); } catch (error) { if (!missing(error)) throw error; }
    await mkdir(dirname(target), { recursive: true });
    const unfinished = unfinishedIn(dirname(target));
    try {
      await writeFile(unfinished, bytes, { flag: "wx" });
      await rename(unfinished, target);
    } catch (error) {
      await rm(unfinished, { force: true });
      throw error;
    }
    return true;
  };
  if (path !== PI_SETTINGS) return write();
  await mkdir(dirname(file), { recursive: true });
  return withPiLock(file, write);
}

/** Deletes `path` when it still has the bytes with hash `expected`, into `trash`. Returns whether it was deleted. */
export async function removeLocal(agentDir: string, path: string, expected: string, trash: string): Promise<boolean> {
  const file = localPath(agentDir, path);
  writable(agentDir, path, file);
  const remove = async (): Promise<boolean> => {
    const current = await readMaybe(file);
    if (current === null || sha256(current) !== expected) return false;
    await toTrash(trash, path, current);
    await unlink(file);
    return true;
  };
  return path === PI_SETTINGS ? withPiLock(file, remove) : remove();
}
