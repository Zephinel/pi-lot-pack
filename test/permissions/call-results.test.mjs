// The log records how each allowed call ran. Decisions and results are separate lines, joined by Pi's call id, and
// every reading gives one decision with an optional result; a result line is never counted as a decision.
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { nextTurn, tick, until } from "../support/time.mjs";

import { allowedCounts } from "../../src/permissions/allowed-counts.ts";
import { createAuditLog } from "../../src/permissions/audit-log.ts";
import { commitOf } from "../../src/permissions/commit.ts";
import { blockedBy } from "../../src/permissions/sandbox/policy.ts";
import { text } from "../../extensions/permissions/copy.ts";
import { logText, machine, startPi, trusting } from "./support/fake-pi.mjs";
import { putSandbox } from "./support/settings.mjs";
import { temporary } from "../support/temporary.mjs";

const SECRET = "exampleSecret42exampleSecret42";
const TOKEN = `ghp_${"a1B2".repeat(9)}`;
const T = (minutes, day = "2026-11-02") => `${day}T12:${String(minutes).padStart(2, "0")}:00.000Z`;
const decision = (call, time = T(0), extra = {}) => ({ time, tool: "bash", outcome: "allow", decision: "allow", reason: "readonly-command", by: "default", summary: `command ${call}`, session: "s1", call, ...extra });
const result = (call, time = T(1), extra = {}) => ({ kind: "result", time, started: T(0), ms: 60000, session: "s1", call, error: false, ...extra });
const fresh = async (options = {}) => {
  const directory = join(await temporary("plp-results-"), "logs");
  return { directory, log: createAuditLog({ directory, flushAfterMs: 5, ...options }) };
};
const fileLines = async (directory) => {
  const names = (await readdir(directory).catch(() => [])).filter((name) => /^log\./.test(name)).sort();
  return (await Promise.all(names.map((name) => readFile(join(directory, name), "utf8")))).join("").split("\n").filter(Boolean).map((line) => JSON.parse(line));
};
const results = async (box) => (await logText(box)).split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.kind === "result");
const decisions = async (box) => (await logText(box)).split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.kind === undefined);

// ---- The log: one decision with an optional result, whichever way it is read.

test("every reading gives one decision with its result, and a result is never counted as a decision", async () => {
  const { log } = await fresh();
  log.record(decision("a", T(0)));
  log.record(result("a", T(1), { error: true }));
  log.record(decision("b", T(2)));
  log.record(result("orphan", T(3)));
  log.record({ kind: "session", time: T(4), session: "s1", commit: "abc" });
  for (const [name, read] of [["latest", () => log.latest(10)], ["history", () => log.history()], ["recent", async () => log.recent()]]) {
    const entries = await read();
    assert.deepEqual(entries.map((entry) => entry.call), ["a", "b"], name);
    assert.equal(entries[0].result?.error, true, name);
    assert.equal(entries[1].result, undefined, name);
  }
  assert.equal(await log.countSince(T(0)), 2);
  assert.equal(await log.countSince(T(1)), 1, "the result at 12:01 is not a decision");
  assert.deepEqual((await log.latest(1)).map((entry) => entry.call), ["b"]);
  assert.deepEqual((await log.latest(2)).map((entry) => entry.call), ["a", "b"], "how many it reads counts decisions");
});

test("allowedCounts counts answers, not the lines their results add", async () => {
  const { log } = await fresh();
  const offered = [{ kind: "command", prefix: ["npm", "test"] }];
  for (const [index, call] of ["a", "b"].entries()) {
    log.record(decision(call, T(index * 2), { by: "user", answer: "once", offered, project: "/p" }));
    log.record(result(call, T(index * 2 + 1)));
  }
  const counts = allowedCounts(await log.history(), () => undefined);
  assert.deepEqual([...counts.values()].map((item) => item.count), [2]);
});

test("a decision written after its result, as one waiting for Approve for me is, still gets it", async () => {
  const { log } = await fresh();
  log.record(result("a", T(1)));
  log.record(decision("a", T(0)));
  await log.flush();
  assert.equal((await log.latest(5))[0].result?.call, "a");
  assert.equal((await log.history())[0].result?.call, "a");
});

test("a result that ends on the next day is found with its decision, in another day's file", async () => {
  const { log, directory } = await fresh();
  log.record(decision("a", "2026-11-01T23:59:00.000Z"));
  log.record(result("a", "2026-11-02T00:01:00.000Z"));
  log.record(decision("b", "2026-11-02T00:02:00.000Z"));
  await log.flush();
  assert.deepEqual((await readdir(directory)).sort(), ["log.2026-11-01.jsonl", "log.2026-11-02.jsonl"]);
  const reader = createAuditLog({ directory });
  const latest = await reader.latest(2);
  assert.deepEqual(latest.map((entry) => entry.call), ["a", "b"]);
  assert.equal(latest[0].result?.time, "2026-11-02T00:01:00.000Z");
});

test("a call id seen twice (another session, or a provider that repeats ids) joins each result to its own decision", async () => {
  const { log } = await fresh();
  log.record(decision("call_0", T(0)));
  log.record(result("call_0", T(1), { ms: 1 }));
  log.record(decision("call_0", T(2)));
  log.record(result("call_0", T(3), { ms: 2 }));
  log.record(decision("call_0", T(4)));
  log.record(decision("call_0", T(5), { session: "s2" }));
  log.record(result("call_0", T(6), { ms: 3, session: "s2" }));
  const entries = await log.history();
  assert.deepEqual(entries.map((entry) => entry.result?.ms), [1, 2, undefined, 3], "a crash left the third without a result");
});

test("a denied decision takes no result, even with the same id", async () => {
  const { log } = await fresh();
  log.record(decision("a", T(0), { outcome: "deny" }));
  log.record(result("a", T(1)));
  assert.equal((await log.history())[0].result, undefined);
});

test("a crash between decision and result leaves the decision", async () => {
  const { log, directory } = await fresh();
  log.record(decision("a", T(0)));
  await log.flush();
  // The process is gone: another one reads the file.
  const after = createAuditLog({ directory });
  const [entry] = await after.latest(5);
  assert.equal(entry.call, "a");
  assert.equal(entry.result, undefined);
  assert.equal(await after.countSince(T(0)), 1);
});

test("a result whose write failed is still read in this session, as a decision whose write failed is", async () => {
  const root = await temporary("plp-results-");
  const directory = join(root, "file-in-the-way");
  await writeFile(directory, "x");
  const log = createAuditLog({ directory, flushAfterMs: 5 });
  log.record(decision("a", T(0)));
  log.record(result("a", T(1)));
  await log.flush();
  assert.equal(log.summary().lost, 2);
  assert.equal((await log.latest(5))[0].result?.call, "a");
});

test("each list of a result is masked, then shortened, and limited; what was left out is counted", async () => {
  const { log, directory } = await fresh();
  const many = Array.from({ length: 50 }, (_, index) => `/work/file-${index}`);
  log.record(decision("a", T(0)));
  log.record(result("a", T(1), { command: {
    where: "inside", end: "exited", code: 1,
    opened: [`/tmp/${TOKEN}`], sites: [`${TOKEN}.example.org`],
    // A secret across the place the cut would fall: hidden first, so that no part of it is left.
    blockedPaths: [`/${"x".repeat(180)}/${TOKEN}/y`, ...many], blockedSites: [`bad\u001b[31m.example.org`],
  } }));
  await log.flush();
  const raw = await fileLines(directory);
  const text = JSON.stringify(raw);
  assert.equal(text.includes("a1B2a1B2"), false, text);
  const { command } = raw.find((line) => line.kind === "result");
  assert.equal(command.blockedPaths.length, 20);
  assert.equal(command.more.blockedPaths, 31);
  assert.ok(command.blockedPaths[0].length <= 201, "shortened");
  assert.equal(command.blockedSites[0].includes("\u001b"), false, "no control character reaches a page");
  assert.equal(command.code, 1);
  assert.equal(JSON.stringify(log.recent()).includes("a1B2a1B2"), false, "nor in memory");
});

test("a result's text that cannot be read is left out, and the line still says how the call ended", async () => {
  const { log, directory } = await fresh();
  log.record(result("a", T(1), { command: { where: "inside", end: "exited", code: 0, blockedPaths: [Symbol("not text")] } }));
  await log.flush();
  const [line] = await fileLines(directory);
  assert.equal(line.command.code, 0);
  assert.equal(line.command.blockedPaths, undefined);
});

test("only what the result says is written: no field for output, whatever is handed in", async () => {
  const { log, directory } = await fresh();
  log.record(result("a", T(1), { output: SECRET, content: [SECRET], command: { where: "inside", end: "exited", code: 0, output: SECRET } }));
  await log.flush();
  assert.equal(JSON.stringify(await fileLines(directory)).includes(SECRET), false);
});

// ---- What the sandbox reported.

test("what a violation line blocked: a path or a site, and nothing for the rest", () => {
  assert.deepEqual(blockedBy("git(1) deny(1) file-write-create /x/my dir/index.lock"), { path: "/x/my dir/index.lock" });
  assert.deepEqual(blockedBy("x(1) deny(1) network-outbound example.com:443"), { site: "example.com" });
  assert.deepEqual(blockedBy("deny network-outbound 10.0.0.1:443 (resolved to a private address)"), { site: "10.0.0.1" });
  assert.deepEqual(blockedBy("node(1) deny(1) network-outbound /private/var/run/x.sock"), { path: "/private/var/run/x.sock" });
  assert.equal(blockedBy("x(1) deny(1) mach-lookup com.apple.foo"), undefined);
  assert.equal(blockedBy("no such shape"), undefined);
});

// ---- The extension's version.

test("the commit is read from the package's own folder: a branch, packed refs, a detached head, a worktree, none", async () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const at = async (files) => {
    const root = await temporary("plp-commit-");
    for (const [path, content] of Object.entries(files)) { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), content); }
    return root;
  };
  assert.equal(await commitOf(await at({ ".git/HEAD": "ref: refs/heads/main\n", ".git/refs/heads/main": `${SHA}\n` })), SHA);
  assert.equal(await commitOf(await at({ ".git/HEAD": "ref: refs/heads/main\n", ".git/packed-refs": `# pack-refs\nffffffffffffffffffffffffffffffffffffffff refs/heads/other\n${SHA} refs/heads/main\n` })), SHA);
  assert.equal(await commitOf(await at({ ".git/HEAD": `${SHA}\n` })), SHA);
  const worktree = await at({ "main/.git/refs/heads/wt": `${SHA}\n`, "main/.git/worktrees/wt/HEAD": "ref: refs/heads/wt\n", "main/.git/worktrees/wt/commondir": "../..\n" });
  await mkdir(join(worktree, "tree"));
  await writeFile(join(worktree, "tree", ".git"), `gitdir: ${join(worktree, "main/.git/worktrees/wt")}\n`);
  assert.equal(await commitOf(join(worktree, "tree")), SHA);
  assert.equal(await commitOf(await at({})), undefined, "no repository, as an npm install");
  assert.equal(await commitOf(await at({ ".git/HEAD": "not a head\n" })), undefined);
});

test("journey: once per session start the log says which commit of the extension ran; a reading does not count it", async () => {
  const box = await machine();
  await trusting(box);
  const packageRoot = await temporary("plp-commit-");
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  await mkdir(join(packageRoot, ".git"));
  await writeFile(join(packageRoot, ".git", "HEAD"), `${SHA}\n`);
  const pi = await startPi(box, { packageRoot });
  assert.equal(await pi.permissions.log.countSince("2000-01-01T00:00:00.000Z"), 0);
  pi.fire("session_start", { reason: "new" });
  await pi.settle();
  // Nothing waits for the commit to be read, so the test does.
  let lines = [];
  await until(async () => {
    await pi.permissions.log.flush();
    lines = (await logText(box)).split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.kind === "session");
    return lines.length >= 2;
  }, "a line for each start");
  assert.deepEqual(lines.map((line) => line.commit), [SHA, SHA], "one for each start");
  assert.equal(lines[0].session, "s1");
  assert.equal(await pi.permissions.log.countSince("2000-01-01T00:00:00.000Z"), 0);
  assert.deepEqual(await pi.permissions.log.latest(5), []);
});

test("journey: without a commit to read, nothing is written and nothing is refused", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { packageRoot: await temporary("plp-commit-") });
  await pi.permissions.log.flush();
  assert.equal(await logText(box), "");
  assert.equal(pi.call("read", { path: "src/a.ts" }), undefined);
});

// ---- A journey through the extension, with Pi's own events.

test("journey: an allowed tool call gets a result joined by Pi's call id, with its times and whether it errored", async (t) => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { packageRoot: box.root });
  // The date is the test's: the result comes 5 ms after the call by it.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  assert.equal(pi.call("read", { path: "src/a.ts" }, "toolu_1"), undefined);
  t.mock.timers.tick(5);
  assert.equal(pi.fire("tool_result", { toolName: "read", toolCallId: "toolu_1", input: {}, content: [{ type: "text", text: SECRET }], isError: true }), undefined, "the handler returns at once, and changes nothing");
  await pi.permissions.log.flush();
  const [line] = await results(box);
  assert.equal(line.call, "toolu_1");
  assert.equal(line.error, true);
  assert.ok(Date.parse(line.started) <= Date.parse(line.time));
  assert.equal(line.ms, Date.parse(line.time) - Date.parse(line.started));
  assert.equal(line.ms, 5);
  assert.equal(line.command, undefined, "not a command in the sandbox");
  assert.equal((await logText(box)).includes(SECRET), false, "never the output");
  const [entry] = await pi.permissions.log.latest(5);
  assert.equal(entry.call, "toolu_1");
  assert.equal(entry.result.error, true);
});

test("journey: a blocked call has no result; a call this extension did not judge has none; a second result for a call adds nothing", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { packageRoot: box.root });
  assert.equal(pi.call("read", { path: ".env" }, "denied")?.block, true);
  pi.fire("tool_result", { toolName: "read", toolCallId: "denied", isError: true });
  pi.fire("tool_result", { toolName: "request_approval", toolCallId: "never-judged", isError: false });
  pi.call("read", { path: "src/a.ts" }, "twice");
  pi.fire("tool_result", { toolName: "read", toolCallId: "twice", isError: false });
  pi.fire("tool_result", { toolName: "read", toolCallId: "twice", isError: false });
  await pi.permissions.log.flush();
  assert.deepEqual((await results(box)).map((line) => line.call), ["twice"]);
});

test("journey: a call allowed after a question gets its result too, and a run that ended forgets what never ran", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { packageRoot: box.root, answer: (_title, options) => options.find((option) => /^Allow once/.test(option)) });
  assert.equal(await pi.call("read", { path: join(box.outside, "a.txt") }, "asked"), undefined);
  pi.fire("tool_result", { toolName: "read", toolCallId: "asked", isError: false });
  pi.call("read", { path: "src/a.ts" }, "another-extension-blocked-it");
  pi.fire("agent_end");
  pi.fire("tool_result", { toolName: "read", toolCallId: "another-extension-blocked-it", isError: false });
  await pi.permissions.log.flush();
  assert.deepEqual((await results(box)).map((line) => line.call), ["asked"]);
});

test("journey: each decision records the rules' version at the time: it holds while the rules hold, and changes with them", async () => {
  const box = await machine();
  await trusting(box);
  const first = await startPi(box, { packageRoot: box.root });
  first.call("read", { path: "src/a.ts" }, "one");
  first.call("read", { path: "README.md" }, "two");
  await first.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: box.outside, access: "read-only" } });
  first.call("read", { path: "src/a.ts" }, "three");
  await first.permissions.log.flush();
  const again = await startPi(box, { packageRoot: box.root, sessionId: "s2" });
  again.call("read", { path: "src/a.ts" }, "four");
  await again.permissions.log.flush();
  const [one, two, three, four] = await decisions(box);
  assert.equal(typeof one.rules, "string");
  assert.equal(one.rules, two.rules);
  assert.notEqual(two.rules, three.rules);
  assert.equal(three.rules, four.rules, "another process with the same rules gives the same version");
});

function fakeBackend({ violations = [], wrap } = {}) {
  const backend = {
    initialized: [], violations, askCallbackDenyReason: true,
    updateConfig() {},
    async initialize(config, ask) { backend.initialized.push({ config, ask }); },
    async wrapWithSandbox(command, _shell, _custom, _signal, options) { if (wrap) await wrap(); backend.id = options.commandId; return command; },
    getSandboxViolationStore: () => ({ getViolationsForCommand: () => backend.violations.map((line) => ({ line })) }),
    async reset() {},
  };
  return backend;
}

async function sandboxed({ run = async () => 0, violations, wrap, answer, on = true, level = "balanced", sandbox } = {}) {
  const box = await machine();
  await trusting(box, level);
  putSandbox(box.runtimeDir, { enabled: on, guided: true });
  const backend = fakeBackend({ violations, wrap });
  const pi = await startPi(box, { packageRoot: box.root, answer: answer ?? ((_title, options) => options[0]), sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run, environment: () => ({ PATH: process.env.PATH ?? "" }), ...sandbox } });
  await pi.permissions.sandbox.whenStarted();
  await pi.settle();
  /** A call as Pi makes it: judged, run, its result told. Resolves to the line written. */
  const go = async (command, { id = "c1", timeout, signal, input = {} } = {}) => {
    assert.equal(await pi.call("bash", { command, ...input }, id), undefined);
    let isError = false;
    // As Pi tells it: a tool that throws, or one that says so in its result, as bash does of a nonzero code.
    try { isError = (await pi.registered[0].execute(id, { command, ...input, ...(timeout ? { timeout } : {}) }, signal, undefined, pi.context)).isError === true; } catch { isError = true; }
    pi.fire("tool_result", { toolName: "bash", toolCallId: id, isError });
    await pi.permissions.log.flush();
    return (await results(box)).find((line) => line.call === id);
  };
  return { box, pi, backend, go };
}

test("journey: a command in the sandbox that exits records its code, and a nonzero code is an error, not a block", async () => {
  const { go } = await sandboxed({ run: async () => 3 });
  const line = await go("npm test");
  assert.equal(line.error, true);
  assert.equal(line.command.where, "inside");
  assert.equal(line.command.end, "exited");
  assert.equal(line.command.code, 3);
  assert.equal(line.command.blockedPaths, undefined);
  assert.equal(line.command.blockedSites, undefined);
});

test("journey: what the sandbox reported blocked goes on the line, masked, and what is not about the command does not", async () => {
  const { go } = await sandboxed({ violations: ["bash(1) deny(1) sysctl-read kern.iossupportversion", `bash(1) deny(1) file-write-create /work/${TOKEN}/x`, "curl(2) deny(1) network-outbound example.org:443"] });
  const line = await go("npm test");
  assert.equal(line.command.code, 0);
  assert.equal(line.command.blockedPaths.length, 1);
  assert.equal(line.command.blockedPaths[0].includes("a1B2a1B2"), false);
  assert.deepEqual(line.command.blockedSites, ["example.org"]);
});

test("journey: a command that runs past its time limit is recorded as timed out", async () => {
  const run = (_wrapped, _cwd, _env, options) => new Promise((_done, fail) => { options.signal.addEventListener("abort", () => fail(new Error("aborted"))); });
  const { go } = await sandboxed({ run, violations: ["x(1) deny(1) file-read-data /secret/thing"] });
  const line = await go("npm test", { timeout: 0.01 });
  assert.equal(line.command.end, "timed-out");
  assert.equal(line.command.code, undefined);
  assert.equal(line.error, true);
  assert.deepEqual(line.command.blockedPaths, ["/secret/thing"], "what was reported before the end is kept");
});

test("journey: a command the user stops is recorded as cancelled", async () => {
  const stop = new AbortController();
  const run = (_wrapped, _cwd, _env, options) => new Promise((_done, fail) => { options.signal.addEventListener("abort", () => fail(new Error("aborted"))); nextTurn(() => stop.abort()); });
  const { go } = await sandboxed({ run });
  const line = await go("npm test", { signal: stop.signal });
  assert.equal(line.command.end, "cancelled");
});

test("journey: a command that cannot start is recorded so, in both ways it can fail", async () => {
  const wrapping = await sandboxed({ wrap: async () => { throw new Error("no sandbox-exec"); } });
  assert.equal((await wrapping.go("npm test")).command.end, "not-started");
  // The sandbox took the call over and is gone when it runs: it does not run outside.
  const gone = await sandboxed();
  assert.equal(await gone.pi.call("bash", { command: "npm test" }, "c2"), undefined);
  await gone.pi.permissions.sandbox.stop();
  await assert.rejects(gone.pi.registered[0].execute("c2", { command: "npm test" }, undefined, undefined, gone.pi.context));
  gone.pi.fire("tool_result", { toolName: "bash", toolCallId: "c2", isError: true });
  await gone.pi.permissions.log.flush();
  const [line] = await results(gone.box);
  assert.equal(line.command.end, "not-started");
  assert.equal(line.command.where, "inside");
});

test("journey: a command with no exit code to read is recorded as result not obtained", async () => {
  const { go } = await sandboxed({ run: async () => null });
  const line = await go("npm test");
  assert.equal(line.command.end, "unknown");
  assert.equal(line.command.where, "inside");
});

test("journey: a command run outside the sandbox says so, with its real exit code", async () => {
  const { go } = await sandboxed();
  const line = await go("exit 7", { input: { outsideSandbox: true, outsideReason: "needs the keychain" } });
  assert.equal(line.command.where, "outside");
  assert.equal(line.command.end, "exited");
  assert.equal(line.command.code, 7);
  assert.equal(line.error, true);
});

test("journey: with the sandbox's switch off a command says it ran with secrets closed; one that asked to run outside records only what any call does", async () => {
  const { go } = await sandboxed({ on: false, answer: (_title, options) => options.find((option) => /^Allow once/.test(option)) });
  const line = await go("exit 0");
  assert.equal(line.error, false);
  assert.deepEqual(line.command, { where: "secrets-closed", end: "exited", code: 0 });
  const asked = await sandboxed({ on: false, answer: (_title, options) => options.find((option) => /^Allow once/.test(option)) });
  const outside = await asked.go("exit 0", { input: { outsideSandbox: true, outsideReason: "needed" } });
  assert.equal(outside.command, undefined);
});

test("journey: You Shall Pass runs commands outside a sandbox that is switched on, and the log says so", async () => {
  const { go } = await sandboxed({ level: "pass" });
  const line = await go("exit 0");
  assert.equal(line.command.where, "outside");
  assert.equal(line.command.code, 0);
});

test("journey: a folder opened for this call is recorded", async () => {
  const { box, go } = await sandboxed({ answer: (_title, options) => options.find((option) => /^Allow once/.test(option)) ?? options[0] });
  const line = await go(`cp README.md ${join(box.outside, "new.txt")}`);
  assert.equal(line.command.where, "inside");
  assert.deepEqual(line.command.opened, [box.outside]);
});

test("journey: the sites allowed while it ran, and those refused, are recorded on what ran then, and only that", async () => {
  const held = {};
  const box = await sandboxed({ run: async () => { await held.ask?.(); return 0; }, answer: (title, options) => (/b\.example\.org/.test(title) ? options.at(-1) : options[0]) });
  const ask = box.backend.initialized[0].ask;
  // "a" is on the user's list; the user says no to "b".
  await box.pi.permissions.sandbox.update({ add: { domains: ["a.example.org"] } });
  held.ask = async () => { assert.equal(await ask({ host: "a.example.org" }), true); assert.notEqual(await ask({ host: "b.example.org" }), true); };
  const first = await box.go("npm test");
  assert.deepEqual(first.command.sites, ["a.example.org"]);
  assert.deepEqual(first.command.blockedSites, ["b.example.org"]);
  held.ask = undefined;
  await ask({ host: "c.example.org" });
  const second = await box.go("npm run build", { id: "c2" });
  assert.equal(second.command.sites, undefined, "what was allowed before it ran is not said of it");
  assert.equal(second.command.blockedSites, undefined);
});

test("journey: a write the sandbox's network refuses is recorded as a site blocked", async () => {
  const held = {};
  const box = await sandboxed({ run: async () => { await held.ask?.(); return 0; } });
  const filter = box.backend.initialized[0].config.network.filterRequest;
  held.ask = async () => { assert.equal((await filter(new Request("https://push.example.org/x", { method: "POST" }))).action, "deny"); assert.equal((await filter(new Request("https://read.example.org/x"))).action, "allow"); };
  const line = await box.go("npm test");
  assert.deepEqual(line.command.blockedSites, ["push.example.org"]);
});

// ---- What the user reads.

const page = (line) => text.page.log.ran(line, "/home/me");
const run = (command, extra = {}) => ({ ms: 1200, error: false, command: { where: "inside", ...command }, ...extra });

test("words: one line, only what is known, for each value", () => {
  assert.equal(page({ ms: 1200, error: false }), "Ran for 1.2 seconds.");
  assert.equal(page({ ms: 1000, error: false }), "Ran for 1 second.");
  assert.equal(page({ ms: 40, error: false }), "Ran for less than 0.1 seconds.");
  assert.equal(page({ ms: 125000, error: true }), "Ran for 2 minutes 5 seconds and ended with an error.");
  assert.equal(page({ ms: 60000, error: false }), "Ran for 1 minute.");
  assert.equal(page(run({ end: "exited", code: 0 })), "Ran in the sandbox for 1.2 seconds and exited with code 0.");
  assert.equal(page(run({ end: "exited", code: 1, where: "outside" })), "Ran outside the sandbox for 1.2 seconds and exited with code 1.");
  assert.equal(page(run({ end: "timed-out" })), "Ran in the sandbox for 1.2 seconds and timed out.");
  assert.equal(page(run({ end: "cancelled" })), "Ran in the sandbox for 1.2 seconds and was cancelled.");
  assert.equal(page(run({ end: "not-started" })), "Could not start in the sandbox.");
  assert.equal(page(run({ end: "unknown" })), "Started in the sandbox. The result is not known.");
  assert.equal(page(run({ end: "exited", code: 0, opened: ["/home/me/out"] })), "Ran in the sandbox for 1.2 seconds and exited with code 0. The sandbox opened ~/out for this command.");
  assert.equal(page(run({ end: "exited", code: 0, sites: ["a.org", "b.org"] })), "Ran in the sandbox for 1.2 seconds and exited with code 0. The sandbox allowed a.org and b.org while it ran.");
  assert.equal(page(run({ end: "exited", code: 1, blockedPaths: ["/home/me/x"], blockedSites: ["a.org", "b.org", "c.org"], more: { blockedSites: 2 } })), "Ran in the sandbox for 1.2 seconds and exited with code 1. The sandbox reports that it blocked ~/x, a.org, b.org and 3 more.");
  for (const line of [page({ ms: 1, error: false }), page(run({ end: "exited", code: 0 }))]) assert.equal(line.includes("\n"), false);
});

test("words: a nonzero code does not say that the sandbox blocked it, and no record does not say that nothing was blocked", () => {
  for (const line of [page(run({ end: "exited", code: 1 })), page(run({ end: "exited", code: 0 })), page(run({ end: "timed-out" })), page({ ms: 1, error: true })]) {
    assert.doesNotMatch(line, /block|sandbox stopped|denied|refused|nothing|no problem|succe/i, line);
  }
});

test("journey: the log page's detail says how the call ran on one line, and says nothing of a call with no result", async () => {
  const { pi, go } = await sandboxed({ run: async () => 2, violations: ["x(1) deny(1) file-write-create /work/x"] });
  await go("npm test");
  await pi.call("bash", { command: "npm run build" }, "no-result");
  const shown = await pi.page("log", "npm test");
  const detail = shown[1].title;
  assert.match(detail, /Ran in the sandbox for .* and exited with code 2\. The sandbox reports that it blocked \/work\/x\./);
  const other = await pi.page("log", "npm run build");
  assert.doesNotMatch(other[1].title, /Ran |Started |Could not start/);
});

test("budget: judging a call stays synchronous with results on, and the result is only queued", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { packageRoot: box.root });
  await pi.permissions.log.flush();
  const before = pi.permissions.log.summary().written;
  for (let index = 0; index < 50; index++) {
    assert.equal(pi.call("read", { path: "src/a.ts" }, `c${index}`), undefined, "no promise");
    assert.equal(pi.fire("tool_result", { toolName: "read", toolCallId: `c${index}`, isError: false }), undefined, "no promise");
  }
  assert.equal(pi.permissions.log.summary().written, before, "nothing reached the disk on the way of a call");
  await pi.permissions.log.flush();
  assert.equal(pi.permissions.log.summary().written, before + 100);
  assert.equal(await pi.permissions.log.countSince("2000-01-01T00:00:00.000Z"), 50);
});
