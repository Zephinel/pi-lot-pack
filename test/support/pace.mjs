// A budget in milliseconds says how fast the code is only on a machine that runs at its usual speed. Once the
// full check ran while the machine was loaded: the allow path's p50 was 1.7 ms against its 1 ms, and is 0.33 ms on a
// performance core and 1.46 ms on an efficiency core, with the same code. So a budget is judged against a fixed piece
// of work timed at the same moment: as many times slower as that runs, as many times longer the budget. Never shorter.
// What is budgeted must be of the same kind as the ruler: this one computes. Work that reads and writes files is slowed
// by other things (journeys.test.mjs, E1, times the same step with the files free).

const text = JSON.stringify(Array.from({ length: 400 }, (_, index) => ({ id: index, name: `tool_${index}`, path: `/work/project/src/f${index}.ts`, flags: [index % 2 === 0, index % 3 === 0] })));
/** The ruler: parses and searches a fixed text. Its time in milliseconds. */
export function ruler() {
  const started = performance.now();
  for (let round = 0; round < 4; round++) { if (JSON.parse(text).length + text.indexOf(`tool_${399 - round}`) < 0) throw new Error("unreachable"); }
  return performance.now() - started;
}
/** The ruler's usual time: its p50 on a performance core of the machine the budgets were set on (Apple M-series). */
const USUAL = 0.47;
for (let round = 0; round < 200; round++) ruler();

/** How many times slower than usual the ruler ran, from its times: 1 at the least. The p50, as the budgets take. */
export function slower(times) {
  const sorted = [...times].sort((a, b) => a - b);
  return Math.max(1, sorted[Math.floor(sorted.length / 2)] / USUAL);
}
/** How many times slower than usual this thread computes now. */
export const pace = (samples = 100) => slower(Array.from({ length: samples }, ruler));

/** How long `work` took on the clock, in milliseconds: for a budget that is then judged against the ruler. */
export function timed(work) { const started = performance.now(); work(); return performance.now() - started; }

const used = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
/** This thread's processor time so far, in milliseconds: for a test that compares the work of two sizes. */
export const processorTime = used;
/**
 * Runs `work` and fails when it took more than `budget` milliseconds of this thread's processor time, on a machine at
 * its usual speed: for work that must not grow (a huge input, a deep nesting). Processor time, so that what else the
 * machine does is not counted; the ruler before and after, so that a slow core is. Returns what `work` gives.
 */
export async function quick(budget, work, what = "it") {
  const before = pace();
  const started = used();
  const result = await work();
  const took = used() - started;
  const slow = Math.max(before, pace());
  if (took >= budget * slow) throw new Error(`${what} took ${took.toFixed(0)} ms of processor time, more than ${budget} ms, on a machine running ${slow.toFixed(1)} times slower than usual`);
  return result;
}
