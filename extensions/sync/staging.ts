/**
 * Sessions on their way into Pi's sessions folder. A pass that finds lines a location has and this computer lacks
 * (`session-run.ts`) never writes Pi's folder: Pi may be appending to the file. What it found waits here, and goes into
 * Pi's folder only in the step before Pi starts (`installSessions`), where nothing appends to it.
 *
 * - A pass inside Pi puts each session it found in Pi's staging, `staging/pi/<location>/<folder>/<file>.json`, in place
 *   of the one before.
 * - The fetch before Pi starts puts what it found in a batch of its own, whole or not at all: written in a folder of
 *   its own and renamed into `staging/batches/<id>` at the end. Only the batch whose id the step before Pi starts got
 *   in time is installed: a fetch given up on that ends later publishes a batch no one installs.
 * - Each staged session says what this computer's file was when it was merged: none, or its hash. It goes in only
 *   where the file is still so, and never over a file that came meanwhile; otherwise it is dropped, and the next pass
 *   merges again. Sessions of one file staged from several locations go in as one, with the lines of all.
 * - One install at a time, and none while a pass inside Pi stages (a lock of this computer, not the syncs' lock: an
 *   install never waits for a location).
 */
import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import lockfile from "proper-lockfile";

import { sha256 } from "./local.ts";
import { ownFolder, sessionsFolder, unfinishedIn } from "./paths.ts";
import { replace } from "./state.ts";
import { canonicalText, keyOf, mergeSessions, readAt, sessionKey, type Session } from "./sessions.ts";

/** A session a location has lines of that this computer lacks: what its file is to become here. */
export interface Staged {
  /** `<folder>/<file>`, as in Pi's sessions folder. */
  readonly path: string;
  readonly text: string;
  /** The hash of this computer's file it was merged with; `null`: there was none. */
  readonly against: string | null;
}

/** What one location's pass found. */
export interface Found {
  readonly targetId: string;
  readonly staged: readonly Staged[];
}

export type NotInstalled = "changed" | "conflict" | "link" | "unreadable";

export interface Installed {
  readonly installed: readonly string[];
  /** Sessions left as they are here: changed since they were merged, two staged copies that differ, or a place that cannot be written. */
  readonly skipped: readonly { readonly path: string; readonly why: NotInstalled }[];
}

const staging = (agentDir: string) => join(ownFolder(agentDir), "staging");
const piStaging = (agentDir: string) => join(staging(agentDir), "pi");
const batches = (agentDir: string) => join(staging(agentDir), "batches");
const BATCH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNPUBLISHED = "tmp-";
/** A batch or an unpublished folder this old was given up on. */
const LEFT_MS = 60 * 60 * 1000;
const ENTRY = ".json";

async function withInstallLock<T>(agentDir: string, work: () => Promise<T>): Promise<T> {
  await mkdir(ownFolder(agentDir), { recursive: true });
  // Installs and Pi's staging are quick and local: wait for the other.
  const release = await lockfile.lock(join(ownFolder(agentDir), "install"), { realpath: false, retries: { retries: 100, minTimeout: 20, maxTimeout: 100 }, onCompromised: () => undefined });
  try { return await work(); } finally { await release().catch(() => undefined); }
}

async function writeFound(root: string, found: Found): Promise<void> {
  for (const one of found.staged) {
    const file = `${join(root, found.targetId, ...one.path.split("/"))}${ENTRY}`;
    await mkdir(dirname(file), { recursive: true });
    await replace(file, JSON.stringify({ against: one.against, text: one.text }));
  }
}

/** Puts what a pass inside Pi found in Pi's staging, each session in place of the one before. */
export async function stageForPi(agentDir: string, found: Found): Promise<void> {
  await withInstallLock(agentDir, () => writeFound(piStaging(agentDir), found));
}

/** Publishes what the fetch before Pi starts found, as one batch; gives its id. */
export async function publishBatch(agentDir: string, found: readonly Found[]): Promise<string> {
  const id = randomUUID();
  const unpublished = join(staging(agentDir), `${UNPUBLISHED}${id}`);
  try {
    for (const one of found) await writeFound(unpublished, one);
    await mkdir(unpublished, { recursive: true });
    await mkdir(batches(agentDir), { recursive: true });
    await rename(unpublished, join(batches(agentDir), id));
  } catch (error) {
    await rm(unpublished, { recursive: true, force: true });
    throw error;
  }
  return id;
}

interface Entry {
  /** The entry's own file. */
  readonly file: string;
  readonly path: string;
  /** What it says; none when it cannot be read. */
  readonly staged?: { readonly session: Session; readonly against: string | null };
}

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";
/** What a folder of the staging holds; nothing when it cannot be read. */
const names = (folder: string): Promise<string[]> => readdir(folder).catch(() => []);

/** Whether Pi's staging holds a session of the folder `folder` (as Pi names it), from any location. */
export async function stagedFor(agentDir: string, folder: string): Promise<boolean> {
  for (const target of await names(piStaging(agentDir))) {
    if ((await names(join(piStaging(agentDir), target, folder))).some((name) => name.endsWith(ENTRY))) return true;
  }
  return false;
}

/** The sessions staged under `root`, by location, folder and file. */
async function entriesIn(root: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const target of await names(root)) {
    for (const folder of await names(join(root, target))) {
      for (const name of await names(join(root, target, folder))) {
        if (!name.endsWith(ENTRY)) continue;
        const file = join(root, target, folder, name);
        const key = keyOf(folder, name.slice(0, -ENTRY.length));
        if (!sessionKey(key)) continue;
        const path = `${folder}/${name.slice(0, -ENTRY.length)}`;
        let staged: Entry["staged"];
        try {
          // An `against` that is not what was written matches no file here: the entry is dropped.
          const data = JSON.parse(await readFile(file, "utf8")) as { against: string | null; text?: unknown };
          const read = readAt(key, String(data.text));
          if (read.ok) staged = { session: read.session, against: data.against };
        } catch { /* not what was written: dropped */ }
        entries.push({ file, path, ...(staged ? { staged } : {}) });
      }
    }
  }
  return entries;
}

/** This computer's file at `file`: its hash, `null` when there is none, `link` when it is a link. */
async function current(file: string): Promise<string | null | "link"> {
  try {
    if ((await lstat(file)).isSymbolicLink()) return "link";
    return sha256(await readFile(file));
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export interface InstallOptions {
  /** What time it is, in milliseconds. */
  readonly now?: number;
  /** Called just before a session goes in: where a test makes Pi write. */
  readonly beforePlace?: (file: string) => unknown;
}

/** Puts one session into Pi's sessions folder, from the entries staged for it. */
async function installOne(root: string, path: string, entries: readonly Entry[], options: InstallOptions): Promise<"installed" | NotInstalled> {
  const [folder, name] = path.split("/") as [string, string];
  const dir = join(root, folder);
  // A folder that is something else fails below, where its file cannot be read.
  try { if ((await lstat(dir)).isSymbolicLink()) return "link"; } catch { await mkdir(dir, { recursive: true }); }
  const file = join(dir, name);
  const was = await current(file);
  if (was === "link") return "link";
  const fitting = entries.filter((entry) => entry.staged?.against === was);
  if (!fitting.length) return "changed";
  let session = fitting[0]!.staged!.session;
  for (const entry of fitting.slice(1)) {
    const merged = mergeSessions(session, entry.staged!.session);
    if (merged.do === "conflict") return "conflict";
    if (merged.do === "merge") session = merged.session;
  }
  const unfinished = unfinishedIn(dir);
  try {
    await writeFile(unfinished, canonicalText(session));
    // `pi -c` takes the newest file by its time: the latest time in it, as on the computer that wrote it.
    const time = session.latest / 1000;
    await utimes(unfinished, time, time);
    await options.beforePlace?.(file);
    if (was === null) {
      // Not over a file that came meanwhile: Pi creates a new session's file the same way.
      try { await link(unfinished, file); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") return "changed";
        throw error;
      }
    } else {
      if (await current(file) !== was) return "changed";
      await rename(unfinished, file);
    }
    return "installed";
  } finally {
    await rm(unfinished, { force: true });
  }
}

/**
 * Puts the staged sessions into Pi's sessions folder: those of the batch `batchId`, when given, and those of Pi's
 * staging. For the step before Pi starts, and only there. What went in, and what changed here meanwhile, leaves the
 * staging; the batch goes, and so do batches and unpublished folders given up on.
 */
export async function installSessions(agentDir: string, batchId?: string, options: InstallOptions = {}): Promise<Installed> {
  return withInstallLock(agentDir, async () => {
    const batch = BATCH.test(batchId ?? "") ? join(batches(agentDir), batchId!) : undefined;
    const entries = [...(batch ? await entriesIn(batch) : []), ...await entriesIn(piStaging(agentDir))];
    const installed: string[] = [];
    const skipped: { path: string; why: NotInstalled }[] = [];
    if (entries.length) {
      await mkdir(sessionsFolder(agentDir), { recursive: true });
      const root = await realpath(sessionsFolder(agentDir));
      const byPath = new Map<string, Entry[]>();
      for (const entry of entries) byPath.set(entry.path, [...(byPath.get(entry.path) ?? []), entry]);
      for (const [path, all] of byPath) {
        let done: "installed" | NotInstalled;
        try { done = await installOne(root, path, all, options); } catch { done = "unreadable"; }
        if (done === "installed") installed.push(path);
        else skipped.push({ path, why: done });
        // Gone in, or merged with what this computer no longer has: the next pass merges again. Otherwise it waits.
        // The staging is written only under the lock: an entry read is still there.
        if (done === "installed" || done === "changed") for (const entry of all) await rm(entry.file);
      }
    }
    // A batch given by its id may never have been published.
    if (batch) await rm(batch, { recursive: true, force: true });
    await clearLeft(agentDir, options.now ?? Date.now());
    return { installed, skipped };
  });
}

/** Takes away batches and unpublished folders given up on. */
async function clearLeft(agentDir: string, now: number): Promise<void> {
  const left = [
    ...(await names(batches(agentDir))).map((name) => join(batches(agentDir), name)),
    ...(await names(staging(agentDir))).filter((name) => name.startsWith(UNPUBLISHED)).map((name) => join(staging(agentDir), name)),
  ];
  // A folder being published meanwhile is gone from where it was listed.
  for (const folder of left) {
    if (await stat(folder).then((stats) => now - stats.mtimeMs >= LEFT_MS, () => false)) await rm(folder, { recursive: true, force: true });
  }
}
