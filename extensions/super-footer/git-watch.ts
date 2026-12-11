/**
 * The files git changes when the repository's state changes, watched, whoever changes them: a command the user runs
 * with `!`, another terminal, a sync. Pi tells an extension only of its own tools, and watches only HEAD for the
 * branch; a push moves only `refs/remotes/…`. Watched, in each git folder that has them: the folder itself (HEAD, index,
 * packed-refs, FETCH_HEAD, an operation's files), and `refs` and `reftable` with their subfolders (a linked worktree
 * keeps refs of its own, such as `refs/bisect`). A lock file is no change yet. Changes close together are told once,
 * `WAIT` ms after the last. Watching runs no program; git status, which then runs, writes nothing there
 * (`--no-optional-locks`), so it does not wake this again.
 */
import { existsSync, watch as fsWatch } from "node:fs";
import { join } from "node:path";

export interface Watcher {
  close(): void;
  on(event: "error", listener: () => void): unknown;
  /** Keeps no process alive for its own sake. */
  unref?(): unknown;
}
export type Watch = (path: string, options: { recursive: boolean }, listener: (event: string, name: string | Buffer | null) => void) => Watcher;

export const WAIT = 100;
/** After a watch failed (too many open files, a folder replaced), how long before `lost` is told, to watch again. */
export const WATCH_AGAIN = 5000;

export interface WatchOptions {
  later: (work: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  /** Told once, `WATCH_AGAIN` ms after a watch could not start or failed: everything is stopped by then. */
  lost: () => void;
  /** Tests give their own. */
  watch?: Watch;
  exists?: (path: string) => boolean;
}

/** Watches `folders` (as `locateRepository` gives them) until the function it returns is called. */
export function watchGit(folders: readonly string[], changed: () => void, options: WatchOptions): () => void {
  const watch = options.watch ?? (fsWatch as unknown as Watch);
  const exists = options.exists ?? existsSync;
  let timer: unknown;
  let again: unknown;
  let stopped = false;
  const watchers: Watcher[] = [];
  const stop = () => {
    stopped = true;
    for (const handle of [timer, again]) if (handle !== undefined) options.cancel(handle);
    timer = again = undefined;
    for (const watcher of watchers) watcher.close();
  };
  const heard = (_event: string, name: string | Buffer | null) => {
    if (stopped || String(name ?? "").endsWith(".lock")) return;
    if (timer !== undefined) options.cancel(timer);
    timer = options.later(() => { timer = undefined; if (!stopped) changed(); }, WAIT);
  };
  const failed = () => {
    if (stopped || again !== undefined) return;
    again = options.later(() => { again = undefined; if (stopped) return; stop(); options.lost(); }, WATCH_AGAIN);
  };
  const places = folders.flatMap((folder): [string, boolean][] => [[folder, false], [join(folder, "refs"), true], [join(folder, "reftable"), true]]);
  for (const [path, recursive] of places) {
    // Most repositories have no `reftable`, and a linked worktree's folder often no `refs`.
    if (!exists(path)) continue;
    try {
      const watcher = watch(path, { recursive }, heard);
      watcher.on("error", () => { watcher.close(); failed(); });
      watcher.unref?.();
      watchers.push(watcher);
    } catch {
      failed();
    }
  }
  return stop;
}
