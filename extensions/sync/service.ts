/**
 * Syncs with this computer's locations, one after another, alone among the syncs of the agent folder. What a location
 * could not do is its own: the others still sync. With each location, its items first, then Pi's sessions, where this
 * computer agreed to sync them with it (`session-run.ts`).
 */
import { rm } from "node:fs/promises";

import type { Failure } from "./copy.ts";
import { asSyncError } from "./driver.ts";
import { loadConfig, updateConfig } from "./config.ts";
import { joinKey } from "./paths.ts";
import { backendFor, targetFolder } from "./registry.ts";
import { loadState, saveState } from "./state.ts";
import { syncTarget, withRunLock, type Answer, type SyncResult } from "./run.ts";
import { forgetSessionTarget, sessionsOffered, syncSessions, type SessionResult } from "./session-run.ts";
import { publishBatch, type Found } from "./staging.ts";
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
  readonly mounts?: () => Promise<readonly Mount[]>;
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
        const sessions = target.sessions && !options.preview && await sessionsOffered(target, options.mounts)
          ? await syncSessions({ agentDir, targetId: id, backend, message: options.message, choice: target.sessions, stage: true, ...(options.signal ? { signal: options.signal } : {}) })
            .catch((failure: unknown): SessionResult => ({ pushed: [], fetched: [], conflicts: [], problems: [], error: asSyncError(failure).code }))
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

/**
 * Pushes the sessions of `folders` to each location this computer syncs sessions with: the sessions pass alone, not the
 * items'. What a location could not take waits for the next push. `busy` when another sync runs; `failed` when a
 * location did not take them (one that cannot be reached, or cannot hold sessions now, such as a network folder not
 * connected).
 */
export async function pushSessions(agentDir: string, folders: readonly string[], options: PushOptions): Promise<"busy" | "done" | "failed"> {
  // A settings file that syncs no sessions takes no lock: a push follows every turn.
  if (!Object.values(loadConfig(agentDir).config.targets).some((target) => target.sessions)) return "done";
  return withRunLock(agentDir, async () => {
    let failed = false;
    for (const [id, target] of Object.entries(loadConfig(agentDir).config.targets)) {
      if (!target.sessions) continue;
      if (!await sessionsOffered(target)) { failed = true; continue; }
      const backend = backendFor(agentDir, id, target);
      if (typeof backend === "string") { failed = true; continue; }
      try {
        // What failed is pushed with the next.
        const result = await syncSessions({ agentDir, targetId: id, backend, message: options.message, choice: target.sessions, folders, stage: true, ...(options.signal ? { signal: options.signal } : {}) }).catch(() => undefined);
        if (!result || result.error) failed = true;
      } finally {
        await backend.dispose?.().catch(() => undefined);
      }
    }
    return failed ? "failed" as const : "done" as const;
  });
}

/**
 * Fetches the sessions of `folders` for the step before Pi starts: the sessions pass with each location this computer
 * syncs sessions with (what this computer has more of is pushed too), and what the locations have more of in one batch
 * (`staging.ts`), whose id it gives; none when no location syncs sessions. Waits while another sync runs: the one who
 * runs it decides how long. A location that fails gives nothing to the batch.
 */
export async function fetchSessions(agentDir: string, folders: readonly string[], options: { readonly message: string }): Promise<string | undefined | "busy"> {
  if (!Object.values(loadConfig(agentDir).config.targets).some((target) => target.sessions)) return undefined;
  return withRunLock(agentDir, async () => {
    const found: Found[] = [];
    for (const [id, target] of Object.entries(loadConfig(agentDir).config.targets)) {
      if (!target.sessions || !await sessionsOffered(target)) continue;
      const backend = backendFor(agentDir, id, target);
      if (typeof backend === "string") continue;
      try {
        const result = await syncSessions({ agentDir, targetId: id, backend, message: options.message, choice: target.sessions, folders }).catch(() => undefined);
        if (result) found.push({ targetId: id, staged: result.fetched });
      } finally {
        await backend.dispose?.().catch(() => undefined);
      }
    }
    return publishBatch(agentDir, found);
  }, true);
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
  return withRunLock(agentDir, async () => {
    const { config, unusable } = loadConfig(agentDir);
    if (unusable) return "unusable" as const;
    if (!config.targets[id]) return "failed" as const;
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
    return saved === "saved" ? "saved" as const : saved;
  }).catch(() => "failed" as const);
}
