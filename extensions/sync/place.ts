/**
 * Puts what a location has more of into Pi's own session files, while Pi may be writing them. A file that is here only
 * gets the lines it lacks, added at its end in one write, and is never written over or replaced: Pi adds its lines at
 * the end in the same way, from what it holds in memory, so neither loses a line of the other. A window that has the
 * session open sees the new lines when it opens the session again. A session that is not here is made whole, and never
 * over a file that came meanwhile. Only a sync writes here, and one sync runs at a time.
 *
 * Pi takes no lock on a session, so it can write between what is read here and what is added: then the last line can be
 * of the wrong branch. What is added is noted before (`Added`), and the next pass (`session-run.ts`) tells from
 * the note and the file whether that happened, also where this one was cut short.
 *
 * It also keeps which session of each project to tell the user of, as another computer went on with it (`arrivedIn`):
 * until that session is opened here.
 */
import { link, lstat, mkdir, open, readdir, readFile, realpath, rm, stat, statfs, utimes, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, join } from "node:path";

import { sha256 } from "./local.ts";
import { ownFolder, sessionsFolder, unfinishedIn } from "./paths.ts";
import { canonicalText, describeSession, keyOf, missingLines, readAt, sessionKey, type Session } from "./sessions.ts";
import { replace } from "./state.ts";

export type Placed =
  /** The file was made, with `text`. */
  | { readonly done: "created"; readonly file: string; readonly text: string }
  /** Lines were added. `ahead`: the session now goes on where this computer had not been. `split`: one side had gone on last in another branch. */
  | { readonly done: "added"; readonly ahead: boolean; readonly split: boolean }
  /** Nothing was written: the file changed meanwhile (the next pass compares again), or it cannot be written. */
  | { readonly done: "later" | "unwritable" };

const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** Pi's `pi -c` takes the newest file by its time: the latest time in it, as on the computer that wrote it. */
const setTime = (file: string, latest: number) => utimes(file, latest / 1000, latest / 1000);

/**
 * Adds `bytes` at the end of `file` in one write: Node's `appendFile` writes a long text in parts, and a line Pi writes
 * between two of them would be lost in the middle of another. The file is there, or it fails: one deleted is not made
 * again. What is in the file is never taken away, as a line of Pi's can follow it.
 */
async function append(file: string, bytes: Uint8Array): Promise<void> {
  const handle = await open(file, constants.O_WRONLY | constants.O_APPEND);
  try {
    // A write that stops part way, as on a full disk, leaves half a line, which the next pass ends (`half`). Seldom so:
    // not where there is no room now.
    const { bavail, bsize } = await statfs(file);
    if (bavail * bsize < bytes.length * 2) throw new Error("The disk is full");
    if ((await handle.write(bytes)).bytesWritten !== bytes.length) throw new Error("The lines were not written whole");
  } finally { await handle.close(); }
}

/**
 * Lines added, or about to be, to the end of a session: how long the file is then where Pi does not write meanwhile,
 * and the last entry added. From these and the file, it can be told at any time later what happened (`endsAsAdded`).
 */
export interface Added { readonly length: number; readonly last: string }

/**
 * Whether Pi goes on in the session where a sync left it by chance: Pi wrote between what the sync read and what it
 * added, and nothing followed. Otherwise the last line is where the user is, who may have gone back in the session.
 */
export const endsAsAdded = ({ length, last }: Added, session: Session, now: number): boolean => now !== length && session.entries.at(-1)?.id === last;

export interface PlaceOptions {
  /** The pass read it here, so one not here now was deleted since. */
  readonly wasHere: boolean;
  /** Its last line can be half of one that was being added: it is ended, where it is that. */
  readonly half?: boolean;
  /** Called before anything is written, where the session will go on at an entry that is not here, `end`. */
  readonly tell?: (came: { readonly end: string; readonly split: boolean }) => Promise<unknown>;
  /** Called before lines are added to a session that is here; where it fails, they are not. */
  readonly note?: (added: Added) => Promise<unknown>;
  /** Called just before the write: where a test makes Pi write. */
  readonly beforeWrite?: ((file: string) => unknown) | undefined;
}

/** Puts the lines of `there` that the session at `<folder>/<file>` lacks here. */
export async function placeSession(agentDir: string, path: string, there: Session, options: PlaceOptions): Promise<Placed> {
  try {
    await mkdir(sessionsFolder(agentDir), { recursive: true });
    const [folder, name] = path.split("/") as [string, string];
    const dir = join(await realpath(sessionsFolder(agentDir)), folder);
    await mkdir(dir, { recursive: true });
    const file = join(dir, name);
    // A link that came since the pass looked: not followed.
    if ((await lstat(dir)).isSymbolicLink()) return { done: "later" };
    const now = await lstat(file).catch((error: unknown) => { if (code(error) === "ENOENT") return undefined; throw error; });
    if (!now && options.wasHere) return { done: "later" };
    if (!now) {
      const all = missingLines({ ...there, entries: [] }, there);
      if (all?.ahead !== undefined) await options.tell?.({ end: all.ahead, split: false });
      return await create(dir, file, there, options.beforeWrite);
    }
    if (!now.isFile()) return { done: "later" };
    const bytes = await readFile(file);
    const whole = options.half ? bytes.lastIndexOf("\n") + 1 : bytes.length;
    const read = readAt(keyOf(folder, name), bytes.toString("utf8", 0, whole));
    const add = read.ok ? missingLines(read.session, there) : undefined;
    if (!read.ok || !add?.lines.length) return { done: "later" };
    const lines = Buffer.from(`${add.lines.join("\n")}\n`);
    // Half a line is ended only where it is the beginning of just these lines: not one Pi wrote, nor one Pi wrote after.
    const begun = bytes.length - whole;
    if (!lines.subarray(0, begun).equals(bytes.subarray(whole))) return { done: "later" };
    if (add.ahead !== undefined) await options.tell?.({ end: add.ahead, split: add.split });
    await options.note?.({ length: whole + lines.length, last: (JSON.parse(add.lines.at(-1)!) as { id: string }).id });
    await options.beforeWrite?.(file);
    await append(file, lines.subarray(begun));
    await setTime(file, Math.max(read.session.latest, there.latest));
    return { done: "added", ahead: add.ahead !== undefined, split: add.split };
  } catch (error) {
    // Deleted meanwhile.
    return { done: options.wasHere && code(error) === "ENOENT" ? "later" : "unwritable" };
  }
}

async function create(dir: string, file: string, there: Session, beforeWrite?: (file: string) => unknown): Promise<Placed> {
  const unfinished = unfinishedIn(dir);
  const text = canonicalText(there);
  try {
    await writeFile(unfinished, text);
    await setTime(unfinished, there.latest);
    await beforeWrite?.(file);
    // Not over a file that came meanwhile: Pi makes a new session's file the same way.
    await link(unfinished, file);
    return { done: "created", file, text };
  } catch (error) {
    if (code(error) === "EEXIST") return { done: "later" };
    throw error;
  } finally {
    await rm(unfinished, { force: true });
  }
}

// The session of each project to tell the user of.

/** A session in which another computer went on. */
export interface Arrived {
  /** `<folder>/<file>`. */
  readonly path: string;
  /** The entry it went on at: a Pi that has the session open with this entry in it shows what came. */
  readonly end: string;
  /** The latest time in it, in milliseconds. */
  readonly time: number;
  readonly title?: string;
  /** Whether it has another branch where one side had gone on last. */
  readonly split: boolean;
}

/*
 * A file for each session told of, in a folder for each project. A sync makes them, and any Pi that opens a session
 * takes its file away, also while a sync runs: each only makes or removes whole files, named by what they say, so
 * neither writes over what the other did.
 */
const folderIn = (path: string) => path.slice(0, path.indexOf("/"));
const arrivedFolder = (agentDir: string, folder: string) => join(ownFolder(agentDir), "arrived", sha256(folder));
const arrivedFile = (agentDir: string, { path, end }: Pick<Arrived, "path" | "end">) => join(arrivedFolder(agentDir, folderIn(path)), `${sha256(`${path} ${end}`)}.json`);

/** One that cannot be read is not told of. */
async function arrivedOf(agentDir: string, folder: string): Promise<Arrived[]> {
  const dir = arrivedFolder(agentDir, folder);
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith(".json"));
  const all = await Promise.all(names.map((name) => readFile(join(dir, name), "utf8").then((text) => JSON.parse(text) as Arrived).catch(() => undefined)));
  return all.filter((one) => one !== undefined);
}

export const arrivedFrom = (path: string, session: Session, { end, split }: { readonly end: string; readonly split: boolean }): Arrived => {
  const { title } = describeSession(canonicalText(session));
  return { path, end, time: session.latest, split, ...(title ? { title } : {}) };
};

/**
 * Keeps the session that comes as the one of its project to tell of, where no other session of the project here is
 * newer, and says whether it did. That is decided here, once: it is told of until it is opened, or a later one came.
 * Kept before its lines are written, so that one opened with them is never told of after; until they are there, it is
 * not told of (`arrivedIn`).
 */
export async function keepArrived(agentDir: string, one: Arrived): Promise<boolean> {
  const folder = folderIn(one.path);
  if (!await newest(join(sessionsFolder(agentDir), folder), folder, one)) return false;
  await mkdir(arrivedFolder(agentDir, folder), { recursive: true });
  await replace(arrivedFile(agentDir, one), `${JSON.stringify(one, null, 2)}\n`);
  return true;
}

/** `one` came: the others of its project are told of no more. */
export async function cameLast(agentDir: string, one: Arrived): Promise<void> {
  for (const other of await arrivedOf(agentDir, folderIn(one.path))) if (other.path !== one.path || other.end !== one.end) await dropArrived(agentDir, other);
}

const dropArrived = (agentDir: string, one: Pick<Arrived, "path" | "end">): Promise<void> => rm(arrivedFile(agentDir, one), { force: true });

/** Whether no other session in `dir` is newer. */
async function newest(dir: string, folder: string, { path, time }: Arrived): Promise<boolean> {
  for (const name of await readdir(dir)) {
    if (name === basename(path) || !sessionKey(keyOf(folder, name))) continue;
    if (await stat(join(dir, name)).then((stats) => stats.mtimeMs > time, () => false)) return false;
  }
  return true;
}

/** The session is open here, with the entries `has` says: what came of it is told of no more where it is among them. */
export async function opened(agentDir: string, path: string, has: (entry: string) => boolean): Promise<void> {
  for (const one of await arrivedOf(agentDir, folderIn(path))) if (one.path === path && has(one.end)) await dropArrived(agentDir, one);
}

/** The session of a project to tell of: another computer went on with it, it has what came, and it was not opened here since. */
export async function arrivedIn(agentDir: string, folder: string): Promise<Arrived | undefined> {
  for (const one of (await arrivedOf(agentDir, folder)).sort((a, b) => b.time - a.time)) {
    const text = await readFile(join(sessionsFolder(agentDir), ...one.path.split("/")), "utf8").catch(() => "");
    if (text.includes(`"id":${JSON.stringify(one.end)}`)) return one;
  }
  return undefined;
}
