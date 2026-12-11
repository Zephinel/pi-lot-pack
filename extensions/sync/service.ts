/**
 * Syncs with this computer's locations, one after another, alone among the syncs of the agent folder. What a location
 * could not do is its own: the others still sync.
 */
import { rm } from "node:fs/promises";

import type { Failure } from "./copy.ts";
import { asSyncError } from "./driver.ts";
import { loadConfig, updateConfig } from "./config.ts";
import { joinKey } from "./paths.ts";
import { backendFor, targetFolder } from "./registry.ts";
import { loadState, saveState } from "./state.ts";
import { syncTarget, withRunLock, type Answer, type SyncResult } from "./run.ts";

export interface Outcome {
  readonly id: string;
  readonly label: string;
  readonly result?: SyncResult;
  /** Why it did not sync. */
  readonly error?: Failure;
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
}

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
        outcomes.push({ id, label: target.label, result, ...(error ? { error } : {}) });
      } catch (error) {
        outcomes.push({ id, label: target.label, error: asSyncError(error).code });
      } finally {
        await backend.dispose?.().catch(() => undefined);
      }
    }
    return outcomes;
  });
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

/** What the outcomes leave to do: answers that wait, locations that did not sync, files that changed here. */
export function summary(outcomes: readonly Outcome[]): { waiting: number; failed: number; changedHere: number } {
  let [waiting, failed, changedHere] = [0, 0, 0];
  for (const outcome of outcomes) {
    if (outcome.error) failed++;
    waiting += outcome.result?.waiting.length ?? 0;
    changedHere += outcome.result?.changedHere.length ?? 0;
  }
  return { waiting, failed, changedHere };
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
    }
    const saved = updateConfig(agentDir, (latest) => {
      const target = latest.targets[id];
      return target ? { ...latest, targets: { ...latest.targets, [id]: { ...target, options } } } : latest;
    });
    return saved === "saved" ? "saved" as const : saved;
  }).catch(() => "failed" as const);
}
