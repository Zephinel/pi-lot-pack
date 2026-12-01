// A limit for a test's worker that says "it hangs", not "the machine is busy". A worker caught in a loop works without
// end, so what is limited is the processor time it used, which a busy machine does not add to: with the
// machine loaded, limits on the clock (20 s, 300 s) ended workers that were only slow. `worker.cpuUsage()` answers also
// while the worker never gives its event loop a turn. A worker that waits without working is ended by the clock, far out.
// A process that starts its workers here takes their temporary folders away when it ends (test/support/temporary.mjs).
import "./temporary.mjs";

/**
 * Rejects once `worker` has used more than `cpuSeconds` of processor time, or `clockSeconds` have passed, and ends it.
 * `stop()` ends the watch.
 */
export function limited(worker, name, { cpuSeconds, clockSeconds }) {
  let stop = () => undefined;
  const over = new Promise((_resolve, reject) => {
    const started = Date.now();
    const give = (why) => { stop(); void worker.terminate(); reject(new Error(`${name}: ${why}`)); };
    const timer = setInterval(() => {
      if (Date.now() - started > clockSeconds * 1000) { give(`no result in ${clockSeconds} seconds`); return; }
      // After the worker ended there is nothing to ask: its exit is the caller's to hear.
      Promise.resolve().then(() => worker.cpuUsage()).then(({ user, system }) => { if (user + system > cpuSeconds * 1_000_000) give(`${cpuSeconds} seconds of processor time used without a result: it never settles`); }, () => undefined);
    }, 250);
    stop = () => clearInterval(timer);
  });
  over.catch(() => undefined);
  return { over, stop };
}
