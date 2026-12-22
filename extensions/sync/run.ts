/**
 * One sync with one target: read both sides, decide (`plan.ts`), write the target, then this computer, then keep what
 * was synced as the base of the next sync.
 *
 * - The target is written first, as one change where it can be. Refused because another computer wrote meanwhile, the
 *   whole sync reads again, once; refused again, it waits for the next sync.
 * - This computer's files are written only after the target took its part, each only when it still has the content read
 *   (`local.ts`). A file whose two sides were not both written keeps its old base, so the next sync sees what is left.
 * - A conflict, or a deletion that waits for a yes, is not written until it has an answer: `local` keeps this
 *   computer's copy (also its deletion), `remote` takes the target's.
 * - Items added on this computer (`pending`) go on the target's list in the same change as the files, the list first:
 *   stopped halfway, the target has the list without some files, which the next sync puts there. One that another
 *   computer's item already has the same id or path as waits, and is said; one that is already on the list as it is
 *   needs nothing more.
 *
 * Only one sync runs in an agent folder at a time (`withRunLock`): several Pi windows start together.
 */
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import lockfile from "proper-lockfile";

import { onStop } from "../shared/stop.ts";

import { SyncError, writeAll, type Backend, type SyncErrorCode, type Write } from "./driver.ts";
import { hashOf, removeLocal, scanItem, sha256, writeLocal, type LocalFile, type LocalProblem } from "./local.ts";
import { addItem, emptyManifest, readManifest, removeItem, renderManifest, type Item, type Manifest } from "./manifest.ts";
import type { PendingItem } from "./config.ts";
import { cleanPath, isSystemFile, joinKey, MANIFEST_KEY, ownFolder, reservedKey, within } from "./paths.ts";
import { owner, plan, type Action } from "./plan.ts";
import { keepBase, loadState, readBase, saveState } from "./state.ts";
import { applyLocal, applyRemote, merge, parseObject, project, render, viewText, type JsonObject, type Prefer } from "./transform.ts";
import { pruneTrash, trashFolder } from "./trash.ts";

/** An answer to a conflict or to a deletion that waits: keep this computer's copy, or take the target's. */
export type Answer = Prefer;

export interface SyncOptions {
  readonly agentDir: string;
  readonly targetId: string;
  readonly backend: Backend;
  /** The items this computer agreed to sync, by `joinKey`. */
  readonly joined: ReadonlySet<string>;
  readonly now: Date;
  /** What a change on the target is called, such as a commit's message. */
  readonly message: string;
  /** Answers by key. */
  readonly answers?: ReadonlyMap<string, Answer>;
  readonly signal?: AbortSignal;
  /** Called after both sides are read and before anything is written: where a test makes another computer write. */
  readonly beforeWrite?: () => unknown;
  /** Only read both sides and decide: nothing is written, also not the state. */
  readonly preview?: boolean;
  /** Items added on this computer that are not on the target's list yet: they are added to it, and synced. */
  readonly pending?: readonly PendingItem[];
}

/**
 * A pending item that was not put on the list: one of its items has the same id or path, or is the same item with
 * other settings (what it includes, how a JSON file syncs).
 */
export interface Held { readonly id: string; readonly path: string; readonly why: "id" | "path" | "different" }

/** Whether the item on the list is `one` as it was added: the same id, path and settings. */
export const sameItem = (item: Item, one: PendingItem): boolean => {
  // The patterns in any order: the same set is the same setting.
  const globs = (list?: readonly string[]) => (list ? [...list].sort() : null);
  const settings = (of: PendingItem) => JSON.stringify([of.id, of.path, of.kind, globs(of.include), globs(of.exclude), of.json ?? null]);
  return settings(item) === settings(one);
};

export interface Waiting extends Action {
  /** The fields changed differently on both sides, for a JSON file synced by its fields. */
  readonly fields?: readonly string[];
}

export interface Problem {
  readonly side: "local" | "remote";
  readonly path: string;
  readonly why: LocalProblem | "clash" | "unwritable";
}

export interface SyncResult {
  readonly manifest: Manifest;
  /** The target's list of items cannot be read: nothing was synced with it. */
  readonly listUnusable?: true;
  /** What was decided for each file, before the answers. */
  readonly planned: readonly Action[];
  /** The items on the target that this computer has not joined. */
  readonly notJoined: readonly Item[];
  readonly done: readonly Action[];
  readonly waiting: readonly Waiting[];
  readonly problems: readonly Problem[];
  /** The paths written or deleted on this computer. */
  readonly changedHere: readonly string[];
  readonly error?: SyncErrorCode;
  /** The ids of the pending items now on the target's list as they were added: added by this sync, or already there. */
  readonly settled?: readonly string[];
  /** How many of them this sync added. */
  readonly added?: number;
  /** In a preview: how many a sync would add. */
  readonly toAdd?: number;
  readonly held?: readonly Held[];
}

/** What one action writes, and the base it leaves once every write it needs was made. */
interface Step {
  readonly action: Action;
  readonly entry?: { readonly hash: string; readonly item: string; readonly rev?: string };
  readonly content?: Uint8Array | string;
  remoteKey?: string;
  localPath?: string;
}

interface RemoteFile { readonly raw: string; readonly rev: string; readonly hash: string; readonly bytes?: Uint8Array; readonly object?: JsonObject }

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Answers a conflict or a held deletion: what it becomes, or `undefined` while it waits. */
function answered(action: Action, answer: Answer | undefined): Action | undefined {
  if (action.do === "merge") return action;
  if (action.do !== "conflict" && !action.held) return action;
  if (!answer) return undefined;
  const { held: _held, why: _why, ...rest } = action;
  if (answer === "local") return { ...rest, do: action.local === undefined ? "delete-remote" : "push" };
  return { ...rest, do: action.remote === undefined ? "delete-local" : "pull" };
}

/** A sync of one target. */
export async function syncTarget(options: SyncOptions): Promise<SyncResult> {
  const first = await attempt(options);
  return "again" in first ? (await attempt(options, true, first.again)) as SyncResult : first;
}

/**
 * One try. Refused because the target changed, it is `again`, with the ids of the pending items whose list it wrote: a
 * second try that finds them on the list then says that this sync added them.
 */
async function attempt(options: SyncOptions, last = false, wrote: readonly string[] = []): Promise<SyncResult | { again: readonly string[] }> {
  const { agentDir, targetId, backend, joined, signal } = options;
  const state = await loadState(agentDir);
  const base = new Map(Object.entries(state.targets[targetId] ?? {}));
  const problems: Problem[] = [];
  const skip = new Set<string>();
  const skipped = (key: string) => [...skip].some((path) => within(path, key));

  // The target's files, by clean key. A name that is not clean, or that two names become, is not used.
  const byKey = new Map<string, { raw: string; rev: string }[]>();
  for (const listed of await backend.list(undefined, signal)) {
    if (isSystemFile(listed.key.slice(listed.key.lastIndexOf("/") + 1))) continue;
    const key = cleanPath(listed.key);
    if (key === undefined) { problems.push({ side: "remote", path: listed.key, why: "name" }); continue; }
    byKey.set(key, [...(byKey.get(key) ?? []), { raw: listed.key, rev: listed.rev }]);
  }
  const remote = new Map<string, { raw: string; rev: string }>();
  for (const [key, names] of byKey) {
    if (names.length === 1) remote.set(key, names[0]!);
    else { for (const name of names) problems.push({ side: "remote", path: name.raw, why: "name" }); skip.add(key); }
  }

  const listedManifest = remote.get(MANIFEST_KEY);
  const manifestBytes = listedManifest ? await backend.get(listedManifest.raw, signal) : null;
  const manifest = manifestBytes ? readManifest(decoder.decode(manifestBytes.bytes)) : emptyManifest();
  // With no usable list, nothing is known to sync: nothing is planned, written or forgotten. A list that is not there
  // is one only at the first sync; once this computer remembers files of the location, it is a location not reached
  // as it was (a drive not connected, another branch).
  if (manifest.unusable || (!manifestBytes && base.size > 0)) return { manifest, planned: [], notJoined: [], done: [], waiting: [], problems, changedHere: [], listUnusable: true };
  // The pending items, one by one: on the list as they were added, added, or held for an id or a path another item
  // has. Each is compared with the list as read, so that one added twice is added once.
  let listed = manifest;
  const [adding, already, held]: [PendingItem[], string[], Held[]] = [[], [], []];
  const seen = new Set<string>();
  for (const one of options.pending ?? []) {
    if (seen.has(one.id)) continue;
    seen.add(one.id);
    const there = manifest.items.find((item) => item.id === one.id);
    if (there && sameItem(there, one)) { already.push(one.id); continue; }
    if (there && there.path === one.path) { held.push({ id: one.id, path: one.path, why: "different" }); continue; }
    const next = addItem(listed, one);
    if ("taken" in next) held.push({ id: one.id, path: one.path, why: next.taken });
    else { listed = next; adding.push(one); }
  }
  const mine = new Set([...already, ...adding.map((one) => one.id)]);
  const items = listed.items.filter((item) => joined.has(joinKey(item)) || mine.has(item.id));
  const notJoined = listed.items.filter((item) => !items.includes(item));
  const planned = items.map((item) => ({ ...item, json: item.json !== undefined }));
  const itemOf = (id: string | undefined) => items.find((item) => item.id === id)!;

  // This computer's files. A path that cannot be read as it must be (a link to nothing, not JSON, one that is not synced where it really is) is not synced, and neither is
  // anything below it: on either side, it is as if the item did not hold it.
  const local = new Map<string, LocalFile>();
  for (const item of items) {
    const scanned = await scanItem(agentDir, item);
    for (const [path, file] of scanned.files) local.set(path, file);
    for (const problem of scanned.problems) {
      problems.push({ side: "local", ...problem });
      skip.add(problem.path);
    }
  }

  // The target's hashes: the base's, where the revision says the content did not change; read otherwise.
  const remoteFiles = new Map<string, RemoteFile>();
  for (const [key, { raw, rev }] of remote) {
    if (reservedKey(key) || skipped(key)) continue;
    const found = owner(planned, key);
    if (!found) continue;
    const item = itemOf(found.item.id);
    const was = base.get(key);
    if (backend.reliableRev && !item.json && was && was.item === item.id && was.rev === rev) { remoteFiles.set(key, { raw, rev, hash: was.hash }); continue; }
    // Listed, but not there as a file when read, or failing alone: never taken as removed. A failure of the location
    // itself (the network, access, a wait) stops the sync with it.
    const got = await backend.get(raw, signal).catch((error: unknown) => {
      if (error instanceof SyncError && error.code === "BACKEND") return null;
      throw error;
    });
    if (!got) { problems.push({ side: "remote", path: key, why: "unreadable" }); skip.add(key); continue; }
    const hashed = hashOf(item, got.bytes);
    if (!hashed) { problems.push({ side: "remote", path: key, why: "not-json" }); skip.add(key); continue; }
    remoteFiles.set(key, { raw, rev: got.rev, bytes: got.bytes, ...hashed });
  }

  const without = <T>(map: Map<string, T>, hash: (value: T) => string) => new Map([...map].filter(([key]) => !skipped(key)).map(([key, value]) => [key, hash(value)]));
  const actions = plan(planned, {
    local: without(local, (file) => file.hash),
    remote: without(remoteFiles, (file) => file.hash),
    base: without(base, (entry) => entry.hash),
  });

  // What each action writes, and what it keeps as the next base.
  const remoteWrites: Write[] = [];
  const localOps: { path: string; bytes: Uint8Array | null; expected: string | null }[] = [];
  const next = new Map<string, Step>();
  const waiting: Waiting[] = [];
  for (const planned of actions) {
    if (planned.do === "clash") { problems.push({ side: remote.has(planned.key) ? "remote" : "local", path: planned.key, why: "clash" }); continue; }
    const action = answered(planned, options.answers?.get(planned.key));
    if (!action) { waiting.push(planned); continue; }
    const key = action.key;
    const here = action.path === undefined ? undefined : local.get(action.path);
    const there = remoteFiles.get(key);
    const raw = there?.raw ?? remote.get(key)?.raw ?? key;
    if (action.do === "nothing") continue;
    if (action.do === "forget" || action.do === "delete-remote" || action.do === "delete-local") {
      const step: Step = { action };
      if (action.do === "delete-remote") { remoteWrites.push({ key: raw, bytes: null, expected: there!.rev }); step.remoteKey = raw; }
      if (action.do === "delete-local") { localOps.push({ path: action.path!, bytes: null, expected: here!.exact }); step.localPath = action.path!; }
      next.set(key, step);
      continue;
    }
    const item = itemOf(action.item);
    if (item.json && action.do !== "same") {
      const fields = item.json;
      const was = base.get(key);
      const baseText = was ? await readBase(agentDir, was.hash) : undefined;
      const baseView = baseText ? parseObject(decoder.decode(baseText)) : undefined;
      // Both files there: merged key by key. One file only (new, put back or restored): that file whole.
      const result = here?.object && there?.object
        ? merge(baseView, project(fields, here.object), project(fields, there.object), options.answers?.get(key))
        : { merged: project(fields, (here?.object ?? there?.object)!) };
      if ("conflicts" in result) { waiting.push({ ...action, fields: result.conflicts }); continue; }
      const view = viewText(result.merged);
      const step: Step = { action, entry: { hash: sha256(view), item: item.id, ...(there ? { rev: there.rev } : {}) }, content: view };
      const hereText = here ? decoder.decode(here.bytes) : undefined;
      const thereText = there?.bytes ? decoder.decode(there.bytes) : undefined;
      const localText = render(applyLocal(fields, here?.object ?? {}, result.merged), hereText);
      const remoteText = render(applyRemote(fields, there?.object, result.merged), thereText ?? hereText);
      // A side is written only when what syncs of it differs: never only to put the file in another style.
      const sameView = (object: JsonObject | undefined) => object !== undefined && viewText(project(fields, object)) === view;
      if (!sameView(here?.object)) { localOps.push({ path: action.path!, bytes: encoder.encode(localText), expected: here?.exact ?? null }); step.localPath = action.path!; }
      if (!sameView(there?.object)) { remoteWrites.push({ key: raw, bytes: encoder.encode(remoteText), expected: there?.rev ?? null }); step.remoteKey = raw; }
      next.set(key, step);
      continue;
    }
    if (action.do === "same") {
      next.set(key, { action, entry: { hash: here!.hash, item: item.id, rev: there!.rev }, content: item.json ? viewText(project(item.json, here!.object!)) : here!.bytes });
    } else if (action.do === "push") {
      remoteWrites.push({ key: raw, bytes: here!.bytes, expected: there?.rev ?? null });
      next.set(key, { action, entry: { hash: here!.hash, item: item.id }, content: here!.bytes, remoteKey: raw });
    } else if (action.do === "pull") {
      localOps.push({ path: action.path!, bytes: there!.bytes!, expected: here?.exact ?? null });
      next.set(key, { action, entry: { hash: there!.hash, item: item.id, rev: there!.rev }, content: there!.bytes!, localPath: action.path! });
    }
  }

  if (options.preview) return { manifest: listed, planned: actions, notJoined, done: [], waiting, problems, changedHere: [], ...(held.length ? { held } : {}), ...(adding.length ? { toAdd: adding.length } : {}) };
  const manifestKey = listedManifest?.raw ?? MANIFEST_KEY;
  if (adding.length) remoteWrites.unshift({ key: manifestKey, bytes: encoder.encode(renderManifest(listed)), expected: manifestBytes?.rev ?? null });
  await options.beforeWrite?.();
  const written = await writeAll(backend, remoteWrites, options.message, signal);
  if (written.error?.code === "PRECONDITION_FAILED" && !last) return { again: written.applied.has(manifestKey) ? adding.map((one) => one.id) : [] };

  const changedHere: string[] = [];
  const doneHere = new Set<string>();
  if (!written.error) {
    const trash = trashFolder(agentDir, options.now, randomUUID().slice(0, 8));
    for (const op of localOps) {
      // A file that cannot be written stays as it was, and so does what is remembered of it; the others go on.
      const ok = await (op.bytes === null
        ? removeLocal(agentDir, op.path, op.expected!, trash)
        : writeLocal(agentDir, op.path, op.bytes, op.expected, trash)).catch(() => { problems.push({ side: "local", path: op.path, why: "unwritable" }); return false; });
      if (ok) { doneHere.add(op.path); changedHere.push(op.path); }
    }
  }

  // The next base: for each file whose every write was made.
  const files = { ...(state.targets[targetId] ?? {}) };
  const done: Action[] = [];
  for (const [key, step] of next) {
    if (step.remoteKey !== undefined && !written.applied.has(step.remoteKey)) continue;
    if (step.localPath !== undefined && !doneHere.has(step.localPath)) continue;
    done.push(step.action);
    if (!step.entry) { delete files[key]; continue; }
    const rev = (step.remoteKey !== undefined ? written.revs.get(step.remoteKey) : undefined) ?? step.entry.rev ?? "";
    files[key] = { hash: step.entry.hash, rev, item: step.entry.item };
    if (step.content !== undefined) await keepBase(agentDir, step.entry.hash, step.content);
  }
  await saveState(agentDir, { targets: { ...state.targets, [targetId]: files } });
  await pruneTrash(agentDir, options.now);
  // Read back: a folder cannot compare and write in one step, so another computer's list may have taken the place of
  // this one. What is not on it stays pending, and the next sync adds it.
  let verified: string[] = [];
  if (adding.length && written.applied.has(manifestKey)) {
    const now = await fetchManifest(backend, signal).catch(() => undefined);
    verified = adding.filter((one) => now?.manifest.items.some((item) => sameItem(item, one))).map((one) => one.id);
  }
  const settled = [...already, ...verified];
  // Also those that the first try wrote, before the target changed.
  const added = [...verified, ...already.filter((id) => wrote.includes(id))];
  return {
    manifest: listed, planned: actions, notJoined, done, waiting, problems, changedHere, ...(written.error ? { error: written.error.code } : {}),
    ...(settled.length ? { settled } : {}), ...(added.length ? { added: added.length } : {}), ...(held.length ? { held } : {}),
  };
}

/** The target's list of items as it is now, and its revision (`null`: the target has none yet). */
export async function fetchManifest(backend: Backend, signal?: AbortSignal): Promise<{ manifest: Manifest; rev: string | null }> {
  const listed = (await backend.list(MANIFEST_KEY, signal)).find((one) => one.key === MANIFEST_KEY);
  const got = listed ? await backend.get(MANIFEST_KEY, signal) : null;
  return got ? { manifest: readManifest(decoder.decode(got.bytes)), rev: got.rev } : { manifest: emptyManifest(), rev: null };
}

/**
 * Removes the item `id` from the target's latest list of items. Another computer's change made meanwhile is read and
 * the removal made again on it. Says why it could not be written. Items are added by a sync (`pending`).
 */
export async function removeFromManifest(backend: Backend, id: string, signal?: AbortSignal): Promise<"done" | "unusable" | SyncErrorCode> {
  for (let tries = 0; tries < 5; tries++) {
    const { manifest, rev } = await fetchManifest(backend, signal);
    if (rev !== null && manifest.unusable) return "unusable";
    const changed = removeItem(manifest, id);
    const written = await writeAll(backend, [{ key: MANIFEST_KEY, bytes: encoder.encode(renderManifest(changed)), expected: rev }], "sync: items", signal);
    if (!written.error) return "done";
    if (written.error.code !== "PRECONDITION_FAILED") return written.error.code;
  }
  return "PRECONDITION_FAILED";
}

/**
 * Runs `work` alone among the syncs of this agent folder; `busy` when another runs. With `wait`, it waits for the other
 * for about 10 s, and only until its `signal` stops the wait: then the other still runs, and it is `busy` too.
 */
export async function withRunLock<T>(agentDir: string, work: () => Promise<T>, wait?: { signal?: AbortSignal }): Promise<T | "busy"> {
  await mkdir(ownFolder(agentDir), { recursive: true });
  const taken = await runLock(join(ownFolder(agentDir), "run"), wait);
  if (taken === "busy") return "busy";
  try { return await work(); } finally { await taken().catch(() => undefined); }
}

/**
 * The lock at `path`, or `busy`: tried once, or with `wait` every 100 ms, a hundred times, until its `signal` stops it.
 * What comes first decides: the lock, its last refusal, or the stop. A lock taken after that is given back at once, so a
 * wait that was stopped never runs its work, whenever the stop came.
 */
function runLock(path: string, wait?: { signal?: AbortSignal }): Promise<(() => Promise<void>) | "busy"> {
  return new Promise((settle, fail) => {
    let decided = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopListening = (): void => undefined;
    const decide = (got: (() => Promise<void>) | "busy") => {
      if (decided) { if (got !== "busy") void got().catch(() => undefined); return; }
      decided = true;
      stopListening();
      clearTimeout(timer);
      settle(got);
    };
    stopListening = onStop(wait?.signal, () => decide("busy"));
    // Once it is decided, no more tries, and a refusal that comes after says nothing.
    const attempt = (tries: number): void => {
      if (decided) return;
      lockfile.lock(path, { realpath: false, retries: 0, onCompromised: () => undefined }).then(decide, (error: NodeJS.ErrnoException) => {
        if (decided) return;
        if (error.code !== "ELOCKED") { decided = true; stopListening(); fail(error); return; }
        if (wait && tries < 100) timer = setTimeout(() => attempt(tries + 1), 100);
        else decide("busy");
      });
    };
    attempt(0);
  });
}
