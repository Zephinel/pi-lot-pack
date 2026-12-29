/**
 * The sandbox's start and stop, over random sequences. The bar, set before the code changed:
 * - set-ups and take-downs of the one package sandbox never overlap, and none starts while it is up;
 * - nothing waits for ever;
 * - when no session wants the sandbox, it is down: the package's monitor does not outlive Pi (R6-3);
 * - a session that reports it is ready has a sandbox that is up;
 * - a session that starts after every other session has stopped ends with the sandbox, unless its set-up failed.
 * A seed that fails is named in the message, and repeats.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ends, settled, tick, until } from "../support/time.mjs";

import { createSandbox } from "../../extensions/permissions/sandbox.ts";
import { SandboxCoordinator, coordinatorOf } from "../../src/permissions/sandbox/coordinator.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { createSettingsStore } from "../../src/permissions/storage/settings.ts";
import { machine, trusting } from "./support/fake-pi.mjs";
import { writeSandbox } from "./support/settings.mjs";
import { rulesFor } from "./support/corpus-fixture.mjs";

/** Small and repeatable. */
const random = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

/** Lets other work run: a few turns of the promise queue, sometimes a real turn of the event loop. */
const pause = async (next) => {
  for (let turns = Math.floor(next() * 6); turns > 0; turns--) await Promise.resolve();
  if (next() < 0.2) await tick();
};

/** The package's one sandbox, which notes every overlap. */
function strictBackend(next) {
  const backend = {
    phase: "down", faults: [], failNext: false,
    async initialize() {
      if (backend.phase !== "down") backend.faults.push(`initialize while ${backend.phase}`);
      const failing = backend.failNext;
      backend.failNext = false;
      backend.phase = "starting";
      await pause(next);
      backend.phase = failing ? "down" : "up";
      if (failing) throw new Error("no proxy");
    },
    async reset() {
      if (backend.phase === "starting" || backend.phase === "closing") backend.faults.push(`reset while ${backend.phase}`);
      backend.phase = "closing";
      await pause(next);
      backend.phase = "down";
    },
    updateConfig() {},
    async wrapWithSandbox(command) { return command; },
    getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }),
  };
  return backend;
}

/** What Pi hands a tool. */
const context = (box) => ({ cwd: box.project, sessionManager: { getSessionId: () => "s", getSessionFile: () => undefined } });

const within = (promise, what) => ends(promise, what);

async function sequence(seed, box) {
  const next = random(seed);
  const backend = strictBackend(next);
  const tools = [];
  const open = new Set();
  const sessions = [0, 1, 2].map((index) => createSandbox({ closedGuesses: async () => [],
    runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), message: () => 0, platform: "darwin",
    load: async () => backend, temporary: box.temporary, environment: () => ({}), register: (tool) => { tools[index] = tool; },
    run: () => new Promise((done) => { open.add(done); }),
  }));
  const wants = [false, false, false];
  let last = -1;
  let failed = false;
  const waiting = [];
  const steps = 4 + Math.floor(next() * 14);
  for (let step = 0; step < steps; step++) {
    const who = Math.floor(next() * sessions.length);
    const choice = next();
    if (choice < 0.45) {
      if (next() < 0.15) { backend.failNext = true; failed = true; }
      const rules = next() < 0.5 ? pause(next) : undefined;
      waiting.push(sessions[who].start({ cwd: box.project, sessionId: `s${who}-${next() < 0.3 ? step : 0}` }, rules));
      wants[who] = true;
      last = who;
    } else if (choice < 0.8) {
      // Turned off on the page, which waits for the commands; another window may turn it on again meanwhile. Or the session ends.
      if (next() < 0.5) { waiting.push(sessions[who].save(false)); writeSandbox(box.runtimeDir, { enabled: true, guided: true }); }
      else waiting.push(sessions[who].stop());
      wants[who] = false;
      // A session that joined another's set-up does not outlast it: only a start after every stop counts.
      last = -1;
    } else if (tools[who] && sessions[who].state().ready) {
      // A command that runs for a while, which a stop that drains waits for.
      waiting.push(tools[who].execute(`c${step}`, { command: "true" }, undefined, undefined, context(box)).catch((error) => { if (!/did not run|not run|sandbox/i.test(error.message)) backend.faults.push(`a command: ${error.message}`); }));
    }
    await pause(next);
    for (const done of [...open]) if (next() < 0.4) { open.delete(done); done(0); }
  }
  // The commands end; everything asked for finishes.
  const ending = async (promise, what) => {
    let over = false;
    const all = within(promise, what).finally(() => { over = true; });
    all.catch(() => undefined);
    while (!over) { for (const done of open) done(0); open.clear(); await tick(); }
    return all;
  };
  {
    await ending(Promise.all(waiting), `seed ${seed}: a start or a stop`);
    assert.deepEqual(backend.faults, [], `seed ${seed}: the package's sandbox was used out of turn: ${backend.faults.join("; ")}`);
    assert.ok(backend.phase === "up" || backend.phase === "down", `seed ${seed}: left ${backend.phase}`);
    for (const [index, session] of sessions.entries()) {
      if (session.state().ready) assert.equal(backend.phase, "up", `seed ${seed}: session ${index} says ready with the sandbox down`);
    }
    const onlyLast = last !== -1 && wants.every((wanted, index) => !wanted || index === last);
    if (onlyLast && !failed) assert.equal(sessions[last].state().ready, true, `seed ${seed}: the only session that wants the sandbox has none`);
    // All leave: the sandbox is down, whoever set it up.
    await ending(Promise.all(sessions.map((session) => session.stop())), `seed ${seed}: the last stop`);
    assert.deepEqual(backend.faults, [], `seed ${seed}: the package's sandbox was used out of turn at the end`);
    assert.equal(backend.phase, "down", `seed ${seed}: the sandbox outlived its sessions`);
  }
}

test("start and stop of the sandbox hold over random sequences of three sessions of one process", async () => {
  const box = await machine();
  await trusting(box);
  writeSandbox(box.runtimeDir, { enabled: true, guided: true });
  const failures = [];
  for (let seed = 1; seed <= 200; seed++) {
    try { await sequence(seed, box); } catch (error) { failures.push(error.message.split("\n")[0]); }
  }
  assert.deepEqual(failures.slice(0, 8), [], `${failures.length} of 200 sequences failed`);
});

function twoSessions(box, backend, run) {
  const tools = [];
  const make = (index) => createSandbox({ closedGuesses: async () => [],
    runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), message: () => 0, platform: "darwin",
    load: async () => backend, temporary: box.temporary, environment: () => ({}), register: (tool) => { tools[index] = tool; }, run,
  });
  return { first: make(0), second: make(1), tools };
}

test("a session that starts while the owner waits for its commands to end is not left without a sandbox: it sets it up once they have", async () => {
  const box = await machine();
  await trusting(box);
  writeSandbox(box.runtimeDir, { enabled: true, guided: true });
  const backend = strictBackend(() => 0);
  let end;
  const { first, second, tools } = twoSessions(box, backend, () => new Promise((done) => { end = () => done(0); }));
  await first.start({ cwd: box.project, sessionId: "first" });
  const running = tools[0].execute("c1", { command: "true" }, undefined, undefined, context(box));
  await until(() => end, "the command runs");
  const off = first.save(false);
  // Another window turns it on again while the command runs.
  writeSandbox(box.runtimeDir, { enabled: true, guided: true });
  const joining = second.start({ cwd: box.project, sessionId: "second" });
  await settled();
  assert.equal(second.state().ready, false, "the old set-up takes nothing new over");
  assert.equal(backend.phase, "up", "the command still runs in it");
  end();
  await Promise.all([running, off, joining]);
  assert.equal(second.state().ready, true);
  assert.deepEqual(backend.faults, []);
  await second.stop();
  assert.equal(backend.phase, "down");
});

test("a session whose saved switch is off does not wait for another session's commands", async () => {
  const box = await machine();
  await trusting(box);
  writeSandbox(box.runtimeDir, { enabled: true, guided: true });
  const backend = strictBackend(() => 0);
  let end;
  const { first, second, tools } = twoSessions(box, backend, () => new Promise((done) => { end = () => done(0); }));
  await first.start({ cwd: box.project, sessionId: "first" });
  const running = tools[0].execute("c1", { command: "true" }, undefined, undefined, context(box));
  await until(() => end, "the command runs");
  // As the page turns it off: saved first, then the running commands finish.
  const off = first.save(false);
  await within(second.start({ cwd: box.project, sessionId: "second" }), "the second session's start");
  assert.equal(second.state().ready, false);
  end();
  await Promise.all([running, off]);
  assert.equal(backend.phase, "down");
});

// What the random run does not reach: each of these fails on a change of the code that the random run lets through.
async function rig() {
  const box = await machine();
  await trusting(box);
  writeSandbox(box.runtimeDir, { enabled: true, guided: true });
  const backend = strictBackend(() => 0);
  const make = (more = {}) => createSandbox({ closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), message: () => 0, platform: "darwin", load: async () => backend, temporary: box.temporary, environment: () => ({}), register: () => undefined, run: async () => 0, ...more });
  return { box, backend, make };
}

test("a failed set-up does not take the sandbox from a later start in the process", async () => {
  const { box, backend, make } = await rig();
  const first = make();
  const later = make();
  backend.failNext = true;
  await first.start({ cwd: box.project, sessionId: "first" });
  assert.equal(first.state().ready, false);
  assert.ok(first.state().failure);
  await later.start({ cwd: box.project, sessionId: "later" });
  assert.equal(later.state().ready, true);
  await later.stop();
  assert.equal(backend.phase, "down");
});

test("no session says ready while the package's sandbox goes down", async () => {
  const { box, backend, make } = await rig();
  const owner = make();
  const guest = make();
  await owner.start({ cwd: box.project, sessionId: "owner" });
  await guest.start({ cwd: box.project, sessionId: "guest" });
  let release;
  const reset = backend.reset;
  backend.reset = async () => { backend.phase = "closing"; await new Promise((done) => { release = done; }); backend.phase = "down"; };
  const stopping = owner.stop();
  while (!release) await tick();
  assert.equal(guest.state().ready, false);
  release();
  await stopping;
  backend.reset = reset;
  await guest.stop();
});

test("a start that reads the switch off takes down what this session set up", async () => {
  const { box, backend, make } = await rig();
  const owner = make();
  await owner.start({ cwd: box.project, sessionId: "owner" });
  assert.equal(backend.phase, "up");
  writeSandbox(box.runtimeDir, { enabled: false, guided: true });
  await owner.start({ cwd: box.project, sessionId: "next" });
  assert.equal(backend.phase, "down");
  assert.equal(owner.state().ready, false);
});

test("a start waits for what it is told to wait for, the rules", async () => {
  const { box, backend, make } = await rig();
  let loaded;
  const sandbox = make();
  const starting = sandbox.start({ cwd: box.project, sessionId: "s" }, new Promise((done) => { loaded = done; }));
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.equal(backend.phase, "down", "not before the rules are read");
  loaded();
  await starting;
  assert.equal(sandbox.state().ready, true);
  await sandbox.stop();
});

test("a start that throws does not stop the session's later starts and stops", async () => {
  const { box, backend, make } = await rig();
  const store = createSettingsStore(layoutOf(box.runtimeDir));
  let breaking = true;
  const settings = new Proxy(store, { get: (target, key) => (key === "read" && breaking ? () => { throw new Error("cannot read"); } : target[key]) });
  const sandbox = make({ settings });
  await within(sandbox.start({ cwd: box.project, sessionId: "s" }), "the start that throws");
  breaking = false;
  await within(sandbox.start({ cwd: box.project, sessionId: "s" }), "the next start");
  assert.equal(sandbox.state().ready, true);
  await within(sandbox.stop(), "the stop");
  assert.equal(backend.phase, "down");
});

test("a child's own copy of the module finds the same coordinator: one sandbox has one owner", async () => {
  const copy = await import(`../../src/permissions/sandbox/coordinator.ts?child-${process.pid}`);
  assert.notEqual(copy.SandboxCoordinator, SandboxCoordinator, "really another copy");
  const backend = { reset: async () => undefined };
  assert.equal(copy.coordinatorOf(backend), coordinatorOf(backend));
});
