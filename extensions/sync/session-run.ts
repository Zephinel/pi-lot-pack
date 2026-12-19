/**
 * Pi's sessions with one location: a pass of its own, after the items' (`run.ts`), with a state of its own, that never
 * touches the items' base, list or pending items. Only on a location this computer agreed to sync sessions with, and
 * only on a Git repository or a network share (`sessionsOffered`).
 *
 * - A target holds each session at `_sync/sessions/<folder>/<file>`, as Pi has it in its sessions folder here, in the
 *   canonical order (`sessions.ts`). A session only here is put there; one with lines the target lacks is merged and
 *   put there. Nothing here is written: a session the target has lines of that this computer lacks comes back as
 *   `fetched`, the merged file and what this computer's file was when it was merged, for the step that puts sessions
 *   into Pi's folder before Pi starts (`staging.ts`). A pass inside Pi stages it itself (`stage`), and does not read
 *   it again while neither side changes.
 * - This computer's sessions are read only where they really are: a folder or a file that is a link is said and left
 *   alone, and so is a session of a folder that could not be read: it is neither put on the target nor fetched. Pi's
 *   sessions folder itself can be a link.
 * - A deletion does not travel. A session that was read here and is gone from a folder read this time was deleted
 *   here: it is never fetched again, and the target keeps it.
 * - Refused because another computer wrote meanwhile, the pass reads again, once; refused again, it waits for the next.
 */
import { lstat, mkdir, open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";

import { chosen, type SessionChoice, type TargetConfig } from "./config.ts";
import { SyncError, writeAll, type Backend, type SyncErrorCode, type Write } from "./driver.ts";
import { sha256 } from "./local.ts";
import { mountOf, networkMounts, type Mount } from "./mounts.ts";
import { ownFolder, sessionsFolder, SESSIONS_KEY } from "./paths.ts";
import { replace } from "./state.ts";
import { canonicalText, describeSession, keyOf, mergeSessions, readAt, sessionKey, timeOfFile, type Described, type Session, type Unread } from "./sessions.ts";
import { stageForPi } from "./staging.ts";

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
  /**
   * A pass inside Pi: what is fetched goes into Pi's staging, and a session staged so is not read again until the
   * target or this computer's file changes. Without it, as for the fetch before Pi starts, what is fetched is only
   * given back, and read again at the next pass.
   */
  readonly stage?: boolean;
  /** Called after both sides are read and before anything is written: where a test makes another computer write. */
  readonly beforeWrite?: () => unknown;
}

/** A session the target has lines of that this computer lacks: the file it is to become here. */
export interface Fetched {
  /** `<folder>/<file>`, as in Pi's sessions folder. */
  readonly path: string;
  readonly text: string;
  /** The latest time in it, in milliseconds: what the file's modification time is set to. */
  readonly latest: number;
  /** The hash of this computer's file that it was merged with; `null`: there was none. */
  readonly against: string | null;
}

export interface SessionProblem {
  readonly side: "local" | "remote";
  /** `<folder>/<file>`, or `<folder>` for a folder. */
  readonly path: string;
  readonly why: Unread | "link" | "unreadable";
}

export interface SessionResult {
  /** The sessions put on the target. */
  readonly pushed: readonly string[];
  readonly fetched: readonly Fetched[];
  /** Sessions whose two copies have a line of one id that differs: neither is changed. */
  readonly conflicts: readonly string[];
  readonly problems: readonly SessionProblem[];
  readonly error?: SyncErrorCode;
}

/**
 * Whether sessions can sync with a location: a Git repository, or a folder on a network share that is connected now.
 * A folder on this computer, on a drive or in a folder another program syncs is not offered: a file another program
 * changes on its own can lose lines.
 */
export async function sessionsOffered(target: Pick<TargetConfig, "type" | "options">, mounts: () => Promise<readonly Mount[]> = networkMounts): Promise<boolean> {
  if (target.type === "git") return true;
  const { folder, mount } = target.options;
  if (target.type !== "fs" || typeof folder !== "string" || typeof mount !== "string") return false;
  return mountOf(folder, await mounts())?.point === mount;
}

// What this computer remembers of sessions, in a file of its own.

interface SessionState {
  /** This computer's sessions as last read, by `<folder>/<file>`: their size, time and inode, and their hash. */
  readonly local: Record<string, { readonly stamp: string; readonly hash: string }>;
  /** Sessions deleted on this computer, never fetched again. */
  readonly deleted: readonly string[];
  /**
   * By location: for each session, the target's revision and the hash of this computer's file (`null`: none) when
   * nothing was left to do: the two had the same lines, or (`staged`) what this computer lacked waits in Pi's staging.
   */
  readonly targets: Record<string, Record<string, Agreed>>;
}

interface Agreed { readonly rev: string; readonly here: string | null; readonly staged?: true }

const VERSION = 1;
const stateFile = (agentDir: string) => join(ownFolder(agentDir), "sessions.json");
/**
 * The state; none when it is not this version's. It is this extension's own file, so an entry is not checked: one that
 * is not what was written matches nothing here, and the session is read again.
 */
async function loadSessionState(agentDir: string): Promise<SessionState> {
  try {
    const data = (JSON.parse(await readFile(stateFile(agentDir), "utf8")) ?? {}) as Partial<SessionState> & { v?: unknown };
    if (data.v === VERSION) return { local: data.local ?? {}, deleted: data.deleted ?? [], targets: data.targets ?? {} };
  } catch { /* none */ }
  return { local: {}, deleted: [], targets: {} };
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

/** What a pass would push of this computer's sessions, for the page that asks: how many, their size, and the largest. */
export interface SessionsHere {
  readonly count: number;
  readonly bytes: number;
  /** The largest, with the folder Pi worked in, as its first line says; none when it cannot be read. */
  readonly largest?: { readonly bytes: number; readonly cwd: string | undefined };
}

export async function sessionsHere(agentDir: string): Promise<SessionsHere> {
  const { files } = await localSessions(agentDir, undefined);
  let bytes = 0;
  let largest: { file: string; bytes: number } | undefined;
  for (const { file, stamp } of files.values()) {
    const size = Number(stamp.split(":")[0]);
    bytes += size;
    if (!largest || size > largest.bytes) largest = { file, bytes: size };
  }
  if (!largest) return { count: 0, bytes };
  let cwd: string | undefined;
  try {
    const handle = await open(largest.file);
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(8192), 0, 8192, 0);
      const header = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8").split("\n")[0]!) as { cwd?: unknown };
      if (typeof header.cwd === "string" && header.cwd.trim()) cwd = header.cwd.trim();
    } finally { await handle.close(); }
  } catch { /* said without it */ }
  return { count: files.size, bytes, largest: { bytes: largest.bytes, cwd } };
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

  const agreed = { ...(state.targets[targetId] ?? {}) };
  const writes: Write[] = [];
  /**
   * The writes by key: the session, and the hash of this computer's file where nothing is then left to do; `staged`:
   * only once what this computer lacks is staged.
   */
  const afterWrite = new Map<string, { path: string; here: string; staged: boolean }>();
  /** What is left to do once staged, for sessions not written. */
  const onceStaged = new Map<string, Agreed>();
  const fetched: Fetched[] = [];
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
    // Neither side changed since nothing was left to do. What waits staged is fetched again where it is not staged:
    // the fetch before Pi starts puts what it fetched in its own batch. (A session not here was seen here only if it
    // was deleted: what is remembered of one not here is that it was never here.)
    if (was && (options.stage || !was.staged) && was.rev === theirs?.rev && (!mine || (seen?.stamp === mine.stamp && seen.hash === was.here))) continue;
    const key = `${SESSIONS_KEY}/${path}`;

    let ours: { session: Session; hash: string } | undefined;
    if (mine) {
      let bytes: Uint8Array;
      try { bytes = await readFile(mine.file); } catch { problems.push({ side: "local", path, why: "unreadable" }); continue; }
      const hash = sha256(bytes);
      // Read whatever it holds: a file whose last line Pi is writing is read again next time.
      local[path] = { stamp: mine.stamp, hash };
      const got = readAt(key, decoder.decode(bytes));
      if (!got.ok) { problems.push({ side: "local", path, why: got.why }); continue; }
      ours = { session: got.session, hash };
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
      afterWrite.set(key, { path, here: ours!.hash, staged: false });
    } else if (!ours) {
      fetched.push({ path, text: canonicalText(remote.session), latest: remote.session.latest, against: null });
      onceStaged.set(path, { rev: remote.rev, here: null, staged: true });
    } else {
      const merged = mergeSessions(ours.session, remote.session);
      if (merged.do === "same") agreed[path] = { rev: remote.rev, here: ours.hash };
      else if (merged.do === "conflict") conflicts.push(path);
      else {
        if (merged.newThere) {
          writes.push({ key, bytes: encoder.encode(merged.text), expected: remote.rev });
          // Once written, nothing is left to do where this computer lacked no line, or once what it lacked is staged.
          afterWrite.set(key, { path, here: ours.hash, staged: merged.newHere });
        } else onceStaged.set(path, { rev: remote.rev, here: ours.hash, staged: true });
        if (merged.newHere) fetched.push({ path, text: merged.text, latest: merged.session.latest, against: ours.hash });
      }
    }
  }

  await options.beforeWrite?.();
  const written = await writeAll(backend, writes, options.message, signal);
  if (written.error?.code === "PRECONDITION_FAILED" && !last) return "again";
  // Staged before it is remembered: a session remembered but not staged would never come here.
  const staged = options.stage === true && fetched.length > 0 && await stageForPi(agentDir, { targetId, staged: fetched }).then(() => true, () => false);
  if (staged) for (const [path, left] of onceStaged) agreed[path] = left;
  // A revision is given for each file written, and only for those.
  for (const [key, { path, here: hash, staged: needs }] of afterWrite) {
    const rev = written.revs.get(key);
    if (rev !== undefined && (!needs || staged)) agreed[path] = { rev, here: hash, ...(needs ? { staged: true as const } : {}) };
  }
  for (const path of deleted) delete agreed[path];
  await saveSessionState(agentDir, { local, deleted: [...deleted], targets: { ...state.targets, [targetId]: agreed } });
  return {
    pushed: [...afterWrite].filter(([key]) => written.revs.has(key)).map(([, { path }]) => path),
    fetched, conflicts, problems, ...(written.error ? { error: written.error.code } : {}),
  };
}
