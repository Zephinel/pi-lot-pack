/**
 * Syncs with this computer's locations, one after another, alone among the syncs of the agent folder. What a location
 * could not do is its own: the others still sync. With each location, its items first, then Pi's sessions, where this
 * computer agreed to sync them with it (`session-run.ts`).
 */
import { rm } from "node:fs/promises";

import type { Failure } from "./copy.ts";
import { asSyncError, type Backend } from "./driver.ts";
import { chosen, loadConfig, updateConfig } from "./config.ts";
import { joinKey } from "./paths.ts";
import { backendFor, targetFolder } from "./registry.ts";
import { loadState, saveState } from "./state.ts";
import { syncTarget, withRunLock, type Answer, type SyncResult } from "./run.ts";
import { deletedHere, forgetSessionTarget, sessionsOffered, sessionsThere, syncSessions, type SessionResult } from "./session-run.ts";
import { describeSession, type Described } from "./sessions.ts";
import type { Mount } from "./mounts.ts";

export interface Outcome {
  readonly id: string;
  readonly label: string;
  readonly result?: SyncResult;
  /** Why it did not sync. */
  readonly error?: Failure;
  /** Pi's sessions, where this computer syncs them with the location. */
  readonly sessions?: SessionResult;
}

export interface SyncAllOptions {
  readonly now: Date;
  readonly message: string;
  /** Only this location. */
  readonly only?: string;
  /** Answers by location, then by key. */
  readonly answers?: ReadonlyMap<string, ReadonlyMap<string, Answer>>;
  readonly preview?: boolean;
  readonly signal?: AbortSignal;
  /** The network shares mounted now, for a test to give; read from the system otherwise. */
  readonly mounts?: (signal?: AbortSignal) => Promise<readonly Mount[]>;
}

/** A sync with the agent folder that says on Pi's event bus which files it changed here (`index.ts`). */
export type Run = (options: SyncAllOptions) => ReturnType<typeof syncAll>;

/** Syncs with each location; `busy` when another sync runs, `unusable` when the settings file cannot be read. */
export async function syncAll(agentDir: string, options: SyncAllOptions): Promise<Outcome[] | "busy" | "unusable"> {
  return withRunLock(agentDir, async () => {
    const { config, unusable } = loadConfig(agentDir);
    if (unusable) return "unusable" as const;
    const outcomes: Outcome[] = [];
    for (const [id, target] of Object.entries(config.targets)) {
      if (options.only !== undefined && options.only !== id) continue;
      const backend = backendFor(agentDir, id, target);
      if (typeof backend === "string") { outcomes.push({ id, label: target.label, error: backend }); continue; }
      try {
        const answers = options.answers?.get(id);
        const result = await syncTarget({
          agentDir, targetId: id, backend, joined: new Set(target.joined), now: options.now, message: options.message,
          ...(target.pending?.length ? { pending: target.pending } : {}),
          ...(answers ? { answers } : {}), ...(options.preview ? { preview: true } : {}), ...(options.signal ? { signal: options.signal } : {}),
        });
        if (result.settled?.length) settle(agentDir, id, result.settled);
        const error = result.listUnusable ? "list" : result.error;
        const sessions = target.sessions && !options.preview && await sessionsOffered(target, options.mounts, options.signal)
          ? await syncSessions({ agentDir, targetId: id, backend, message: options.message, choice: target.sessions, ...(options.signal ? { signal: options.signal } : {}) })
            .catch((failure: unknown): SessionResult => ({ pushed: [], brought: [], conflicts: [], problems: [], error: asSyncError(failure).code }))
          : undefined;
        outcomes.push({ id, label: target.label, result, ...(error ? { error } : {}), ...(sessions ? { sessions } : {}) });
      } catch (error) {
        outcomes.push({ id, label: target.label, error: asSyncError(error).code });
      } finally {
        await backend.dispose?.().catch(() => undefined);
      }
    }
    return outcomes;
  });
}

export interface PushOptions {
  readonly message: string;
  readonly signal?: AbortSignal;
}

/** What a pass of some projects' sessions did with one location: why it did not sync, or all the pass says. */
export interface Exchanged {
  readonly label: string;
  readonly error?: Failure | "unconnected";
  readonly sessions?: SessionResult;
}

/**
 * Syncs the sessions of `folders` with each location this computer syncs sessions with: the sessions pass alone, not
 * the items'. `busy` when another sync runs, after waiting for it when `wait`. What a location could not take waits for
 * the next pass.
 */
export async function exchangeSessions(agentDir: string, folders: readonly string[], options: PushOptions, wait?: { signal?: AbortSignal }): Promise<"busy" | readonly Exchanged[]> {
  // A settings file that syncs no sessions takes no lock: a push follows every turn.
  if (!Object.values(loadConfig(agentDir).config.targets).some((target) => target.sessions)) return [];
  return withRunLock(agentDir, async () => {
    const exchanged: Exchanged[] = [];
    for (const [id, target] of Object.entries(loadConfig(agentDir).config.targets)) {
      if (!target.sessions) continue;
      const { label } = target;
      if (!await sessionsOffered(target, undefined, options.signal)) { exchanged.push({ label, error: "unconnected" }); continue; }
      const backend = backendFor(agentDir, id, target);
      if (typeof backend === "string") { exchanged.push({ label, error: backend }); continue; }
      try {
        const sessions = await syncSessions({ agentDir, targetId: id, backend, message: options.message, choice: target.sessions, folders, ...(options.signal ? { signal: options.signal } : {}) });
        exchanged.push({ label, sessions, ...(sessions.error ? { error: sessions.error } : {}) });
      } catch (error) {
        exchanged.push({ label, error: asSyncError(error).code });
      } finally {
        await backend.dispose?.().catch(() => undefined);
      }
    }
    return exchanged;
  }, wait);
}

/** A session of a project on a location that this computer does not sync it with: where it is, and what it shows, when it is not here. */
export interface Unchosen {
  /** `<folder>/<file>`. */
  readonly path: string;
  /** The locations that have it and do not sync it with this computer. */
  readonly ids: readonly string[];
  /** What a list shows of it, read from a location; none when this computer has it. */
  readonly described?: Described;
}

const textOf = new TextDecoder();

/**
 * For /sync continue: syncs the sessions of the project `folder` with each location this computer syncs some sessions
 * with, as `exchangeSessions` does, and lists the project's sessions on each location that can hold sessions which this
 * computer does not sync with it, except those deleted here. `busy` when another sync still runs after waiting for it.
 */
export async function sessionsOfProject(agentDir: string, folder: string, options: PushOptions, here: (path: string) => boolean): Promise<"busy" | { exchanged: readonly Exchanged[]; unchosen: readonly Unchosen[] }> {
  return withRunLock(agentDir, async () => {
    const exchanged: Exchanged[] = [];
    /** What each location has of the project and does not sync with this computer, with its backend, open until the end. */
    const there: { id: string; backend: Backend; found: [string, string][] }[] = [];
    try {
      for (const [id, target] of Object.entries(loadConfig(agentDir).config.targets)) {
        const { label } = target;
        if (!await sessionsOffered(target, undefined, options.signal)) { if (target.sessions) exchanged.push({ label, error: "unconnected" }); continue; }
        const backend = backendFor(agentDir, id, target);
        if (typeof backend === "string") { exchanged.push({ label, error: backend }); continue; }
        try {
          if (target.sessions) {
            const sessions = await syncSessions({ agentDir, targetId: id, backend, message: options.message, choice: target.sessions, folders: [folder], ...(options.signal ? { signal: options.signal } : {}) });
            exchanged.push({ label, sessions, ...(sessions.error ? { error: sessions.error } : {}) });
          }
          const found = [...await sessionsThere(backend, folder, options.signal)].filter(([path]) => !(target.sessions && chosen(target.sessions, path)));
          there.push({ id, backend, found });
        } catch (error) {
          exchanged.push({ label, error: asSyncError(error).code });
          await backend.dispose?.().catch(() => undefined);
        }
      }
      // Read once every pass above has recorded what was deleted here since the last one.
      const deleted = await deletedHere(agentDir);
      const unchosen = new Map<string, { ids: string[]; described?: Described }>();
      for (const { id, backend, found } of there) {
        for (const [path, key] of found) {
          // Only those not here: one here opens as it is, and choosing it changes nothing on a location.
          if (deleted.has(path) || here(path)) continue;
          const one = unchosen.get(path) ?? { ids: [] };
          one.ids.push(id);
          if (!one.described) {
            const got = await backend.get(key, options.signal).catch(() => null);
            if (got) one.described = describeSession(textOf.decode(got.bytes));
          }
          unchosen.set(path, one);
        }
      }
      return { exchanged, unchosen: [...unchosen].map(([path, one]) => ({ path, ...one })) };
    } finally {
      for (const { backend } of there) await backend.dispose?.().catch(() => undefined);
    }
  }, { ...(options.signal ? { signal: options.signal } : {}) });
}

/**
 * For /sync continue: fetches the session `path` (`<folder>/<file>`) from the locations `ids`, as a pass that syncs it
 * alone would, and changes no choice: the caller chooses it once it is here. `busy` when another sync still runs after
 * waiting for it.
 */
export async function fetchSession(agentDir: string, ids: readonly string[], path: string, options: PushOptions): Promise<"busy" | readonly Exchanged[]> {
  const folder = path.slice(0, path.indexOf("/"));
  return withRunLock(agentDir, async () => {
    const exchanged: Exchanged[] = [];
    for (const [id, target] of Object.entries(loadConfig(agentDir).config.targets)) {
      if (!ids.includes(id)) continue;
      const { label } = target;
      if (!await sessionsOffered(target, undefined, options.signal)) { exchanged.push({ label, error: "unconnected" }); continue; }
      const backend = backendFor(agentDir, id, target);
      if (typeof backend === "string") { exchanged.push({ label, error: backend }); continue; }
      try {
        const sessions = await syncSessions({ agentDir, targetId: id, backend, message: options.message, choice: { folders: [], files: [path] }, folders: [folder], ...(options.signal ? { signal: options.signal } : {}) });
        exchanged.push({ label, sessions, ...(sessions.error ? { error: sessions.error } : {}) });
      } catch (error) {
        exchanged.push({ label, error: asSyncError(error).code });
      } finally {
        await backend.dispose?.().catch(() => undefined);
      }
    }
    return exchanged;
  }, { ...(options.signal ? { signal: options.signal } : {}) });
}

/** The pass after a turn (`push.ts`): `failed` when a location did not take the sessions. */
export async function pushSessions(agentDir: string, folders: readonly string[], options: PushOptions): Promise<"busy" | "done" | "failed"> {
  const done = await exchangeSessions(agentDir, folders, options);
  return done === "busy" ? done : done.some((one) => one.error) ? "failed" : "done";
}

/**
 * The pending items `ids` of the location `id` are on its list now: turned on, and no longer pending. On the settings
 * as they are now, so that an item another window added meanwhile stays pending.
 */
function settle(agentDir: string, id: string, ids: readonly string[]): void {
  updateConfig(agentDir, (config) => {
    const target = config.targets[id];
    if (!target?.pending) return config;
    const done = target.pending.filter((one) => ids.includes(one.id));
    const pending = target.pending.filter((one) => !ids.includes(one.id));
    const joined = [...new Set([...target.joined, ...done.map(joinKey)])];
    const { pending: _was, ...rest } = target;
    return { ...config, targets: { ...config.targets, [id]: { ...rest, joined, ...(pending.length ? { pending } : {}) } } };
  });
}

/** The files the outcomes wrote or deleted on this computer, each once. */
export function changedPaths(outcomes: readonly Outcome[]): string[] {
  return [...new Set(outcomes.flatMap((outcome) => outcome.result?.changedHere ?? []))];
}

/**
 * What the outcomes leave to do: answers that wait, locations that did not sync, files that changed here, and of them
 * those that need /reload: the ones no extension said it reads again (`handled`).
 */
export function summary(outcomes: readonly Outcome[], handled: (path: string) => boolean = () => false): { waiting: number; failed: number; changedHere: number; reload: number } {
  let [waiting, failed] = [0, 0];
  for (const outcome of outcomes) {
    if (outcome.error) failed++;
    waiting += outcome.result?.waiting.length ?? 0;
  }
  const changed = changedPaths(outcomes);
  return { waiting, failed, changedHere: changed.length, reload: changed.filter((path) => !handled(path)).length };
}

/**
 * Removes the location `id` from this computer: what this computer remembers of it, what its driver keeps, then the
 * location in the settings. A location added later can get the same id; it then starts as a new one. The settings go
 * last, so that a step that fails leaves a location that is still there and remembers nothing, never a location that
 * is gone but remembered. `busy` when a sync runs.
 */
export async function removeTarget(agentDir: string, id: string): Promise<"removed" | "busy" | "unusable" | "failed"> {
  const removed = await withRunLock(agentDir, async () => {
    if (loadConfig(agentDir).unusable) return "unusable" as const;
    const state = await loadState(agentDir);
    const { [id]: _forgotten, ...targets } = state.targets;
    await saveState(agentDir, { targets });
    await forgetSessionTarget(agentDir, id);
    await rm(targetFolder(agentDir, id), { recursive: true, force: true });
    return updateConfig(agentDir, (config) => { const { [id]: _gone, ...kept } = config.targets; return { ...config, targets: kept }; }) === "saved" ? "removed" as const : "failed" as const;
  }).catch(() => "failed" as const);
  return removed;
}

/**
 * Gives the location `id` new options (another branch or URL), keeping its items and what this computer signs in with.
 * What this computer remembers of the location goes first, when `fresh`: the files of another branch are not the
 * files it synced, so its first sync compares both sides as a new location's does. `busy` when a sync runs.
 */
export async function changeTarget(agentDir: string, id: string, options: Readonly<Record<string, unknown>>, fresh: boolean): Promise<"saved" | "busy" | "unusable" | "failed"> {
  return withRunLock(agentDir, () => retarget(agentDir, id, options, fresh)).catch(() => "failed" as const);
}

/** `changeTarget`, for one that holds the lock already. */
export async function retarget(agentDir: string, id: string, options: Readonly<Record<string, unknown>>, fresh: boolean): Promise<"saved" | "unusable" | "failed"> {
  const { config, unusable } = loadConfig(agentDir);
  if (unusable) return "unusable";
  if (!config.targets[id]) return "failed";
  if (fresh) {
    const state = await loadState(agentDir);
    const { [id]: _forgotten, ...targets } = state.targets;
    await saveState(agentDir, { targets });
    await forgetSessionTarget(agentDir, id);
  }
  const saved = updateConfig(agentDir, (latest) => {
    const target = latest.targets[id];
    return target ? { ...latest, targets: { ...latest.targets, [id]: { ...target, options } } } : latest;
  });
  return saved === "saved" ? "saved" : saved;
}
