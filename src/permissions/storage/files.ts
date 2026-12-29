/**
 * The files this extension keeps on the user's computer, written one way: one writer at a time across Pi
 * processes, the file read as it is under the lock, changed by what this one change does, and replaced in one step.
 * So a save never writes back an old copy over what another Pi window saved, as Pi keeps its own settings, credentials
 * and trusted folders (`withLock` in Pi's settings, auth and trust stores). The log is only appended to.
 */
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import lockfile from "proper-lockfile";

let writes = 0;

/**
 * This window's work on each file, in the order it was asked for. The lock keeps one writer at
 * a time across processes but not the order of one process's own writes: two that wait on it retry at random, so a
 * result dropped after it was saved could come back. As npm's write-file-atomic does, each file has a queue here, and
 * work on it starts only when what was asked before has ended, whatever became of it.
 */
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(file: string, work: () => Promise<T>): Promise<T> {
  const key = resolve(file);
  const result = (queues.get(key) ?? Promise.resolve()).then(work, work);
  const ended = result.then(() => undefined, () => undefined);
  queues.set(key, ended);
  void ended.then(() => { if (queues.get(key) === ended) queues.delete(key); });
  return result;
}
/**
 * `work` under the lock of `file`, in one synchronous step, as Pi's settings are written (`withLock` and
 * `acquireLockSyncWithRetry` in Pi's settings-manager.ts): the same lock library and lock file, tried ten times twenty
 * milliseconds apart; a lock that counts as abandoned after thirty seconds. Without the lock it throws `busy`, and
 * nothing is saved: the choice holds for the session. Nothing else in this window runs meanwhile.
 *
 * Known limit, shared with Pi's own files: when several processes take over an abandoned lock at the same instant, one
 * save can be lost.
 */
export function lockedSync<T>(file: string, work: () => T): T {
  mkdirSync(dirname(file), { recursive: true });
  let release: (() => void) | undefined;
  for (let attempt = 1; !release; attempt++) {
    try { release = lockfile.lockSync(file, { realpath: false, lockfilePath: `${file}.lock`, stale: 30_000 }); }
    catch (error) {
      if ((error as { code?: string }).code !== "ELOCKED") throw error;
      if (attempt === 10) throw new Error("busy");
      // Waits without letting anything else in this window run, as Pi does; asleep, not in a loop as Pi waits: on a
      // loaded machine a thread that loops is given the processor late, and ten waits of 20 ms took 2 seconds.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { return work(); } finally { try { release(); } catch { /* the lock is gone already */ } }
}

/** `text` in place of `file`, in one step: written next to it first, then renamed over it. `mode`: who may read it. */
export function replaceSync(file: string, text: string, mode?: number): void {
  const temporary = `${file}.${process.pid}.${++writes}.tmp`;
  try { writeFileSync(temporary, text, { encoding: "utf8", ...(mode === undefined ? {} : { mode }) }); renameSync(temporary, file); }
  catch (error) { try { unlinkSync(temporary); } catch { /* not written */ } throw error; }
}

/**
 * The log's lock, which only grows: taken without holding the window, in the order this window asked for it
 * (`inTurn`). A lock taken from us meanwhile ends the work with `busy`.
 */
function locked<T>(file: string, work: (stillOurs: () => void) => Promise<T>): Promise<T> {
  return inTurn(file, () => lockedNow(file, work));
}

async function lockedNow<T>(file: string, work: (stillOurs: () => void) => Promise<T>): Promise<T> {
  await mkdir(dirname(file), { recursive: true });
  let taken = false;
  const stillOurs = () => { if (taken) throw new Error("busy"); };
  let release: (() => Promise<void>) | undefined;
  for (let waited = 0, delay = 10; !release; waited += delay, delay = Math.min(delay * 2, 200)) {
    try { release = await lockfile.lock(file, { realpath: false, lockfilePath: `${file}.lock`, retries: 0, stale: 30_000, onCompromised: () => { taken = true; } }); }
    catch (error) {
      if ((error as { code?: string }).code !== "ELOCKED") throw error;
      if (waited >= 3000) throw new Error("busy");
      await new Promise((done) => setTimeout(done, delay * (1 + Math.random())));
    }
  }
  try {
    stillOurs();
    const result = await work(stillOurs);
    stillOurs();
    return result;
  } finally {
    await release().catch(() => undefined);
  }
}
