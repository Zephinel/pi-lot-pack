// Each finding as a test.
import assert from "node:assert/strict";
import { chmodSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { evaluate } from "../../src/permissions/evaluate/index.ts";
import { createAuditLog } from "../../src/permissions/audit-log.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { createSettingsStore, FORMAT } from "../../src/permissions/storage/settings.ts";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { fakeEnvironment, HOME, PROJECT, rulesFor } from "./support/corpus-fixture.mjs";
import { temporarySync } from "../support/temporary.mjs";

const saved = (box, level = "balanced") => {
  const store = createSettingsStore(layoutOf(box.runtimeDir));
  store.commit([{ path: ["level"], value: level }]);
  return store;
};

test("a recovery page opened before another window recovered does not take away what that window saved since", async () => {
  for (const button of ["Start again with the default settings", "Restore the last saved settings"]) {
    const box = await machine();
    saved(box);
    chmodSync(box.settings, 0o000);
    const a = await startPi(box);
    const b = await startPi(box, { sessionId: "b" });
    try {
      const pick = async (_title, options) => {
        assert.equal(b.permissions.rules.recover("backup"), true);
        assert.equal((await b.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["cat"], decision: "deny" } })).saved, true);
        return options.find((option) => option === (button.startsWith("Start") ? "Yes" : button));
      };
      await (button.startsWith("Start") ? a.page("", button, pick) : a.page("", pick, button));
      a.permissions.rules.checkStale(true);
      assert.equal((await a.bash("cat README.md"))?.block, true, `${button}: the other window's deny holds`);
      assert.match(readFileSync(box.settings, "utf8"), /"cat"/);
      assert.match(readFileSync(layoutOf(box.runtimeDir).backup, "utf8"), /"cat"/, "and the backup still has it");
    } finally { await a.fire("session_shutdown"); await b.fire("session_shutdown"); }
  }
});

test("both recoveries leave usable settings alone and leave a newer format alone", async () => {
  const box = await machine();
  const store = saved(box, "strict");
  const before = readFileSync(box.settings, "utf8");
  assert.equal(store.startAgain(), true);
  assert.equal(store.restore(), true);
  assert.equal(readFileSync(box.settings, "utf8"), before);
  const newer = JSON.stringify({ format: FORMAT + 1 });
  writeFileSync(box.settings, newer);
  assert.equal(store.startAgain(), false);
  assert.equal(store.restore(), false);
  assert.equal(readFileSync(box.settings, "utf8"), newer);
});

test("a question already open does not let its call run once the settings cannot be used; a no is still a no", async () => {
  for (const [choice, reason] of [["Allow once", /cannot be read/], ["Deny", /The user said no/]]) {
    const box = await machine();
    await trusting(box);
    const { state } = layoutOf(box.runtimeDir);
    const pi = await startPi(box);
    pi.ui.answer = (_title, options) => { chmodSync(state, 0o000); return options.find((option) => option.startsWith(choice)); };
    try {
      const result = await pi.bash("npm test");
      assert.equal(result?.block, true, choice);
      assert.match(result.reason, reason);
    } finally { chmodSync(state, 0o755); await pi.fire("session_shutdown"); }
  }
});

test("a question waiting behind another is not shown or answered through once the settings cannot be used", async () => {
  const box = await machine();
  await trusting(box);
  const { state } = layoutOf(box.runtimeDir);
  const pi = await startPi(box);
  let shown = 0;
  pi.ui.answer = (_title, options) => { shown++; chmodSync(state, 0o000); return options.find((option) => option.startsWith("Allow once")); };
  try {
    const [first, second] = await Promise.all([pi.bash("npm test"), pi.bash("make build")]);
    assert.equal(first?.block, true);
    assert.equal(second?.block, true);
    assert.equal(shown, 1, "the second was never put to the user");
  } finally { chmodSync(state, 0o755); await pi.fire("session_shutdown"); }
});

test("starting again replaces the extension's own copy quietly; a copy someone changed is still kept and told", async () => {
  for (const changed of [false, true]) {
    const box = await machine();
    saved(box, "strict");
    const { copy, root } = layoutOf(box.runtimeDir);
    if (changed) writeFileSync(copy, "{ \"changed\": true }\n");
    chmodSync(box.settings, 0o000);
    const pi = await startPi(box);
    try {
      await pi.page("", "Start again with the default settings", "Yes");
      const told = pi.ui.notices.filter((notice) => /did not match/.test(notice.message));
      assert.equal(told.length, changed ? 1 : 0, `changed: ${changed}`);
      assert.equal(readdirSync(root).filter((name) => name.startsWith("settings.rejected.")).length, changed ? 1 : 0);
      assert.equal(readFileSync(copy, "utf8"), readFileSync(box.settings, "utf8"));
    } finally { await pi.fire("session_shutdown"); }
  }
});
// Pi once froze, past Ctrl-C and SIGTERM. A file that could not be read
// was read again at each look and made a new version, a question found itself out of date, and was judged and asked again.
// Each test runs in a worker with a limit: the loop never gives the event loop a turn, so no timer in it would fire.
// The limit is on the work done, not on the clock (test/support/worker-limit.mjs): about 2 seconds of it are needed.
const inWorker = async (name) => {
  const { Worker } = await import("node:worker_threads");
  const { limited } = await import("../support/worker-limit.mjs");
  const worker = new Worker(new URL("./support/question-loop.mjs", import.meta.url), { workerData: { name } });
  const limit = limited(worker, name, { cpuSeconds: 30, clockSeconds: 600 });
  const result = new Promise((resolve, reject) => {
    worker.once("message", (given) => { void worker.terminate(); resolve(given); });
    worker.once("error", reject);
    // A worker that ended without a word has checked nothing: after its message this does nothing.
    worker.once("exit", (code) => reject(new Error(`${name}: the worker ended (${code}) without a result`)));
  });
  return Promise.race([result, limit.over]).finally(limit.stop);
};

test("a question is shown and answered while grants cannot be read; the version moves only when something changed", async () => {
  const result = await inWorker("grants");
  assert.equal(result.allowed, true);
  assert.equal(result.shown, 1);
  assert.equal(result.versionMoved, false, "looking again at a file still broken is no change");
  assert.equal(result.afterMend, true, "mended, it is read again and is a change");
});

test("a question waiting behind another settles while the settings cannot be used", async () => {
  const result = await inWorker("paused");
  assert.equal(result.settled, true);
  assert.equal(result.allowedByAnswer, false);
});

test("two calls with one id in one millisecond each keep their own result, in memory and in the file", async (t) => {
  const directory = temporarySync("plp-review-log-");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const log = createAuditLog({ directory });
  const time = "2026-11-05T12:00:00.000Z";
  const decision = (summary) => ({ time, session: "s", call: "c", tool: "bash", outcome: "allow", decision: "allow", reason: "readonly-command", by: "default", summary });
  const result = (code) => ({ kind: "result", time, started: time, ms: 0, session: "s", call: "c", error: code !== 0, command: { where: "inside", end: "exited", code } });
  log.record(decision("first")); log.record(result(0));
  log.record(decision("second")); log.record(result(1));
  const seen = (entries) => entries.map((entry) => [entry.summary, entry.result?.command.code]);
  const want = [["first", 0], ["second", 1]];
  assert.deepEqual(seen(log.recent()), want);
  assert.deepEqual(seen(await log.latest(10)), want);
  await log.flush();
  assert.deepEqual(seen(await createAuditLog({ directory }).latest(10)), want, "read back by a later process");
});

// What was asked about and what was saved differed.
test("an import that names one folder twice, through a link: what it gives is asked about, and a no gives nothing", async () => {
  for (const [first, second, asks] of [["blocked", "read-and-change", true], ["read-and-change", "blocked", false]]) {
    const box = await machine();
    await trusting(box);
    const alias = join(box.root, "work", "alias");
    symlinkSync(box.outside, alias);
    const file = join(box.root, "rules.json");
    writeFileSync(file, JSON.stringify({ kind: "pi-permissions", version: 1, level: "balanced", rules: { directories: [{ path: box.project, access: "read-and-change" }, { path: alias, access: first }, { path: box.outside, access: second }], commands: [], tools: [] } }));
    const pi = await startPi(box);
    pi.ui.agree = false;
    await pi.command(`import ${file}`);
    assert.equal(pi.ui.confirms.length, asks ? 1 : 0, `${first} then ${second}`);
    const saved = pi.permissions.rules.current().rules.directories.find((item) => item.path === box.outside && !item.baseline && !item.shared);
    assert.equal(saved?.access, asks ? undefined : "blocked", "a no gives nothing; a stricter one is saved without asking");
    await pi.fire("session_shutdown");
  }
});
