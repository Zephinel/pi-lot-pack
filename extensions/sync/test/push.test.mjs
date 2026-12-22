// When a running Pi pushes its sessions: marks after turns gathered into one push, a push that found another sync
// running tried again later, and the last push when Pi quits, for as long as the one who waits allows. No test waits
// on the clock: the later try and the deadline are given by the test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { getAgentDir } from "@earendil-works/pi-coding-agent";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { settled, until } from "../../../test/support/time.mjs";
import { updateConfig } from "../config.ts";
import { gitDriver } from "../drivers/git.ts";
import { createPusher, deadlineAfter, folderOfFile, retryAfter } from "../push.ts";
import { pushSessions } from "../service.ts";
import { syncSessions } from "../session-run.ts";
import { folderOf } from "../sessions.ts";
import { holdRunLock } from "./lock.mjs";

/** A promise and what keeps it. */
function later() {
  let keep;
  const promise = new Promise((resolve) => { keep = resolve; });
  return { promise, keep };
}

/** A pusher whose pushes the test answers, and whose later try the test makes. */
function harness() {
  const pushes = [];
  const waiting = [];
  const pusher = createPusher({
    push: (folders, signal) => {
      const answer = later();
      pushes.push({ folders, signal, answer: answer.keep });
      return answer.promise;
    },
    later: (run) => {
      const one = { run, cancelled: false };
      waiting.push(one);
      return () => { one.cancelled = true; };
    },
  });
  return { pusher, pushes, waiting };
}

const settle = settled;

test("marks made while a push runs go in one push after it, with every folder marked", async () => {
  const { pusher, pushes } = harness();
  pusher.mark("a");
  assert.deepEqual(pushes.map((push) => push.folders), [["a"]]);
  pusher.mark("a");
  pusher.mark("b");
  pusher.mark("a");
  assert.equal(pushes.length, 1, "one push at a time");
  pushes[0].answer("done");
  await settle();
  assert.deepEqual(pushes.map((push) => push.folders), [["a"], ["a", "b"]]);
  pushes[1].answer("done");
  await settle();
  assert.equal(pushes.length, 2, "nothing marked: no push");
});

test("a push that found another sync running keeps its folders and is tried again later, with what was marked meanwhile", async () => {
  const { pusher, pushes, waiting } = harness();
  pusher.mark("a");
  pushes[0].answer("busy");
  await settle();
  assert.equal(waiting.length, 1);
  pusher.mark("b");
  await settle();
  assert.equal(pushes.length, 1, "a mark waits with the later try");
  waiting[0].run();
  assert.deepEqual(pushes[1].folders, ["a", "b"]);
  pushes[1].answer("busy");
  await settle();
  waiting[1].run();
  pushes[2].answer("done");
  await settle();
  assert.deepEqual(pushes.map((push) => push.folders), [["a"], ["a", "b"], ["a", "b"]]);
  assert.equal(waiting.length, 2, "done: nothing tried again");
});

test("a push that failed is not tried again; the next mark pushes", async () => {
  const pushes = [];
  const pusher = createPusher({
    push: (folders) => { pushes.push(folders); return pushes.length === 1 ? Promise.reject(new Error("gone")) : Promise.resolve("done"); },
    later: () => assert.fail("not busy"),
  });
  pusher.mark("a");
  await settle();
  assert.equal(pusher.state, "failed", "a push that threw failed");
  pusher.mark("b");
  await settle();
  assert.deepEqual(pushes, [["a"], ["b"]]);
});

test("a pusher says where its pushes stand: waiting while it tries again later, failed until those folders are pushed, then pushed; a watcher hears each push end until it stops", async () => {
  const { pusher, pushes, waiting } = harness();
  const heard = [];
  const stop = pusher.watch(() => heard.push(pusher.state));
  assert.equal(pusher.state, undefined, "nothing pushed yet");
  pusher.mark("a");
  assert.equal(pusher.state, undefined, "a push that runs changes nothing yet");
  pushes[0].answer("busy");
  await settle();
  assert.equal(pusher.state, "waiting");
  waiting[0].run();
  pushes[1].answer("failed");
  await settle();
  assert.equal(pusher.state, "failed");
  pusher.mark("b");
  pushes[2].answer("done");
  await settle();
  assert.equal(pusher.state, "failed", "a is still not pushed");
  pusher.mark("a");
  pushes[3].answer("done");
  await settle();
  assert.equal(pusher.state, "pushed");
  pusher.mark("a");
  pushes[4].answer("done");
  await settle();
  stop();
  pusher.mark("a");
  pushes[5].answer("failed");
  await settle();
  assert.deepEqual(heard, ["waiting", "failed", "failed", "pushed", "pushed"], "each push that ended, also with no change; none after stop");
});

test("quitting pushes what is marked once, in place of the later try, and tries nothing again", async () => {
  const { pusher, pushes, waiting } = harness();
  pusher.mark("a");
  pushes[0].answer("busy");
  await settle();
  const deadline = later();
  const flushed = pusher.flush(deadline.promise);
  assert.equal(waiting[0].cancelled, true);
  await settle();
  assert.deepEqual(pushes[1].folders, ["a"]);
  pushes[1].answer("busy");
  await flushed;
  assert.equal(waiting.length, 1, "busy when quitting: not tried again");
  assert.equal(pushes[1].signal.aborted, false);
});

test("quitting waits for the push that runs, then pushes what was marked during it", async () => {
  const { pusher, pushes } = harness();
  pusher.mark("a");
  pusher.mark("b");
  let done = false;
  const flushed = pusher.flush(later().promise).then(() => { done = true; });
  pushes[0].answer("done");
  await settle();
  assert.deepEqual(pushes.map((push) => push.folders), [["a"], ["b"]]);
  assert.equal(done, false);
  pushes[1].answer("done");
  await flushed;
});

test("quitting with nothing marked pushes nothing", async () => {
  const { pusher, pushes } = harness();
  await pusher.flush(later().promise);
  assert.equal(pushes.length, 0);
});

test("quitting with nothing ever pushed returns, also when its time has already run out", async () => {
  const { pusher, pushes } = harness();
  await pusher.flush(Promise.resolve());
  assert.equal(pushes.length, 0);
});

test("quitting returns at the deadline, and the push that runs is aborted", async () => {
  const { pusher, pushes } = harness();
  pusher.mark("a");
  const deadline = later();
  const flushed = pusher.flush(deadline.promise);
  await settle();
  assert.equal(pushes[0].signal.aborted, false);
  deadline.keep();
  await flushed;
  assert.equal(pushes[0].signal.aborted, true);
});

test("quitting stops at the deadline: a folder marked during the aborted push is not pushed after it", async () => {
  const { pusher, pushes } = harness();
  pusher.mark("a");
  pusher.mark("b");
  const deadline = later();
  const flushed = pusher.flush(deadline.promise);
  await settle();
  deadline.keep();
  await flushed;
  assert.equal(pushes[0].signal.aborted, true);
  pushes[0].answer("failed");
  await settle();
  assert.deepEqual(pushes.map((push) => push.folders), [["a"]], "no push after the deadline");
});

test("trying again pushes the folders whose last push failed, and nothing when none failed", async () => {
  const { pusher, pushes } = harness();
  pusher.again();
  assert.equal(pushes.length, 0);
  pusher.mark("a");
  pushes[0].answer("failed");
  pusher.mark("b");
  await settle();
  pushes[1].answer("done");
  await settle();
  assert.equal(pusher.state, "failed");
  pusher.again();
  assert.deepEqual(pushes[2].folders, ["a"], "only the one that failed");
  pushes[2].answer("done");
  await settle();
  assert.equal(pusher.state, "pushed");
  pusher.again();
  assert.equal(pushes.length, 3);
});

test("quitting tries the folders whose last push failed once more, with what is marked", async () => {
  const { pusher, pushes } = harness();
  pusher.mark("a");
  pushes[0].answer("failed");
  await settle();
  pusher.mark("b");
  const flushed = pusher.flush(later().promise);
  pushes[1].answer("done");
  await settle();
  assert.deepEqual(pushes[2].folders, ["a"]);
  pushes[2].answer("done");
  await flushed;
  assert.equal(pusher.state, "pushed");
});

test("sending a folder gives what the push that takes it did, a push that starts after it; while a later try waits it is busy at once, and that try takes it", async () => {
  const { pusher, pushes, waiting } = harness();
  pusher.mark("a");
  const sent = pusher.send("a");
  assert.equal(pushes.length, 1, "the push that runs started before the send");
  pushes[0].answer("done");
  await settle();
  assert.deepEqual(pushes[1]?.folders, ["a"], "the folder goes again, as it is now");
  let answer;
  void sent.then((one) => { answer = one; });
  await settle();
  assert.equal(answer, undefined, "not the push that started before it");
  pushes[1].answer("failed");
  assert.equal(await sent, "failed");
  await settle();
  assert.equal(pushes.length, 2, "a failed push is not tried again at once");
  assert.equal(pusher.state, "failed");

  // A send that finds another sync running is busy; the later try takes it, and a send meanwhile is busy at once.
  const busy = pusher.send("a");
  pushes[2].answer("busy");
  assert.equal(await busy, "busy");
  assert.equal(await pusher.send("b"), "busy");
  assert.equal(pushes.length, 3);
  waiting[0].run();
  assert.deepEqual(pushes[3].folders, ["a", "b"]);
  pushes[3].answer("done");
  await settle();
  assert.equal(pusher.state, "pushed", "a sent push that is done clears what failed before");
});

test("one whose send was answered can send or mark again at once: the next push starts; a push that found another sync running answers every send waiting, also one made during it", async () => {
  const { pusher, pushes } = harness();
  const first = pusher.send("a");
  pushes[0].answer("done");
  assert.equal(await first, "done");
  const second = pusher.send("b"); // in the same turn of the event loop as the answer, before the push is over
  await settle();
  assert.deepEqual(pushes[1]?.folders, ["b"], "not left for a later mark");
  pushes[1].answer("done");
  assert.equal(await second, "done");

  const before = pusher.send("c");
  await settle();
  const during = pusher.send("c");
  pushes[2].answer("busy");
  assert.deepEqual(await Promise.all([before, during]), ["busy", "busy"]);
});

test("a pusher left by another version of this file, with another shape, is not used", async () => {
  const { processPusher } = await import("../push.ts");
  const key = Symbol.for("pi-lot-pack.sync.session-pusher.v2");
  const kept = globalThis[key];
  delete globalThis[key];
  globalThis[Symbol.for("pi-lot-pack.sync.session-pusher")] = { mark: () => undefined };
  try {
    const one = processPusher({ push: async () => "done", later: () => () => undefined });
    assert.equal(typeof one.send, "function");
    assert.equal(processPusher({ push: async () => "failed", later: () => () => undefined }), one, "one per process");
  } finally {
    delete globalThis[Symbol.for("pi-lot-pack.sync.session-pusher")];
    globalThis[key] = kept;
  }
});

test("a later try comes after its time, and not once taken back", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runs = [];
  retryAfter(5_000)(() => runs.push("first"));
  const cancel = retryAfter(5_000)(() => runs.push("cancelled"));
  t.mock.timers.tick(4_999);
  assert.deepEqual(runs, []);
  cancel();
  t.mock.timers.tick(1);
  assert.deepEqual(runs, ["first"]);
});

test("a deadline is kept after its time, not before", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let kept = false;
  deadlineAfter(3_000).then(() => { kept = true; });
  t.mock.timers.tick(2_999);
  await settle();
  assert.equal(kept, false);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(kept, true);
});

test("a session's folder is the one Pi names in its own sessions folder, and none for a session kept elsewhere", () => {
  const agentDir = join("/home/me/.pi/agent");
  assert.equal(folderOfFile(agentDir, "/home/me/.pi/agent/sessions/--work-p--/2026-12-01T00-00-00-000Z_x.jsonl"), "--work-p--");
  assert.equal(folderOfFile(agentDir, "/home/me/.pi/agent/sessions/--work-p--/run/0/session.jsonl"), undefined, "below a folder");
  assert.equal(folderOfFile(agentDir, "/elsewhere/--work-p--/x.jsonl"), undefined, "another sessions folder");
  assert.equal(folderOfFile(agentDir, "/home/me/.pi/agent/sessions/x.jsonl"), undefined, "not in a folder");
  assert.equal(folderOfFile(agentDir, undefined), undefined, "no file");
});

// The sessions of a running Pi, with a Git repository here as the location.

const at = (second) => Date.UTC(2026, 11, 1, 0, 0, second);
const T = (second) => new Date(at(second)).toISOString();
const CWD = "/work/project";
const FOLDER = folderOf(CWD);
const ID = "01a2c0de-0000-7000-8000-000000000001";
const PATH = `${FOLDER}/2026-12-01T00-00-00-000Z_${ID}.jsonl`;
const header = (id = ID, cwd = CWD) => ({ type: "session", version: 3, id, timestamp: T(0), cwd });
const msg = (id, parentId, second) => ({ type: "message", id, parentId, timestamp: T(second), message: { role: "user", content: [{ type: "text", text: id }], timestamp: at(second) } });
const text = (first, ...entries) => [first, ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
const a1 = msg("a1", null, 1), a2 = msg("a2", "a1", 2);

/** `others`: more locations of each computer, by id. */
function world({ sessions = true, others = {} } = {}) {
  const root = temporarySync("sync-push-");
  const url = join(root, "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", url]);
  const options = { url, branch: "main" };
  const computer = (name) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    updateConfig(dir, (config) => ({ ...config, targets: { home: { type: "git", label: "Home", options, joined: [], ...(sessions ? { sessions: true } : {}) }, ...others } }));
    return {
      dir,
      write: (fileText, path = PATH) => { const file = join(dir, "sessions", ...path.split("/")); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, fileText); },
      read: () => readFileSync(join(dir, "sessions", ...PATH.split("/")), "utf8"),
      sync: () => syncSessions({ choice: true, agentDir: dir, targetId: "home", backend: gitDriver.create(options, { folder: join(dir, "work") }), message: "sessions" }),
    };
  };
  // An empty repository has no branch yet.
  const keys = () => {
    try { return execFileSync("git", ["--git-dir", url, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").filter(Boolean); } catch { return []; }
  };
  return { computer, keys };
}

test("two turns that both found another sync running are still pushed once it ends, with no turn after: the other computer gets the last", async () => {
  const { computer } = world();
  const a = computer("a"), b = computer("b");
  const running = [];
  const waiting = [];
  const pusher = createPusher({
    push: (folders, signal) => { const pushed = pushSessions(a.dir, folders, { message: "sessions", signal }); running.push(pushed); return pushed; },
    later: (run) => { waiting.push(run); return () => undefined; },
  });
  const release = await holdRunLock(a.dir);
  a.write(text(header(), a1));
  pusher.mark(FOLDER);
  assert.equal(await running[0], "busy");
  a.write(text(header(), a1, a2));
  pusher.mark(FOLDER);
  pusher.mark(FOLDER);
  assert.equal(running.length, 1, "the marks wait with the later try");
  await release();
  waiting[0]();
  assert.equal(await running[1], "done");
  const got = await b.sync();
  assert.deepEqual(got.brought.map((one) => one.path), [PATH]);
  assert.match(b.read(), /"id":"a2"/);
});

test("a push takes no lock where no location syncs sessions, and pushes only the folders asked for", async () => {
  const none = world({ sessions: false }).computer("a");
  none.write(text(header(), a1));
  const release = await holdRunLock(none.dir);
  assert.equal(await pushSessions(none.dir, [FOLDER], { message: "sessions" }), "done", "no lock asked for");
  await release();

  // Another repository that syncs no sessions, and a folder here that cannot.
  const spare = join(temporarySync("sync-push-spare-"), "spare.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", spare]);
  const drive = temporarySync("sync-push-drive-");
  const { computer, keys } = world({ others: {
    spare: { type: "git", label: "Spare", options: { url: spare, branch: "main" }, joined: [] },
    drive: { type: "fs", label: "Drive", options: { folder: drive }, joined: [], sessions: true },
  } });
  const a = computer("a");
  const other = `${folderOf("/work/other")}/2026-12-01T00-00-00-000Z_${ID}.jsonl`;
  a.write(text(header(), a1));
  a.write(text(header(ID, "/work/other"), a1), other);
  assert.equal(await pushSessions(a.dir, [FOLDER], { message: "sessions" }), "failed", "the folder here that syncs sessions could not take them");
  assert.deepEqual(keys(), [`_sync/sessions/${PATH}`]);
  assert.throws(() => execFileSync("git", ["--git-dir", spare, "rev-parse", "--verify", "main"], { stdio: "ignore" }), "nothing in the repository that syncs no sessions");
  assert.deepEqual(readdirSync(drive), [], "nothing in the folder here");
});

test("a push to a location that cannot be reached failed; one that can after it is done", async () => {
  const { computer } = world({ others: { gone: { type: "git", label: "Gone", options: { url: join(temporarySync("sync-push-gone-"), "missing.git"), branch: "main" }, joined: [], sessions: true } } });
  const a = computer("a");
  a.write(text(header(), a1));
  assert.equal(await pushSessions(a.dir, [FOLDER], { message: "sessions" }), "failed");
  // A Git location whose settings are not complete cannot be used at all.
  updateConfig(a.dir, (config) => ({ ...config, targets: { home: config.targets.home, broken: { type: "git", label: "Broken", options: {}, joined: [], sessions: true } } }));
  assert.equal(await pushSessions(a.dir, [FOLDER], { message: "sessions" }), "failed");
  updateConfig(a.dir, (config) => ({ ...config, targets: { home: config.targets.home } }));
  assert.equal(await pushSessions(a.dir, [FOLDER], { message: "sessions" }), "done");
});

test("a push aborted before it reaches a location pushes nothing there, and failed", async () => {
  const { computer, keys } = world();
  const a = computer("a");
  a.write(text(header(), a1));
  const controller = new AbortController();
  controller.abort();
  assert.equal(await pushSessions(a.dir, [FOLDER], { message: "sessions", signal: controller.signal }), "failed");
  assert.deepEqual(keys(), []);
});

test("Pi's turns and settled runs mark the session's folder; only quitting pushes the last, with a deadline", async () => {
  const marks = [];
  const flushes = [];
  globalThis[Symbol.for("pi-lot-pack.sync.session-pusher.v2")] = { mark: (folder) => marks.push(folder), flush: (deadline) => { flushes.push(deadline); return Promise.resolve(); } };
  const handlers = new Map();
  const { default: sync } = await import("../index.ts");
  sync({ registerCommand: () => undefined, on: (event, handler) => handlers.set(event, handler), events: { on() {}, emit() {} } });
  const ctx = (file) => ({ hasUI: false, ui: { notify: () => undefined }, sessionManager: { getSessionFile: () => file } });
  const file = join(getAgentDir(), "sessions", FOLDER, "2026-12-01T00-00-00-000Z_x.jsonl");
  handlers.get("turn_end")({ type: "turn_end" }, ctx(file));
  handlers.get("agent_settled")({ type: "agent_settled" }, ctx(file));
  handlers.get("turn_end")({ type: "turn_end" }, ctx(undefined));
  handlers.get("turn_end")({ type: "turn_end" }, ctx("/elsewhere/--x--/y.jsonl"));
  assert.deepEqual(marks, [FOLDER, FOLDER]);
  for (const reason of ["new", "resume", "fork", "reload"]) await handlers.get("session_shutdown")({ type: "session_shutdown", reason }, ctx(file));
  assert.equal(flushes.length, 0, "Pi goes on: a later try still comes");
  await handlers.get("session_shutdown")({ type: "session_shutdown", reason: "quit" }, ctx(file));
  assert.equal(flushes.length, 1);
  assert.ok(flushes[0] instanceof Promise);
});

test("the status line says where the pushes stand, and a hint names the session of this project another computer went on with, until something is said here", async () => {
  const { keepArrived } = await import("../place.ts");
  const { words } = await import("../copy.ts");
  const listeners = new Set();
  const fake = { state: undefined, mark: () => undefined, flush: () => Promise.resolve(), watch: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
  globalThis[Symbol.for("pi-lot-pack.sync.session-pusher.v2")] = fake;
  const handlers = new Map();
  const { default: sync } = await import("../index.ts");
  sync({ registerCommand: () => undefined, on: (event, handler) => handlers.set(event, handler), events: { on() {}, emit() {} } });
  const shown = [];
  const hints = [];
  const file = join(getAgentDir(), "sessions", FOLDER, "2026-12-01T00-00-00-000Z_x.jsonl");
  // Here as a pass puts it: the file, with its time, and that it came.
  const comes = async (path) => {
    const at_ = join(getAgentDir(), "sessions", ...path.split("/"));
    mkdirSync(dirname(at_), { recursive: true });
    writeFileSync(at_, text(a1, a2));
    utimesSync(at_, new Date(at(2)), new Date(at(2)));
    await keepArrived(getAgentDir(), { path, end: "a2", time: at(2), title: "fix the footer", split: false });
  };
  const targets = { home: { type: "git", label: "Home", options: { url: "none", branch: "main" }, joined: [], sessions: true } };
  updateConfig(getAgentDir(), (config) => ({ ...config, atStart: true, targets }));
  const ctx = (session = file, hasUI = true) => ({ hasUI, ui: { notify: () => undefined, setStatus: (key, value) => { if (key === "sync-sessions") shown.push(value); }, setWidget: (key, lines, options) => { assert.deepEqual([key, options], ["sync-continue", { placement: "belowEditor" }]); hints.push(lines?.[0]); } }, sessionManager: { getSessionFile: () => session, getEntry: (id) => (id === "a2" ? {} : undefined) } });
  /** Does `work`, and waits until the status, which is read from files first, was set again after it: the hint is set with it. */
  const redrawn = async (work) => { const before = shown.length; work(); await until(() => shown.length > before, "the status set again"); };
  const pushEnds = (state) => redrawn(() => { fake.state = state; for (const listener of listeners) listener(); });

  await redrawn(() => handlers.get("session_start")({ type: "session_start", reason: "resume" }, ctx()));
  assert.deepEqual(shown, [undefined], "nothing waits, nothing pushed yet");
  await comes(`${folderOf("/work/other")}/2026-12-01T00-00-00-000Z_${ID}.jsonl`);
  await pushEnds("pushed");
  assert.equal(hints.at(-1), undefined, "a session of another project");
  await comes(PATH);
  await pushEnds("pushed");
  assert.match(hints.at(-1), /^Newer session from another computer, 2026-(11-30|12-01) \d\d:\d\d: fix the footer \(ctrl\+alt\+c to continue\)$/);
  assert.equal(shown.at(-1), undefined, "said once");
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: {} }));
  await pushEnds("pushed");
  assert.equal(hints.at(-1), undefined, "no location syncs sessions now");
  updateConfig(getAgentDir(), (config) => ({ ...config, targets }));
  updateConfig(getAgentDir(), (config) => ({ ...config, atStart: false }));
  await pushEnds("pushed");
  assert.equal(hints.at(-1), undefined, "Sync when Pi starts is off");
  updateConfig(getAgentDir(), (config) => ({ ...config, atStart: true }));
  await pushEnds("pushed");
  assert.ok(hints.at(-1));
  await redrawn(() => handlers.get("before_agent_start")());
  assert.deepEqual([hints.at(-1), shown.at(-1)], [undefined, words.status.newerSession], "something was said: the status line keeps it");
  // The turn writes the session open here, which is then the newer one.
  writeFileSync(file, "");
  await pushEnds("pushed");
  assert.equal(shown.at(-1), words.status.newerSession);
  await pushEnds("waiting");
  assert.equal(shown.at(-1), words.status.pushWaiting, "what is not pushed first");
  await pushEnds("failed");
  assert.equal(shown.at(-1), words.status.pushFailed);

  // Opened here, it is no longer one that came.
  fake.state = "pushed";
  await redrawn(() => handlers.get("session_start")({ type: "session_start", reason: "resume" }, ctx(join(getAgentDir(), "sessions", ...PATH.split("/")))));
  assert.deepEqual([hints.at(-1), shown.at(-1)], [undefined, undefined]);

  // A session kept elsewhere has no project here; another session start watches with its own ctx only.
  handlers.get("session_shutdown")({ type: "session_shutdown", reason: "new" }, ctx());
  assert.equal(listeners.size, 0, "a session that ended no longer watches");
  await redrawn(() => handlers.get("session_start")({ type: "session_start", reason: "new" }, ctx("/elsewhere/--x--/y.jsonl")));
  await pushEnds("pushed");
  assert.equal(shown.at(-1), undefined);
  assert.equal(listeners.size, 1);
  handlers.get("session_shutdown")({ type: "session_shutdown", reason: "new" }, ctx());

  // Without a UI there is no status line to keep.
  handlers.get("session_start")({ type: "session_start", reason: "new" }, ctx(file, false));
  assert.equal(listeners.size, 0);

  updateConfig(getAgentDir(), (config) => ({ ...config, atStart: false }));
  // A session that ends before its status is read, or before the sync at its start ends, gets none; a session whose
  // ctx Pi no longer serves throws nothing out.
  const late = [];
  const ended = { ...ctx(), ui: { notify: () => undefined, setStatus: (key, value) => late.push([key, value]) } };
  handlers.get("session_start")({ type: "session_start", reason: "startup" }, ended);
  handlers.get("session_shutdown")({ type: "session_shutdown", reason: "new" }, ended);
  await settle();
  assert.deepEqual(late, []);
  const stale = { hasUI: true, ui: { notify: () => undefined, setStatus: () => { throw new Error("stale"); } }, sessionManager: { getSessionFile: () => { throw new Error("stale"); } } };
  handlers.get("session_start")({ type: "session_start", reason: "resume" }, stale);
  fake.state = "failed";
  for (const listener of listeners) listener();
  await settle();
  handlers.get("session_shutdown")({ type: "session_shutdown", reason: "new" }, stale);
  rmSync(join(getAgentDir(), "sessions"), { recursive: true });
});

test("/sync now tries the failed folders again after its sync, also with no location, but not when a location that syncs sessions failed in it", async () => {
  let agains = 0;
  globalThis[Symbol.for("pi-lot-pack.sync.session-pusher.v2")] = { state: "failed", mark: () => undefined, flush: () => Promise.resolve(), watch: () => () => undefined, again: () => { agains++; } };
  let command;
  const { default: sync } = await import("../index.ts");
  sync({ registerCommand: (_name, options) => { command = options; }, on: () => undefined, events: { on() {}, emit() {} } });
  const ui = { notify: () => undefined, setStatus: () => undefined };
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: {} }));
  await command.handler("now", { hasUI: true, ui });
  assert.equal(agains, 1, "no location: what failed was taken away or turned off");
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: { gone: { type: "git", label: "Gone", options: { url: join(temporarySync("sync-push-now-"), "missing.git"), branch: "main" }, joined: [], sessions: true } } }));
  await command.handler("now", { hasUI: true, ui });
  assert.equal(agains, 1, "the location failed again: no second try");
  const url = join(temporarySync("sync-push-now-"), "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", url]);
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: { home: { type: "git", label: "Home", options: { url, branch: "main" }, joined: [], sessions: true } } }));
  await command.handler("now", { hasUI: true, ui });
  assert.equal(agains, 2);
  // A location that syncs no sessions failed: the one that does took them.
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: { ...config.targets, files: { type: "git", label: "Files", options: { url: join(temporarySync("sync-push-now-"), "missing.git"), branch: "main" }, joined: [] } } }));
  await command.handler("now", { hasUI: true, ui });
  assert.equal(agains, 3);
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: {} }));
});

test("/sync session and its key add this session to the sessions that sync with each location that syncs them, then send it; a session already chosen leaves the choice as it is", async () => {
  const { words } = await import("../copy.ts");
  const { loadConfig } = await import("../config.ts");
  const sends = [];
  globalThis[Symbol.for("pi-lot-pack.sync.session-pusher.v2")] = { state: undefined, mark: () => assert.fail("a send, not a mark"), send: (folder) => { sends.push(folder); return pushSessions(getAgentDir(), [folder], { message: "sessions" }); }, flush: () => Promise.resolve(), watch: () => () => undefined, again: () => undefined };
  let command;
  const keys = new Map();
  const { default: sync } = await import("../index.ts");
  sync({ registerCommand: (_name, options) => { command = options; }, registerShortcut: (key, options) => keys.set(key, options), on: () => undefined, events: { on() {}, emit() {} } });
  assert.deepEqual([...keys.keys()], ["ctrl+alt+s", "ctrl+alt+c"]);
  assert.equal(keys.get("ctrl+alt+c").description, words.continueHelp);
  assert.equal(keys.get("ctrl+alt+s").description, words.sessionHelp);
  assert.deepEqual(command.getArgumentCompletions("").map((one) => one.value), ["now", "session", "continue"]);
  assert.deepEqual(command.getArgumentCompletions("s").map((one) => one.value), ["session"]);
  assert.equal(command.getArgumentCompletions("session"), null, "a whole choice offers nothing");

  const said = [];
  const ctx = (file) => ({ hasUI: true, cwd: CWD, ui: { notify: (text, type) => said.push([text, type]), setStatus: () => undefined }, sessionManager: { getSessionFile: () => file } });
  const name = `2026-12-01T00-00-00-000Z_${ID}.jsonl`;
  const file = join(getAgentDir(), "sessions", FOLDER, name);
  const path = `${FOLDER}/${name}`;
  const url = join(temporarySync("sync-push-session-"), "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", url]);
  const remoteKeys = () => { try { return execFileSync("git", ["--git-dir", url, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").filter(Boolean); } catch { return []; } };
  const other = `${folderOf("/work/other")}/x.jsonl`;
  const targets = {
    home: { type: "git", label: "Home", options: { url, branch: "main" }, joined: [], sessions: { folders: [], files: [other] } },
    plain: { type: "git", label: "Plain", options: { url, branch: "main" }, joined: [] },
  };

  await command.handler("session", ctx(undefined));
  await keys.get("ctrl+alt+s").handler(ctx("/elsewhere/--x--/y.jsonl"));
  // No location that can hold sessions; and one that can, with no screen to ask on.
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: { here: { type: "fs", label: "Here", options: { folder: join(temporarySync("sync-push-here-"), "f") }, joined: [] } } }));
  await command.handler("session", ctx(file));
  // A folder on a drive, whose mount point is kept as a share's is: not offered.
  const drive = temporarySync("sync-push-drive-");
  mkdirSync(join(drive, "usb", "pi"), { recursive: true });
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: { usb: { type: "fs", label: "USB", options: { folder: join(drive, "usb", "pi"), mount: join(drive, "usb") }, joined: [] } } }));
  await command.handler("session", ctx(file));
  // A network share that is not connected now is offered (here with no screen to ask on), as Git is.
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: { nas: { type: "fs", label: "NAS", options: { folder: join(drive, "nas", "pi"), mount: join(drive, "nas"), share: true }, joined: [] } } }));
  await command.handler("session", { ...ctx(file), hasUI: false });
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: { plain: targets.plain } }));
  await command.handler("session", { ...ctx(file), hasUI: false });
  assert.deepEqual(said.splice(0), [[words.session.notSaved, "warning"], [words.session.elsewhere, "warning"], [words.session.nowhere, "warning"], [words.session.nowhere, "warning"], [words.session.off, "warning"], [words.session.off, "warning"]]);
  // With none that syncs sessions yet, the user is asked which, once, with what it means; going back changes nothing.
  const asked = [];
  const asking = (answer) => ({ ...ctx(file), ui: { ...ctx(file).ui, select: async (title, options) => { asked.push([title, options]); return answer; } } });
  await command.handler("session", asking(undefined));
  assert.deepEqual(asked.splice(0), [[`${words.session.which}\n\n${words.session.whichSecrets}`, ["Plain"]]]);
  assert.deepEqual([said.splice(0), loadConfig(getAgentDir()).config.targets.plain.sessions], [[], undefined]);
  await command.handler("session", asking("Plain"));
  assert.deepEqual(said.splice(0), [[words.session.nextTurn(["Plain"]), "info"]]);
  assert.deepEqual(loadConfig(getAgentDir()).config.targets.plain.sessions, { folders: [], files: [path] });

  // Not written yet: chosen, and the turn that writes it sends it.
  updateConfig(getAgentDir(), (config) => ({ ...config, targets }));
  await command.handler("session", ctx(file));
  assert.deepEqual(said.splice(0), [[words.session.nextTurn(["Home"]), "info"]]);
  assert.deepEqual(loadConfig(getAgentDir()).config.targets.home.sessions, { folders: [], files: [other, path] });
  assert.equal(loadConfig(getAgentDir()).config.targets.plain.sessions, undefined, "a location that syncs no sessions stays so");
  assert.deepEqual(remoteKeys(), []);

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text(header(), a1));
  updateConfig(getAgentDir(), (config) => ({ ...config, targets }));
  await keys.get("ctrl+alt+s").handler(ctx(file));
  assert.deepEqual(said.splice(0), [[words.session.sent(["Home"]), "info"]]);
  assert.deepEqual(remoteKeys(), [`_sync/sessions/${path}`]);

  // Already chosen, alone or with all sessions: the choice stays as it is, the settings file is not written, and the session is sent.
  const before = loadConfig(getAgentDir()).config.targets;
  const { statSync } = await import("node:fs");
  const { settingsPath } = await import("../paths.ts");
  const written = statSync(settingsPath(getAgentDir())).mtimeMs;
  writeFileSync(file, text(header(), a1, a2));
  await command.handler("session", ctx(file));
  assert.deepEqual(said.splice(0), [[words.session.sent([]), "info"]]);
  assert.deepEqual(loadConfig(getAgentDir()).config.targets, before);
  assert.equal(statSync(settingsPath(getAgentDir())).mtimeMs, written, "not written");
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: { home: { ...targets.home, sessions: true } } }));
  await command.handler("session", ctx(file));
  assert.deepEqual(said.splice(0), [[words.session.sent([]), "info"]]);
  assert.equal(loadConfig(getAgentDir()).config.targets.home.sessions, true);
  assert.deepEqual(sends, [FOLDER, FOLDER, FOLDER], "only the sessions folder of this session, and only with a file");

  // Another sync runs, or a location fails: said; the pusher's own push tries again and keeps the status line.
  const release = await holdRunLock(getAgentDir());
  await command.handler("session", ctx(file));
  await release();
  updateConfig(getAgentDir(), (config) => ({ ...config, targets: { gone: { type: "git", label: "Gone", options: { url: join(temporarySync("sync-push-session-gone-"), "missing.git"), branch: "main" }, joined: [], sessions: { folders: [], files: [path] } } } }));
  await command.handler("session", ctx(file));
  assert.deepEqual(said.splice(0), [[words.session.busy([]), "warning"], [words.session.failed([]), "warning"]]);
});
