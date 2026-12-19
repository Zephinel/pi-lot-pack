/** Tool sets: the user's journeys, and what must not happen. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { until } from "../support/time.mjs";

import { holds, nextSet, NORMAL, PRESETS } from "../../src/toolsets/model.ts";
import { onlyReads } from "../../src/toolsets/read-only.ts";
import { readSets, toolsetsFile, writeSet } from "../../src/toolsets/store.ts";
import { pureArguments, replaceProcess } from "../../extensions/toolsets/restart.ts";
import { noteOf } from "../../extensions/toolsets/pages.ts";
import { words } from "../../extensions/toolsets/copy.ts";
import { machine, startPi, trusting, BUILTINS, TOOLSETS_ENTRY } from "./support/fake-pi.mjs";
import { mergeSettings, putSandbox, readSettings } from "./support/settings.mjs";
import { temporarySync } from "../support/temporary.mjs";
import { capability, removeFolders } from "../../extensions/shared/capabilities.ts";
import { toModel } from "../../extensions/permissions/model-copy.ts";

const stateOf = (box) => box.runtimeDir;
const saveSets = (box, sets) => { const file = toolsetsFile(stateOf(box)); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify({ sets })); };
const extension = (name, extra = {}) => ({ name, description: name, parameters: { type: "object", properties: {} }, sourceInfo: { source: "npm:x", path: "/x/index.ts" }, ...extra });
const start = async (box, more = {}) => { await trusting(box); return startPi(box, { tools: [...BUILTINS, extension("web_search"), extension("delete_all")], ...more }); };
const toolset = (pi, args) => pi.commands.get("toolset").handler(args, pi.context);
/** The tools a request declares, of those active in Pi: Pi leaves out what the tools' `prepareLoadout` hide. */
const declared = async (pi) => {
  const all = [...pi.active].map((name) => ({ name }));
  const hidden = new Set(pi.loadouts.flatMap((tool) => tool.prepareLoadout?.({ declared: all })?.hiddenDeclarations ?? []));
  return all.map((tool) => tool.name).filter((name) => !hidden.has(name)).sort();
};
/** What a request tells the model about tool sets, at its start. */
const noteOn = async (pi) => (await pi.fire("context_with_system", { messages: [{ role: "system", content: "" }] }))?.messages[0].sections?.tool_set;
const run = (pi) => pi.fire("before_agent_start", { systemPromptOptions: { sections: {}, skills: [] } });

test("normal takes nothing away and tells the model nothing", async () => {
  const box = await machine();
  const pi = await start(box);
  const before = [...pi.active];
  await pi.fire("before_agent_start", { messageType: "user", systemPromptOptions: { sections: {}, skills: [] } });
  assert.deepEqual([...pi.active], before);
  assert.equal(await pi.fire("context_with_system", { messages: [] }), undefined);
  assert.equal(pi.ui.status.has("toolset"), false);
});

test("read-only: the model is shown the read tools and bash, and not the others", async () => {
  const box = await machine();
  const pi = await start(box);
  await toolset(pi, "read-only");
  assert.deepEqual(await declared(pi), ["bash", "find", "grep", "ls", "read"]);
  assert.ok(pi.active.has("write"), "Pi's own list is left alone");
  assert.match(pi.ui.status.get("toolset"), /read-only/);
  assert.match(await noteOn(pi), /read-only/);
});

test("a tool outside the set is refused without a question, also when another tool calls it", async () => {
  const box = await machine();
  const pi = await start(box);
  await toolset(pi, "read-only");
  const refused = await pi.call("delete_all", {});
  assert.equal(refused.block, true);
  assert.match(refused.reason, /tool set "read-only"/);
  const nested = await pi.call("write", { path: "src/a.ts", content: "x" }, "n1", { parentToolCallId: "p1" });
  assert.equal(nested.block, true);
  assert.equal(pi.ui.selects.length, 0, "no question");
});

test("a tool that activates itself is not declared either, and its call is refused", async () => {
  const box = await machine();
  const pi = await start(box);
  await toolset(pi, "read-only");
  pi.active.delete("delete_all");
  pi.active.add("delete_all");
  assert.equal((await declared(pi)).includes("delete_all"), false);
  assert.equal((await pi.call("delete_all", {}))?.block, true);
});

test("from set to set and back to normal: no tool of the user's is turned off, and one a set names is on", async () => {
  const box = await machine();
  saveSets(box, { web: { tools: ["web_search"], bash: "off" } });
  const pi = await start(box);
  pi.active = new Set([...pi.active].filter((tool) => tool !== "grep" && tool !== "delete_all"));
  const before = [...pi.active];
  await toolset(pi, "chat-only");
  assert.deepEqual([...pi.active], before);
  await toolset(pi, "read-only");
  assert.deepEqual([...pi.active].sort(), [...before, "grep"].sort(), "the set names it");
  await toolset(pi, "web");
  assert.deepEqual(await declared(pi), ["web_search"]);
  await toolset(pi, "normal");
  assert.deepEqual([...pi.active].sort(), [...before, "grep"].sort(), "all that were on, and delete_all, off by the user's choice, stays off");
  // Turned off again during the set, by the user or another extension: on again before the next run.
  await toolset(pi, "read-only");
  pi.active.delete("grep");
  await run(pi);
  assert.ok(pi.active.has("grep"));
});

test("the ask-for-approval tool is not the set's to take away, and a tool it asks about stays refused", async () => {
  const box = await machine();
  const pi = await start(box);
  await toolset(pi, "read-only");
  const { block } = (await pi.call("delete_all", {})) ?? {};
  assert.equal(block, true);
  pi.active = new Set([...[...pi.active], "request_approval"]);
  assert.ok((await declared(pi)).includes("request_approval"));
});

test("chat-only: no tools and no commands", async () => {
  const box = await machine();
  const pi = await start(box);
  await toolset(pi, "chat-only");
  assert.deepEqual(await declared(pi), []);
  assert.equal((await pi.bash("ls")).block, true);
  assert.equal((await pi.call("read", { path: "README.md" })).block, true);
});

test("the user's own set: only the two tools chosen, by name, from any source", async () => {
  const box = await machine();
  saveSets(box, { search: { tools: ["read", "web_search"], bash: "off" } });
  const pi = await start(box);
  await toolset(pi, "search");
  assert.deepEqual(await declared(pi), ["read", "web_search"]);
  assert.equal((await pi.bash("ls")).block, true);
  assert.equal((await pi.call("edit", { path: "README.md" })).block, true);
});

test("without a sandbox, read-only runs what the tables know to read and refuses the rest, and says it is not fully read-only", async () => {
  const box = await machine();
  const pi = await start(box);
  await toolset(pi, "read-only");
  assert.equal(await pi.bash("cat README.md"), undefined);
  for (const command of ["rm README.md", "npm test", "cat README.md > b", "curl https://a.example"]) {
    assert.match((await pi.bash(command))?.reason ?? "", /allows only read-only commands/, command);
  }
  assert.match(pi.ui.status.get("toolset"), /not fully read-only/);
  assert.equal(pi.ui.selects.length, 0);
});

test("a set allows nothing: a rule's deny and a secret stay refused, a question stays a question", async () => {
  const box = await machine();
  const pi = await start(box);
  await toolset(pi, "read-only");
  assert.equal((await pi.call("read", { path: ".env" })).block, true);
  const asked = await startPi(box, { sessionId: "s2", tools: [...BUILTINS, extension("web_search")], answer: () => undefined });
  saveSets(box, { web: { tools: ["web_search"], bash: "off" } });
  await toolset(asked, "web");
  const call = await asked.call("web_search", {});
  assert.equal(call?.block, true, "no rule for it: it is asked about, and Esc refuses");
  assert.equal(asked.ui.selects.length, 1, "asked once");
});

test("a set changed while a question waits: the answer does not run the call", async () => {
  const box = await machine();
  const pi = await start(box, { answer: async (_title, options) => { await toolset(pi, "chat-only"); return options[0]; } });
  const result = await pi.call("web_search", {});
  assert.equal(result?.block, true);
  assert.match(result.reason, /tool set "chat-only"/);
});

test("a resumed session gets its set back, as it was, even if the saved one is gone", async () => {
  const box = await machine();
  saveSets(box, { mine: { tools: ["read"], bash: "off" } });
  const first = await start(box);
  const entries = [];
  await toolset(first, "mine");
  const again = await startPi(box, { sessionId: "s1", reason: "resume", tools: BUILTINS, settle: false });
  entries.push({ type: "custom", customType: "toolset", data: { set: { name: "mine", tools: ["read"], bash: "off" } } });
  saveSets(box, {});
  again.context.sessionManager.getBranch = () => entries;
  await again.fire("session_start", { reason: "resume" });
  await again.settle();
  assert.deepEqual(await declared(again), ["read"]);
  assert.match(again.ui.notices.map((notice) => notice.message).join(), /mine no longer exists/);
});

test("a tool sets file that cannot be read: the presets apply, the rules go on, it is said, and it is not overwritten", async () => {
  const box = await machine();
  const file = toolsetsFile(stateOf(box));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "{ not json");
  const pi = await start(box);
  await toolset(pi, "read-only");
  assert.match(pi.ui.notices.map((notice) => notice.message).join(), /cannot be read/);
  assert.equal(readSets(file).problem, "file");
  assert.throws(() => writeSet(file, "x", { name: "x", tools: [], bash: "off" }));
  assert.equal(readFileSync(file, "utf8"), "{ not json");
  assert.equal(await pi.call("read", { path: "README.md" }), undefined);
});

test("a whole name offers nothing to complete, so Enter runs the command (seen in real Pi)", async () => {
  const box = await machine();
  const pi = await start(box);
  const complete = pi.commands.get("toolset").getArgumentCompletions;
  assert.equal(complete("read-only"), null);
  assert.equal(complete("zzz"), null);
  assert.deepEqual(complete("re").map((item) => item.value), ["read-only"]);
  assert.ok(complete("").some((item) => item.value === "pure-pi"));
});

test("an unknown name changes nothing and lists the names", async () => {
  const box = await machine();
  const pi = await start(box);
  await toolset(pi, "nope");
  assert.match(pi.ui.notices.at(-1).message, /normal, read-only, chat-only, pure-pi/);
  assert.equal(pi.ui.status.has("toolset"), false);
});

test("the flag starts with a set, in a mode without a screen too", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { hasUI: false, flags: { toolset: "chat-only" } });
  await run(pi);
  assert.deepEqual(await declared(pi), []);
});

test("pure-pi without the terminal view says why and stays", async () => {
  const box = await machine();
  const pi = await start(box);
  let down = 0;
  pi.context.shutdown = () => { down++; };
  await toolset(pi, "pure-pi");
  assert.equal(down, 0);
  assert.equal(pi.ui.notices.at(-1).message, words.purePi.noScreen);
});

test("pure-pi: the switches reach what a new install shows, and keep its sessions apart", () => {
  const args = pureArguments("a/b", "high", "/s");
  for (const flag of ["-ne", "-ns", "-np", "--no-mcp", "-nc", "-na"]) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf("--append-system-prompt") + 1], "");
  assert.deepEqual(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2), ["--model", "a/b"]);
  assert.equal(args[args.indexOf("--session-dir") + 1], "/s");
  assert.ok(!args.includes("--thinking") || args[args.indexOf("--thinking") + 1] === "high");
  assert.deepEqual(pureArguments(undefined, undefined, "/s").filter((arg) => arg === "--model" || arg === "--thinking"), []);
});

test("pure-pi: no execve means the old process waits; neither way working says so", () => {
  const seen = [];
  replaceProcess(["-ne"], "failed", { execve: () => { throw new Error("no"); }, spawn: (file, args) => { seen.push(args.at(-1)); return { status: 0 }; } });
  assert.deepEqual(seen, ["-ne"]);
  const said = [];
  replaceProcess(["-ne"], "failed", { execve: () => { throw new Error("no"); }, spawn: () => ({ status: null, error: new Error("x") }), said: (line) => said.push(line) });
  assert.deepEqual(said, ["failed"]);
  process.exitCode = undefined;
});

test("the key that goes round never reaches pure-pi", () => {
  const seen = new Set();
  let name = "normal";
  for (let i = 0; i < 6; i++) { name = nextSet(PRESETS, name).name; seen.add(name); }
  assert.deepEqual([...seen].sort(), ["chat-only", "normal", "read-only"]);
  assert.equal(holds(NORMAL, "anything"), true);
});

test("onlyReads: redirects and unknown programs do not count, and a path outside the project does", () => {
  for (const command of ["cat /etc/hosts", "ls -la", "git log -5", "grep foo src/a.ts"]) assert.equal(onlyReads(command, "/w/p", "/h"), true, command);
  for (const command of ["cat a > b", "rm a", "npm test", "git push", "$(rm a)", "ls; rm a", "python3 -c 'print(1)'"]) assert.equal(onlyReads(command, "/w/p", "/h"), false, command);
});

test("saved sets: a preset taken away is the preset again; a set that cannot be used is left out and named", async () => {
  const box = await machine();
  const file = toolsetsFile(stateOf(box));
  mkdirSync(dirname(file), { recursive: true });
  writeSet(file, "read-only", { name: "read-only", tools: ["read"], bash: "read-only", network: true });
  assert.equal(readSets(file).sets.find((set) => set.name === "read-only").network, true);
  writeSet(file, "read-only", undefined);
  assert.deepEqual(readSets(file).sets.find((set) => set.name === "read-only").tools, ["read", "grep", "find", "ls"]);
  saveSets(box, { good: { tools: [], bash: "off" }, bad: { tools: 3, bash: "off" } });
  const read = readSets(file);
  assert.deepEqual(read.problem, ["bad"]);
  assert.ok(read.sets.some((set) => set.name === "good"));
  assert.ok(!read.sets.some((set) => set.name === "bad"));
});

test("what a look found reads as a note beside the tool, in every case", () => {
  const made = { source: "s", schema: "s", params: [], model: "m", at: "t", id: "i" };
  const base = { pathFields: [], recommend: "allow", summary: "", evidence: [], unsure: [], dependencies: [], made };
  const row = (finding, more = {}) => noteOf({ name: "x", lookable: true, ...(finding ? { look: { finding } } : {}), ...more });
  assert.equal(row(undefined), "code not read");
  assert.match(noteOf({ name: "tool_search", lookable: false }), /other tools/);
  assert.equal(noteOf({ name: "x", lookable: false }), "");
  assert.equal(noteOf({ name: "x", lookable: false, readOnlyHint: true }), "says it only reads (not checked)");
  assert.equal(row(base), "code read (nothing said about reading or writing)");
  assert.equal(row({ ...base, changes: "no", sendsOut: "no" }), "only reads");
  assert.equal(row({ ...base, changes: "no", sendsOut: "yes" }), "only reads, sends data to the network");
  assert.equal(row({ ...base, changes: "yes", sendsOut: "unknown" }), "makes changes, not sure whether it sends data to the network");
  assert.equal(row({ ...base, changes: "unknown", sendsOut: "no" }), "not sure whether it makes changes");
  assert.equal(row({ ...base, changes: "no", sendsOut: "no" }, { current: false }), "only reads (possibly out of date)");
});

const realSkip = process.platform !== "darwin" ? "macOS only" : process.env.SANDBOX_RUNTIME === "1" ? "already inside a sandbox" : false;

const inSandbox = async (network) => {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true });
  saveSets(box, { "read-only": { tools: ["read"], bash: "read-only", network } });
  const pi = await startPi(box, { sandbox: { temporary: box.temporary } });
  await until(() => pi.permissions.sandbox.state().ready || pi.permissions.sandbox.state().failure, "the sandbox is ready or failed");
  assert.equal(pi.permissions.sandbox.state().ready, true);
  await toolset(pi, "read-only");
  let id = 0;
  const bash = (command, input = {}) => pi.registered[0].execute(`c${++id}`, { command, ...input }, undefined, undefined, pi.context).then((result) => result.content.map((part) => part.text ?? "").join(""), (error) => String(error));
  return { box, pi, bash };
};

test("macOS, the real package: a read-only set stops every write in the project, whatever the command is, and reads go on", { skip: realSkip }, async () => {
  const { box, pi, bash } = await inSandbox(false);
  try {
    // A script hides its writes from any rule: only the sandbox can stop them.
    writeFileSync(join(box.project, "w.sh"), `echo in > '${box.project}/in.txt'\necho tmp > "$TMPDIR/t.txt"\ncat "$TMPDIR/t.txt"\n`);
    assert.equal(await pi.bash("bash w.sh"), undefined, "the set does not refuse it: the sandbox holds it");
    const output = await bash("bash w.sh");
    assert.equal(existsSync(join(box.project, "in.txt")), false, "the write in the project did not land");
    assert.match(output, /Operation not permitted/);
    for (const command of ["git push", "curl -X POST https://a.example", "npm install"]) assert.equal(await pi.bash(command), undefined, `no question: ${command}`);
    assert.equal(pi.ui.selects.length, 0);
    assert.match(output, /tmp/, "the temporary folder stays writable, as programs need");
    assert.match(await bash("cat README.md"), /x/);
    assert.equal(pi.ui.status.get("toolset"), "tool set: read-only");
    // Asking to run outside does not take a command out of it.
    await bash(`echo out > '${box.project}/out.txt'`, { outsideSandbox: true });
    assert.equal(existsSync(join(box.project, "out.txt")), false);
    // The model is told what holds.
    const options = { sections: {}, skills: [] };
    await pi.fire("before_agent_start", { messageType: "user", systemPromptOptions: options });
    assert.match(await noteOn(pi), /Operation not permitted/);
    assert.ok(!options.sections.sandbox?.includes(box.project), "the project is not named as writable");
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: back to normal, the same write lands", { skip: realSkip }, async () => {
  const { box, pi, bash } = await inSandbox(false);
  try {
    await toolset(pi, "normal");
    await bash(`echo in > '${box.project}/in.txt'`);
    assert.equal(readFileSync(join(box.project, "in.txt"), "utf8"), "in\n");
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: a read-only set that turned the network off has none, with no question; one that has it can read", { skip: realSkip }, async () => {
  const closed = await inSandbox(false);
  try {
    assert.equal(closed.pi.permissions.sandbox.boundary().domains.length, 0);
    const output = await closed.bash("curl -sS -m 5 https://registry.npmjs.org/ -o /dev/null -w '%{http_code}' ; echo; echo done");
    assert.doesNotMatch(output, /^200/m);
    assert.equal(closed.pi.ui.selects.length, 0);
  } finally { await closed.pi.permissions.sandbox.stop(); }
  const open = await inSandbox(true);
  try { assert.ok(open.pi.permissions.sandbox.boundary().domains.length > 0); } finally { await open.pi.permissions.sandbox.stop(); }
  // A set that says nothing about it has it on.
  const unsaid = await inSandbox(undefined);
  try { assert.ok(unsaid.pi.permissions.sandbox.boundary().domains.length > 0); } finally { await unsaid.pi.permissions.sandbox.stop(); }
});

const stand = () => ({ wrapped: [], starts: 0, async initialize(config, ask) { this.starts++; this.config = config; this.ask = ask; }, updateConfig(config) { this.config = config; }, async wrapWithSandbox(command, _shell, custom) { this.wrapped.push({ ...custom, command }); return command; }, getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }), async reset() {} });
const withStandIn = async (rules = {}, project, more = {}, backendMore = {}) => {
  const box = await machine();
  if (project) { box.project = project; writeFileSync(join(project, "README.md"), "x"); }
  await trusting(box);
  mergeSettings(box.runtimeDir, { rules: { ...readSettings(box.runtimeDir).rules, ...rules } });
  putSandbox(box.runtimeDir, { enabled: true, guided: true });
  if (backendMore.sets) saveSets(box, backendMore.sets);
  const backend = { ...stand(), ...(backendMore.denyReason ? { askCallbackDenyReason: true } : {}) };
  const pi = await startPi(box, { sandbox: { load: async () => backend, platform: "darwin", ...(project ? {} : { temporary: box.temporary }), run: async () => 0, environment: () => ({ PATH: process.env.PATH ?? "" }) }, ...more });
  await pi.permissions.sandbox.whenStarted();
  await toolset(pi, "read-only");
  return { box, pi, backend };
};

test("in You Shall Pass a read-only set still holds commands in its sandbox, also one the model asks to run outside", async () => {
  const { pi, backend } = await withStandIn();
  await pi.permissions.rules.apply({ kind: "level", level: "pass" });
  assert.equal(await pi.call("bash", { command: "echo hi", outsideSandbox: true }, "c-out"), undefined);
  await pi.registered[0].execute("c-out", { command: "echo hi", outsideSandbox: true }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 1);
  await pi.permissions.sandbox.stop();
});

test("a read-only set with the network off refuses every site without a question, and says why to the model where the sandbox can", async () => {
  for (const denyReason of [true, false]) {
    const { pi, backend } = await withStandIn({}, undefined, {}, { denyReason, sets: { "read-only": { tools: ["read"], bash: "read-only", network: false } } });
    assert.deepEqual(await backend.ask({ host: "example.org" }), denyReason ? { allow: false, reason: toModel.readOnlySiteRefused } : false);
    assert.equal(pi.ui.selects.length, 0);
    await pi.permissions.sandbox.stop();
  }
});

test("read-only from the command line, before the sandbox is up: the status line stops saying it is not fully read-only once it is", async () => {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true, guided: true });
  const pi = await startPi(box, { flags: { toolset: "read-only" }, sandbox: { load: async () => stand(), platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: process.env.PATH ?? "" }) } });
  await pi.permissions.sandbox.whenStarted();
  assert.equal(pi.ui.status.get("toolset"), words.status("read-only", false, true), "at once, before the first message");
  await pi.permissions.sandbox.stop();
});

test("read-only keeps the question the user's own ask rule asks for", async () => {
  const { pi } = await withStandIn({ commands: [{ prefix: ["cat"], decision: "ask" }] });
  await pi.bash("cat README.md");
  assert.equal(pi.ui.selects.length, 1);
  await pi.permissions.sandbox.stop();
});

test("read-only keeps the question about a protected name the sandbox cannot hold, and about reading outside", async () => {
  const { pi } = await withStandIn({ secrets: ["credentials.json"] });
  await pi.call("bash", { command: "python3 -c 'print(open(\"credentials.json\").read())'" });
  assert.equal(pi.ui.selects.length, 1);
  await pi.permissions.sandbox.stop();
  const again = await withStandIn();
  await again.pi.bash(`cat ${again.box.outside}/a.txt`);
  assert.equal(again.pi.ui.selects.length, 1, "reading is not what a read-only sandbox stops");
  await again.pi.permissions.sandbox.stop();
});

test("a rule that lets a program run says nothing about what it reads; its path outside still asks, written or as a glob's match", async () => {
  // Also what a known runner runs (`npx tsx`, `uv run`): its paths are the line's question too.
  for (const [program, ruled, path] of [["plutil -p", true, "a.txt"], ["python3", true, "a.txt"], ["plutil -p", true, "*.txt"], ["plutil -p", false, "*.txt"], ["npx tsx", false, "a.txt"], ["uv run python3", false, "*.txt"]]) {
    const { box, pi } = await withStandIn(ruled ? { commands: [{ prefix: [program.split(" ")[0]], decision: "allow" }] } : {});
    await pi.bash(`${program} ${box.outside}/${path}`);
    assert.equal(pi.ui.selects.length, 1, `${program} ${path}, rule ${ruled}`);
    // In the folders, the same rule needs no question.
    if (ruled) {
      await pi.bash(`${program} README.md`);
      assert.equal(pi.ui.selects.length, 1, `${program} in the project`);
    }
    await pi.permissions.sandbox.stop();
  }
});

test("what only writes or reaches the network needs no question there, because neither can happen", async () => {
  const { pi } = await withStandIn();
  for (const command of ["git push", "curl -X POST https://a.example", "touch a.txt", "npm install"]) assert.equal(await pi.bash(command), undefined, command);
  assert.equal(pi.ui.selects.length, 0);
  await pi.permissions.sandbox.stop();
});

test("with the default temporary folder, a project in /tmp is not writable in read-only", async () => {
  const project = realpathSync(temporarySync("plp-toolset-", { short: true }));
  try {
    const { pi, backend } = await withStandIn({}, project);
    await pi.bash("printf changed > notes.txt");
    await pi.registered[0].execute("c1", { command: "printf changed > notes.txt" }, undefined, undefined, pi.context);
    const { allowWrite } = backend.wrapped.at(-1).filesystem;
    assert.equal(allowWrite.filter((entry) => project === entry.path || project.startsWith(`${entry.path}/`)).length, 0, JSON.stringify(allowWrite));
    // Its own folder, and on macOS the cache of Apple's tools in the user's temporary folder (xcrunCache), nothing else.
    const cache = (entry) => /\/xcrun_db(?:-\*)?$/.test(typeof entry === "string" ? entry : entry.path);
    assert.equal(allowWrite.filter((entry) => !cache(entry)).length, 1, JSON.stringify(allowWrite));
    assert.ok(allowWrite.filter(cache).length <= 2, JSON.stringify(allowWrite));
    await pi.permissions.sandbox.stop();
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test("each request says the set in force, from the set itself, and nothing is kept in the session", async () => {
  const box = await machine();
  const pi = await start(box);
  assert.equal(await noteOn(pi), undefined, "never limited: nothing is added");
  await toolset(pi, "read-only");
  for (let i = 0; i < 2; i++) assert.match(await noteOn(pi), /read-only/, "every request, also a retry");
  await toolset(pi, "chat-only");
  await toolset(pi, "normal");
  assert.match(await noteOn(pi), /usual tools/, "the last switch is what counts");
  assert.ok(pi.entries.every((entry) => entry.data.set), "only the set is kept: no message to go stale");
});

test("a set changed on the page while in force is what the next request says", async () => {
  const box = await machine();
  saveSets(box, { mine: { tools: ["read"], bash: "read-only" } });
  const pi = await start(box);
  await toolset(pi, "mine");
  assert.match(await noteOn(pi), /Commands/);
  pi.ui.answer = (() => { const picks = ["Change a tool set", "mine", "Commands Pi can run: read-only"]; return (_title, options) => { const text = picks.shift(); return text && options.find((option) => option.includes(text)); }; })();
  await toolset(pi, "");
  assert.match(await noteOn(pi), /cannot run commands/);
});

test("after /reload the note follows the branch: normal after a limit still says so; a fresh session says nothing", async () => {
  const box = await machine();
  const pi = await start(box);
  pi.context.sessionManager.getBranch = () => [{ type: "custom", customType: "toolset", data: { set: { name: "read-only", tools: ["read"], bash: "read-only" }, base: ["read", "edit"] } }, { type: "custom", customType: "toolset", data: { set: { name: "normal", tools: "all", bash: "all" } } }];
  await pi.fire("session_start", { reason: "reload" });
  await pi.settle();
  assert.match(await noteOn(pi), /usual tools/);
  pi.context.sessionManager.getBranch = () => [];
  await pi.fire("session_start", { reason: "new" });
  await pi.settle();
  assert.equal(await noteOn(pi), undefined);
});

test("two sessions share the folder: one stopping leaves it for the other, and a command in flight", async () => {
  const project = realpathSync(temporarySync("plp-toolset-", { short: true }));
  try {
    const { pi } = await withStandIn({}, project);
    await pi.registered[0].execute("c1", { command: "true" }, undefined, undefined, pi.context);
    const folder = `/tmp/pi-read-only-${process.pid}`;
    assert.equal(existsSync(folder) || existsSync(`/private${folder}`), true);
    await pi.permissions.sandbox.stop();
    assert.equal(existsSync(folder) || existsSync(`/private${folder}`), true, "a stop does not take it away");
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test("macOS, the real package, F2: a project in /tmp with the default temporary folder: the write does not land, and programs still have a place to write", { skip: realSkip }, async () => {
  const project = realpathSync(temporarySync("plp-toolset-real-", { short: true }));
  const box = await machine();
  box.project = project;
  writeFileSync(join(project, "README.md"), "x");
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true });
  const pi = await startPi(box, { sandbox: {} });
  try {
    await until(() => pi.permissions.sandbox.state().ready || pi.permissions.sandbox.state().failure, "the sandbox is ready or failed");
    assert.equal(pi.permissions.sandbox.state().ready, true);
    await toolset(pi, "read-only");
    const output = (await pi.registered[0].execute("c1", { command: 'printf changed > notes.txt; echo t > "$TMPDIR/t.txt"; cat "$TMPDIR/t.txt"; echo "dir=$TMPDIR"' }, undefined, undefined, pi.context)).content.map((part) => part.text ?? "").join("");
    assert.equal(existsSync(join(project, "notes.txt")), false, output);
    assert.match(output, /^t$/m);
    assert.match(output, /dir=.*pi-read-only-/);
  } finally { await pi.permissions.sandbox.stop(); rmSync(project, { recursive: true, force: true }); }
});

test("second round: the read-only folder goes before Pure Pi replaces the process, whichever came first", async () => {
  const project = realpathSync(temporarySync("plp-toolset-", { short: true }));
  try {
    const { pi } = await withStandIn({}, project);
    await pi.registered[0].execute("c1", { command: "true" }, undefined, undefined, pi.context);
    const folder = realpathSync(`/tmp`) + `/pi-read-only-${process.pid}`;
    assert.equal(existsSync(folder), true);
    // What Pure Pi runs before it replaces the process.
    removeFolders();
    assert.equal(existsSync(folder), false);
    await pi.registered[0].execute("c2", { command: "true" }, undefined, undefined, pi.context);
    assert.equal(existsSync(folder), true, "made again when needed");
    await pi.permissions.sandbox.stop();
    removeFolders();
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test("real model, 2026-11-05: a write outside the folders needs no question in a read-only set, because it cannot land; a read there still asks", async () => {
  const { box, pi } = await withStandIn();
  assert.equal(await pi.bash(`echo hi > ${box.outside}/new.txt`), undefined);
  assert.equal(pi.ui.selects.length, 0);
  await pi.bash(`cat ${box.outside}/a.txt`);
  assert.equal(pi.ui.selects.length, 1);
  await pi.permissions.sandbox.stop();
});

// What the read-only sandbox holds is no reason to ask, with the network on or off: writes here, and writes to a site,
// which its network layer refuses. What it does not hold still asks.
for (const network of [false, true]) {
  test(`read-only, network ${network ? "on" : "off"}: only what the sandbox does not hold asks`, async () => {
    const box = await machine();
    await trusting(box);
    mergeSettings(box.runtimeDir, { rules: { ...readSettings(box.runtimeDir).rules, commands: [{ prefix: ["wc"], decision: "ask" }] } });
    putSandbox(box.runtimeDir, { enabled: true, guided: true });
    saveSets(box, { "read-only": { tools: ["read"], bash: "read-only", network } });
    const pi = await startPi(box, { sandbox: { load: async () => stand(), platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: process.env.PATH ?? "" }) } });
    await pi.permissions.sandbox.whenStarted();
    await toolset(pi, "read-only");
    for (const command of [`echo hi > ${box.outside}/new.txt`, "touch a.txt", "git push", "curl -X POST https://a.example", "npm install", "gh pr create", "npm publish"]) {
      assert.equal(await pi.bash(command), undefined, command);
    }
    assert.equal(await pi.call("bash", { command: "git push", outsideSandbox: true }), undefined, "asking to run outside changes nothing: it stays inside");
    assert.equal(pi.ui.selects.length, 0, "no question about what cannot happen");
    // A protected name the sandbox cannot hold: the test of F1 above.
    for (const command of [`cat ${box.outside}/a.txt`, "wc README.md"]) {
      const before = pi.ui.selects.length;
      await pi.bash(command);
      assert.equal(pi.ui.selects.length, before + 1, `still asks: ${command}`);
    }
    await pi.permissions.sandbox.stop();
  });
}

test("outside a read-only set the same questions stay: the answer there changes what happens", async () => {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true, guided: true });
  const pi = await startPi(box, { sandbox: { load: async () => stand(), platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: process.env.PATH ?? "" }) } });
  await pi.permissions.sandbox.whenStarted();
  for (const command of [`echo hi > ${box.outside}/new.txt`, "git push"]) {
    const before = pi.ui.selects.length;
    await pi.bash(command);
    assert.equal(pi.ui.selects.length, before + 1, command);
  }
  await pi.permissions.sandbox.stop();
});

// The claim "a write cannot land" must be true, and a path only guessed to be written may be read.
test("what the sandbox package always leaves writable is closed in a read-only set: every entry of its own list", async () => {
  const { getDefaultWritePaths } = await import("@anthropic-ai/sandbox-runtime");
  const { READ_ONLY_CLOSES } = await import("../../src/permissions/sandbox/policy.ts");
  const home = process.env.HOME;
  const closed = READ_ONLY_CLOSES.map((path) => path.replace(/^~/, home));
  for (const path of getDefaultWritePaths().filter((item) => !item.startsWith("/dev/"))) assert.ok(closed.includes(path), `the package opens ${path}`);
});

test("in the configuration a read-only set runs with, those paths are denied, also with the npm cache among the writable folders", async () => {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true, guided: true, writable: ["~/.npm"] });
  const backend = stand();
  const pi = await startPi(box, { sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: process.env.PATH ?? "" }) } });
  await pi.permissions.sandbox.whenStarted();
  await toolset(pi, "read-only");
  await pi.registered[0].execute("c1", { command: "true" }, undefined, undefined, pi.context);
  const denied = backend.wrapped.at(-1).filesystem.denyWrite.map((entry) => entry.path ?? entry);
  for (const path of [`${box.home}/.npm/_logs`, `${box.home}/.claude/debug`, "/tmp/claude", "/private/tmp/claude"]) assert.ok(denied.includes(path), path);
  await pi.permissions.sandbox.stop();
});

test("macOS, the real package: nothing lands in /tmp/claude in a read-only set", { skip: realSkip }, async () => {
  const { pi, bash } = await inSandbox(false);
  const name = `/tmp/claude/plp-sentinel-${process.pid}`;
  try {
    await bash(`mkdir -p /tmp/claude && echo x > ${name}`);
    assert.equal(existsSync(name), false);
  } finally { await pi.permissions.sandbox.stop(); rmSync(name, { force: true }); }
});

test("a program the rules do not know: a path may be what it reads, so outside the folders it asks; inside it does not", async () => {
  const { box, pi } = await withStandIn();
  // First these: a no to a question below pauses the sandbox until the user's next message.
  for (const command of ["python3 src/a.py", "npm test", `rm ${box.outside}/a.txt`, `tee ${box.outside}/x`]) assert.equal(await pi.bash(command), undefined, command);
  assert.equal(pi.ui.selects.length, 0, "a program known to write, or no path outside: no question");
  for (const command of [`plutil -p ${box.outside}/a.txt`, `python3 ${box.outside}/inspect.py`, `git push; python3 ${box.outside}/inspect.py`]) {
    const before = pi.ui.selects.length;
    await pi.bash(command);
    assert.equal(pi.ui.selects.length, before + 1, command);
  }
  await pi.permissions.sandbox.stop();
});

test("the note says what holds with the network on: reading, without claiming nothing can be sent", () => {
  const set = { name: "read-only", tools: [], bash: "read-only", network: true };
  assert.doesNotMatch(words.toModel.section(set, true, []), /not send anything/);
  assert.match(words.toModel.section(set, true, []), /read from the network/);
});

test("a set of the user's with no limit is called by its name, not normal, on the screen and to the model", async () => {
  const box = await machine();
  saveSets(box, { mine: { tools: "all", bash: "all", from: "normal" } });
  const pi = await start(box);
  await toolset(pi, "read-only");
  await toolset(pi, "mine");
  assert.ok(pi.ui.notices.some((notice) => /Tool set: mine/.test(notice.message)), JSON.stringify(pi.ui.notices));
  const note = await noteOn(pi);
  assert.match(note, /"mine"/);
  assert.doesNotMatch(note, /"normal"/);
});

test("the page opened by the command says what holds here: without a sandbox, commands cannot reach the internet", async () => {
  const { piScreen } = await import("./support/pi-screen.mjs");
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const box = await machine();
  const pi = await start(box);
  const terminal = piScreen({ rows: 60 });
  const opening = pi.commands.get("toolset").handler("", { ...pi.context, mode: "tui", ui: { ...pi.context.ui, ...terminal.ui } });
  await until(() => terminal.shown().length > 0, "the page is drawn");
  terminal.press("\x1b[B");
  const shown = await until(() => { const text = terminal.shown().join(" "); return /cannot reach the internet/.test(text) && text; }, () => `the row's help: ${terminal.shown().join(" ")}`);
  assert.match(shown, /cannot reach the internet/, shown);
  assert.doesNotMatch(shown, /can download/);
  terminal.press("\x1b");
  await opening;
});

test("a set with no limit, given limits in another window: /reload follows the file, as for any set but normal", async () => {
  const box = await machine();
  saveSets(box, { base: { tools: "all", bash: "all", from: "normal" } });
  const first = await start(box);
  await toolset(first, "base");
  const saved = first.saved?.at(-1);
  assert.ok(saved);
  saveSets(box, { base: { tools: ["read"], bash: "off", from: "normal" } });
  const again = await start(box, { settle: false, reason: "reload" });
  again.context.sessionManager.getBranch = () => [{ type: "custom", customType: "toolset", data: saved }];
  await again.fire("session_start", { reason: "reload" });
  assert.equal((await again.bash("ls"))?.block, true);
  assert.equal((await again.call("edit", { path: "README.md" }))?.block, true);
});

test("a page that cannot open says which tool set is in use", async () => {
  const box = await machine();
  const pi = await start(box);
  const notices = [];
  const ui = Object.create(pi.ui, { notify: { value: (message) => notices.push(message) }, custom: { value: () => { throw new Error("no view"); } } });
  await pi.commands.get("toolset").handler("", Object.create(pi.context, { mode: { value: "tui" }, hasUI: { value: true }, ui: { value: ui } }));
  assert.deepEqual(notices, ["Tool set: normal."]);
});

// Installed as two packages, the extensions may load in either order: the permission extension then asks the tool sets'
// check itself, before its question.
test("the permission extension loaded first: a tool outside the set is refused without a question, also one another tool calls", async () => {
  const box = await machine();
  const pi = await start(box, { toolsets: "last", answer: () => { throw new Error("no question is asked"); } });
  await toolset(pi, "read-only");
  for (const [tool, input, extra] of [["delete_all", {}], ["web_search", {}], ["write", { path: "src/a.ts", content: "x" }, { parentToolCallId: "p1" }]]) {
    const refused = await pi.call(tool, input, undefined, extra);
    assert.match(refused?.reason ?? "", /tool set "read-only"/, tool);
  }
  assert.equal(pi.ui.selects.length, 0, "no question");
});

test("the permission extension loaded first: a set changed while a question waits still refuses the answer", async () => {
  const box = await machine();
  const pi = await start(box, { toolsets: "last", answer: async (_title, options) => { await toolset(pi, "chat-only"); return options[0]; } });
  const result = await pi.call("web_search", {});
  assert.match(result?.reason ?? "", /tool set "chat-only"/);
});

test("the permission extension loaded first: a read-only set still holds commands in the sandbox, writing only to its own folder", async () => {
  const project = realpathSync(temporarySync("plp-toolset-", { short: true }));
  try {
    const { pi, backend } = await withStandIn({}, project, { toolsets: "last" });
    assert.equal(await pi.bash("git push"), undefined, "no question about what cannot happen");
    assert.equal(pi.ui.selects.length, 0);
    await pi.registered[0].execute("c1", { command: "printf changed > notes.txt" }, undefined, undefined, pi.context);
    const { allowWrite } = backend.wrapped.at(-1).filesystem;
    assert.equal(allowWrite.filter((entry) => project === entry.path || project.startsWith(`${entry.path}/`)).length, 0, JSON.stringify(allowWrite));
    await pi.permissions.sandbox.stop();
  } finally { rmSync(project, { recursive: true, force: true }); }
});

/**
 * Two sessions in one process, as a subagent's: the first owns the sandbox package, of which the process has one, the
 * second is its guest. A command of either runs until `end()`.
 */
const twoSessions = async () => {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true, guided: true, domains: ["listed.example"] });
  saveSets(box, { offline: { tools: ["read"], bash: "read-only", network: false } });
  const backend = stand();
  const waiting = [];
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: () => new Promise((done) => waiting.push(() => done(0))), environment: () => ({ PATH: process.env.PATH ?? "" }) };
  const open = (sessionId) => startPi(box, { sessionId, tools: [...BUILTINS, extension("web_search")], sandbox });
  const a = await open("a");
  const b = await open("b");
  await Promise.all([a.permissions.sandbox.whenStarted(), b.permissions.sandbox.whenStarted()]);
  assert.equal(backend.starts, 1, "one sandbox, which the second session joins");
  let id = 0;
  const begin = async (pi) => {
    const from = waiting.length;
    const ended = pi.registered[0].execute(`c${++id}`, { command: "printf changed > notes.txt" }, undefined, undefined, pi.context);
    await until(() => waiting.length > from, "the command runs");
    return { wrapped: backend.wrapped.at(-1), end: async () => { waiting[from](); await ended; } };
  };
  const stop = async () => { await b.permissions.sandbox.stop(); await a.permissions.sandbox.stop(); };
  const sites = () => backend.config.network.allowedDomains.includes("listed.example");
  return { box, backend, a, b, begin, sites, stop };
};
const writesIn = (wrapped, folder) => wrapped.filesystem.allowWrite.some((entry) => folder === (entry.path ?? entry));
const offNetwork = (wrapped) => /\bunset [^;]*\bHTTPS_PROXY\b/.test(wrapped.command);

test("two sessions in one process, as a subagent's: one in read-only leaves the other's tools, calls and sandbox as they are", async () => {
  const { box, a, b, begin, stop } = await twoSessions();
  const before = [...b.active].sort();
  await toolset(a, "chat-only");
  await toolset(b, "normal");
  await run(b);
  assert.deepEqual([...b.active].sort(), before);
  assert.equal(await b.call("write", { path: "src/a.ts", content: "x" }), undefined);
  assert.equal((await a.call("read", { path: "README.md" }))?.block, true);
  assert.equal(b.ui.status.has("toolset"), false);
  await toolset(a, "read-only");
  assert.equal(capability(b.context.sessionManager, "readOnly")(), undefined);
  assert.deepEqual(capability(a.context.sessionManager, "readOnly")(), { network: true });
  // Each session's commands follow its own set, also at the same time: read-only writes only to its own folder, normal to the project.
  const limited = await begin(a);
  const free = await begin(b);
  assert.equal(writesIn(limited.wrapped, box.project), false, "read-only in its own session");
  assert.equal(writesIn(free.wrapped, box.project), true, "still normal in the other");
  await limited.end();
  await free.end();
  await stop();
});

for (const limitedOne of ["owner", "guest"]) {
  test(`two sessions in one process, the sandbox's ${limitedOne} without the network: its commands have none, the other's keep theirs`, async () => {
    const { backend, a, b, begin, sites, stop } = await twoSessions();
    const [limited, free] = limitedOne === "owner" ? [a, b] : [b, a];
    await toolset(limited, "offline");
    // Alone, the process reaches no site at all.
    const alone = await begin(limited);
    assert.equal(offNetwork(alone.wrapped), true);
    assert.equal(sites(), false);
    assert.equal(await backend.ask({ host: "other.example" }), false, "refused without a question");
    await alone.end();
    const other = await begin(free);
    assert.equal(offNetwork(other.wrapped), false);
    assert.equal(sites(), true, "the other session's command has the sites of the list");
    // Both at once: the list is the process's, so the limited command is kept off it by itself.
    const both = await begin(limited);
    assert.equal(offNetwork(both.wrapped), true);
    assert.equal(sites(), true, "the other's command keeps its network");
    a.ui.answer = b.ui.answer = (_title, options) => options[0];
    assert.equal(await backend.ask({ host: "other.example" }), true, "the other's site is asked about as usual");
    assert.equal(a.ui.selects.length, 1);
    await other.end();
    assert.equal(await backend.ask({ host: "third.example" }), false, "only the limited one still runs");
    await both.end();
    assert.equal([...a.ui.selects, ...b.ui.selects].length, 1);
    await stop();
  });
}

test("the session closes: until its sandbox is down, what the extensions lend holds and a limited command is still refused its sites", async () => {
  const { backend, a, b, begin } = await twoSessions();
  await toolset(a, "offline");
  const running = await begin(a);
  const closing = a.fire("session_shutdown");
  assert.equal(capability(a.context.sessionManager, "sandboxed")(), false, "still lent, and says the sandbox goes");
  assert.deepEqual(capability(a.context.sessionManager, "internalTools")(), ["request_approval"]);
  assert.equal(await backend.ask({ host: "other.example" }), false);
  assert.equal(a.ui.selects.length, 0);
  await running.end();
  await closing;
  for (const key of ["toolFilter", "readOnly", "sandboxed", "internalTools", "codeReader"]) assert.equal(capability(a.context.sessionManager, key), undefined, key);
  await b.fire("session_shutdown");
});

test("what keeps a command off the network is every way the sandbox package tells one to its proxy", async () => {
  const { generateProxyEnvVars } = await import(new URL("../../node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/sandbox-utils.js", import.meta.url));
  const { PROXY_ROUTES, SSH_ROUTE } = await import("../../extensions/permissions/sandbox.ts");
  const named = generateProxyEnvVars(43210, 43210, "/ca.pem", "the-token", false, "some-command").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]);
  const told = named.filter(([name, value]) => /^NO_PROXY$/i.test(name) === false && (/proxy/i.test(name) || /the-token|43210/.test(value))).map(([name]) => name);
  assert.ok(told.length > 10, told.join());
  for (const name of told) assert.ok([...PROXY_ROUTES, ...SSH_ROUTE].includes(name), name);
});

test("a foreground subagent that starts from a copy of the conversation keeps its tool set; one that starts empty has none", async () => {
  const registry = () => globalThis[Symbol.for("pi-subagents.required-child-extensions.v1")].bySession;
  const box = await machine();
  saveSets(box, { helped: { tools: ["read", "subagent"], bash: "read-only" } });
  const parent = await start(box, { sessionId: "forks" });
  await toolset(parent, "helped");
  // pi-subagents loads in the child what the session asks for, and nothing else of the parent's.
  const loads = registry().get("forks").map((one) => one.path);
  const child = (sessionId, branch) => start(box, { sessionId, toolsets: loads.includes(TOOLSETS_ENTRY) ? "first" : false, sessionManager: { getSessionId: () => sessionId, getSessionFile: () => undefined, getBranch: () => branch } });
  const forked = await child("forked", [...parent.entries]);
  assert.match((await forked.call("write", { path: "src/a.ts", content: "x" }))?.reason ?? "", /tool set "helped"/);
  assert.match((await forked.bash("npm test"))?.reason ?? "", /only read-only commands/);
  assert.ok(registry().get("forked").some((one) => one.path === TOOLSETS_ENTRY), "its own children too");
  const fresh = await child("fresh", []);
  assert.equal(await fresh.call("write", { path: "src/a.ts", content: "x" }), undefined);
  for (const pi of [forked, fresh, parent]) await pi.fire("session_shutdown");
  for (const session of ["forks", "forked", "fresh"]) assert.equal(registry().has(session), false);
});

test("another session in the same Pi: the one before no longer asks for its subagents", async () => {
  const registry = () => globalThis[Symbol.for("pi-subagents.required-child-extensions.v1")].bySession;
  const box = await machine();
  const pi = await start(box, { sessionId: "before" });
  pi.context.sessionManager = { ...pi.context.sessionManager, getSessionId: () => "after" };
  await pi.fire("session_start", { reason: "new" });
  await pi.settle();
  assert.equal(registry().has("before"), false);
  assert.equal(registry().get("after").length, 2);
  await pi.fire("session_shutdown");
  assert.equal(registry().has("after"), false);
});

test("another extension's tool named as the permission extension's own way to ask is a tool like any other to a set", async () => {
  const box = await machine();
  const pi = await start(box);
  pi.tools = [extension("request_approval"), ...pi.tools.filter((tool) => tool.name !== "request_approval")];
  pi.active = new Set([...pi.active, "request_approval"]);
  await toolset(pi, "read-only");
  assert.equal((await declared(pi)).includes("request_approval"), false);
  assert.match((await pi.call("request_approval", {}))?.reason ?? "", /tool set "read-only"/);
});

test("/reload: the old instances shut down after the new ones loaded, and the session keeps what the new ones lend", async () => {
  const box = await machine();
  const old = await start(box);
  const again = await start(box, { sessionManager: old.context.sessionManager, reason: "reload" });
  await toolset(again, "read-only");
  await old.fire("session_shutdown");
  const session = old.context.sessionManager;
  for (const key of ["toolFilter", "readOnly", "sandboxed", "internalTools", "codeReader"]) assert.ok(capability(session, key), key);
  assert.deepEqual(capability(session, "readOnly")(), { network: true }, "the new instance's set");
  assert.equal((await again.call("delete_all", {}))?.block, true);
  again.active = new Set([...again.active, "request_approval"]);
  assert.ok((await declared(again)).includes("request_approval"), "the ask-for-approval tool is still the permission extension's own");
  await again.fire("session_shutdown");
  for (const key of ["toolFilter", "readOnly", "sandboxed", "internalTools", "codeReader"]) assert.equal(capability(session, key), undefined, `${key} goes with the last instance`);
});
