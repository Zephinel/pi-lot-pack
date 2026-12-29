// Tool sets installed alone, without the permission extension: what the user and the model get, and what the file keeps.
// No other extension fills the session's slots, so there is no sandbox and no reading of tools' code.
import assert from "node:assert/strict";
import fs, { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { capability, provide, removeAtEnd } from "../../shared/capabilities.ts";
import { holds, nextSet, NORMAL, PRESETS } from "../../../src/toolsets/model.ts";
import { onlyReads } from "../../../src/toolsets/read-only.ts";
import { readSets, toolsetsFile, writeSet } from "../../../src/toolsets/store.ts";
import { words } from "../copy.ts";
import { createToolsets } from "../index.ts";
import { noteOf } from "../pages.ts";
import { pureArguments, replaceProcess } from "../restart.ts";

const tool = (name, source = "builtin", extra = {}) => ({ name, description: name, parameters: { type: "object", properties: {} }, sourceInfo: { source, path: `${source}:${name}` }, ...extra });
const TOOLS = [
  ...["read", "write", "edit", "ls", "grep", "find", "bash"].map((name) => tool(name)),
  tool("web_search", "npm:x"), tool("tool_search", "npm:y"), tool("lookup", "npm:z", { annotations: { readOnlyHint: true } }),
];

/** One session of Pi with only this extension: its handlers run as Pi runs them, with a UI that answers like a user. */
function started({ runtimeDir = temporarySync("toolsets-alone-"), flags = {}, mode = "rpc", hasUI = true, entries = [], create = createToolsets } = {}) {
  const handlers = new Map();
  const commands = new Map();
  const shortcuts = new Map();
  const declared = new Map();
  const events = [];
  const heard = new Map();
  const state = { tools: TOOLS, active: new Set(TOOLS.map((one) => one.name).filter((name) => name !== "tool_search")), entries: [...entries], saved: [], loadouts: [] };
  const ui = {
    selects: [], notices: [], status: new Map(), inputs: [], typed: [], answer: () => undefined,
    async select(title, options) { ui.selects.push({ title, options }); return ui.answer(title, options); },
    async input(title) { ui.inputs.push(title); return ui.typed.shift(); },
    async confirm() { return false; },
    notify(message, type = "info") { ui.notices.push({ message, type }); },
    setStatus(key, text) { if (text === undefined) ui.status.delete(key); else ui.status.set(key, text); },
  };
  const pi = {
    registerFlag: (name, options) => declared.set(name, options),
    getFlag: (name) => flags[name],
    on: (event, handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
    registerCommand: (name, options) => commands.set(name, options),
    registerShortcut: (key, options) => shortcuts.set(key, options),
    // Kept apart from Pi's tools: what it hides is what `shown` asks of it, as Pi does before each request.
    registerTool: (tool) => { state.loadouts.push(tool); },
    getAllTools: () => state.tools,
    getActiveTools: () => [...state.active],
    setActiveTools: (names) => { state.active = new Set(names); },
    getThinkingLevel: () => "off",
    events: { emit: (channel, payload) => events.push({ channel, payload }), on: (channel, listener) => { heard.set(channel, [...(heard.get(channel) ?? []), listener]); return () => undefined; } },
    appendEntry: (type, data) => { state.saved.push(data); state.entries.push({ type: "custom", customType: type, data }); },
  };
  const context = { cwd: "/w/p", hasUI, mode, ui, sessionManager: { getBranch: () => state.entries, getSessionId: () => "s" }, shutdown() {} };
  const extension = create(pi, { runtimeDir, home: "/h", sessions: join(runtimeDir, "..", "pure-pi-sessions"), replace: () => undefined });
  const fire = async (event, payload = {}) => {
    let last;
    for (const handler of handlers.get(event) ?? []) { const result = await handler({ type: event, ...payload }, context); if (result !== undefined) last = result; }
    return last;
  };
  void fire("session_start", { reason: "startup" });
  return {
    pi, ui, state, context, events, heard, commands, shortcuts, declared, extension, runtimeDir, fire,
    file: toolsetsFile(runtimeDir),
    active: () => [...state.active].sort(),
    toolset: (args, on = context) => commands.get("toolset").handler(args, on),
    call: (toolName, input = {}, extra = {}) => fire("tool_call", { toolName, input, toolCallId: `c${Math.random()}`, ...extra }),
    bash: (command) => fire("tool_call", { toolName: "bash", input: { command }, toolCallId: "b" }),
    /** Opens `/toolset` and picks, in order, the first option containing each text: the lists shown. */
    async page(...picks) {
      const from = ui.selects.length;
      ui.answer = (_title, options) => { const text = picks.shift(); return text === undefined ? undefined : options.find((option) => option.includes(text)); };
      try { await commands.get("toolset").handler("", context); } finally { ui.answer = () => undefined; }
      return ui.selects.slice(from);
    },
  };
}

/** The tools a request declares, of those active in Pi: Pi leaves out what the tools' `prepareLoadout` hide. */
const shown = async (pi) => {
  const declared = pi.active().map((name) => ({ name }));
  const hidden = new Set(pi.state.loadouts.flatMap((tool) => tool.prepareLoadout?.({ declared })?.hiddenDeclarations ?? []));
  return declared.map((tool) => tool.name).filter((name) => !hidden.has(name));
};
/** What a request tells the model about tool sets, at its start. */
const told = async (pi, messages = [{ role: "system", content: "prompt" }]) => (await pi.fire("context_with_system", { messages }))?.messages[0].sections?.tool_set;
const run = (pi) => pi.fire("before_agent_start", { systemPromptOptions: { sections: {} } });

test("normal takes nothing away, tells the model nothing and shows nothing", async () => {
  const pi = started();
  const before = pi.active();
  await run(pi);
  assert.deepEqual(pi.active(), before);
  assert.equal(await pi.fire("context_with_system", { messages: [] }), undefined);
  assert.equal(pi.ui.status.has("toolset"), false);
  assert.equal(await pi.call("write", { path: "a" }), undefined);
});

test("a footer's hello changes nothing here: normal still shows nothing, and a set with a limit shows the same", async () => {
  const pi = started();
  const hello = () => { for (const listener of pi.heard.get("super-footer:hello") ?? []) listener({ v: 1 }); };
  hello();
  assert.equal(pi.ui.status.has("toolset"), false);
  await pi.toolset("read-only");
  const said = pi.ui.status.get("toolset");
  hello();
  assert.equal(pi.ui.status.get("toolset"), said);
});

test("read-only, chat-only and a set of the user's: each request declares only their tools, and Pi's own list loses none", async () => {
  const pi = started();
  writeSet(pi.file, "web", { name: "web", tools: ["web_search", "not_installed"], bash: "off" });
  pi.state.active.delete("grep");
  const before = pi.active();
  await pi.toolset("chat-only");
  assert.deepEqual(await shown(pi), []);
  assert.deepEqual(pi.active(), before);
  await pi.toolset("read-only");
  assert.deepEqual(await shown(pi), ["bash", "find", "grep", "ls", "read"]);
  pi.state.active.add("tool_search");
  assert.equal((await shown(pi)).includes("tool_search"), false, "one that came on meanwhile");
  await pi.toolset("web");
  assert.deepEqual(await shown(pi), ["web_search"]);
  await pi.toolset("normal");
  assert.deepEqual(await shown(pi), pi.active());
  assert.deepEqual(pi.active(), [...before, "grep", "tool_search"].sort(), "grep, which read-only names, stays on");
});

test("a request's system messages keep their words and their tools, and gain only what the model is told; the session's are not changed", async () => {
  const pi = started();
  const messages = [
    { role: "system", content: "prompt", sections: { preamble: "Pi" }, toolsAdded: [{ name: "read" }, { name: "write" }] },
    { role: "user", content: "hello" },
    { role: "system", content: "more", toolsAdded: [{ name: "web_search" }], toolsRemoved: [{ name: "read" }, { name: "write" }] },
  ];
  const before = structuredClone(messages);
  await pi.toolset("read-only");
  const { messages: sent } = await pi.fire("context_with_system", { messages });
  assert.match(sent[0].sections.tool_set, /^<tool_set>\n.*You can use only these tools: read, ls, grep, find, bash\..*\n<\/tool_set>$/);
  // Pi leaves out the declarations, as the tool that hides them asks; a request's own are not changed here.
  assert.deepEqual(sent, [{ ...before[0], sections: { preamble: "Pi", tool_set: sent[0].sections.tool_set } }, before[1], before[2]]);
  assert.deepEqual(messages, before);
  await pi.toolset("chat-only");
  assert.match(await told(pi, messages), /You cannot use any tools\./);
  await pi.toolset("normal");
  assert.deepEqual((await pi.fire("context_with_system", { messages })).messages.slice(1), before.slice(1));
  assert.ok((await told(pi, messages)).includes(words.toModel.normal));
  assert.deepEqual(messages, before);
});

test("a tool outside the set is refused without a dialog, also one another tool calls, and the model is told why", async () => {
  const pi = started();
  await pi.toolset("read-only");
  for (const [name, extra] of [["web_search", {}], ["write", { parentToolCallId: "p1" }]]) {
    const refused = await pi.call(name, {}, extra);
    assert.match(refused?.reason ?? "", /tool set "read-only"/, name);
  }
  assert.equal(pi.ui.selects.length, 0);
  assert.match(await told(pi), /Only commands known to be read-only can run/);
});

test("without a sandbox, read-only runs what the tables know to read, refuses the rest and the network, and says it is not fully read-only", async () => {
  const pi = started();
  await pi.toolset("read-only");
  for (const command of ["cat /etc/hosts", "git log -5", "ls -la"]) assert.equal(await pi.bash(command), undefined, command);
  for (const command of ["cat a > b", "npm test", "rm a", "curl https://a.example", "git push"]) assert.match((await pi.bash(command))?.reason ?? "", /allows only read-only commands/, command);
  assert.equal(pi.ui.status.get("toolset"), words.status("read-only", true, false));
  assert.doesNotMatch(pi.ui.status.get("toolset"), /sandbox/, "there is none to speak of");
  assert.match(await told(pi), /cannot reach the network/);
  const [main] = await pi.page();
  assert.ok(main.options.some((option) => option.includes("read-only")));
  assert.equal(words.page.readOnlyHelp("none").includes("cannot reach the internet"), true);
});

test("with no extension that has a sandbox, the page speaks of none and offers no switch for it", async () => {
  const pi = started();
  for (const said of [words.page.readOnlyHelp("none"), ...["all", "read-only", "off"].map((limit) => words.page.bashHelp(limit, false))]) assert.doesNotMatch(said, /sandbox/);
  const internet = async () => (await pi.page("Change a tool set", "read-only")).find((dialog) => dialog.title === words.page.setTitle("read-only")).options.some((option) => option.includes(words.page.network));
  assert.equal(await internet(), false);
  const release = provide(pi.context.sessionManager, "sandboxed", () => false);
  assert.equal(await internet(), true, "one that is there but off: the choice is kept for when it is on");
  release();
});

test("the status line follows the sandbox when the extension that has it says so", async () => {
  const pi = started();
  let on = false;
  const release = provide(pi.context.sessionManager, "sandboxed", () => on);
  await pi.toolset("read-only");
  assert.equal(pi.ui.status.get("toolset"), words.status("read-only", true, true));
  on = true;
  capability(pi.context.sessionManager, "refreshStatus")();
  assert.equal(pi.ui.status.get("toolset"), words.status("read-only", false, true));
  release();
});

test("an error while checking a call blocks it, and Pi gets no throw", async () => {
  const pi = started();
  await pi.toolset("read-only");
  const input = { get command() { throw new Error("broken input"); } };
  assert.deepEqual(await pi.fire("tool_call", { toolName: "bash", input, toolCallId: "x" }), { block: true, reason: words.toModel.cannotCheck });
});

test("with nothing that reads tools' code, a set's page offers no reading and says nothing about it; what a tool says of itself shows", async () => {
  const pi = started();
  assert.equal(capability(pi.context.sessionManager, "codeReader"), undefined);
  const shown = await pi.page("Change a tool set", "read-only");
  const page = shown.find((dialog) => dialog.title === words.page.setTitle("read-only"));
  assert.equal(page.options.some((option) => option.includes(words.page.lookAction.replace("…", ""))), false, page.options.join("\n"));
  assert.equal(page.options.some((option) => option.includes(words.note.notRead)), false, page.options.join("\n"));
  assert.ok(page.options.some((option) => option.includes("lookup") && option.includes(words.note.says)), page.options.join("\n"));
  assert.ok(page.options.some((option) => option.includes("tool_search") && option.includes(words.note.seesOthers)), page.options.join("\n"));
  assert.equal(page.options.some((option) => /^\[.\] bash\b/.test(option)), false, "commands have their own row");
});

test("the file: a preset changed and restored, a set saved and removed, and what else the file holds stays", () => {
  const dir = temporarySync("toolsets-file-");
  const file = toolsetsFile(dir);
  writeFileSync(file, JSON.stringify({ other: 1, sets: {} }));
  writeSet(file, "read-only", { name: "read-only", tools: ["read"], bash: "read-only", network: false });
  assert.equal(readSets(file).sets.find((set) => set.name === "read-only").network, false);
  writeSet(file, "read-only", undefined);
  assert.deepEqual(readSets(file).sets.find((set) => set.name === "read-only").tools, ["read", "grep", "find", "ls"]);
  writeSet(file, "mine", { name: "mine", tools: [], bash: "off", from: "chat-only" });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { other: 1, sets: { mine: { tools: [], bash: "off", from: "chat-only" } } });
  assert.equal(readFileSync(file, "utf8").endsWith("}\n"), true);
});

test("another window saves a set while this one saves: both are kept; one that keeps saving wins, and nothing is left behind", () => {
  const dir = temporarySync("toolsets-two-");
  const file = toolsetsFile(dir);
  writeSet(file, "a", { name: "a", tools: [], bash: "off" });
  const write = fs.writeFileSync;
  let others = 0;
  // Between this save's reading and its rename, another window's save lands; `times`: how often.
  const meanwhile = (times, work) => {
    let left = times;
    fs.writeFileSync = (path, ...rest) => {
      write(path, ...rest);
      if (!String(path).endsWith(".tmp") || left-- <= 0) return;
      const held = JSON.parse(readFileSync(file, "utf8"));
      held.sets[`other${others++}`] = { tools: [], bash: "off" };
      write(file, JSON.stringify(held));
    };
    syncBuiltinESMExports();
    try { work(); } finally { fs.writeFileSync = write; syncBuiltinESMExports(); }
  };
  meanwhile(1, () => writeSet(file, "mine", { name: "mine", tools: [], bash: "off" }));
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, "utf8")).sets).sort(), ["a", "mine", "other0"]);
  meanwhile(4, () => writeSet(file, "late", { name: "late", tools: [], bash: "off" }));
  assert.ok(readSets(file).sets.some((set) => set.name === "late"), "four in a row, and the fifth try saves");
  meanwhile(5, () => assert.throws(() => writeSet(file, "never", { name: "never", tools: [], bash: "off" }), /busy/));
  assert.equal(readSets(file).sets.some((set) => set.name === "never"), false);
  assert.deepEqual(readdirSync(dir), ["toolsets.json"]);
});

test("a save leaves who may read the file as it was", { skip: process.platform === "win32" }, () => {
  const file = toolsetsFile(temporarySync("toolsets-mode-"));
  for (const mode of [0o600, 0o666]) {
    writeFileSync(file, "{}");
    chmodSync(file, mode);
    writeSet(file, "mine", { name: "mine", tools: [], bash: "off" });
    assert.equal(statSync(file).mode & 0o777, mode);
  }
});

test("the file in a folder that is not there yet is made with its folder", () => {
  const file = toolsetsFile(join(temporarySync("toolsets-new-"), "pi-lot-pack"));
  writeSet(file, "mine", { name: "mine", tools: [], bash: "off" });
  assert.ok(readSets(file).sets.some((set) => set.name === "mine"));
});

test("a file that cannot be read is not written over, the presets apply and it is said", async () => {
  for (const text of ["{ not json", "[]", "null", JSON.stringify({ sets: [] })]) {
    const pi = started();
    writeFileSync(pi.file, text);
    assert.throws(() => writeSet(pi.file, "x", { name: "x", tools: [], bash: "off" }), text);
    assert.equal(readFileSync(pi.file, "utf8"), text);
    await pi.toolset("read-only");
    assert.deepEqual(await shown(pi), ["bash", "find", "grep", "ls", "read"], text);
    assert.match(pi.ui.notices.map((notice) => notice.message).join(), /cannot be read/, text);
  }
});

test("a file that is a link, as to a synced folder, stays a link, and where it points is changed; a broken link saves nothing", () => {
  const dir = temporarySync("toolsets-link-");
  const synced = join(dir, "synced");
  mkdirSync(synced);
  const real = join(synced, "toolsets.json");
  writeFileSync(real, JSON.stringify({ sets: {} }));
  const folder = join(dir, "pi-lot-pack");
  mkdirSync(folder);
  const file = toolsetsFile(folder);
  symlinkSync(real, file);
  writeSet(file, "mine", { name: "mine", tools: ["read"], bash: "off" });
  assert.equal(lstatSync(file).isSymbolicLink(), true);
  assert.deepEqual(JSON.parse(readFileSync(real, "utf8")).sets.mine, { tools: ["read"], bash: "off" });
  const broken = toolsetsFile(join(dir, "broken"));
  mkdirSync(join(dir, "broken"));
  symlinkSync(join(dir, "nowhere", "toolsets.json"), broken);
  assert.throws(() => writeSet(broken, "mine", { name: "mine", tools: [], bash: "off" }));
  assert.equal(existsSync(join(dir, "nowhere")), false);
});

test("the flag starts with a set, also without a screen; one not known says so and leaves the tools", async () => {
  const quiet = started({ flags: { toolset: "chat-only" }, hasUI: false });
  await run(quiet);
  assert.deepEqual(await shown(quiet), []);
  const unknown = started({ flags: { toolset: "nope" } });
  await run(unknown);
  assert.match(unknown.ui.notices.map((notice) => notice.message).join(), /no tool set named nope/);
  assert.equal(unknown.ui.status.has("toolset"), false);
});

test("a whole name offers nothing to complete, so Enter runs the command", () => {
  const pi = started();
  const complete = pi.commands.get("toolset").getArgumentCompletions;
  assert.equal(complete("read-only"), null);
  assert.deepEqual(complete("re").map((item) => item.value), ["read-only"]);
  assert.ok(complete("").some((item) => item.value === "pure-pi"));
});

test("the key that goes round passes the sets and never reaches pure-pi; a set's own key switches to it", async () => {
  const runtimeDir = temporarySync("toolsets-keys-");
  writeSet(toolsetsFile(runtimeDir), "mine", { name: "mine", tools: ["read"], bash: "off", key: "ctrl+alt+m" });
  const pi = started({ runtimeDir });
  const seen = [];
  for (let i = 0; i < 5; i++) { await pi.shortcuts.get("ctrl+alt+t").handler(pi.context); seen.push(pi.extension.current().name); }
  assert.deepEqual(seen, ["read-only", "chat-only", "mine", "normal", "read-only"]);
  await pi.shortcuts.get("ctrl+alt+m").handler(pi.context);
  assert.equal(pi.extension.current().name, "mine");
});

test("pure-pi without the terminal view says why and stays; in it, the folders to remove go before the process is replaced", async () => {
  const pi = started();
  let down = 0;
  pi.context.shutdown = () => { down++; };
  await pi.toolset("pure-pi");
  assert.equal(down, 0);
  assert.equal(pi.ui.notices.at(-1).message, words.purePi.noScreen);
  const order = [];
  const folder = temporarySync("toolsets-leftover-");
  removeAtEnd(folder);
  const runtimeDir = temporarySync("toolsets-pure-pi-");
  const handlers = new Map();
  const host = { registerFlag() {}, getFlag() {}, on: (event, handler) => handlers.set(event, handler), registerCommand: (name, options) => handlers.set(`/${name}`, options), registerShortcut() {}, registerTool() {}, getAllTools: () => [], getActiveTools: () => [], setActiveTools() {}, getThinkingLevel: () => "high", events: { emit() {}, on() {} }, appendEntry() {} };
  createToolsets(host, { runtimeDir, home: "/h", sessions: "/s", replace: (args) => order.push(existsSync(folder) ? "left" : "cleared", args.join(" ")) });
  const once = process.once;
  let atExit;
  process.once = (event, listener) => { if (event === "exit") { atExit = listener; return process; } return once.call(process, event, listener); };
  try {
    await handlers.get("/toolset").handler("pure-pi", { mode: "tui", hasUI: true, ui: { notify() {}, setStatus() {} }, model: { provider: "a", id: "b" }, sessionManager: {}, shutdown: () => order.push("shutdown") });
  } finally { process.once = once; }
  atExit();
  assert.equal(order[0], "shutdown");
  assert.equal(order[1], "cleared");
  assert.match(order[2], /-ne .*--model a\/b --thinking high --session-dir \/s$/);
});

test("a resumed session and a move in its tree get the branch's set back, as it was", async () => {
  const set = { name: "gone", tools: ["read"], bash: "off" };
  const pi = started({ entries: [{ type: "custom", customType: "toolset", data: { set } }] });
  await run(pi);
  assert.deepEqual(await shown(pi), ["read"]);
  assert.match(pi.ui.notices.map((notice) => notice.message).join(), /gone no longer exists/);
  pi.state.entries.length = 0;
  pi.state.entries.push({ type: "custom", customType: "toolset", data: { set: { name: "chat-only", tools: [], bash: "off" } } });
  await pi.fire("session_tree");
  assert.deepEqual(await shown(pi), []);
});

test("what the session keeps: a switch by hand at once, the flag's set at the first message and once, and nothing on opening", async () => {
  const pi = started({ flags: { toolset: "read-only" } });
  await pi.fire("session_start", { reason: "reload" });
  await pi.fire("session_tree");
  assert.deepEqual(pi.state.saved, []);
  await run(pi);
  await run(pi);
  assert.deepEqual(pi.state.saved.map((entry) => [entry.set.name, entry.process]), [["read-only", undefined]]);
  await pi.toolset("chat-only");
  assert.equal(pi.state.saved.length, 2);
  assert.ok(pi.state.saved[1].process);
  const plain = started({ flags: { toolset: "nope" } });
  await run(plain);
  assert.deepEqual(plain.state.saved, [], "no set, or a name that is none: as Pi is");
});

test("the flag holds until the user switches on this branch in this Pi; then the branch's own does, also once the saved set was changed", async () => {
  const entries = [{ type: "custom", customType: "toolset", data: { set: { name: "chat-only", tools: [], bash: "off" }, process: "an earlier Pi" } }];
  const pi = started({ flags: { toolset: "normal" }, entries });
  assert.equal(pi.extension.current().name, "normal", "a switch in an earlier Pi is not one in this");
  await pi.toolset("read-only");
  await pi.fire("session_tree");
  assert.equal(pi.extension.current().name, "read-only");
  writeSet(pi.file, "read-only", { name: "read-only", tools: ["read"], bash: "off" });
  await pi.fire("session_start", { reason: "reload" });
  await run(pi);
  await pi.fire("session_start", { reason: "reload" });
  assert.deepEqual([pi.extension.current().name, pi.extension.current().bash], ["read-only", "off"]);
  assert.equal(pi.state.saved.at(-1).set.bash, "off", "as it is now, for a subagent that starts from a copy");
  // Another branch, from before the switch.
  pi.state.entries.length = 1;
  await pi.fire("session_tree");
  assert.equal(pi.extension.current().name, "normal");
});

test("a set saved or removed on the page while in force is the user's choice too", async () => {
  const pi = started({ flags: { toolset: "mine" }, runtimeDir: (() => { const dir = temporarySync("toolsets-page-"); writeSet(toolsetsFile(dir), "mine", { name: "mine", tools: ["read"], bash: "read-only" }); return dir; })() });
  await pi.page("Change a tool set", "mine", "Commands Pi can run: read-only");
  const [saved] = pi.state.saved;
  assert.equal(saved?.set.name, "mine");
  assert.notEqual(saved.set.bash, "read-only");
  assert.ok(saved.process);
});

test("a name that is none warns when the session starts, not at each move in its tree", async () => {
  const pi = started({ flags: { toolset: "nope" } });
  await pi.fire("session_tree");
  assert.equal(pi.ui.notices.filter((notice) => /no tool set named nope/.test(notice.message)).length, 1);
});

test("its pages are its own: what they open is said as toolsets:dialog, and nothing names another extension", async () => {
  const pi = started();
  await pi.page("Change a tool set");
  assert.deepEqual(pi.events.map((event) => event.channel), ["toolsets:dialog", "toolsets:dialog"]);
  assert.deepEqual(pi.events.map((event) => event.payload.open), [true, false]);
});

test("loading reads only the tool sets file, for the keys Pi takes only then, and writes nothing", async () => {
  const fs = await import("node:fs");
  const { syncBuiltinESMExports } = await import("node:module");
  const runtimeDir = join(temporarySync("toolsets-load-"), "not-made");
  const names = Object.keys(fs.default).filter((name) => name.endsWith("Sync") && typeof fs.default[name] === "function");
  const original = new Map(names.map((name) => [name, fs.default[name]]));
  const calls = [];
  for (const name of names) fs.default[name] = function (...args) { calls.push([name, String(args[0])]); return original.get(name).apply(this, args); };
  syncBuiltinESMExports();
  try {
    createToolsets({ registerFlag() {}, on() {}, registerCommand() {}, registerShortcut() {}, registerTool() {}, getAllTools: () => [], events: { emit() {}, on() {} } }, { runtimeDir, home: "/h" });
  } finally {
    for (const [name, call] of original) fs.default[name] = call;
    syncBuiltinESMExports();
  }
  assert.deepEqual(calls, [["readFileSync", toolsetsFile(runtimeDir)]]);
  assert.equal(existsSync(runtimeDir), false);
});

test("the status line says a read-only set is not fully read-only only when it is one; a set with commands off does not", async () => {
  const pi = started();
  await pi.toolset("chat-only");
  assert.ok(pi.ui.status.get("toolset"), "a limit shows");
  assert.doesNotMatch(pi.ui.status.get("toolset"), /not fully read-only/);
  await pi.toolset("read-only");
  assert.match(pi.ui.status.get("toolset"), /not fully read-only/);
});

test("a set of the user's with commands on runs any command; a call with no command is refused as not read-only", async () => {
  const pi = started();
  writeSet(pi.file, "build", { name: "build", tools: ["read"], bash: "all" });
  await pi.toolset("build");
  assert.equal(pi.extension.current().name, "build");
  assert.equal(await pi.bash("rm a"), undefined);
  await pi.toolset("read-only");
  assert.deepEqual(await pi.call("bash", {}), { block: true, reason: words.toModel.notReadOnly("read-only") });
});

test("a command checked before the programs it is judged by are loaded waits for them, then is judged", async () => {
  // A module of its own: nothing in it has loaded them yet, and no session started to begin loading them.
  const { createToolsets: fresh } = await import("../index.ts?before-loading");
  const handlers = new Map();
  const host = { registerFlag() {}, getFlag() {}, on: (event, handler) => handlers.set(event, handler), registerCommand() {}, registerShortcut() {}, registerTool() {}, getAllTools: () => TOOLS, getActiveTools: () => TOOLS.map((one) => one.name), setActiveTools() {}, getThinkingLevel: () => "off", events: { emit() {}, on() {} }, appendEntry() {} };
  const extension = fresh(host, { runtimeDir: temporarySync("toolsets-loading-"), home: "/h", sessions: "/s", replace: () => undefined });
  extension.switchTo("read-only", { ui: { notify() {} } });
  const reading = extension.check({ toolName: "bash", input: { command: "cat a" } }, { cwd: "/w/p" });
  const removing = extension.check({ toolName: "bash", input: { command: "rm a" } }, { cwd: "/w/p" });
  assert.ok(reading instanceof Promise && removing instanceof Promise, "both wait");
  assert.equal(await reading, undefined);
  assert.deepEqual(await removing, { block: true, reason: words.toModel.notReadOnly("read-only") });
});

test("the flag: none says nothing; normal is known; one not known is a warning", async () => {
  const none = started();
  await run(none);
  assert.deepEqual(none.ui.notices, []);
  const normal = started({ flags: { toolset: "normal" } });
  await run(normal);
  assert.deepEqual(normal.ui.notices, []);
  assert.equal(normal.extension.current().name, "normal");
  const unknown = started({ flags: { toolset: "nope" } });
  assert.equal(unknown.ui.notices.at(-1).type, "warning");
});

test("a resumed session: normal saved says nothing; a set gone is a warning; the status shows at once", async () => {
  const normal = started({ entries: [{ type: "custom", customType: "toolset", data: { set: { name: "normal", tools: "all", bash: "all" } } }] });
  assert.deepEqual(normal.ui.notices, []);
  const gone = started({ entries: [{ type: "custom", customType: "toolset", data: { set: { name: "gone", tools: ["read"], bash: "off" } } }] });
  assert.equal(gone.ui.notices.at(-1).type, "warning");
  assert.match(gone.ui.status.get("toolset") ?? "", /gone/, "before any request");
});

test("a branch that had a limit and is back to normal tells the model so; other entries and other branches do not count", async () => {
  const limited = { name: "read-only", tools: ["read"], bash: "read-only" };
  const normal = { name: "normal", tools: "all", bash: "all" };
  const note = async (entries) => (await told(started({ entries })))?.split("\n")[1];
  assert.equal(await note([{ type: "custom", customType: "toolset", data: { set: limited } }, { type: "custom", customType: "toolset", data: { set: normal } }]), words.toModel.normal);
  assert.equal(await note([{ type: "custom", customType: "toolset", data: { set: normal } }]), undefined);
  assert.equal(await note([{ type: "custom", customType: "other", data: { set: limited } }]), undefined);
  assert.equal(await note([{ type: "message", message: { role: "user" }, customType: "toolset", data: { set: limited } }]), undefined);
});

test("a set's instructions reach the model after what it is told of the set, also in a set with no limit, and go with the set", async () => {
  const pi = started();
  writeSet(pi.file, "quiet", { name: "quiet", tools: ["read"], bash: "off", instructions: "Answer in one sentence." });
  writeSet(pi.file, "open", { name: "open", tools: "all", bash: "all", instructions: "Write tests first." });
  writeSet(pi.file, "plain", { name: "plain", tools: ["read"], bash: "off" });
  await pi.toolset("quiet");
  assert.deepEqual((await told(pi)).split("\n").slice(1, -1), [words.toModel.section({ name: "quiet", tools: ["read"], bash: "off" }, false, ["read"]), words.toModel.instructions("quiet", "Answer in one sentence.")]);
  await pi.toolset("plain");
  assert.equal((await told(pi)).includes("Answer in one sentence."), false, "another set has none");
  await pi.toolset("open");
  assert.deepEqual((await told(pi)).split("\n").slice(1, -1), [words.toModel.noLimit("open"), words.toModel.instructions("open", "Write tests first.")]);
  // Changed on the page or in another window: the next request has the new words.
  writeSet(pi.file, "open", { name: "open", tools: "all", bash: "all", instructions: "Write docs first." });
  await run(pi);
  assert.match(await told(pi), /Write docs first\.$/m);
  const fresh = started();
  writeSet(fresh.file, "open", { name: "open", tools: "all", bash: "all", instructions: "Write tests first." });
  await fresh.toolset("open");
  assert.equal((await told(fresh)).split("\n")[1], words.toModel.instructions("open", "Write tests first."), "with no limit before, only the instructions");
  await fresh.toolset("normal");
  assert.equal(await told(fresh), undefined, "normal has none, and no set before it limited");
});

test("a file that cannot be read is said when the session starts with a screen, and not without one", () => {
  const runtimeDir = temporarySync("toolsets-told-");
  writeFileSync(toolsetsFile(runtimeDir), "{ not json");
  assert.match(started({ runtimeDir }).ui.notices.map((notice) => notice.message).join(), /toolsets\.json/);
  assert.deepEqual(started({ runtimeDir, hasUI: false }).ui.notices, []);
});

test("Pure Pi keeps its sessions beside the package's folder unless told otherwise", async () => {
  const runtimeDir = temporarySync("toolsets-sessions-");
  const handlers = new Map();
  const host = { registerFlag() {}, getFlag() {}, on() {}, registerCommand: (name, options) => handlers.set(name, options), registerShortcut() {}, registerTool() {}, getAllTools: () => [], getActiveTools: () => [], setActiveTools() {}, getThinkingLevel: () => "off", events: { emit() {}, on() {} }, appendEntry() {} };
  const given = [];
  createToolsets(host, { runtimeDir, home: "/h", replace: (args) => given.push(args) });
  const once = process.once;
  let atExit;
  process.once = (event, listener) => { if (event === "exit") { atExit = listener; return process; } return once.call(process, event, listener); };
  try {
    await handlers.get("toolset").handler("pure-pi", { mode: "tui", hasUI: true, ui: { notify() {}, setStatus() {} }, sessionManager: {}, shutdown() {} });
  } finally { process.once = once; }
  atExit();
  assert.equal(given[0].at(-1), join(dirname(runtimeDir), "pure-pi-sessions"));
});

test("only sets with a key of their own get a key", () => {
  const runtimeDir = temporarySync("toolsets-own-keys-");
  writeSet(toolsetsFile(runtimeDir), "mine", { name: "mine", tools: ["read"], bash: "off", key: "ctrl+alt+m" });
  writeSet(toolsetsFile(runtimeDir), "other", { name: "other", tools: ["read"], bash: "off" });
  assert.deepEqual([...started({ runtimeDir }).shortcuts.keys()].sort(), ["ctrl+alt+m", "ctrl+alt+t"]);
});

test("a file this cannot read, a closed one or a folder, is never written over, and no half-written file is left", { skip: process.getuid?.() === 0 ? "root reads any file" : false }, () => {
  const closed = toolsetsFile(temporarySync("toolsets-closed-"));
  writeFileSync(closed, JSON.stringify({ sets: { mine: { tools: ["read"], bash: "off" } } }));
  chmodSync(closed, 0o000);
  try { assert.throws(() => writeSet(closed, "x", { name: "x", tools: [], bash: "off" })); } finally { chmodSync(closed, 0o600); }
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(closed, "utf8")).sets), ["mine"]);
  const folder = toolsetsFile(temporarySync("toolsets-folder-"));
  mkdirSync(folder);
  assert.throws(() => writeSet(folder, "x", { name: "x", tools: [], bash: "off" }));
  assert.deepEqual(readdirSync(dirname(folder)), ["toolsets.json"]);
  for (const text of ['"text"', "42", "true"]) {
    const file = toolsetsFile(temporarySync("toolsets-scalar-"));
    writeFileSync(file, text);
    assert.equal(readSets(file).problem, "file", text);
  }
});

test("a set changed in another window while in force holds from the next message; one whose file broke stays as it was", async () => {
  const pi = started();
  writeSet(pi.file, "mine", { name: "mine", tools: ["read", "write"], bash: "all" });
  await pi.toolset("mine");
  writeSet(pi.file, "mine", { name: "mine", tools: ["read"], bash: "off" });
  await run(pi);
  assert.equal((await pi.call("write", { path: "a" }))?.block, true);
  assert.deepEqual(pi.state.saved.at(-1).set.tools, ["read"]);
  writeSet(pi.file, "read-only", { name: "read-only", tools: [], bash: "off" });
  await pi.toolset("read-only");
  writeFileSync(pi.file, "{ not json");
  await run(pi);
  assert.equal((await pi.call("read", { path: "a" }))?.block, true, "not the preset, which allows more");
});

test("a change on the page that could not be saved changes nothing, as it says, and the next one starts from what is saved", async () => {
  const pi = started();
  writeSet(pi.file, "mine", { name: "mine", tools: ["read", "write"], bash: "all" });
  await pi.toolset("mine");
  const before = pi.state.saved.length;
  const write = fs.writeFileSync;
  fs.writeFileSync = (path, ...rest) => { if (String(path).endsWith(".tmp")) throw new Error("full"); return write(path, ...rest); };
  syncBuiltinESMExports();
  try { await pi.page("Change a tool set", "mine", "write"); } finally { fs.writeFileSync = write; syncBuiltinESMExports(); }
  assert.ok(pi.ui.notices.some((notice) => notice.message === words.notSaved));
  assert.deepEqual(pi.extension.current().tools, ["read", "write"]);
  assert.equal(pi.state.saved.length, before);
  await pi.page("Change a tool set", "mine", "Commands Pi can run");
  assert.deepEqual([pi.extension.current().tools, pi.extension.current().bash], [["read", "write"], "read-only"]);
});

test("a file that breaks, or the set's own part of it: the set in use stays as it was on every way back to it; another set's part does not matter", async () => {
  const tight = { name: "read-only", tools: ["read"], bash: "off" };
  for (const broken of ["{ not json", JSON.stringify({ sets: { "read-only": { tools: 5 } } })]) {
    for (const flags of [{}, { toolset: "read-only" }]) {
      const pi = started({ flags });
      writeSet(pi.file, "read-only", tight);
      await (flags.toolset ? run(pi) : pi.toolset("read-only"));
      const was = () => assert.deepEqual([pi.extension.current().tools, pi.extension.current().bash], [["read"], "off"], `${broken} ${JSON.stringify(flags)}`);
      writeFileSync(pi.file, broken);
      for (const event of ["before_agent_start", "session_tree", "session_start"]) { await pi.fire(event, { reason: "reload", systemPromptOptions: {} }); was(); }
      await pi.toolset("read-only");
      was();
      assert.equal(pi.ui.notices.some((notice) => /no longer exists/.test(notice.message)), false);
    }
  }
  const pi = started();
  writeSet(pi.file, "mine", { name: "mine", tools: ["read", "write"], bash: "all" });
  await pi.toolset("mine");
  writeFileSync(pi.file, JSON.stringify({ sets: { mine: { tools: ["read"], bash: "off" }, other: { tools: 5 } } }));
  await run(pi);
  assert.deepEqual(pi.extension.current().tools, ["read"]);
});

test("the model is told at the start of the request and nowhere else, the same way each time, also where no system message leads", async () => {
  const pi = started();
  await pi.toolset("read-only");
  const first = [{ role: "system", content: "prompt", timestamp: 0 }, { role: "user", content: "hello" }];
  const next = [...first, { role: "assistant", content: "hi" }, { role: "user", content: "more" }];
  const sent = (await pi.fire("context_with_system", { messages: first })).messages;
  assert.equal(sent.length, first.length);
  assert.deepEqual((await pi.fire("context_with_system", { messages: next })).messages.slice(0, 2), sent, "the request before is the start of this one");
  const patched = [...first, { role: "system", content: "later", sections: { other: "x" } }];
  assert.ok(getCurrentSystemPrompt((await pi.fire("context_with_system", { messages: patched })).messages).includes(sent[0].sections.tool_set), "a later system message does not take its place");
  for (const messages of [[], [{ role: "user", content: "hello" }]]) {
    const { messages: out } = await pi.fire("context_with_system", { messages });
    assert.equal(out[0].role, "system");
    assert.match(out[0].sections.tool_set, /read-only/);
    assert.match(getCurrentSystemPrompt(out), /read-only/, "also in the prompt Pi makes of it");
    assert.deepEqual(out.slice(1), messages);
  }
});

test("messages that cannot be read go as they are, and calls are still refused", async () => {
  const pi = started();
  await pi.toolset("read-only");
  assert.equal(await pi.fire("context_with_system", { messages: null }), undefined);
  assert.equal((await pi.call("write", { path: "a" }))?.block, true);
});

test("another session of the same process, as a subagent's that starts from a copy, has the set of the copy and no flag", async () => {
  const parent = started({ flags: { toolset: "read-only" } });
  await run(parent);
  const child = started({ entries: parent.state.entries });
  assert.equal(child.extension.current().name, "read-only");
  await child.toolset("chat-only");
  assert.equal(parent.extension.current().name, "read-only");
  await parent.fire("session_tree");
  assert.equal(parent.extension.current().name, "read-only", "what the child kept is the child's");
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
  const file = toolsetsFile(temporarySync("toolsets-saved-"));
  mkdirSync(dirname(file), { recursive: true });
  writeSet(file, "read-only", { name: "read-only", tools: ["read"], bash: "read-only", network: true });
  assert.equal(readSets(file).sets.find((set) => set.name === "read-only").network, true);
  writeSet(file, "read-only", undefined);
  assert.deepEqual(readSets(file).sets.find((set) => set.name === "read-only").tools, ["read", "grep", "find", "ls"]);
  writeFileSync(file, JSON.stringify({ sets: { good: { tools: [], bash: "off" }, bad: { tools: 3, bash: "off" } } }));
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

test("the note says what holds with the network on: reading, without claiming nothing can be sent", () => {
  const set = { name: "read-only", tools: [], bash: "read-only", network: true };
  assert.doesNotMatch(words.toModel.section(set, true, []), /not send anything/);
  assert.match(words.toModel.section(set, true, []), /read from the network/);
});
