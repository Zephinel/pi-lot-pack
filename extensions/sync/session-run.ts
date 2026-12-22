/**
 * Pi's sessions with one location: a pass of its own, after the items' (`run.ts`), with a state of its own, that never
 * touches the items' base, list or pending items. Only on a location this computer agreed to sync sessions with, and
 * only on a Git repository or a network share (`sessionsOffered`).
 *
 * - A target holds each session at `_sync/sessions/<folder>/<file>`, as Pi has it in its sessions folder here, in the
 *   canonical order (`sessions.ts`). A session only here is put there; one with lines the target lacks is merged and
 *   put there. Lines this computer lacks are added to Pi's own file here, also while Pi has it open (`place.ts`).
 * - This computer's sessions are read only where they really are: a folder or a file that is a link is said and left
 *   alone, and so is a session of a folder that could not be read: it is neither put on the target nor fetched. Pi's
 *   sessions folder itself can be a link.
 * - A deletion does not travel. A session that was read here and is gone from a folder read this time was deleted
 *   here: it is never fetched again, and the target keeps it.
 * - Refused because another computer wrote meanwhile, the pass reads again, once; refused again, it waits for the next.
 */
import { lstat, mkdir, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";

import { chosen, type SessionChoice, type TargetConfig } from "./config.ts";
import { SyncError, writeAll, type Backend, type SyncErrorCode, type Write } from "./driver.ts";
import { sha256 } from "./local.ts";
import { mountOf, networkMounts, type Mount } from "./mounts.ts";
import { ownFolder, sessionsFolder, SESSIONS_KEY } from "./paths.ts";
import { replace } from "./state.ts";
import { arrivedFrom, cameLast, endsAsAdded, keepArrived, placeSession, type Added, type Arrived } from "./place.ts";
import { canonicalText, describeSession, endsRight, keyOf, mergeSessions, readAt, sessionKey, timeOfFile, type Described, type Session, type Unread } from "./sessions.ts";

export interface SessionOptions {
  readonly agentDir: string;
  readonly targetId: string;
  readonly backend: Backend;
  /** What a change on the target is called, such as a commit's message. */
  readonly message: string;
  /** Which sessions sync with the location: one not chosen is neither put there nor fetched. */
  readonly choice: SessionChoice;
  /** Only the sessions of these folders (Pi's names, `folderOf`); of every folder when left out. */
  readonly folders?: readonly string[];
  readonly signal?: AbortSignal;
  /** Called after both sides are read and before anything is written: where a test makes another computer write. */
  readonly beforeWrite?: () => unknown;
  /** Called with a session's file just before it is written here: where a test makes Pi write. */
  readonly beforePlace?: (file: string) => unknown;
}

/** A session that came here, or got lines here: whether it now goes on where this computer had not been, and whether one side had gone on last in another branch. */
export interface Brought {
  /** `<folder>/<file>`. */
  readonly path: string;
  readonly ahead: boolean;
  readonly split: boolean;
}

export interface SessionProblem {
  readonly side: "local" | "remote";
  /** `<folder>/<file>`, or `<folder>` for a folder. */
  readonly path: string;
  readonly why: Unread | "link" | "unreadable" | "unwritable";
}

export interface SessionResult {
  /** The sessions put on the target. */
  readonly pushed: readonly string[];
  /** The sessions that came here, or got lines here. */
  readonly brought: readonly Brought[];
  /** Sessions whose two copies have a line of one id that differs: neither is changed. */
  readonly conflicts: readonly string[];
  readonly problems: readonly SessionProblem[];
  readonly error?: SyncErrorCode;
}

/**
 * Whether a location can hold Pi's sessions, connected or not: a Git repository, or a folder on a network share, as it
 * was added (`share`). A folder on this computer, on a drive or in a folder another program syncs cannot: a file another
 * program changes on its own can lose lines.
 */
export const holdsSessions = (target: Pick<TargetConfig, "type" | "options">): boolean =>
  target.type === "git" || (target.type === "fs" && target.options.share === true && typeof target.options.folder === "string" && typeof target.options.mount === "string");

/**
 * Whether sessions can sync with a location now: one that can hold them, and for a network folder, its share is
 * connected, as the mount table read until `signal` stops it says.
 */
export async function sessionsOffered(target: Pick<TargetConfig, "type" | "options">, mounts: (signal?: AbortSignal) => Promise<readonly Mount[]> = networkMounts, signal?: AbortSignal): Promise<boolean> {
  if (!holdsSessions(target)) return false;
  if (target.type === "git") return true;
  return mountOf(String(target.options.folder), await mounts(signal))?.point === target.options.mount;
}

// What this computer remembers of sessions, in a file of its own.

interface SessionState {
  /** This computer's sessions as last read, by `<folder>/<file>`: their size, time and inode, and their hash. */
  readonly local: Record<string, { readonly stamp: string; readonly hash: string }>;
  /** Sessions deleted on this computer, never fetched again. */
  readonly deleted: readonly string[];
  /** What was last added to a session, or was about to be, until a pass has looked at the session since. */
  readonly added: Readonly<Record<string, Added>>;
  /**
   * By location: for each session, the target's revision and the hash of this computer's file when the two had the
   * same lines.
   */
  readonly targets: Record<string, Record<string, Agreed>>;
}

interface Agreed { readonly rev: string; readonly here: string }

const VERSION = 2;
const stateFile = (agentDir: string) => join(ownFolder(agentDir), "sessions.json");
/**
 * The state; none when it is not this version's. It is this extension's own file, so an entry is not checked: one that
 * is not what was written matches nothing here, and the session is read again.
 */
async function loadSessionState(agentDir: string): Promise<SessionState> {
  try {
    const data = (JSON.parse(await readFile(stateFile(agentDir), "utf8")) ?? {}) as Partial<SessionState> & { v?: unknown };
    if (data.v === VERSION) return { local: data.local ?? {}, deleted: data.deleted ?? [], added: data.added ?? {}, targets: data.targets ?? {} };
  } catch { /* none */ }
  return { local: {}, deleted: [], added: {}, targets: {} };
}

async function saveSessionState(agentDir: string, state: SessionState): Promise<void> {
  await mkdir(ownFolder(agentDir), { recursive: true });
  await replace(stateFile(agentDir), `${JSON.stringify({ v: VERSION, ...state }, null, 2)}\n`);
}

/** Forgets what this computer remembers of the location `id`: its next pass reads both sides of every session. */
export async function forgetSessionTarget(agentDir: string, id: string): Promise<void> {
  const state = await loadSessionState(agentDir);
  const { [id]: _forgotten, ...targets } = state.targets;
  await saveSessionState(agentDir, { ...state, targets });
}

// This computer's sessions.

interface LocalSession { readonly file: string; readonly stamp: string }

interface LocalSessions {
  readonly files: Map<string, LocalSession>;
  /**
   * Whether this computer could see the session at `<folder>/<file>`: its folder was read, and it is not a link. One it
   * could see that is not in `files` is not here.
   */
  readonly seen: (path: string) => boolean;
  readonly problems: SessionProblem[];
}

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";
const stampOf = (stats: { size: bigint; mtimeNs: bigint; ino: bigint }): string => `${stats.size}:${stats.mtimeNs}:${stats.ino}`;

/** The sessions in Pi's sessions folder here, of `folders` or of every folder. Nothing is read but what a folder lists. */
async function localSessions(agentDir: string, folders: readonly string[] | undefined): Promise<LocalSessions> {
  const files = new Map<string, LocalSession>();
  const problems: SessionProblem[] = [];
  /** The folders, and the files, that could not be read. */
  const unread = new Set<string>();
  const root = sessionsFolder(agentDir);
  const unreachable = { files, problems: [{ side: "local" as const, path: "", why: "unreadable" as const }], seen: () => false };
  let real: string;
  try { real = await realpath(root); } catch {
    // No sessions folder: no session here, and those read before were deleted. One that cannot be reached (a link to
    // nothing) is not read.
    return (await lstat(root).then(() => false, missing)) ? { files, problems, seen: () => true } : unreachable;
  }
  let names = folders;
  if (!names) {
    try { names = await readdir(real); } catch { return unreachable; }
  }
  for (const folder of names) {
    const at = join(real, folder);
    try {
      const kind = await lstat(at);
      if (kind.isSymbolicLink()) { problems.push({ side: "local", path: folder, why: "link" }); unread.add(folder); continue; }
      if (!kind.isDirectory()) continue;
    } catch (error) {
      if (!missing(error)) { problems.push({ side: "local", path: folder, why: "unreadable" }); unread.add(folder); }
      continue;
    }
    let inside;
    try { inside = await readdir(at, { withFileTypes: true }); } catch { problems.push({ side: "local", path: folder, why: "unreadable" }); unread.add(folder); continue; }
    for (const entry of inside) {
      // Only Pi's own sessions of this folder: not what another extension keeps below it, nor a file being written.
      if (!sessionKey(keyOf(folder, entry.name))) continue;
      const path = `${folder}/${entry.name}`;
      if (entry.isSymbolicLink()) { problems.push({ side: "local", path, why: "link" }); unread.add(path); continue; }
      if (!entry.isFile()) continue;
      files.set(path, { file: join(at, entry.name), stamp: stampOf(await stat(join(at, entry.name), { bigint: true })) });
    }
  }
  const asked = folders && new Set(folders);
  const folderOf = (path: string) => path.slice(0, path.indexOf("/"));
  return { files, problems, seen: (path) => (!asked || asked.has(folderOf(path))) && !unread.has(folderOf(path)) && !unread.has(path) };
}

/** The sessions deleted on this computer, by `<folder>/<file>`: they are never fetched again. */
export async function deletedHere(agentDir: string): Promise<ReadonlySet<string>> {
  return new Set((await loadSessionState(agentDir)).deleted);
}

/** The sessions of the project `folder` on the location, by `<folder>/<file>`, with the key each has there. */
export async function sessionsThere(backend: Backend, folder: string, signal?: AbortSignal): Promise<Map<string, string>> {
  const there = new Map<string, string>();
  for (const listed of await backend.list(`${SESSIONS_KEY}/${folder}`, signal)) {
    const name = sessionKey(listed.key);
    if (name && name.folder === folder) there.set(`${name.folder}/${name.file}`, listed.key);
  }
  return there;
}

// The list of sessions, for the page that chooses which sync.

/** A session the list shows: where it is, and what it shows of it. */
export interface ListedSession extends Described {
  /** `<folder>/<file>`. */
  readonly path: string;
  /** On this computer, and on the location. */
  readonly here: boolean;
  readonly there: boolean;
}

/** A project the list shows: Pi's folder name, the folder Pi worked in when a session says it, and its sessions, latest first. */
export interface ListedProject {
  readonly folder: string;
  readonly cwd?: string;
  readonly sessions: readonly ListedSession[];
}

/**
 * The sessions on this computer and on the location, by project, the latest first. Each is read for what it shows:
 * this computer's from its file, a session only on the location from there. When the location cannot be read, this
 * computer's are listed, with why.
 */
export async function listSessions(agentDir: string, backend: Backend, signal?: AbortSignal): Promise<{ readonly projects: readonly ListedProject[]; readonly error?: SyncErrorCode }> {
  const here = await localSessions(agentDir, undefined);
  const there = new Map<string, string>();
  let error: SyncErrorCode | undefined;
  try {
    for (const listed of await backend.list(SESSIONS_KEY, signal)) {
      const name = sessionKey(listed.key);
      if (name) there.set(`${name.folder}/${name.file}`, listed.key);
    }
  } catch (failure) {
    if (signal?.aborted) throw failure;
    error = failure instanceof SyncError ? failure.code : "BACKEND";
  }
  const sessions: ListedSession[] = [];
  for (const path of new Set([...here.files.keys(), ...there.keys()])) {
    const mine = here.files.get(path);
    let text: string | undefined;
    if (mine) text = await readFile(mine.file, "utf8").catch(() => undefined);
    else {
      const got = await backend.get(there.get(path)!, signal).catch((failure: unknown) => { if (signal?.aborted) throw failure; return null; });
      if (got) text = decoder.decode(got.bytes);
    }
    const described = text === undefined ? {} : describeSession(text);
    const time = described.time ?? timeOfFile(path.slice(path.indexOf("/") + 1));
    sessions.push({ ...described, ...(time !== undefined ? { time } : {}), path, here: mine !== undefined, there: there.has(path) });
  }
  const latest = (one: { time?: number }) => one.time ?? 0;
  const byFolder = new Map<string, ListedSession[]>();
  for (const one of sessions.sort((a, b) => latest(b) - latest(a))) {
    const folder = one.path.slice(0, one.path.indexOf("/"));
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), one]);
  }
  const projects = [...byFolder].map(([folder, listed]): ListedProject => {
    const cwd = listed.find((one) => one.cwd !== undefined)?.cwd;
    return { folder, ...(cwd !== undefined ? { cwd } : {}), sessions: listed };
  });
  return { projects, ...(error ? { error } : {}) };
}

/** This computer's sessions of one project, the latest first, with what a list shows of each. */
export async function projectSessions(agentDir: string, folder: string): Promise<readonly (Described & { readonly path: string })[]> {
  const { files } = await localSessions(agentDir, [folder]);
  const sessions = await Promise.all([...files].map(async ([path, { file }]) => ({ path, ...await readFile(file, "utf8").then(describeSession, () => ({})) as Described })));
  return sessions.sort((a, b) => (b.time ?? 0) - (a.time ?? 0));
}

// The pass.

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Syncs the sessions with one location. */
export async function syncSessions(options: SessionOptions): Promise<SessionResult> {
  const first = await attempt(options);
  return first === "again" ? (await attempt(options, true)) as SessionResult : first;
}

async function attempt(options: SessionOptions, last = false): Promise<SessionResult | "again"> {
  const { agentDir, targetId, backend, signal } = options;
  const state = await loadSessionState(agentDir);
  const here = await localSessions(agentDir, options.folders);
  const problems = [...here.problems];

  // The target's sessions, by `<folder>/<file>`. Another name there is not a session's, and is left alone.
  const there = new Map<string, { raw: string; rev: string }>();
  const prefixes = options.folders ? options.folders.map((folder) => `${SESSIONS_KEY}/${folder}`) : [SESSIONS_KEY];
  for (const prefix of prefixes) {
    for (const listed of await backend.list(prefix, signal)) {
      const name = sessionKey(listed.key);
      if (name) there.set(`${name.folder}/${name.file}`, { raw: listed.key, rev: listed.rev });
    }
  }

  // Deleted here: read before, in a folder read now, and not there.
  const deleted = new Set(state.deleted);
  const local = { ...state.local };
  for (const path of Object.keys(local)) {
    if (!here.files.has(path) && here.seen(path)) { deleted.add(path); delete local[path]; }
  }

  const added = { ...state.added };
  const agreed = { ...(state.targets[targetId] ?? {}) };
  const writes: Write[] = [];
  /** The writes by key: the session, and the hash of this computer's file, where the two then have the same lines. */
  const afterWrite = new Map<string, { path: string; here?: string }>();
  /** What the target has more of. */
  const toPlace = new Map<string, { session: Session; rev: string; wasHere: boolean; half?: boolean }>();
  const conflicts: string[] = [];
  for (const path of new Set([...here.files.keys(), ...there.keys()])) {
    // Not chosen: left as it is on both sides. It was read, so it is not taken as deleted here.
    if (!chosen(options.choice, path)) continue;
    const mine = here.files.get(path);
    // Deleted here; or one this computer could not see, which it may have.
    if (deleted.has(path) || (!mine && !here.seen(path))) continue;
    const theirs = there.get(path);
    const was = agreed[path];
    const seen = local[path];
    // Neither side changed since the two had the same lines.
    if (!added[path] && was && was.rev === theirs?.rev && mine && seen?.stamp === mine.stamp && seen.hash === was.here) continue;
    const key = `${SESSIONS_KEY}/${path}`;

    let ours: { session: Session; hash: string; length: number } | undefined;
    /** Whether a write of a pass before can have stopped in its last line. */
    let half = false;
    if (mine) {
      let bytes: Uint8Array;
      try { bytes = await readFile(mine.file); } catch { problems.push({ side: "local", path, why: "unreadable" }); continue; }
      const hash = sha256(bytes);
      // Read whatever it holds: a file whose last line Pi is writing is read again next time.
      local[path] = { stamp: mine.stamp, hash };
      const got = readAt(key, decoder.decode(bytes));
      half = !got.ok && got.why === "unfinished" && theirs !== undefined && added[path] !== undefined;
      if (got.ok) ours = { session: got.session, hash, length: bytes.length };
      else if (!half) { problems.push({ side: "local", path, why: got.why }); continue; }
    }
    let remote: { session: Session; rev: string } | undefined;
    if (theirs) {
      const got = await backend.get(theirs.raw, signal).catch((error: unknown) => {
        if (error instanceof SyncError && error.code === "BACKEND") return null;
        throw error;
      });
      if (!got) { problems.push({ side: "remote", path, why: "unreadable" }); continue; }
      const read = readAt(key, decoder.decode(got.bytes));
      if (!read.ok) { problems.push({ side: "remote", path, why: read.why }); continue; }
      remote = { session: read.session, rev: got.rev };
    }

    // Each path is on one side at least, and a side that could not be read was passed over.
    if (!remote) {
      writes.push({ key, bytes: encoder.encode(canonicalText(ours!.session)), expected: null });
      afterWrite.set(key, { path, here: ours!.hash });
    } else if (!ours) {
      toPlace.set(path, { ...remote, wasHere: half, half });
    } else {
      const merged = mergeSessions(ours.session, remote.session);
      const note = added[path];
      const right = !note || !endsAsAdded(note, ours.session, ours.length) || endsRight(ours.session);
      if (right) delete added[path];
      else if (merged.do !== "conflict") toPlace.set(path, { ...remote, wasHere: true });
      if (merged.do === "same") { if (right) agreed[path] = { rev: remote.rev, here: ours.hash }; }
      else if (merged.do === "conflict") conflicts.push(path);
      else {
        if (merged.newThere) {
          writes.push({ key, bytes: encoder.encode(merged.text), expected: remote.rev });
          afterWrite.set(key, { path, ...(merged.newHere || !right ? {} : { here: ours.hash }) });
        }
        if (merged.newHere) toPlace.set(path, { ...remote, wasHere: true });
      }
    }
  }

  await options.beforeWrite?.();
  const written = await writeAll(backend, writes, options.message, signal);
  if (written.error?.code === "PRECONDITION_FAILED" && !last) return "again";
  const brought: Brought[] = [];
  for (const [path, { session, rev, wasHere, half }] of toPlace) {
    let told: Arrived | undefined;
    const tell = async (came: { end: string; split: boolean }) => {
      const one = arrivedFrom(path, session, came);
      if (await keepArrived(agentDir, one).catch(() => false)) told = one;
    };
    // Saved before anything is added: a pass cut short then leaves it.
    const note = async (lines: Added) => {
      added[path] = lines;
      await saveSessionState(agentDir, { ...state, added });
    };
    const placed = await placeSession(agentDir, path, session, { wasHere, half: half === true, tell, note, beforeWrite: options.beforePlace });
    if (placed.done === "unwritable") problems.push({ side: "local", path, why: "unwritable" });
    else if (placed.done === "later" && half) problems.push({ side: "local", path, why: "unfinished" });
    if (placed.done !== "created" && placed.done !== "added") continue;
    if (told) await cameLast(agentDir, told).catch(() => undefined);
    const { ahead, split } = placed.done === "added" ? placed : { ahead: true, split: false };
    brought.push({ path, ahead, split });
    // What Pi wrote meanwhile can be in the file too: the next pass compares the two again.
    if (placed.done === "added") continue;
    // Made as the target has it, unless Pi has written to it already. Read here, so one gone later was deleted here.
    const hash = sha256(encoder.encode(placed.text));
    const stats = await stat(placed.file, { bigint: true }).catch(() => undefined);
    if (stats && Number(stats.size) === Buffer.byteLength(placed.text)) {
      local[path] = { stamp: stampOf(stats), hash };
      agreed[path] = { rev, here: hash };
    }
  }
  // A revision is given for each file written, and only for those.
  for (const [key, { path, here: hash }] of afterWrite) {
    const rev = written.revs.get(key);
    if (rev !== undefined && hash !== undefined) agreed[path] = { rev, here: hash };
  }
  for (const path of deleted) { delete agreed[path]; delete added[path]; }
  await saveSessionState(agentDir, { local, deleted: [...deleted], added, targets: { ...state.targets, [targetId]: agreed } });
  return {
    pushed: [...afterWrite].filter(([key]) => written.revs.has(key)).map(([, { path }]) => path),
    brought, conflicts, problems, ...(written.error ? { error: written.error.code } : {}),
  };
}
