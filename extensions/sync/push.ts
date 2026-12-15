/**
 * When Pi's sessions are pushed from a running Pi: after each turn and when a run is settled, the session's folder is
 * marked, and the folders marked meanwhile go in one push. A push that finds another sync running keeps its folders
 * marked and is tried again later, until it is done or Pi quits; when Pi quits, what is marked and what failed is
 * pushed once more, for as long as the one who waits allows. The pusher keeps where its pushes stand, for the status line.
 *
 * One pusher serves the whole Pi process (`processPusher`): Pi loads its extensions again on `/new`, `/resume`, a fork
 * and `/reload`, and a push marked before must not be lost with the extension that marked it.
 */
import { basename, dirname, resolve } from "node:path";

import { sessionsFolder } from "./paths.ts";

/** What a push did: `busy` when another sync ran, and the folders are pushed again later; `failed` when a location did not take them. */
export type Pushed = "busy" | "done" | "failed";

/** Where the pushes stand: all pushed, waiting to be tried again, or some folder not pushed since its push failed. */
export type PushState = "pushed" | "waiting" | "failed";

export interface PusherOptions {
  /** Pushes the sessions of `folders`; stops what it can when `signal` is aborted. */
  push(folders: readonly string[], signal: AbortSignal): Promise<Pushed>;
  /** Calls `run` once, later, after a push found another sync running; never before it returns. Gives what cancels it. */
  later(run: () => void): () => void;
}

export interface Pusher {
  /** The sessions of `folder` changed. */
  mark(folder: string): void;
  /**
   * Pushes what is marked, and the folders whose last push failed, once, and tries nothing again afterwards: for Pi
   * quitting. Waits at most until `deadline`; then the push is aborted, no other starts, and `flush` returns.
   */
  flush(deadline: Promise<unknown>): Promise<void>;
  /** Pushes the folders whose last push failed, as when a sync elsewhere may have fixed or removed what failed. */
  again(): void;
  /** Where the pushes stand; none before the first push ends. */
  readonly state: PushState | undefined;
  /** Calls `listener` each time a push ends; gives what stops it. */
  watch(listener: () => void): () => void;
}

export function createPusher(options: PusherOptions): Pusher {
  const marked = new Set<string>();
  let running: Promise<void> | undefined;
  let retry: (() => void) | undefined;
  let controller: AbortController | undefined;
  let quitting = false;
  /** Quitting's time ran out: no push starts any more. */
  let late = false;
  /** The folders whose last push failed, until a push takes them. */
  const failed = new Set<string>();
  let state: PushState | undefined;
  const listeners = new Set<() => void>();
  const ended = (now: PushState): void => {
    state = now;
    for (const listener of listeners) listener();
  };

  const run = async (): Promise<void> => {
    while (marked.size && !late) {
      const folders = [...marked];
      marked.clear();
      controller = new AbortController();
      const pushed = await options.push(folders, controller.signal).catch((): Pushed => "failed");
      if (pushed === "busy") {
        for (const folder of folders) marked.add(folder);
        if (!quitting) retry = options.later(() => { retry = undefined; start(); });
        ended("waiting");
        return;
      }
      // A push that failed is done: what it could not take waits for the next mark, `again` or quitting.
      for (const folder of folders) {
        if (pushed === "failed") failed.add(folder);
        else failed.delete(folder);
      }
      ended(failed.size ? "failed" : "pushed");
    }
  };
  // One push at a time; while a retry waits, a new mark waits with it.
  const start = (): void => {
    if (running || retry) return;
    running = run().finally(() => { running = undefined; });
  };

  return {
    mark(folder) {
      marked.add(folder);
      start();
    },
    async flush(deadline) {
      quitting = true;
      retry?.();
      retry = undefined;
      const work = (async () => {
        await running;
        for (const folder of failed) marked.add(folder);
        start();
        await running;
      })();
      if (await Promise.race([work, deadline.then(() => true)])) {
        late = true;
        controller?.abort();
      }
    },
    again() {
      if (!failed.size) return;
      for (const folder of failed) marked.add(folder);
      start();
    },
    get state() { return state; },
    watch(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** A later try `ms` after, for `PusherOptions.later`, that keeps no process alive. */
export const retryAfter = (ms: number) => (run: () => void): (() => void) => {
  const timer = setTimeout(run, ms).unref();
  return () => clearTimeout(timer);
};

/** A deadline `ms` after, for `flush`, that keeps no process alive. */
export const deadlineAfter = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms).unref(); });

const PUSHER = Symbol.for("pi-lot-pack.sync.session-pusher");

/** The pusher of this Pi process, made with `options` the first time. */
export function processPusher(options: PusherOptions): Pusher {
  return ((globalThis as { [PUSHER]?: Pusher })[PUSHER] ??= createPusher(options));
}

/**
 * The folder, as Pi names it in its sessions folder, of the session file `file`; none when Pi keeps the session
 * elsewhere (another sessions folder, or no file).
 */
export function folderOfFile(agentDir: string, file: string | undefined): string | undefined {
  if (!file) return undefined;
  const folder = dirname(resolve(file));
  return dirname(folder) === resolve(sessionsFolder(agentDir)) ? basename(folder) : undefined;
}
