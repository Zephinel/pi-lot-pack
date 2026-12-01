// The one place where a test reads the clock or sets a timer (test/time-in-tests.test.mjs keeps it so).
//
// A test that judges by the clock judges the machine: once the full check failed eight tests on a loaded machine
// and passed when run again, and every slower run after that found more of the same kind. So a test never waits a fixed
// time for something to happen, never measures how long something took, and never sets a date a little after now:
//
// - something should happen: `until` waits for it, as long as it takes;
// - something should not happen: `stays` watches that it does not, for a while. It can miss a defect on a slow machine;
//   it cannot fail code that is right;
// - a promise should settle: `ends` turns one that never does into a failure, not a stuck test file. It says nothing
//   about when: what must happen at once is `atOnce`, and a time limit of the code is `endsAfter`, both with the
//   test's own timers (a limit made 170 times longer still passed `ends`);
// - the code under test waits (a timer, an end date, an idle time): the test gives the time, with `t.mock.timers` or the
//   clock the code takes (`now`), and moves it by hand;
// - a key was pressed or a call made, and the test looks at what it did: `settled` waits until the process has nothing
//   left to do but wait for timers;
// - a fake that answers "later" answers when the test says so, or on the next turn of the event loop (`tick`);
// - how much work something is: the processor time of this thread, compared between two sizes, or the ruler of
//   pace.mjs beside this file; a worker that may hang: worker-limit.mjs beside this file.
import assert from "node:assert/strict";

import { underMutation } from "./mutation.mjs";

/**
 * How long a wait may last before it counts as never: only to end a test that would wait for ever. In Stryker's runs
 * a mutant often keeps what a test waits for from ever coming: 30 s there (they may run at background priority), so that it fails soon and the next
 * mutant gets the process. Its first run, unmutated, shows that the tests end well within it.
 */
const NEVER = underMutation ? 30_000 : 120_000;
// The real clock and timers, taken before any test makes them its own (`t.mock.timers`): the waits here go on working then.
const [setTimer, clearTimer, setTurn, clock] = [setTimeout, clearTimeout, setImmediate, Date.now.bind(Date)];
const realDateNow = Date.now;
const sleep = (ms) => new Promise((done) => setTimer(done, ms));

/** One turn of the event loop: what was queued runs, timers that are due fire. No time is waited for. */
export const tick = () => new Promise((done) => setTurn(done));
/** Runs `work` on the next turn of the event loop, for a fake that answers later. Returns what takes it back. */
export function nextTurn(work) { const turn = setTurn(work); return () => clearImmediate(turn); }

/** What this process is in the middle of: a file being read or written. Not timers, not what stays open. */
const busy = () => process.getActiveResourcesInfo().filter((kind) => /^FSReq/.test(kind));
/**
 * Waits until this process has nothing left to do but wait for its timers: what a key or a call set going has run as
 * far as it can, however slow the machine. For "press a key, then look": not a time, which was too short on a busy
 * machine. What a timer of the code under test would do later is not waited for: `until`, or the test's own timers.
 */
export async function settled() {
  for (let quiet = 0, started = clock(); quiet < 3;) {
    await tick();
    const doing = busy();
    quiet = doing.length ? 0 : quiet + 1;
    if (doing.length) { if (clock() - started > NEVER) assert.fail(`never settled: ${doing.join(", ")}`); await sleep(1); }
  }
}

/**
 * Resolves after `ms` by the test's own timers, for a fake that answers later: only once a test has made the timers its
 * own (`t.mock.timers`), so that "later" is when the test moves them, never a time on the real clock.
 */
export function later(ms) {
  assert.notEqual(setTimeout, setTimer, "later() is for a test that holds the timers (t.mock.timers.enable)");
  return new Promise((done) => setTimeout(done, ms));
}

/** Waits until `met()` gives something, and returns it. `what`: said when it never does. */
export async function until(met, what = "what was waited for") {
  for (const started = clock(); ;) {
    const given = await met();
    if (given) return given;
    if (clock() - started > NEVER) assert.fail(`never: ${typeof what === "function" ? what() : what}`);
    await sleep(5);
  }
}

/** Watches for `ms` that `holds()` stays true: for what must not happen. `what`: said when it does. */
export async function stays(holds, what = "what should stay so", ms = 50) {
  for (const started = clock(); ;) {
    assert.ok(await holds(), typeof what === "function" ? what() : what);
    if (clock() - started >= ms) return;
    await sleep(5);
  }
}

/** What `promise` has come to, looked at without waiting for it. */
function watched(promise) {
  const seen = { done: false };
  Promise.resolve(promise).then((value) => Object.assign(seen, { done: true, value }), (error) => Object.assign(seen, { done: true, failed: true, error }));
  return seen;
}
const given = (seen) => { if (seen.failed) throw seen.error; return seen.value; };
const holdsTimers = (helper) => assert.notEqual(setTimeout, setTimer, `${helper}() is for a test that holds the timers (t.mock.timers.enable)`);

/**
 * `promise` settles with no time passing: the test holds the timers and moves none. For what must happen at once (a
 * stop that already came, an answer already there). `ends` cannot say this: what is put off by a timer ends too.
 */
export async function atOnce(promise, what = "it") {
  holdsTimers("atOnce");
  const seen = watched(promise);
  await settled();
  assert.ok(seen.done, `${what} did not happen at once`);
  return given(seen);
}

/**
 * `promise` settles when `ms` of the code's own time have passed, not before: for a time limit of the code under test.
 * `t` is the test, which holds the timers. `ends` cannot say this: a limit a hundred times longer ends as well.
 */
export async function endsAfter(t, ms, promise, what = "it") {
  holdsTimers("endsAfter");
  const seen = watched(promise);
  await settled();
  t.mock.timers.tick(ms - 1);
  await settled();
  assert.ok(!seen.done, `${what} ended before its ${ms} ms`);
  t.mock.timers.tick(1);
  await settled();
  assert.ok(seen.done, `${what} did not end at its ${ms} ms`);
  return given(seen);
}

/**
 * The test's own clock, for code that takes its `now` (a time limit counted by a clock): only once the test holds the
 * date (`t.mock.timers.enable({ apis: [..., "Date"] })`), so that it moves only when the test moves the timers.
 */
export function mockedNow() {
  assert.notEqual(Date.now, realDateNow, "mockedNow() is for a test that holds the date (t.mock.timers with Date)");
  return () => Date.now();
}

/** `promise`, or a failure when it never settles. */
export function ends(promise, what = "it") {
  let timer;
  const never = new Promise((_resolve, fail) => { timer = setTimer(() => fail(new Error(`${what} did not end`)), NEVER); timer.unref?.(); });
  return Promise.race([Promise.resolve(promise).finally(() => clearTimer(timer)), never]);
}
