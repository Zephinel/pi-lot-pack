// The background programs of phase 5: pr and runtime only in a trusted folder, the user's own commands only
// once allowed, or said when they first run.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { allowedPath, readChoices } from "../allowed.ts";
import { words } from "../copy.ts";
import { checksOf, createExtras } from "../extras.ts";
import { DEFAULTS } from "../settings.ts";
import { nextTurn, tick } from "../../../test/support/time.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";

const TOLD = Symbol.for("super-footer.told-commands");
const flush = () => tick();

/** Timers run by hand. */
function clock() {
  let now = 0;
  const waiting = [];
  return {
    later: (work, ms) => { const timer = { at: now + ms, work }; waiting.push(timer); return timer; },
    cancel: (timer) => { const at = waiting.indexOf(timer); if (at >= 0) waiting.splice(at, 1); },
    async pass(ms) {
      now += ms;
      for (;;) {
        const due = waiting.filter((timer) => timer.at <= now).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        waiting.splice(waiting.indexOf(due), 1);
        due.work();
        await flush();
      }
    },
    get pending() { return waiting.length; },
  };
}

const K8S = ["kubectl", "config", "current-context"];

function harness({ settings = {}, repositoryTrusted = false, folderTrusted = false, inRepository = true, has = () => false, outputs = {}, choices, exec } = {}) {
  delete globalThis[TOLD];
  const agentDir = temporarySync("super-footer-extras-");
  if (choices !== undefined) { mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true }); writeFileSync(allowedPath(agentDir), typeof choices === "string" ? choices : JSON.stringify(choices)); }
  const time = clock();
  const runs = [];
  const notices = [];
  let current = { ...DEFAULTS, ...settings };
  const extras = createExtras({
    exec: exec ?? (async (command, args) => {
      runs.push([command, ...args].join(" "));
      const stdout = outputs[command] ?? "out\n";
      return { stdout, code: 0, killed: false, truncated: false };
    }),
    cwd: agentDir,
    agentDir,
    settings: () => current,
    repositoryTrusted: () => repositoryTrusted,
    folderTrusted: () => folderTrusted,
    inRepository: () => inRepository,
    has,
    notify: (text, level) => notices.push([text, level]),
    changed: () => {},
    later: time.later,
    cancel: time.cancel,
  }, words);
  return {
    extras, time, runs, notices, agentDir,
    set: (next) => { current = { ...current, ...next }; },
    allowedFile: allowedPath(agentDir),
    done: () => { extras.dispose(); rmSync(agentDir, { recursive: true, force: true }); },
  };
}

const withCommand = (over = {}) => ({
  custom: { k8s: { cmd: K8S, every: 30, tone: "muted" } },
  rows: [{ left: ["custom.k8s"], right: ["*"] }],
  ...over,
});

test("ask (the default): a new command does not run, is said once, and shows that it waits", async () => {
  const pi = harness({ settings: withCommand() });
  pi.extras.update();
  pi.extras.update();
  await pi.time.pass(60_000);
  assert.deepEqual(pi.runs, []);
  assert.deepEqual(pi.notices, [[words.notices.commandWaits("custom.k8s", "kubectl config current-context", 30), "warning"]]);
  assert.equal(pi.extras.customShown().get("k8s"), "not allowed");
  assert.equal(existsSync(pi.allowedFile), false, "waiting writes nothing");
  pi.done();
});

test("allowed from the page, it runs every interval and shows its first line; taken back, it stops", async () => {
  const pi = harness({ settings: withCommand(), outputs: { kubectl: "\n  prod-eu  \nmore\n" } });
  pi.extras.update();
  pi.extras.allow(K8S, true);
  assert.deepEqual(JSON.parse(readFileSync(pi.allowedFile, "utf8")), { mode: "ask", commands: [K8S], seen: [] });
  await pi.time.pass(0);
  assert.deepEqual(pi.runs, ["kubectl config current-context"]);
  assert.deepEqual(pi.extras.customShown().get("k8s"), { text: "prod-eu", tone: "muted" });
  await pi.time.pass(30_000);
  assert.equal(pi.runs.length, 2);
  pi.extras.allow(K8S, false);
  await pi.time.pass(120_000);
  assert.equal(pi.runs.length, 2, "nothing runs once taken back");
  assert.equal(pi.extras.customShown().get("k8s"), "not allowed");
  assert.equal(pi.time.pending, 0);
  pi.done();
});

test("taken back in another Pi window, it does not run again here", async () => {
  const pi = harness({ settings: withCommand() });
  pi.extras.update();
  pi.extras.allow(K8S, true);
  await pi.time.pass(0);
  assert.equal(pi.runs.length, 1);
  // The other window writes the file; this one is not told.
  writeFileSync(pi.allowedFile, JSON.stringify({ mode: "ask", commands: [], seen: [] }));
  await pi.time.pass(120_000);
  assert.equal(pi.runs.length, 1, "nothing runs once taken back");
  assert.equal(pi.extras.customShown().get("k8s"), "not allowed");
  assert.equal(pi.time.pending, 0, "its poll is gone");
  pi.done();
});

test("a command allowed once is not allowed with other words, and a changed interval makes one new run", async () => {
  const pi = harness({ settings: withCommand() });
  pi.extras.allow(K8S, true);
  await pi.time.pass(0);
  pi.set({ custom: { k8s: { cmd: [...K8S, "--extra"], every: 30, tone: "muted" } } });
  pi.extras.update();
  assert.equal(pi.extras.customShown().get("k8s"), "not allowed");
  pi.set({ custom: { k8s: { cmd: K8S, every: 10, tone: "muted" } } });
  pi.extras.update();
  await pi.time.pass(0);
  await pi.time.pass(10_000);
  assert.equal(pi.runs.length, 3, "the first run, then the new one and one more 10 seconds later");
  pi.done();
});

test("notify: a new command runs at once and is said once; it is kept as seen, not as allowed, so back in ask it waits", async () => {
  const pi = harness({ settings: withCommand(), choices: { mode: "notify", commands: [] } });
  pi.extras.update();
  await pi.time.pass(0);
  assert.deepEqual(pi.runs, ["kubectl config current-context"]);
  assert.deepEqual(pi.notices, [[words.notices.commandRuns("custom.k8s", "kubectl config current-context", 30), "warning"]]);
  const choices = readChoices(pi.allowedFile);
  assert.deepEqual([choices.mode, [...choices.allowed], [...choices.seen]], ["notify", [], [JSON.stringify(K8S)]]);
  delete globalThis[TOLD];
  pi.extras.update();
  assert.equal(pi.notices.length, 1, "a later start finds it seen");
  pi.extras.setMode("ask");
  await pi.time.pass(60_000);
  assert.equal(pi.runs.length, 1, "back in ask, a command only seen waits for a yes");
  assert.equal(pi.extras.customShown().get("k8s"), "not allowed");
  pi.done();
});

test("a file of allowed commands that is not JSON allows nothing and is never written over, by the page or by notify", async () => {
  const broken = '{"mode":"notify","commands":[["date"],]}';
  const pi = harness({ settings: withCommand(), choices: broken });
  pi.extras.update();
  await pi.time.pass(60_000);
  assert.deepEqual(pi.runs, [], "unreadable: nothing allowed, and the mode is ask");
  assert.throws(() => pi.extras.allow(K8S, true));
  assert.throws(() => pi.extras.setMode("ask"));
  assert.equal(readFileSync(pi.allowedFile, "utf8"), broken);
  pi.done();
});

test("dispose stops a program still running", async () => {
  let signal;
  const pi = harness({ settings: withCommand(), choices: { commands: [K8S] }, exec: (_command, _args, how) => { signal = how.signal; return new Promise(() => {}); } });
  pi.extras.update();
  await pi.time.pass(0);
  assert.equal(signal?.aborted, false, "it runs");
  pi.extras.dispose();
  assert.equal(signal.aborted, true);
  pi.done();
});

test("a command no row places, or the settings hide, neither runs nor is said", async () => {
  for (const settings of [withCommand({ rows: [{ left: ["cwd"], right: ["*"] }] }), withCommand({ hide: ["custom.k8s"] })]) {
    const pi = harness({ settings, choices: { mode: "notify" } });
    pi.extras.update();
    await pi.time.pass(60_000);
    assert.deepEqual([pi.runs, pi.notices], [[], []]);
    pi.done();
  }
});

test("pr and runtime run only in a trusted folder; runtime is asked once, pr again each minute", async () => {
  const rows = [{ left: ["pr", "runtime"], right: ["*"] }];
  const outputs = { gh: JSON.stringify({ number: 42, isDraft: false, statusCheckRollup: [{ conclusion: "SUCCESS" }] }), node: "v22.11.0\n" };
  const untrusted = harness({ settings: { rows }, has: (name) => name === "package.json", outputs });
  untrusted.extras.update();
  await untrusted.time.pass(120_000);
  assert.deepEqual(untrusted.runs, []);
  untrusted.done();

  const pi = harness({ settings: { rows }, repositoryTrusted: true, folderTrusted: true, has: (name) => name === "package.json", outputs });
  pi.extras.update();
  await pi.time.pass(0);
  pi.extras.update();
  pi.extras.update();
  await pi.time.pass(0);
  assert.deepEqual(pi.extras.runtime, { name: "node", version: "22.11.0" });
  assert.deepEqual(pi.extras.pr, { number: 42, draft: false, checks: "passed" });
  await pi.time.pass(60_000);
  assert.deepEqual(pi.runs.filter((run) => run.startsWith("node")), ["node --version"], "asked once, not after every update");
  assert.equal(pi.runs.filter((run) => run.startsWith("gh")).length, 2);
  pi.set({ rows: [{ left: ["cwd"], right: ["*"] }] });
  pi.extras.update();
  assert.deepEqual([pi.extras.runtime, pi.extras.pr], [undefined, undefined]);
  await pi.time.pass(120_000);
  assert.equal(pi.runs.length, 3, "nothing more once no row places them");
  pi.done();
});

test("pr outside a repository and runtime in a folder with no mark run nothing", async () => {
  const pi = harness({ settings: { rows: [{ left: ["pr", "runtime"], right: ["*"] }] }, repositoryTrusted: true, folderTrusted: true, inRepository: false });
  pi.extras.update();
  await pi.time.pass(0);
  assert.deepEqual([pi.runs, pi.extras.runtime], [[], undefined]);
  pi.done();
});

test("gh's checks as one word: a failure wins, then anything not done, then passed", () => {
  assert.equal(checksOf([]), undefined);
  assert.equal(checksOf(undefined), undefined);
  assert.equal(checksOf([{ conclusion: "SUCCESS" }, { state: "SUCCESS" }, { conclusion: "SKIPPED" }]), "passed");
  assert.equal(checksOf([{ conclusion: "SUCCESS" }, { status: "IN_PROGRESS" }]), "running");
  assert.equal(checksOf([{ state: "PENDING" }, { conclusion: "FAILURE" }]), "failed");
  assert.equal(checksOf([{ state: "ERROR" }]), "failed");
});

test("dispose stops every program and timer", async () => {
  const pi = harness({ settings: withCommand({ rows: [{ left: ["custom.k8s", "pr"], right: ["*"] }] }), repositoryTrusted: true, choices: { mode: "notify" } });
  pi.extras.update();
  await pi.time.pass(0);
  pi.extras.dispose();
  assert.equal(pi.time.pending, 0);
  const before = pi.runs.length;
  await pi.time.pass(120_000);
  assert.equal(pi.runs.length, before);
  rmSync(pi.agentDir, { recursive: true, force: true });
});

test("a poll never waits past Node's timer limit: a longer or broken interval waits the longest, never 1 ms", async () => {
  const { createPoll, LONGEST, within } = await import("../poll.ts");
  assert.deepEqual([within(5_000), within(3_000_000_000), within(-1), within(Number.NaN), within(Number.POSITIVE_INFINITY)], [5_000, LONGEST, 0, LONGEST, LONGEST]);
  const waits = [];
  const poll = createPoll({ run: async () => "x", changed: () => {}, every: 3_000_000 * 1000, later: (work, ms) => { waits.push(ms); return {}; }, cancel: () => {} });
  poll.request();
  assert.deepEqual(waits, [0]);
  poll.dispose();
  const real = createPoll({ run: async () => "x", changed: () => {}, every: 3_000_000 * 1000, later: (work, ms) => { waits.push(ms); if (ms === 0) nextTurn(work); return {}; }, cancel: () => {} });
  real.request();
  await flush(); await flush(); await flush();
  assert.equal(waits.at(-1), LONGEST, "after a run, the next wait is the longest, not 1 ms");
  real.dispose();
});

test("the file of allowed commands keeps the keys it does not know", () => {
  const dir = temporarySync("super-footer-keys-");
  const file = join(dir, "allowed.json");
  writeFileSync(file, JSON.stringify({ note: "mine", commands: [] }));
  return import("../allowed.ts").then(({ changeChoices }) => {
    changeChoices(file, (next) => { next.allowed.add(JSON.stringify(K8S)); });
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { note: "mine", commands: [K8S], mode: "ask", seen: [] });
    rmSync(dir, { recursive: true, force: true });
  });
});
