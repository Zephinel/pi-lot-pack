// What changes while a question is open. The decision is made when the user answers. If what
// the question promised is the same, the answer counts as shown, also over a rule saved meanwhile, and the user is told
// once when it replaced one. If what it promised changed (another tool, another object, what an answer would save, in
// or out of the sandbox, a question that became a warning), the answer is not used and the user is asked again.
import assert from "node:assert/strict";
import { mkdir, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { createGate } from "../../extensions/permissions/gate.ts";
import { text } from "../../extensions/permissions/copy.ts";
import { BUILTINS, machine, startPi, trusting } from "./support/fake-pi.mjs";
import { writeSandbox } from "./support/settings.mjs";

const allowed = (result) => assert.equal(result, undefined, JSON.stringify(result));
const blockedWith = (result, pattern) => { assert.equal(result?.block, true); if (pattern) assert.match(result.reason, pattern); };
/** Plays the user: before the first answer, `meanwhile` changes something; each answer is the first option holding the text. */
const answering = (meanwhile, ...picks) => {
  let first = true;
  return async (_title, options) => {
    if (first) { first = false; await meanwhile(); }
    const pick = picks.shift();
    return pick === undefined ? undefined : options.find((option) => option.includes(pick));
  };
};
const warnings = (pi) => pi.ui.notices.filter((notice) => notice.type === "warning" || notice.type === "error");
const NPM_TEST = { type: "command", prefix: ["npm", "test"] };
const projectRule = (pi, rule) => pi.permissions.rules.current().entries.find((entry) => entry.scope === "project" && entry.rule.type === "command" && JSON.stringify(entry.rule.prefix) === JSON.stringify(rule.prefix));

test("a rule about something else, saved in another window while the question is open: the answer is saved as shown, and nothing more is said", async () => {
  const box = await machine();
  await trusting(box);
  const other = await startPi(box, { sessionId: "s2" });
  const pi = await startPi(box, { answer: answering(() => other.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } }), "Always allow in this project") });
  allowed(await pi.bash("npm test"));
  assert.equal(pi.ui.selects.length, 1, "asked once");
  allowed(await pi.bash("npm test"));
  allowed(await pi.bash("make"));
  assert.equal(pi.ui.selects.length, 1, "neither is asked about");
  assert.equal(projectRule(pi, NPM_TEST)?.rule.decision, "allow");
  assert.deepEqual(warnings(pi), [], "nothing to tell");
});

test("a rule that covers part of the line, saved meanwhile, does not ask again: the answer saves what it showed", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: answering(() => pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make", "build"], decision: "allow" } }), "Always allow in this project") });
  allowed(await pi.bash("npm test && make build"));
  assert.equal(pi.ui.selects.length, 1);
  assert.equal(projectRule(pi, NPM_TEST)?.rule.decision, "allow");
  assert.deepEqual(warnings(pi), []);
});

test("another window denied the same command while the question was open: the later Always allow wins, replaces it, and says so once", async () => {
  const box = await machine();
  await trusting(box);
  const other = await startPi(box, { sessionId: "s2" });
  const pi = await startPi(box, { answer: answering(() => other.permissions.rules.apply({ kind: "add", scope: "project", rule: { ...NPM_TEST, decision: "deny" } }), "Always allow in this project") });
  allowed(await pi.bash("npm test"));
  assert.equal(pi.ui.selects.length, 1, "not asked again");
  assert.equal(projectRule(pi, NPM_TEST)?.rule.decision, "allow", "the answer replaced the other window's rule");
  assert.deepEqual(pi.ui.notices.map((notice) => notice.message), [text.page.answerReplaced], "said once, and nothing else");
  allowed(await pi.bash("npm test"));
  assert.equal(pi.ui.selects.length, 1);
});

test("a page in the same window denied it while the question was open: the later Always allow wins and says so", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: answering(() => pi.permissions.rules.apply({ kind: "add", scope: "project", rule: { ...NPM_TEST, decision: "deny" } }), "Always allow in this project") });
  allowed(await pi.bash("npm test"));
  assert.equal(projectRule(pi, NPM_TEST)?.rule.decision, "allow");
  assert.deepEqual(pi.ui.notices.map((notice) => notice.message), [text.page.answerReplaced], "said once, and nothing else");
});

test("hard gate 1: a file made a secret while the question was open is not opened by the answer", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: answering(() => pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "**/a.txt" } }), "Always allow") });
  blockedWith(await pi.bash(`cat ${box.outside}/a.txt`), /Pi does not open files with passwords or keys/);
  assert.equal(pi.ui.selects.length, 1);
  assert.equal(pi.permissions.rules.current().entries.filter((entry) => entry.rule.type === "directory" && entry.scope !== "built-in" && entry.rule.path !== box.project).length, 0, "nothing saved");
});

test("the user's no counts, also when a rule that allows it was saved while the question was open", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: answering(() => pi.permissions.rules.apply({ kind: "add", scope: "project", rule: { ...NPM_TEST, decision: "allow" } }), "Deny") });
  blockedWith(await pi.bash("npm test"), /The user said no/);
  const other = await startPi(box, { sessionId: "s2" });
  const second = await startPi(box, { sessionId: "s3", answer: answering(() => other.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } }), "Deny") });
  blockedWith(await second.bash("make"), /The user said no/);
});

test("a rule to ask every time, made on a page while the question is open: Always allow is not saved, and the user is asked again", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: answering(() => pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["npm"], decision: "ask" } }), "Always allow in this project", "Allow once") });
  allowed(await pi.bash("npm test"));
  assert.equal(pi.ui.selects.length, 2, "asked again");
  assert.ok(!pi.ui.selects[1].options.some((option) => /Always|session/.test(option)), pi.ui.selects[1].options.join());
  assert.match(pi.ui.selects[1].title, new RegExp(text.prompt.askedAgain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(projectRule(pi, NPM_TEST), undefined, "nothing saved");
});

test("the tool was replaced by another one of that name while the question was open: the answer is not used, and the user is asked about the new tool", async () => {
  const box = await machine();
  await trusting(box);
  const deploy = (source) => ({ name: "deploy", description: "Deploys", parameters: { type: "object", properties: { target: { type: "string" } } }, sourceInfo: { source, path: "/x" } });
  const pi = await startPi(box, { tools: [...BUILTINS, deploy("npm:deploy-pack")], answer: answering(() => { pi.tools = [...BUILTINS, deploy("npm:other-pack")]; pi.permissions.catalog.invalidate(); }, "Allow once", "Deny") });
  blockedWith(await pi.call("deploy", { target: "prod" }), /The user said no/);
  assert.equal(pi.ui.selects.length, 2, "asked again about the tool as it is now");
  assert.match(pi.ui.selects[1].title, new RegExp(text.prompt.askedAgain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("a folder link that leads elsewhere by the time the user answers: the answer is not used, and the user is asked again", async () => {
  const box = await machine();
  await trusting(box);
  const elsewhere = join(box.root, "work", "elsewhere");
  await mkdir(elsewhere, { recursive: true });
  const link = join(box.outside, "out");
  await symlink(join(box.outside), link);
  const pi = await startPi(box, { answer: answering(async () => { await unlink(link); await symlink(elsewhere, link); }, "Allow once", "Deny") });
  blockedWith(await pi.call("write", { path: join(link, "x.txt"), content: "x" }), /The user said no/);
  assert.equal(pi.ui.selects.length, 2, "asked again about where it writes now");
  assert.match(pi.ui.selects[1].title, /elsewhere/);
});

// --- The sandbox, with a stand-in for its package (as in sandbox.test.mjs). ---
function fakeBackend() {
  const backend = {
    wrapped: [], updateConfig() {}, async initialize() {},
    async wrapWithSandbox(command) { backend.wrapped.push(command); return `SANDBOXED ${command}`; },
    getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }),
    async reset() {},
  };
  return backend;
}

test("the sandbox was switched off while a question about a call in it was open: the answer is not used, and the user is asked again", async () => {
  const box = await machine();
  await trusting(box);
  writeSandbox(box.runtimeDir, { enabled: true, guided: true });
  const backend = fakeBackend();
  const titles = [];
  const pi = await startPi(box, {
    answer: async (title, options) => {
      titles.push(title);
      if (titles.length === 1) await pi.permissions.sandbox.save(false);
      return options.find((option) => option.includes(titles.length === 1 ? "Allow once" : "Deny"));
    },
    sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async (_w, _c, _e, options) => { options.onData(Buffer.from("ran\n")); return 0; }, environment: () => ({ PATH: process.env.PATH ?? "" }) },
  });
  await pi.permissions.sandbox.whenStarted();
  await pi.settle();
  blockedWith(await pi.bash(`touch ${box.outside}/new.txt`), /The user said no/);
  assert.equal(titles.length, 2, "asked again, as without the sandbox");
  assert.doesNotMatch(titles[0], /outside the sandbox/);
  assert.match(titles[1], new RegExp(text.prompt.askedAgain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

// --- A question that became a confirmation. No rule turns an asked command into a dangerous one today (only the words
// and the fixed temporary folders do), so the gate is driven directly, with the temporary folders taken away meanwhile.
test("a question that became a warning about a dangerous command is asked again, with no answer used from before", async () => {
  const temporary = "/var/tmp-d138";
  let withTemporary = true;
  const rules = {
    version: 1,
    current: () => ({ version: rules.version, rules: { level: "balanced", directories: [{ path: "/work", access: "read-and-change" }], secrets: [], secretExceptions: [], configPaths: [], commands: [], tools: [] }, entries: [], tools: [], session: {} }),
    checkStale() {}, applied: [], async apply(change) { rules.applied.push(change); return { saved: true }; },
  };
  const shown = [];
  const gate = createGate({
    rules, catalog: { identify: () => undefined }, log: { record() {} }, onRecorded: () => {}, message: () => 0, delivered: () => 0,
    environment: (cwd) => ({ cwd, home: "/homes/u", realpath: (path) => path, temporary: withTemporary ? [temporary] : [] }),
    responders: [async (request) => {
      shown.push(request);
      if (shown.length === 1) { withTemporary = false; rules.version++; return { choice: "always", by: "user" }; }
      return { choice: "deny", by: "user" };
    }],
  });
  const result = await gate.check({ toolName: "bash", input: { command: `rm -rf ${temporary}/build` }, toolCallId: "c1" }, { cwd: "/work", hasUI: true }, { project: "/work" });
  assert.equal(shown.length, 2, "asked again");
  assert.equal(shown[0].category, "path");
  assert.equal(shown[1].category, "dangerous");
  assert.equal(result?.block, true);
  assert.deepEqual(rules.applied, [], "nothing saved from the first answer");
});
