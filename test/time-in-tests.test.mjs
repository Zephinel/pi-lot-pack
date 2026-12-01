// No test judges by the clock (test/support/time.mjs says why and what to use). This is a guard against doing so by
// mistake, not a proof: it reads the text, and JavaScript can reach a clock in ways no text shows (a known limit). This scans every test file and its
// support files, of every extension: a timer set, a time measured, a date a little after now, a test's own time limit.
// Only the helpers in test/support/ read the clock or set a timer.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import test from "node:test";

const ROOTS = ["test", ...readdirSync("extensions").map((name) => join("extensions", name, "test"))];
const files = ROOTS.flatMap((root) => { try { return readdirSync(root, { recursive: true }).map((name) => join(root, String(name))); } catch { return []; } })
  .filter((file) => file.endsWith(".mjs") && !file.startsWith(join("test", "support") + sep) && file !== join("test", "time-in-tests.test.mjs"));

/**
 * What a line may not hold, and what to use. The first six are names, not ways of calling them: a clock or a timer under
 * another name (an import renamed, a function handed on) is the same clock (six spellings passed
 * rules that matched calls). What stays unseen: a name put together (`globalThis["set" + "Timeout"]`), and a date handed on by a helper of the test's own in a form not listed.
 */
const RULES = [
  [/\bperformance\b|\bhrtime\b|node:perf_hooks|\buptime\b|\b(?:thread)?[cC]puUsage\b/, "a clock: count what is done, or compare processor time (quick or processorTime of support/pace.mjs)"],
  [/new Date\(\)\s*\.(?:getTime|valueOf)\(|[-+(]\s*new Date\(\s*\)\s*[-);]|Number\(\s*new Date\(\s*\)/, "the time now as a number: the code takes its `now`, or t.mock.timers"],
  [/node:timers|\bscheduler\b/, "a timer: until, stays, ends or tick of test/support/time.mjs, or t.mock.timers"],
  [/\bset(?:Immediate)\b|\bclearImmediate\b/, "a turn of the event loop: tick or nextTurn of test/support/time.mjs (a loop of turns that is counted is a wait: until)"],
  [/\bAtomics\b/, "a wait that lets nothing else run: askedWaits or meanwhile of test/support/another-window.mjs"],
  [/=>\s*Date\.now\(\)\s*[;,)]|\bDate\.now\b(?!\()/, "a clock of the test's own, or the real one put aside: the code takes its `now`, or t.mock.timers"],
  [/\bset(?:Timeout|Interval)\(/, "a timer: until, stays, ends or tick of test/support/time.mjs, or t.mock.timers"],
  [/\bperformance\.now\(\)/, "a time measured: count what is done, or compare processor time (support/pace.mjs)"],
  // A date some time before now, as a fixture has it (`new Date(Date.now() - ago)`), is no measure.
  [/(?<!new Date\()\bDate\.now\(\)\s*(?:-\s*[A-Za-z_$]|[<>])/, "a time measured or a limit on the clock: until, stays or ends"],
  [/-\s*Date\.now\(\)/, "a time measured: until, stays or ends"],
  [/\bDate\.now\(\)\s*\+\s*(?!\d[\d_]*\s*\*)(\d[\d_]*)\b/, "a date a little after now: give the code the date (t.mock.timers, or its `now`)", (found) => Number(found[1].replaceAll("_", "")) < 3_600_000],
  [/^\s*test\([^\n]*\{\s*timeout:/, "a test's own time limit: ends, or support/worker-limit.mjs"],
];
const found = (file) => readFileSync(file, "utf8").split("\n").flatMap((line, index) => {
  if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return [];
  return RULES.filter(([pattern, , counts]) => { const match = pattern.exec(line); return match && (!counts || counts(match)); }).map(([, use]) => `${file}:${index + 1}: ${use}\n    ${line.trim().slice(0, 160)}`);
});

test("no test sets a timer, measures a time or sets a date a little after now", () => {
  assert.ok(files.length > 60, `${files.length} test files found`);
  const lines = files.flatMap(found);
  assert.equal(lines.length, 0, `\n${lines.join("\n")}`);
});

test("the scan finds what it is for", () => {
  const lines = (text) => RULES.filter(([pattern, , counts]) => { const match = pattern.exec(text); return match && (!counts || counts(match)); }).length;
  for (const wrong of [
    "const clock = () => Number(new Date());", "const up = process.uptime();", "const cpu = process.threadCpuUsage();", "const t0 = +new Date();",
    "for (let i = 0; i < 1000; i++) await new Promise(setImmediate);", "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);",
    'import { performance as stopwatch } from "node:perf_hooks";', "const start = process.hrtime.bigint();", "export const clock = () => Date.now();", "const clock = Date.now;",
    'import { setTimeout as timer } from "node:timers";', 'import { setTimeout as sleep } from "node:timers/promises";', "await scheduler.wait(20);",
    "await new Promise((done) => setTimeout(done, 20));", "const timer = setInterval(() => ticks++, 1);", "assert.ok(performance.now() - started < 1000);", "if (Date.now() - started > 5000) fail();", "for (const end = Date.now() + 5000; Date.now() < end;) {}", "expiresAt: new Date(Date.now() + 400)", 'test("x", { timeout: 300_000 }, async () => {'])
    assert.ok(lines(wrong) > 0, wrong);
  for (const right of ["const old = new Date(Date.now() - 60_000);", "time: new Date(Date.now() - ago).toISOString()", "expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)", "usedAt: Date.now()", "t.mock.timers.enable({ apis: [\"setTimeout\"] });", "await go(\"npm test\", { timeout: 0.01 });", "expiresAt: Date.now() + 86_400_000"])
    assert.equal(lines(right), 0, right);
});
