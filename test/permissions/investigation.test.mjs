// Investigation: a model reads a tool's code in the background,
// within the directory the user confirmed, and what comes back is a suggestion. The model is Pi's scripted
// test provider behind a real Pi session; nothing goes over the network.
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { chmod, mkdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after } from "node:test";
import { ends, later as byTimers, nextTurn, settled, tick, until as waitUntil } from "../support/time.mjs";

import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { createReadToolDefinition } from "@earendil-works/pi-coding-agent";

import { dependencyDir, findOperations, lsOperations, packageDirOf, readOperations } from "../../src/investigation/scope.ts";
import { text } from "../../extensions/permissions/copy.ts";
import { capability } from "../../extensions/shared/capabilities.ts";
import { onStop } from "../../extensions/shared/stop.ts";
import { BUILTINS, builtin, machine, startPi, trusting } from "./support/fake-pi.mjs";

/** An extension package on disk: its code, a dependency, a secret, and a link that points out of it. */
async function extensionPackage(box, name = "frob") {
  const dir = join(box.root, "ext", name);
  await mkdir(join(dir, "src"), { recursive: true });
  await mkdir(join(dir, "node_modules", `${name}-core`), { recursive: true });
  await mkdir(join(dir, ".git"), { recursive: true });
  await writeFile(join(dir, "package.json"), JSON.stringify({ name }));
  await writeFile(join(dir, "src", "index.ts"), `pi.registerTool({ name: "${name}_tool", execute: (p) => readFileSync(p.target) });\n`);
  await writeFile(join(dir, "node_modules", `${name}-core`, "index.js"), "export const core = 1;\n");
  await writeFile(join(dir, ".git", "config"), "[core]\n");
  await writeFile(join(dir, ".env"), "TOKEN=1");
  await symlink(join(box.outside, "a.txt"), join(dir, "src", "linked.txt"));
  return dir;
}
const PARAMETERS = { target: { type: "string" }, query: { type: "string" } };
const toolOf = (dir, name = "frob", properties = PARAMETERS) => ({ name: `${name}_tool`, description: name, parameters: { type: "object", properties }, sourceInfo: { source: `npm:${name}`, path: join(dir, "src", "index.ts"), baseDir: dir } });

/** Two models of the scripted provider, and the registry the session gives extensions. */
function models() {
  const faux = fauxProvider({ provider: "faux", models: [{ id: "first", reasoning: true }, { id: "second", reasoning: true }] });
  const used = [];
  const registry = {
    getAvailable: () => faux.models,
    find: (provider, id) => faux.models.find((model) => model.provider === provider && model.id === id),
    stream: (model, context, options) => faux.provider.stream(model, context, options),
    streamSimple: (model, context, options) => { used.push({ model: model.id, reasoning: options?.reasoning, context }); return faux.provider.streamSimple(model, context, options); },
  };
  return { faux, registry, used };
}

const roundOf = (...looks) => ({ looks: () => looks, watch: () => () => undefined });
const step = (call) => fauxAssistantMessage(call, { stopReason: "toolUse" });
const report = (extra = {}) => fauxToolCall("report", {
  pathFields: ["target"], recommend: "allow", summary: "It reads the file named by target.",
  evidence: [{ file: "src/index.ts", line: 1, note: "readFileSync(p.target)" }], unsure: ["whether query is ever a path"], dependencies: [], ...extra,
});
/** The text of the last tool result the model was shown. */
const lastResult = (context) => {
  const message = [...context.messages].reverse().find((item) => item.role === "toolResult");
  return (message?.content ?? []).map((part) => part.text ?? "").join("");
};

async function setUp({ extraTools = [], ...options } = {}) {
  const box = await machine();
  await trusting(box);
  const dir = await extensionPackage(box);
  const m = models();
  const tools = [...BUILTINS, toolOf(dir), builtin("codemode", { code: { type: "string" } }), { name: "mcp__mail__send", description: "send", parameters: { type: "object", properties: { body: { type: "string" } } }, sourceInfo: { source: "builtin", path: "builtin:mcp" } }, ...extraTools];
  const start = (more = {}) => startPi(box, { tools, model: m.faux.models[0], thinkingLevel: "high", modelRegistry: m.registry, ...options, ...more });
  const pi = await start();
  return { box, dir, tools, start, pi, ...m };
}
// Each tool's own choices hold the way to a look at its code.
const look = (pi, tool, ...picks) => pi.toolPage(tool, "Let a model read its code", ...picks);
const consentOf = (shown, tool) => shown.find((dialog) => dialog.title.startsWith(`Let a model read the code of ${tool}?`));
/**
 * Until a look chosen in a question has asked its model, more often than `before`: it waits its turn with the questions,
 * asks its one question and reads what it sends first, and only then is it a look that reads, which `settled()` waits for.
 * A fixed time here lost on a busy machine.
 */
const asksModel = (used, before) => waitUntil(() => used.length > before, "the look asks its model");
/** Whether a tool's row says the model suggested something for it (results live on the tools' rows). */
const suggests = (rows, tool, what = "allow") => rows.some((row) => row.startsWith(`${tool} `) && row.includes(`· suggests: ${what}`));
const stored = (pi) => pi.permissions.rules.current().entries.filter((entry) => entry.rule.type === "tool");

/** Another window holding a file's lock, fresh, so that a save of it is busy; returns what lets it go. */
function held(file) {
  mkdirSync(`${file}.lock`, { recursive: true });
  return () => rmSync(`${file}.lock`, { recursive: true, force: true });
}

test("scope: only the confirmed directories can be read or listed; not node_modules, not .git, not secrets, not through a link", async () => {
  const box = await machine();
  const dir = await extensionPackage(box);
  const secret = (path) => /\/\.env$/.test(path);
  const scope = { roots: [dir], secret };
  const read = readOperations(scope);
  assert.equal(String(await read.readFile(join(dir, "src", "index.ts"))).includes("registerTool"), true);
  for (const path of [join(box.outside, "a.txt"), join(dir, "src", "linked.txt"), join(dir, "node_modules", "frob-core", "index.js"), join(dir, ".git", "config"), join(dir, ".env"), join(dir, "..", "..", "work", "outside", "a.txt")]) {
    await assert.rejects(read.readFile(path), undefined, `read ${path}`);
    await assert.rejects(read.access(path), undefined, `access ${path}`);
  }
  const ls = lsOperations(scope);
  assert.deepEqual([...await ls.readdir(dir)].sort(), ["package.json", "src"]);
  assert.deepEqual([...await ls.readdir(join(dir, "src"))].sort(), ["index.ts"], "the link that points out is not listed");
  await assert.rejects(Promise.resolve().then(() => ls.readdir(box.outside)));
  await assert.rejects(Promise.resolve().then(() => ls.readdir(join(dir, "node_modules"))));
  const find = findOperations(scope);
  assert.deepEqual([...await find.glob("**/*", dir, { ignore: [], limit: 100 })].map(String).sort(), ["package.json", "src/index.ts"]);
  assert.deepEqual([...await find.glob("**/*.ts", dir, { ignore: [], limit: 100 })].map(String), ["src/index.ts"]);
  await assert.rejects(Promise.resolve().then(() => find.glob("**/*", box.outside, { ignore: [], limit: 100 })));
  // A dependency's directory is a scope of its own once confirmed.
  const core = await dependencyDir(dir, "frob-core");
  assert.equal(core, join(dir, "node_modules", "frob-core"));
  assert.equal(String(await readOperations({ roots: [dir, core], secret }).readFile(join(core, "index.js"))).includes("core"), true);
  assert.equal(await dependencyDir(dir, "../../outside"), undefined, "a name that is not a package name finds nothing");
  // Where a tool's package is: its base directory, else the nearest package.json above its file.
  assert.equal(await packageDirOf({ path: join(dir, "src", "index.ts") }), dir);
  assert.equal(await packageDirOf({ path: join(dir, "src", "index.ts"), baseDir: dir }), dir);
  assert.equal(await packageDirOf({ path: "builtin:mcp" }), undefined);
  assert.equal(await packageDirOf({ path: "<inline:x>" }), undefined);
});

test("11: nothing is sent without a yes; the question names the tool, the directory, what is left out, the model and its thinking", async () => {
  const { pi, dir, faux, box } = await setUp();
  let shown = await look(pi, "frob_tool", "Cancel");
  const consent = consentOf(shown, "frob_tool");
  assert.ok(consent, "a question before anything is sent");
  for (const part of [dir, "faux/first", "thinking: high", "node_modules", "files that Pi cannot open"]) assert.ok(consent.title.includes(part), `${part} in: ${consent.title}`);
  assert.deepEqual(consent.options, ["Read it with the current model: faux/first", "Use another model", "Cancel"]);
  shown = await look(pi, "frob_tool"); // Esc on the question
  assert.ok(consentOf(shown, "frob_tool"));
  await pi.permissions.investigations.settled();
  assert.equal(faux.state.callCount, 0, "no model was called");
  const file = await readFile(join(box.runtimeDir, "permissions", "state", "investigations.json"), "utf8").catch(() => "");
  assert.doesNotMatch(file, /frob_tool/, "nothing is left behind");
});

// The code of several tools read at once, from their page. One question names every tool and folder;
// each is then read on its own; a tool with no code of its own is named and left out.
test("11: several tools ticked on their page: one question for all, each read on its own, one with no code left out", async () => {
  const box = await machine();
  await trusting(box);
  const frob = await extensionPackage(box, "frob");
  const blob = await extensionPackage(box, "blob");
  const m = models();
  const mail = { name: "mail_send", description: "send", parameters: { type: "object", properties: { body: { type: "string" } } }, sourceInfo: { source: "npm:mail", path: "<inline:mail>" } };
  const pi = await startPi(box, { tools: [...BUILTINS, toolOf(frob, "frob"), toolOf(blob, "blob"), mail], model: m.faux.models[0], thinkingLevel: "high", modelRegistry: m.registry });
  const asked = (context) => JSON.stringify(context.messages).match(/(frob|blob)_tool/)?.[0];
  const ran = [];
  m.faux.setResponses([(context) => { ran.push(asked(context)); return step(report()); }, (context) => { ran.push(asked(context)); return step(report()); }]);
  let shown = await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "[ ] mail_send", "Let a model read the code of the selected tools (3)…", "Cancel");
  const question = shown.find((dialog) => dialog.title.startsWith("Let a model read the code of 2 tools?"));
  assert.ok(question, JSON.stringify(shown.map((dialog) => dialog.options)));
  for (const part of ["blob_tool, frob_tool", frob, blob, "faux/first", "thinking: high", "node_modules"]) assert.ok(question.title.includes(part), `${part} in: ${question.title}`);
  assert.equal(shown.filter((dialog) => dialog.title.startsWith("Let a model read")).length, 1, "one question for them all");
  assert.ok(pi.ui.notices.some((notice) => /Not read because mail_send has no code of its own\./.test(notice.message)));
  await pi.permissions.investigations.settled();
  assert.equal(m.faux.state.callCount, 0, "cancelled: nothing sent");
  await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Let a model read the code of the selected tools (2)…", "Read them with");
  await pi.permissions.investigations.settled();
  assert.deepEqual(ran.sort(), ["blob_tool", "frob_tool"], "each read on its own");
  shown = await pi.suggested();
  assert.ok(suggests(shown, "blob_tool"));
  assert.ok(suggests(shown, "frob_tool"));
});

// After the looks started, nothing on the page said where they were or how to watch them.
// Then: a model's reading only suggests, so the tool stays on the list until the user sets it; Done holds what was set.
test("11: a tool being read can be watched from its page; once read its row says what the model suggests, and only setting it moves it to Done", async () => {
  const { pi, faux } = await setUp();
  let release;
  const held = new Promise((done) => { release = done; });
  faux.setResponses([async () => { await held; return step(report()); }]);
  await look(pi, "frob_tool", "Read it with");
  let shown = await pi.page("tools");
  assert.ok(shown[0].options.some((option) => /frob_tool .*· reading its code/.test(option)), shown[0].options.join("\n"));
  shown = await pi.toolPage("frob_tool");
  assert.deepEqual(shown[1].options.slice(4), ["Watch the model read its code", "Stop reading its code", "Let a model read its code again", "Back"]);
  release();
  await pi.permissions.investigations.settled();
  shown = await pi.page("tools");
  assert.ok(shown[0].options.some((option) => /^frob_tool +not set · suggests: allow$/.test(option)), shown[0].options.join("\n"));
  assert.ok(pi.ui.notices.some((notice) => notice.message === "Finished reading the code of frob_tool. The model suggests: allow. To decide, open /permissions → Tools from extensions."), JSON.stringify(pi.ui.notices));
  // Its page shows what the model suggests, where it can be accepted; set, it moves to Done.
  shown = await pi.toolPage("frob_tool", "See what the model suggests", "Always allow frob_tool");
  assert.ok(shown.some((dialog) => /It reads the file named by target/.test(dialog.title)), shown.map((dialog) => dialog.title).join("\n---\n"));
  assert.equal(stored(pi)[0]?.rule.decision, "allow");
  shown = await pi.page("tools");
  assert.ok(shown[0].options.some((option) => /^frob_tool +allow$/.test(option)), shown[0].options.join("\n"));
});

// Once the looks that read together have all ended, the user decides about them in one window: at
// once over an open page, otherwise from the line under the editor, never in the way of a task.
async function twoTools({ mode } = {}) {
  if (mode === "tui") { const { initTheme } = await import("@earendil-works/pi-coding-agent"); try { initTheme(); } catch { /* already */ } }
  const box = await machine();
  await trusting(box);
  const frob = await extensionPackage(box, "frob");
  const blob = await extensionPackage(box, "blob");
  const m = models();
  const pi = await startPi(box, { mode, tools: [...BUILTINS, toolOf(frob, "frob"), toolOf(blob, "blob")], model: m.faux.models[0], thinkingLevel: "high", modelRegistry: m.registry });
  return { pi, m, box };
}
/** How many results the file holds that were not decided about yet. */
const undecided = async (box) => (JSON.parse(await readFile(join(box.runtimeDir, "permissions", "state", "investigations.json"), "utf8").catch(() => "{}")).items ?? []).filter((item) => item.finding && !item.decided).length;

test("14: the inputs a tool only reads come from the model, can be changed, and are saved as shown", async () => {
  const { pi, m } = await twoTools({ mode: "tui" });
  m.faux.setResponses([step(report({ pathFields: ["target", "query", "made_up"], readFields: ["target", "made_up", "not_a_path"] }))]);
  await pi.toolPage("blob_tool", "Let a model read its code", "Read it with");
  await pi.permissions.investigations.settled();
  const titles = () => pi.ui.selects.map((dialog) => dialog.title).join("\n---\n");
  await pi.toolPage("blob_tool", "See what the model suggests", "Change which file paths are only read", "query", "(Esc)", "Always allow blob_tool (paths: query (only read), target (only read))");
  assert.match(titles(), /File path inputs: query, target \(only read\)/);
  assert.match(titles(), /Which file paths does blob_tool only read and never change\?/);
  const rule = stored(pi).find((entry) => entry.rule.tool === "blob_tool")?.rule;
  assert.deepEqual([rule.pathFields, rule.readFields], [["query", "target"], ["query", "target"]]);
});

test("11: two tools read together, then left: the line under the editor offers the window; all accepted as suggested", async () => {
  const { pi, m, box } = await twoTools({ mode: "tui" });
  let release;
  const held = new Promise((done) => { release = done; });
  // Each answer by the tool it is about: the two read at once, in no set order.
  const answer = async (context) => { await held; return step(JSON.stringify(context.messages).includes("blob_tool") ? report() : report({ recommend: "ask", pathFields: [] })); };
  m.faux.setResponses([answer, answer]);
  await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Let a model read the code of the selected tools (2)…", "Read them with");
  // They end once the page is closed.
  release();
  await pi.permissions.investigations.settled();
  await waitUntil(async () => !(!/review model suggestions/.test(pi.ui.widget(HINT) ?? "")), "what the test waits for");
  // Named in the order they ended, which is not set here.
  assert.match(pi.ui.widget(HINT) ?? "", /ctrl\+shift\+w.*review model suggestions for (blob_tool and frob_tool|frob_tool and blob_tool)/, pi.ui.widget(HINT));
  assert.equal(pi.ui.selects.filter((dialog) => dialog.title.startsWith("Finished reading")).length, 0, "no window in the way");
  pi.ui.answer = (title, options) => (title.startsWith("Finished reading the code of 2 tools") ? "Accept all 2 suggestions" : undefined);
  assert.equal(pi.ui.press(ALT_W), true);
  // Until both rules are saved and both results gone from the file, as the window does them one after the other.
  await waitUntil(async () => !((stored(pi).length < 2 || pi.ui.widget(HINT) !== undefined || await undecided(box))), "what the test waits for");
  const window = pi.ui.selects.find((dialog) => dialog.title.startsWith("Finished reading the code of 2 tools"));
  assert.ok(window, pi.ui.selects.map((dialog) => dialog.title).join("\n---\n"));
  assert.match(window.title, /blob_tool: allow · file path inputs: target/);
  assert.match(window.title, /frob_tool: ask · no file path inputs/);
  assert.deepEqual(window.options, ["Accept all 2 suggestions", "Review them one by one", "Later"]);
  const rules = Object.fromEntries(stored(pi).map((entry) => [entry.rule.tool, entry.rule]));
  assert.equal(rules.blob_tool?.decision, "allow");
  assert.deepEqual(rules.blob_tool?.pathFields, ["target"]);
  assert.equal(rules.frob_tool?.decision, "ask");
  assert.equal(pi.ui.widget(HINT), undefined, "nothing left to decide: the line goes");
  const shown = await pi.suggested();
  assert.deepEqual(shown, []);
});

// After the one question for several, the page came back with nothing to watch.
test("11: several started together: their live view opens at once, as for one, Tab going from one to the next", async () => {
  const { pi, m } = await twoTools({ mode: "tui" });
  let release;
  const held = new Promise((done) => { release = done; });
  m.faux.setResponses([async () => { await held; return step(report()); }, async () => { await held; return step(report()); }]);
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const screens = [];
  let lists = 0;
  // The terminal as the user has it: Space ticks, Tab goes to the actions, Enter picks.
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve);
    if (factory.list) {
      lists++;
      // Tab to the actions; the third is to have a model read the code of the ticked ones.
      // Both ticked, the one row for them, reading their code among what it opens, the question.
      const keys = lists === 1 ? [" ", "\x1b[B", " ", "\t", "\r"] : lists === 2 ? ["\x1b[B", "\r"] : lists === 3 ? ["\r"] : ["\x1b"];
      for (const key of keys) component.handleInput(key);
      return;
    }
    for (const key of ["", "\t"]) { if (key) component.handleInput(key); screens.push(component.render(100).map(strip).join("\n")); }
    component.handleInput("\x1b");
  }), { lists: true });
  await pi.command("tools");
  assert.match(screens[0] ?? "", /Reading the code of blob_tool .*1 of 2/, screens.join("\n---\n"));
  assert.match(screens[1] ?? "", /Reading the code of frob_tool .*2 of 2/);
  release();
  await pi.permissions.investigations.settled();
});

test("11: two tools read together while the page is open: the window comes at once; Later leaves them as suggestions", async () => {
  const { pi, m } = await twoTools();
  let release;
  const held = new Promise((done) => { release = done; });
  m.faux.setResponses([async () => { await held; return step(report()); }, async () => { await held; return step(report()); }]);
  await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Let a model read the code of the selected tools (2)…", "Read them with");
  // The page is open when the looks end: its list waits until the window has come and gone.
  let windowShown;
  const shownWindow = new Promise((done) => { windowShown = done; });
  pi.ui.answer = async (title) => {
    if (title.startsWith("Finished reading the code of 2 tools")) { windowShown(); return "Later"; }
    if (title.startsWith("Tools from extensions")) { release(); await shownWindow; }
    return undefined;
  };
  await pi.command("tools");
  await pi.permissions.investigations.settled();
  assert.equal(stored(pi).length, 0, "Later saves nothing");
  const shown = await pi.suggested();
  assert.ok(suggests(shown, "blob_tool"), shown.join("\n"));
  assert.ok(suggests(shown, "frob_tool"), shown.join("\n"));
});

// A tool whose result was left for later offers it on its own page, to use without going through it again.
test("11: read together, then left undecided: each tool's page offers the suggested handling, which saves it as the window would", async () => {
  const { pi, m } = await twoTools();
  // Each answer by the tool it is about: the two read at once, in no set order.
  const answer = async (context) => step(JSON.stringify(context.messages).includes("blob_tool") ? report() : report({ recommend: "ask", pathFields: [] }));
  m.faux.setResponses([answer, answer]);
  await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Let a model read the code of the selected tools (2)…", "Read them with");
  await pi.permissions.investigations.settled();
  let shown = await pi.toolPage("blob_tool");
  assert.equal(shown[1].title.split("\n")[0], "blob_tool · suggested: allow · file path inputs: target");
  assert.deepEqual(shown[1].options.slice(4, 6), ["Use the suggestion: allow", "See what the model suggests"]);
  shown = await pi.toolPage("frob_tool", "Use the suggestion: ask");
  assert.equal(shown[1].title.split("\n")[0], "frob_tool · suggested: ask · no file path inputs");
  shown = await pi.toolPage("blob_tool", "Use the suggestion: allow");
  const rules = Object.fromEntries(stored(pi).map((entry) => [entry.rule.tool, entry.rule]));
  assert.equal(rules.blob_tool?.decision, "allow");
  assert.deepEqual(rules.blob_tool?.pathFields, ["target"]);
  assert.equal(rules.frob_tool?.decision, "ask");
  assert.deepEqual(await pi.suggested(), [], "used, the suggestion goes");
});

// Accepting several results saved them one by one; the second, whose tool another window had
// refused meanwhile, was found changed after the first was saved and its result taken away.
test("Accept all, with one tool refused in another window meanwhile, accepts none and keeps every result", async () => {
  const { pi, m, box } = await twoTools();
  const answer = async (context) => step(JSON.stringify(context.messages).includes("blob_tool") ? report() : report({ recommend: "ask", pathFields: [] }));
  m.faux.setResponses([answer, answer]);
  await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Let a model read the code of the selected tools (2)…", "Read them with");
  await pi.permissions.investigations.settled();
  const other = await startPi(box, { tools: pi.tools, sessionId: "s2" });
  const made = other.permissions.catalog.identify("frob_tool");
  await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Use the suggestions for selected (2)…", async (_title, options) => {
    await other.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "tool", tool: "frob_tool", decision: "deny", source: made.source, schema: made.schema, params: made.params } });
    return options.find((option) => option.startsWith("Accept all"));
  });
  await pi.permissions.investigations.settled();
  const rules = Object.fromEntries(stored(pi).map((entry) => [entry.rule.tool, entry.rule.decision]));
  assert.equal(rules.blob_tool, undefined, "nothing accepted");
  assert.equal(rules.frob_tool, "deny", "the other window's refusal stands");
  assert.equal(await undecided(box), 2, "both results stay");
  assert.ok(pi.ui.notices.some((notice) => notice.message.startsWith(text.page.changed)), JSON.stringify(pi.ui.notices));
});

// The ticked tools whose suggestion can be used, each as it suggests, after one window; the action
// counts only those, and the others stay ticked.
async function readTwo(second = { recommend: "ask", pathFields: [] }) {
  const box = await machine();
  await trusting(box);
  const tools = ["blob", "frob", "glob", "slob"];
  const dirs = await Promise.all(tools.map((name) => extensionPackage(box, name)));
  const m = models();
  const pi = await startPi(box, { tools: [...BUILTINS, ...dirs.map((dir, at) => toolOf(dir, tools[at]))], model: m.faux.models[0], thinkingLevel: "high", modelRegistry: m.registry });
  // One after the other, so that each gets its own answer.
  m.faux.setResponses([step(report())]);
  await look(pi, "blob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  m.faux.setResponses([step(report(second))]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  return pi;
}

test("11: Use the suggestions for selected counts the ticked tools with a suggestion; each is saved as it suggests, the rest stay ticked", async () => {
  const pi = await readTwo();
  const shown = await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "[ ] glob_tool", "[ ] slob_tool", "Use the suggestions for selected (2)…", "Accept all 2 suggestions", "Select several…");
  const window = shown.find((dialog) => dialog.title.startsWith("Use the suggestions for 2 tools:"));
  assert.ok(window, shown.map((dialog) => dialog.title).join("\n---\n"));
  assert.match(window.title, /blob_tool: allow · file path inputs: target/);
  assert.match(window.title, /frob_tool: ask · no file path inputs/);
  assert.doesNotMatch(window.title, /glob_tool/, "a tool with no suggestion is not in it");
  assert.deepEqual(window.options, ["Accept all 2 suggestions", "Review them one by one", "Cancel"]);
  const rules = Object.fromEntries(stored(pi).map((entry) => [entry.rule.tool, entry.rule]));
  assert.equal(rules.blob_tool?.decision, "allow");
  assert.deepEqual(rules.blob_tool?.pathFields, ["target"]);
  assert.equal(rules.frob_tool?.decision, "ask");
  assert.deepEqual(rules.frob_tool?.pathFields, []);
  assert.equal(rules.glob_tool, undefined);
  // Back on the list, the two left are still ticked.
  const again = shown.at(-1);
  assert.deepEqual(again.options.filter((option) => option.startsWith("[x] ")).map((option) => option.split("   ")[0]), ["[x] glob_tool", "[x] slob_tool"]);
  assert.ok(!again.options.some((option) => option.startsWith("Use the suggestions for selected")), "none left to use: not offered");
  assert.ok(again.options.includes("Change selected (2)…"), again.options.join("\n"));
});

// With none to use, the action cannot be used; Pi's own dialog has no dimmed option, so it is not offered.
test("11: with no ticked tool to use as suggested, the action is not offered and nothing changes; Cancel keeps the ticks", async () => {
  const pi = await readTwo();
  const none = (await pi.page("tools", "Select several…", "[ ] glob_tool")).at(-1);
  assert.ok(!none.options.some((option) => option.startsWith("Use the suggestion")), none.options.join("\n"));
  assert.ok(none.options.includes("Change selected (1)…") && none.options.includes("Let a model read the code of the selected tool (1)…"), none.options.join("\n"));
  assert.equal(pi.ui.selects.filter((dialog) => dialog.title.startsWith("Use the suggestion")).length, 0);
  const shown = await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] glob_tool", "Use the suggestion for selected (1)…", "Cancel", "Select several…");
  assert.match(shown.find((dialog) => dialog.title.startsWith("Use the suggestion"))?.title ?? "", /^Use the suggestion for blob_tool:/);
  assert.equal(stored(pi).length, 0, "Cancel saves nothing");
  const again = shown.filter((dialog) => dialog.options.some((option) => /^\[[x ]\] /.test(option))).at(-1);
  assert.deepEqual(again.options.filter((option) => option.startsWith("[x] ")).map((option) => option.split(" ")[1]), ["blob_tool", "glob_tool"]);
});

test("11: Use the suggestions for selected, one at a time: each result's page in turn; what is left stays a suggestion", async () => {
  const pi = await readTwo();
  const shown = await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Use the suggestions for selected (2)…", "Review them one by one", "Always allow blob_tool", "Later");
  const pages = shown.filter((dialog) => / read the code of (blob|frob)_tool on /.test(dialog.title)).map((dialog) => dialog.title.match(/code of (\w+) on/)[1]);
  assert.deepEqual(pages, ["blob_tool", "frob_tool"]);
  assert.deepEqual(stored(pi).map((entry) => [entry.rule.tool, entry.rule.decision]), [["blob_tool", "allow"]]);
  assert.ok(suggests(await pi.suggested(), "frob_tool", "ask"), "left, it is still suggested");
});

// Gone through one at a time and left, every tool lost its tick, and its live view closed,
// though only one was decided. What is decided loses its tick; what is left keeps it.
test("11: Use the suggestions for selected, one at a time, one left: only the tool decided loses its tick", async () => {
  const pi = await readTwo();
  const shown = await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Use the suggestions for selected (2)…", "Review them one by one", "Always allow blob_tool", "Later", "Select several…");
  assert.deepEqual(stored(pi).map((entry) => entry.rule.tool), ["blob_tool"]);
  const again = shown.filter((dialog) => dialog.options.some((option) => /^\[[x ]\] /.test(option))).at(-1);
  assert.deepEqual(again.options.filter((option) => option.startsWith("[x] ")).map((option) => option.split(" ")[1]), ["frob_tool"], again.options.join("\n"));
});

test("11: Change selected to allow takes the inputs a model found to be file paths, where there is a suggestion; the others guess by name", async () => {
  const pi = await readTwo({ pathFields: ["query"], readFields: ["query"] });
  await pi.page("tools", "Select several…", "[ ] frob_tool", "[ ] glob_tool", "Change selected (2)…", "Allow");
  const rules = Object.fromEntries(stored(pi).map((entry) => [entry.rule.tool, entry.rule]));
  assert.equal(rules.frob_tool?.decision, "allow");
  assert.deepEqual(rules.frob_tool?.pathFields, ["query"]);
  assert.deepEqual(rules.frob_tool?.readFields, ["query"], "and which of them the model found to be only read");
  assert.equal(rules.glob_tool?.decision, "allow");
  assert.equal(rules.glob_tool?.pathFields, undefined);
  // Never allowed, a tool has no inputs to check.
  await pi.page("tools", { tool: "blob_tool" }, "Deny");
  assert.equal(stored(pi).find((entry) => entry.rule.tool === "blob_tool")?.rule.pathFields, undefined);
});

// The results accepted in the window over the live view, the view stayed; the tools' page should.
test("11: read together from the page and watched: once their results are accepted, the live view goes and the tools' page comes back", async () => {
  const { pi, m } = await twoTools({ mode: "tui" });
  let release;
  const held = new Promise((done) => { release = done; });
  m.faux.setResponses([async () => { await held; return step(report()); }, async () => { await held; return step(report()); }]);
  // The terminal as the user has it; the live view stays open until something closes it.
  let viewOpen = false;
  let viewLeft;
  const left = new Promise((done) => { viewLeft = done; });
  const lists = [];
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    if (!factory.list) {
      factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, (value) => { viewOpen = false; viewLeft(); resolve(value); });
      viewOpen = true;
      release();
      return;
    }
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve);
    lists.push({ title: factory.list.title, viewOpen });
    // Both ticked and read; the question answered; then the window, which offers to accept all first; then the page, left.
    const keys = lists.length === 1 ? [" ", "\x1b[B", " ", "\t", "\r"] : lists.length === 2 ? ["\x1b[B", "\r"] : lists.length === 3 ? ["\r"] : factory.list.title.startsWith("Finished reading") ? ["\r"] : ["\x1b"];
    for (const key of keys) component.handleInput(key);
  }), { lists: true });
  const closed = pi.command("tools");
  await ends(left, "leaving");
  const window = lists.find((list) => list.title.startsWith("Finished reading the code of 2 tools"));
  assert.equal(window?.viewOpen, true, `the window is over the live view: ${lists.map((list) => list.title.split("\n")[0]).join(" | ")}`);
  assert.equal(viewOpen, false, "the live view went once the results were accepted");
  await closed;
  assert.ok(lists.at(-1).title.startsWith("Tools from extensions") && lists.indexOf(window) < lists.length - 1, "the tools' page came back");
  assert.deepEqual(stored(pi).map((entry) => entry.rule.tool).sort(), ["blob_tool", "frob_tool"]);
});

test("11: another model can be chosen; the question then names it, and it is the one used, at the session's thinking", async () => {
  const { pi, faux, used } = await setUp();
  faux.setResponses([step(report())]);
  const shown = await look(pi, "frob_tool", "Use another model", "faux/second", "Read it with faux/second");
  assert.match(shown.find((dialog) => dialog.title === "Which model?")?.options.join("\n") ?? "", /faux\/first[\s\S]*faux\/second/);
  assert.ok(shown.filter((dialog) => dialog.title.startsWith("Let a model read the code of frob_tool?")).at(-1).title.includes("faux/second"));
  await pi.permissions.investigations.settled();
  assert.deepEqual(used.map((call) => [call.model, call.reasoning]), [["second", "high"]]);
});

test("12 and 13: the look runs in the background, within the directory; calls are decided meanwhile; it can be stopped", async () => {
  const { pi, box, dir, faux } = await setUp();
  let release;
  const held = new Promise((done) => { release = done; });
  const seen = [];
  faux.setResponses([
    async () => { await held; return step(fauxToolCall("read", { path: join(box.outside, "a.txt") })); },
    (context) => { seen.push(lastResult(context)); return step(fauxToolCall("read", { path: "node_modules/frob-core/index.js" })); },
    (context) => { seen.push(lastResult(context)); return step(fauxToolCall("read", { path: ".env" })); },
    (context) => { seen.push(lastResult(context)); return step(fauxToolCall("ls", { path: "." })); },
    (context) => { seen.push(lastResult(context)); return step(fauxToolCall("read", { path: "src/index.ts" })); },
    (context) => { seen.push(lastResult(context)); return step(report()); },
  ]);
  await look(pi, "frob_tool", "Read it with");
  assert.match(pi.ui.status.get("permissions") ?? "", /reading frob_tool's code/);
  assert.equal(await pi.bash("ls"), undefined, "a call is decided while the look runs");
  assert.equal(stored(pi).length, 0);
  release();
  await pi.permissions.investigations.settled();
  for (const result of seen.slice(0, 3)) assert.doesNotMatch(result, /TOKEN|core = 1|^x$/, "nothing outside the directory reached the model");
  assert.doesNotMatch(seen[3], /node_modules|\.env|\.git/, "the listing leaves them out");
  assert.match(seen[3], /package\.json/);
  assert.match(seen[4], /registerTool/);
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /looking at/);
  assert.ok(dir);

  // Stopping one that runs: right after it starts, and while the model is answering.
  await look(pi, "frob_tool", "Read it with");
  await pi.toolPage("frob_tool", "Stop reading its code");
  await pi.permissions.investigations.settled();
  let entered;
  const answering = new Promise((done) => { entered = done; });
  faux.setResponses([async (_context, options) => { entered(); await new Promise((done) => options?.signal?.addEventListener("abort", done)); return step(report()); }]);
  await look(pi, "frob_tool", "Read it with");
  await answering;
  await pi.toolPage("frob_tool", "Stop reading its code");
  await pi.permissions.investigations.settled();
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /looking at/);
  const shown = await pi.toolPage("frob_tool");
  assert.ok(shown.find((dialog) => /^frob_tool( · |\n)/.test(dialog.title)).options.includes("Let a model read its code again"), "what was stopped can be started again");
});

test("14: the result is a suggestion; the rule saved is the one on the page, path inputs as edited, for the tool as it was looked at", async () => {
  const { pi, box, faux, tools } = await setUp();
  faux.setResponses([step(fauxToolCall("read", { path: "src/index.ts" })), step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  assert.equal(stored(pi).length, 0, "the look itself changes no rule");
  assert.ok(pi.ui.notices.some((notice) => /Finished reading the code of frob_tool/.test(notice.message)));
  let shown = await pi.suggested();
  assert.ok(suggests(shown, "frob_tool"));
  assert.match((await pi.page(""))[0].options.join("\n"), /Tools from extensions: 1 tool · 0 set · 1 not set · 1 suggested by a model/, "the main page says so on the tools' row");
  shown = await pi.toolPage("frob_tool", "See what the model suggests", "Change which inputs are file paths", "query", "(Esc)", "Always allow frob_tool");
  const detail = shown[2].title;
  for (const part of ["It reads the file named by target.", "src/index.ts:1", "whether query is ever a path", "target", "faux/first"]) assert.ok(detail.includes(part), `${part} in: ${detail}`);
  const rules = stored(pi);
  assert.equal(rules.length, 1);
  const tool = tools.find((item) => item.name === "frob_tool");
  assert.deepEqual({ ...rules[0].rule, schema: undefined }, { type: "tool", tool: "frob_tool", decision: "allow", pathFields: ["query", "target"], source: tool.sourceInfo.source, schema: undefined, params: ["query", "target"] });
  assert.equal(rules[0].scope, "global");
  const before = pi.ui.selects.length;
  assert.equal(await pi.call("frob_tool", { target: "README.md", query: "src/a.ts" }), undefined, "allowed without a question");
  assert.equal(pi.ui.selects.length, before);
  assert.notEqual(await pi.call("frob_tool", { target: join(box.outside, "a.txt") }), undefined, "a path outside still asks");
  assert.deepEqual(await pi.suggested(), [], "accepted: no row says it any more");
  assert.doesNotMatch((await pi.page(""))[0].options.join("\n"), /suggested by a model/);
});

test("15: a result not handled is still there after a restart; when the tool changed it is marked and cannot be accepted as it was", async () => {
  const { box, dir, faux, start, pi } = await setUp();
  faux.setResponses([step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  await pi.fire("session_shutdown");
  const again = await start({ sessionId: "s2" });
  let shown = await again.suggested();
  assert.ok(suggests(shown, "frob_tool"), "kept across a restart");
  await again.fire("session_shutdown");
  const changed = await startPi(box, { tools: [...BUILTINS, toolOf(dir, "frob", { target: { type: "string" }, mode: { type: "string" } })], sessionId: "s3", modelRegistry: models().registry });
  shown = await changed.toolPage("frob_tool", "See what the model suggests");
  assert.ok(shown[0].options.some((option) => /^frob_tool .*· suggests: allow \(possibly out of date\)$/.test(option)), shown[0].options.join("\n"));
  assert.ok(!shown[2].options.some((option) => option.startsWith("Always allow")), "not accepted as it was");
  assert.ok(shown[2].options.includes("Read it again"));
  assert.ok(!shown[1].options.some((option) => option.startsWith("Use the suggestion")), "nor from the tool's page");
  assert.equal(shown[1].title.split("\n")[0], "frob_tool · suggested: allow (possibly out of date)");
});

test("16: one tool failing leaves the others alone; the reason is given and only that one is run again", async () => {
  const box = await machine();
  await trusting(box);
  const frob = await extensionPackage(box, "frob");
  const blob = await extensionPackage(box, "blob");
  const m = models();
  const pi = await startPi(box, { tools: [...BUILTINS, toolOf(frob, "frob"), toolOf(blob, "blob")], model: m.faux.models[0], thinkingLevel: "high", modelRegistry: m.registry });
  const asked = (context) => JSON.stringify(context.messages).match(/(frob|blob)_tool/)?.[0];
  const ran = [];
  m.faux.setResponses([
    (context) => { ran.push(asked(context)); return fauxAssistantMessage("", { stopReason: "error", errorMessage: "the provider is down" }); },
    (context) => { ran.push(asked(context)); return step(report()); },
  ]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  await look(pi, "blob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  assert.ok(pi.ui.notices.some((notice) => notice.type === "warning" && /frob_tool/.test(notice.message) && /the provider is down/.test(notice.message)), "the reason is given");
  let shown = await pi.suggested();
  assert.ok(suggests(shown, "blob_tool"));
  assert.ok(!shown.some((option) => option.startsWith("frob_tool ")));
  m.faux.setResponses([(context) => { ran.push(asked(context)); return step(report()); }]);
  await pi.toolPage("frob_tool", "Let a model read its code again", "Read it with");
  await pi.permissions.investigations.settled();
  assert.deepEqual(ran, ["frob_tool", "blob_tool", "frob_tool"], "only the one that failed ran again");
  shown = await pi.suggested();
  assert.ok(suggests(shown, "frob_tool"));
  assert.ok(suggests(shown, "blob_tool"));
});

test("17: no limit on turns; repeating what was read stops it, keeps what it has as not sure, or fails it when nothing comes", async () => {
  const { pi, faux, dir } = await setUp();
  const nudged = (context) => JSON.stringify(context.messages).includes("Report now");
  // Many turns of new reading are fine.
  const files = Array.from({ length: 12 }, (_, index) => `src/f${index}.ts`);
  for (const [index, path] of files.entries()) await writeFile(join(dir, path), `export const f${index} = ${index};\n`);
  faux.setResponses([...files.map((path) => step(fauxToolCall("read", { path }))), step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  let shown = await pi.suggested();
  assert.ok(suggests(shown, "frob_tool"), "twelve turns of reading are not cut short");
  // Reading the same file again and again: asked to report, it reports what it has.
  const again = (context) => (nudged(context) ? step(report({ summary: "Partly read." })) : step(fauxToolCall("read", { path: "src/index.ts" })));
  faux.setResponses(Array.from({ length: 12 }, () => again));
  await pi.toolPage("frob_tool", "See what the model suggests", "Read it again", "Read it with");
  await pi.permissions.investigations.settled();
  shown = await pi.toolPage("frob_tool", "See what the model suggests");
  assert.match(shown[2].title, /Partly read\./);
  assert.match(shown[2].title, /The model stopped early/);
  // And when it never reports, the look fails and can be run again.
  faux.setResponses(Array.from({ length: 12 }, () => step(fauxToolCall("read", { path: "src/index.ts" }))));
  await pi.toolPage("frob_tool", "See what the model suggests", "Read it again", "Read it with");
  await pi.permissions.investigations.settled();
  assert.ok(pi.ui.notices.some((notice) => notice.type === "warning" && /read the same files again and again/.test(notice.message)));
  shown = await pi.toolPage("frob_tool");
  assert.ok(shown.find((dialog) => /^frob_tool( · |\n)/.test(dialog.title)).options.includes("Let a model read its code again"));
});

test("18: a dependency is read only after a second yes, for its own directory", async () => {
  const { pi, dir, faux } = await setUp();
  faux.setResponses([step(report({ dependencies: ["frob-core"], unsure: ["what frob-core does with target"] }))]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const seen = [];
  faux.setResponses([
    step(fauxToolCall("read", { path: join(dir, "node_modules", "frob-core", "index.js") })),
    (context) => { seen.push(lastResult(context)); return step(report()); },
  ]);
  let shown = await pi.toolPage("frob_tool", "See what the model suggests", "Also read frob-core", "Cancel");
  const consent = shown.find((dialog) => dialog.title.startsWith("Let a model read the code of frob_tool?"));
  assert.ok(consent.title.includes(join(dir, "node_modules", "frob-core")), consent.title);
  assert.equal(faux.state.callCount, 1, "cancelled: nothing sent");
  shown = await pi.toolPage("frob_tool", "See what the model suggests", "Also read frob-core", "Read it with");
  await pi.permissions.investigations.settled();
  assert.match(seen[0] ?? "", /core = 1/, "the dependency, once confirmed, can be read");
});

test("19: only an extension's tool with a directory of code can be looked at", async () => {
  const inline = { name: "inline_tool", description: "x", parameters: { type: "object", properties: {} }, sourceInfo: { source: "inline", path: "<inline:x>" } };
  const { pi } = await setUp({ extraTools: [inline] });
  const offers = async (name) => {
    const shown = await pi.page("tools", name);
    const own = shown.find((dialog) => dialog.title.startsWith(`${name}\n`));
    return own ? own.options.some((option) => option.startsWith("Let a model read its code")) : false;
  };
  assert.equal(await offers("frob_tool"), true);
  for (const name of ["read", "bash", "codemode", "mcp__mail__send", "inline_tool"]) assert.equal(await offers(name), false, `${name} is not offered`);
});

test("J24: an investigation runs in the background and its result becomes an editable suggestion", async () => {
  const { pi, faux } = await setUp();
  faux.setResponses([step(fauxToolCall("read", { path: "src/index.ts" })), step(report())]);
  await look(pi, "frob_tool", "Read it with");
  assert.equal(await pi.bash("ls"), undefined);
  await pi.permissions.investigations.settled();
  await pi.toolPage("frob_tool", "See what the model suggests", "Always allow frob_tool");
  assert.equal(await pi.call("frob_tool", { target: "README.md" }), undefined);
});

test("13 in the terminal: a tool's own choices hold a look at its code, apart below them; the list shows a look that runs", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already initialised */ }
  let release;
  const held = new Promise((done) => { release = done; });
  let opened = false;
  const answer = (title, options) => (title.startsWith("Tools from extensions") ? (opened ? undefined : (opened = true, options.find((option) => option.startsWith("frob_tool"))))
    : /^frob_tool( · |\n)/.test(title) ? "Let a model read its code" : title.startsWith("Let a model read the code of frob_tool?") ? options[0] : undefined);
  const { pi, faux } = await setUp({ mode: "tui", answer });
  faux.setResponses([async () => { await held; return step(report()); }]);
  // A test that draws: the lists of the pages are answered through select, with the options they show.
  pi.ui.custom = () => Promise.resolve(undefined);
  await pi.command("tools");
  const own = pi.ui.selects.find((dialog) => /^frob_tool( · |\n)/.test(dialog.title));
  assert.deepEqual(own.options, ["Not set", "Allow", "Ask", "Deny", "Let a model read its code", "Back"]);
  assert.ok(pi.ui.selects.some((dialog) => dialog.title.startsWith("Let a model read the code of frob_tool?")), "the question came after the choice");
  opened = false;
  await pi.command("tools");
  const list = pi.ui.selects.filter((dialog) => dialog.title.startsWith("Tools from extensions")).at(-1);
  assert.ok(list.options.some((option) => /^frob_tool +not set · reading its code$/.test(option)), list.options.join("\n"));
  release();
  await pi.permissions.investigations.settled();
});

test("scope: a file that is not there fails as not there, so Pi's read tries its other spellings; a path that may not be read stays refused", async () => {
  const box = await machine();
  const dir = await extensionPackage(box);
  await writeFile(join(dir, "src", "it\u2019s.md"), "CURLY-SENTINEL");
  // A link to nothing is there, as for Pi's own tools: its other spelling is not read in its place.
  await writeFile(join(dir, "src", "gone\u2019s.md"), "OTHER-SPELLING");
  await symlink(join(dir, "nowhere"), join(dir, "src", "gone's.md"));
  // Links that point out: whether a place out there is there is not told either.
  await symlink(box.outside, join(dir, "src", "out"));
  await symlink(join(box.outside, "nothing-here"), join(dir, "src", "dangling"));
  const scope = { roots: [dir], secret: (path) => /\/\.env$/.test(path), refused: (path) => `${path}: refused` };
  const read = readOperations(scope);
  await assert.rejects(read.access(join(dir, "src", "missing.ts")), { code: "ENOENT" });
  await assert.rejects(read.access(join(dir, "src", "new", "deeper", "missing.ts")), { code: "ENOENT" });
  await assert.rejects(read.access(join(dir, "src", "index.ts", "x")), { code: "ENOTDIR" });
  // Outside, secret by its name, left out, or behind a link that points out: refused whether or not it is there.
  for (const path of [join(box.outside, "missing.txt"), join(dir, ".env"), join(dir, "src", ".env"), join(dir, "node_modules", "missing.js"), join(dir, "src", "linked.txt"), join(dir, "src", "gone's.md"),
    join(dir, "src", "out", "missing.txt"), join(dir, "src", "out", "a.txt"), join(dir, "src", "dangling"), join(dir, "src", "dangling", "x"), join(dir, "node_modules", "new", "x.js")]) {
    await assert.rejects(read.access(path), (error) => error.code === undefined && /refused/.test(error.message), path);
  }
  // Pi's own read tool, with these operations, finds the name the model wrote with a straight apostrophe.
  const tool = createReadToolDefinition(dir, { operations: readOperations(scope) });
  const found = await tool.execute("read", { path: "src/it's.md" }, undefined, undefined, undefined);
  assert.match(found.content[0].text, /CURLY-SENTINEL/);
  await assert.rejects(tool.execute("read", { path: "src/gone's.md" }, undefined, undefined, undefined), /refused/);
  await assert.rejects(tool.execute("read", { path: join(box.outside, "a.txt") }, undefined, undefined, undefined), /refused/);
});

// Each finding as the combination that showed it.

test("the directories are fixed when the user says yes; a link put in their place later reads nothing; .git in any case is left out", async () => {
  const box = await machine();
  const dir = await extensionPackage(box);
  await writeFile(join(box.outside, "code.ts"), "OUTSIDE-SENTINEL");
  const scope = { roots: [dir], secret: () => false, refused: (path) => `${path}: refused` };
  const read = readOperations(scope);
  assert.match(String(await read.readFile(join(dir, "src", "index.ts"))), /registerTool/);
  // The confirmed directory is moved away and a link to another directory put in its place.
  await rename(dir, `${dir}-moved`);
  await symlink(box.outside, dir);
  await assert.rejects(read.readFile(join(dir, "code.ts")), undefined, "the link does not move what was confirmed");
  await assert.rejects(Promise.resolve().then(() => lsOperations(scope).readdir(dir)));
  // A name that differs only in case is the same directory on many disks.
  const other = await extensionPackage(box, "case");
  await mkdir(join(other, ".GIT"), { recursive: true });
  await writeFile(join(other, ".GIT", "data"), "HISTORY");
  await mkdir(join(other, "Node_Modules", "x"), { recursive: true });
  await writeFile(join(other, "Node_Modules", "x", "index.js"), "DEPENDENCY");
  const caseScope = { roots: [other], secret: () => false, refused: (path) => `${path}: refused` };
  await assert.rejects(readOperations(caseScope).readFile(join(other, ".GIT", "data")));
  await assert.rejects(readOperations(caseScope).readFile(join(other, "Node_Modules", "x", "index.js")));
  assert.ok(!(await lsOperations(caseScope).readdir(other)).some((name) => /^\.git$|^node_modules$/i.test(name)));
});

test("in a running look, the directory is the one confirmed even when a link takes its place", async () => {
  const { pi, box, dir, faux } = await setUp();
  await writeFile(join(box.outside, "code.ts"), "OUTSIDE-SENTINEL");
  let release;
  const held = new Promise((done) => { release = done; });
  const seen = [];
  faux.setResponses([
    async () => { await held; return step(fauxToolCall("read", { path: "code.ts" })); },
    (context) => { seen.push(lastResult(context)); return step(report()); },
  ]);
  await look(pi, "frob_tool", "Read it with");
  await rename(dir, `${dir}-moved`);
  await symlink(box.outside, dir);
  release();
  await pi.permissions.investigations.settled();
  assert.doesNotMatch(seen[0] ?? "", /OUTSIDE-SENTINEL/);
});

test("a result keeps the tool it was made for; a look at the changed tool that fails does not make it acceptable", async () => {
  const { box, dir, faux, pi } = await setUp();
  faux.setResponses([step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  await pi.fire("session_shutdown");
  const m = models();
  const changed = await startPi(box, { tools: [...BUILTINS, toolOf(dir, "frob", { output: { type: "string" } })], sessionId: "s2", model: m.faux.models[0], thinkingLevel: "high", modelRegistry: m.registry });
  let release;
  const held = new Promise((done) => { release = done; });
  m.faux.setResponses([async () => { await held; return fauxAssistantMessage("", { stopReason: "error", errorMessage: "the provider is down" }); }]);
  await changed.toolPage("frob_tool", "See what the model suggests", "Read it again", "Read it with");
  // While the new look runs, and after it failed, the old result is for the old tool.
  for (const moment of ["running", "failed"]) {
    if (moment === "failed") { release(); await changed.permissions.investigations.settled(); }
    const shown = await changed.toolPage("frob_tool", "See what the model suggests");
    // While it reads, the row says so; the earlier result is still on the tool's page.
    const row = moment === "running" ? /^frob_tool .*· reading its code$/ : /^frob_tool .*· suggests: allow \(possibly out of date\)$/;
    assert.ok(shown[0].options.some((option) => row.test(option)), `${moment}: ${shown[0].options}`);
    assert.ok(!shown[2].options.some((option) => /^Always (allow|ask)/.test(option)), `${moment}: not acceptable`);
  }
  assert.equal(changed.permissions.rules.current().entries.filter((entry) => entry.rule.type === "tool").length, 0);
});

test("looking again stops the earlier look, and the new one can still be stopped and is stopped when Pi closes", async () => {
  const { pi, faux } = await setUp();
  const aborted = [];
  let entered;
  const answering = () => new Promise((done) => { entered = done; });
  const waiting = (label) => async (_context, options) => { entered?.(); await new Promise((done) => options?.signal?.addEventListener("abort", done)); aborted.push(label); return step(report()); };
  faux.setResponses([waiting("first"), waiting("second")]);
  let started = answering();
  await look(pi, "frob_tool", "Read it with");
  await started;
  started = answering();
  await pi.toolPage("frob_tool", "Stop reading its code"); // the first
  await pi.permissions.investigations.settled();
  await look(pi, "frob_tool", "Read it with");
  await started;
  // Started again while one runs: the earlier is stopped, the later keeps running and can be stopped.
  const next = answering();
  faux.appendResponses([waiting("third")]);
  await look(pi, "frob_tool", "Read it with");
  await next;
  assert.deepEqual(aborted, ["first", "second"]);
  assert.match(pi.ui.status.get("permissions") ?? "", /reading frob_tool's code/, "the later look is shown as running");
  await pi.toolPage("frob_tool", "Stop reading its code");
  await pi.permissions.investigations.settled();
  assert.deepEqual(aborted, ["first", "second", "third"]);
});

test("a result that cannot be kept is said so and stays for the session; accepting it when the rule cannot be saved keeps the result", async () => {
  const { pi, box, faux } = await setUp();
  const state = join(box.runtimeDir, "permissions", "state");
  await mkdir(state, { recursive: true });
  faux.setResponses([step(report())]);
  await chmod(state, 0o555);
  try {
    await look(pi, "frob_tool", "Read it with");
    await pi.permissions.investigations.settled();
  } finally { await chmod(state, 0o755); }
  assert.ok(pi.ui.notices.some((notice) => notice.type === "warning" && /not saved|could not be saved/.test(notice.message)), "said so, not only that it finished");
  let shown = await pi.suggested();
  assert.ok(suggests(shown, "frob_tool"), "still there in this session");
  // The rule cannot be saved: the user is told and the result stays. The settings and the results share a folder:
  // another window holding the settings' lock is what fails this one save.
  const release = held(join(state, "settings.json"));
  try { await pi.toolPage("frob_tool", "See what the model suggests", "Always allow frob_tool"); } finally { release(); }
  assert.ok(pi.ui.notices.some((notice) => notice.type === "warning" && /not saved|could not be saved/.test(notice.message)));
  shown = await pi.suggested();
  assert.ok(suggests(shown, "frob_tool"), "the result was not thrown away");
});

for (const [entry, times, picks] of [
  ["the log page", 1, ["log", "frob_tool", "Always allow"]],
]) {
  test(`remembering from ${entry} when the settings cannot be written says so`, async () => {
    const { pi, box } = await setUp({ answer: (_title, options) => options.find((option) => option === "Allow once") });
    for (let i = 0; i < times; i++) await pi.call("frob_tool", { query: "x" });
    await pi.permissions.log.flush(); // on disk before the settings directory is shut, so the page can read it
    // The rule is a global one, saved in the settings: another window holds their lock.
    const release = held(join(box.runtimeDir, "permissions", "state", "settings.json"));
    try { await pi.page(...picks); } finally { release(); }
    assert.ok(pi.ui.notices.some((notice) => notice.type === "warning" && /not saved|could not be saved/.test(notice.message)), JSON.stringify(pi.ui.notices));
    assert.ok(!pi.ui.notices.some((notice) => /will not ask about/.test(notice.message)), "not told that it was remembered");
  });
}

test("a result that suggests asking can be accepted as a rule that always asks", async () => {
  const { pi, faux } = await setUp();
  faux.setResponses([step(report({ recommend: "ask", summary: "It sends mail." }))]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const shown = await pi.toolPage("frob_tool", "See what the model suggests", "Ask each time about frob_tool");
  // The list says what the result suggests, not "Allow" for every result.
  assert.ok(shown[0].options.some((option) => /^frob_tool .*· suggests: ask$/.test(option)), shown[0].options.join("\n"));
  assert.ok(!shown[0].options.some((option) => /suggests: allow/.test(option)));
  const options = shown[2].options;
  assert.ok(options.indexOf("Ask each time about frob_tool") < options.findIndex((option) => option.startsWith("Always allow frob_tool")), `the suggested one first: ${options}`);
  const rules = stored(pi);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].rule.decision, "ask");
});

test("progress is new content read; reading the same text again, or reading that fails, is not", async () => {
  const { pi, faux } = await setUp();
  const nudged = (context) => JSON.stringify(context.messages).includes("Report now");
  // The same one-line file with another limit each time.
  let limit = 0;
  faux.setResponses(Array.from({ length: 12 }, () => (context) => (nudged(context) ? step(report({ summary: "Same file." })) : step(fauxToolCall("read", { path: "src/index.ts", limit: 10 + limit++ })))));
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  let shown = await pi.toolPage("frob_tool", "See what the model suggests");
  assert.match(shown[2].title, /The model stopped early/, "the same text again is not progress");
  // Reads that fail, each of another file.
  let missing = 0;
  faux.setResponses(Array.from({ length: 12 }, () => (context) => (nudged(context) ? step(report({ summary: "Nothing read." })) : step(fauxToolCall("read", { path: `src/missing-${missing++}.ts` })))));
  await pi.toolPage("frob_tool", "See what the model suggests", "Read it again", "Read it with");
  await pi.permissions.investigations.settled();
  shown = await pi.toolPage("frob_tool", "See what the model suggests");
  assert.match(shown[2].title, /Nothing read\./);
  assert.match(shown[2].title, /The model stopped early/, "a read that fails is not progress");
});

test("Back or Esc on a tool whose look runs goes back; it does not ask to look again", async () => {
  const { pi, faux } = await setUp();
  let release;
  const held = new Promise((done) => { release = done; });
  faux.setResponses([async () => { await held; return step(report()); }]);
  await look(pi, "frob_tool", "Read it with");
  for (const pick of ["Back", undefined]) {
    const shown = await pi.toolPage("frob_tool", ...(pick ? [pick] : []));
    assert.ok(!consentOf(shown, "frob_tool"), `${pick ?? "Esc"}: no question`);
  }
  release();
  await pi.permissions.investigations.settled();
});


test("a result written before results carried their tool is never taken for the tool as it is", async () => {
  const { box, tools, faux, pi } = await setUp();
  // The tool as it is now, as the entry's own fields name it: a result of that time cannot say which tool it was made for.
  faux.setResponses([step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  await pi.fire("session_shutdown");
  const file = join(box.runtimeDir, "permissions", "state", "investigations.json");
  const saved = JSON.parse(await readFile(file, "utf8"));
  for (const item of saved.items) delete item.finding.made;
  await writeFile(file, JSON.stringify(saved));
  const again = await startPi(box, { tools, sessionId: "s2", modelRegistry: models().registry });
  const shown = await again.toolPage("frob_tool", "See what the model suggests");
  assert.ok(shown[0].options.some((option) => /^frob_tool .*· suggests: allow \(possibly out of date\)$/.test(option)), shown[0].options.join("\n"));
  assert.ok(!shown[2].options.some((option) => /^Always (allow|ask)/.test(option)), "not accepted for a tool it may not have been about");
  assert.ok(shown[2].options.includes("Read it again"));
});

test("the tool sets' page gets each result with what it found, and whether it is about the tool as it is now", async () => {
  const { box, tools, faux, pi } = await setUp();
  faux.setResponses([step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const found = async (on) => (await capability(on.context.sessionManager, "codeReader").all()).find((item) => item.tool === "frob_tool");
  const now = await found(pi);
  assert.equal(now.current, true);
  const file = join(box.runtimeDir, "permissions", "state", "investigations.json");
  const saved = JSON.parse(await readFile(file, "utf8"));
  const { changes, sendsOut } = saved.items.find((item) => item.tool === "frob_tool").finding;
  assert.deepEqual(now.finding, { changes, sendsOut });
  await pi.fire("session_shutdown");
  // The tool's code, or what it takes, changed since: the result may be out of date.
  for (const [field, session] of [["source", "s2"], ["schema", "s3"]]) {
    const changed = structuredClone(saved);
    changed.items.find((item) => item.tool === "frob_tool").finding.made[field] = "something else";
    await writeFile(file, JSON.stringify(changed));
    const again = await startPi(box, { tools, sessionId: session, modelRegistry: models().registry });
    assert.equal((await found(again)).current, false, field);
    await again.fire("session_shutdown");
  }
  // The tool is gone: its result stays, and is not about any tool there is now.
  await writeFile(file, JSON.stringify(saved));
  const without = await startPi(box, { tools: tools.filter((tool) => tool.name !== "frob_tool"), sessionId: "s4", modelRegistry: models().registry });
  assert.equal((await found(without)).current, false);
});

/** A first result, and a second look held until `finish()`; the second reports `extra`. */
async function twoLooks(extra) {
  const set = await setUp();
  set.faux.setResponses([step(report())]);
  await look(set.pi, "frob_tool", "Read it with");
  await set.pi.permissions.investigations.settled();
  let release;
  const held = new Promise((done) => { release = done; });
  set.faux.setResponses([async () => { await held; return step(report(extra)); }]);
  await look(set.pi, "frob_tool", "Read it with");
  const finish = async () => { release(); await set.pi.permissions.investigations.settled(); };
  return { ...set, finish };
}

test("what is chosen in the path editor applies to the result it was opened for, not to one that came back meanwhile", async () => {
  const { pi, finish } = await twoLooks({ summary: "The second look.", pathFields: ["target"] });
  let done = false;
  let opened = false;
  pi.ui.answer = async (title, options) => {
    if (title.startsWith("Tools from extensions")) { if (opened) return undefined; opened = true; return options.find((option) => option.startsWith("frob_tool ")); }
    if (/^frob_tool( · |\n)/.test(title)) return options.find((option) => option === "See what the model suggests");
    if (title.includes(" read the code of frob_tool on ") && !done) return "Change which inputs are file paths";
    if (title.startsWith("Which inputs of frob_tool")) {
      if (!done) { done = true; await finish(); return options.find((option) => option.endsWith("query")); }
      return undefined;
    }
    return undefined;
  };
  await pi.command("tools");
  pi.ui.answer = () => undefined;
  assert.ok(pi.ui.notices.some((notice) => notice.message === text.page.changed), JSON.stringify(pi.ui.notices));
  const shown = await pi.toolPage("frob_tool", "See what the model suggests");
  assert.match(shown[2].title, /The second look\./);
  assert.match(shown[2].title, /File path inputs: target\./, "the newer result is as it came back");
});

test("accepting or dropping a result applies to the one shown; one that came back meanwhile stays", async () => {
  for (const pick of ["Remove the suggestion", "Always allow frob_tool"]) {
    const { pi, finish } = await twoLooks({ summary: "The second look." });
    let finished = false;
    pi.ui.answer = async (title, options) => {
      if (title.startsWith("Tools from extensions")) return finished ? undefined : options.find((option) => option.startsWith("frob_tool "));
      if (/^frob_tool( · |\n)/.test(title)) return finished ? undefined : options.find((option) => option === "See what the model suggests");
      if (title.includes(" read the code of ") && !finished) { finished = true; await finish(); return options.find((option) => option.startsWith(pick)); }
      return undefined;
    };
    await pi.command("tools");
    pi.ui.answer = () => undefined;
    const shown = await pi.toolPage("frob_tool", "See what the model suggests");
    assert.match(shown[2]?.title ?? "", /The second look\./, `${pick}: the newer result is still there`);
    // The result shown changed before the answer was acted on: nothing was done, and the page said so.
    assert.ok(pi.ui.notices.some((notice) => notice.message === text.page.changed), `${pick}: said so: ${JSON.stringify(pi.ui.notices)}`);
    assert.deepEqual(stored(pi), [], `${pick}: no rule from a result that was no longer shown`);
  }
});

test("changing which inputs are paths, or dropping a result, that cannot be kept on disk says so", async () => {
  const { pi, box, faux } = await setUp();
  faux.setResponses([step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const state = join(box.runtimeDir, "permissions", "state");
  await chmod(state, 0o555);
  try {
    await pi.toolPage("frob_tool", "See what the model suggests", "Change which inputs are file paths", "query");
    assert.ok(pi.ui.notices.some((notice) => notice.type === "warning" && /not saved|could not be saved/.test(notice.message) && /your change is undone/.test(notice.message)), "the change");
    const before = pi.ui.notices.length;
    await pi.toolPage("frob_tool", "See what the model suggests", "Remove the suggestion");
    assert.ok(pi.ui.notices.slice(before).some((notice) => notice.type === "warning" && /not saved|could not be saved/.test(notice.message)), "the drop");
    // The drop comes back after a restart, so the words say the suggestion may come back, not that it is lost.
    assert.ok(pi.ui.notices.slice(before).some((notice) => /reappears after Pi restarts/.test(notice.message) && !/will be lost/.test(notice.message)), "comes back, not lost");
  } finally { await chmod(state, 0o755); }
});

// A result this window could not save was dropped without a look at the file, and the newer
// result another window had written there meanwhile went with it.
test("a result that could not be saved, dropped after another window wrote a newer one: the newer one stays", async () => {
  const { pi, box, faux } = await setUp();
  const state = join(box.runtimeDir, "permissions", "state");
  await mkdir(state, { recursive: true });
  faux.setResponses([step(report())]);
  await chmod(state, 0o555);
  try { await look(pi, "frob_tool", "Read it with"); await pi.permissions.investigations.settled(); } finally { await chmod(state, 0o755); }
  const file = join(state, "investigations.json");
  const identity = pi.permissions.catalog.identify("frob_tool");
  const at = "2026-10-28T10:00:00.000Z";
  const theirs = { tool: "frob_tool", source: identity.source, schema: identity.schema, params: identity.params, roots: [], model: "faux/second", thinking: "off", state: "done", started: at, ended: at,
    finding: { pathFields: [], recommend: "ask", summary: "The other window's look.", evidence: [], unsure: [], dependencies: [], made: { source: identity.source, schema: identity.schema, params: identity.params, model: "faux/second", at, id: "theirs" } } };
  // This window's result is on the page; another window's look at the same tool comes back while it is open.
  await pi.toolPage("frob_tool", "See what the model suggests", async (title, options) => {
    assert.match(title, /It reads the file named by target\./, "this window's result, not saved, is what the page shows");
    await writeFile(file, JSON.stringify({ version: 1, items: [theirs] }));
    return options.find((option) => option === "Remove the suggestion");
  });
  const kept = JSON.parse(await readFile(file, "utf8")).items.find((item) => item.tool === "frob_tool");
  assert.equal(kept?.finding?.made.id, "theirs", "the other window's result is still there");
});

// A change to a result that could not be saved held on the page, but Accept all compared the page
// with the file, which never held it, and said the result had changed every time.
test("after a change to a result that could not be saved, Accept all accepts what the page shows", async () => {
  const { pi, m, box } = await twoTools();
  const answer = async (context) => step(JSON.stringify(context.messages).includes("blob_tool") ? report() : report({ recommend: "ask", pathFields: [] }));
  m.faux.setResponses([answer, answer]);
  await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Let a model read the code of the selected tools (2)…", "Read them with");
  await pi.permissions.investigations.settled();
  const state = join(box.runtimeDir, "permissions", "state");
  await chmod(state, 0o555);
  try { await pi.toolPage("frob_tool", "See what the model suggests", "Change which inputs are file paths", "query"); } finally { await chmod(state, 0o755); }
  assert.ok(pi.ui.notices.some((notice) => /not saved|could not be saved/.test(notice.message)), "the change was not saved");
  const before = pi.ui.notices.length;
  await pi.page("tools", "Select several…", "[ ] blob_tool", "[ ] frob_tool", "Use the suggestions for selected (2)…", "Accept all");
  const rules = Object.fromEntries(stored(pi).map((entry) => [entry.rule.tool, entry.rule]));
  assert.equal(rules.blob_tool?.decision, "allow");
  assert.deepEqual([rules.frob_tool?.decision, rules.frob_tool?.pathFields], ["ask", ["query"]], "as the page showed it");
  assert.ok(!pi.ui.notices.slice(before).some((notice) => notice.message.startsWith(text.page.changed)), JSON.stringify(pi.ui.notices.slice(before)));
});

// Another window changes a result while its page is open; accepting it saves nothing.
test("a result another window changes while its page is open is not accepted as it was", async () => {
  const { pi, box, faux } = await setUp();
  faux.setResponses([step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const file = join(box.runtimeDir, "permissions", "state", "investigations.json");
  await pi.toolPage("frob_tool", "See what the model suggests", async (_title, options) => {
    const document = JSON.parse(await readFile(file, "utf8"));
    document.items.find((item) => item.tool === "frob_tool").finding.pathFields = ["query", "target"];
    await writeFile(file, JSON.stringify(document));
    return options.find((option) => option.startsWith("Always allow frob_tool"));
  });
  assert.deepEqual(stored(pi), [], "no rule from a result that was no longer shown");
  assert.ok(pi.ui.notices.some((notice) => notice.message.startsWith(text.page.changed)), JSON.stringify(pi.ui.notices));
});

// Each of the three changes to a result says what a failed save really leaves after a restart.
test("a result's change that cannot be kept on disk says what a restart brings back: the rule of an accepted one stays", async () => {
  const { pi, box, faux, start } = await setUp();
  faux.setResponses([step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  // Only the results cannot be saved: another window holds their lock (they share a folder with the settings).
  const release = held(join(box.runtimeDir, "permissions", "state", "investigations.json"));
  let notices;
  try {
    const before = pi.ui.notices.length;
    await pi.toolPage("frob_tool", "See what the model suggests", "Always allow frob_tool");
    notices = pi.ui.notices.slice(before).filter((notice) => notice.type === "warning");
  } finally { release(); }
  assert.equal(stored(pi).length, 1, "the rule was saved");
  assert.ok(notices.some((notice) => /rule .*is saved/i.test(notice.message) && /reappears after Pi restarts/.test(notice.message)), JSON.stringify(notices));
  assert.ok(!notices.some((notice) => /undone/.test(notice.message)), "the rule is not undone");
  // And so it is after a restart: the rule holds, the suggestion is back.
  const again = await start({ sessionId: "s2" });
  assert.equal(stored(again).length, 1, "the rule still holds");
  const shown = await again.suggested();
  assert.ok(shown.some((option) => option.startsWith("frob_tool ")), "the suggestion came back");
});


for (const [what, during, check] of [
  ["a change to which inputs are paths", ["Change which inputs are file paths", "query"], async (pi) => {
    const shown = await pi.toolPage("frob_tool", "See what the model suggests");
    assert.match(shown[2]?.title ?? "", /File path inputs: query, target\./, "the change stands");
  }],
  ["dropping the result", ["Remove the suggestion"], async (pi) => {
    const shown = await pi.suggested();
    assert.ok(!shown.some((option) => option.startsWith("frob_tool ")), "it does not come back");
    const tools = await pi.toolPage("frob_tool");
    assert.ok(tools.find((dialog) => /^frob_tool( · |\n)/.test(dialog.title)).options.includes("Let a model read its code again"), "the failed look can be run again");
  }],
]) {
  test(`${what} made while a new look runs is kept when that look fails, also after a restart`, async () => {
    const { pi, box, tools, finish } = await twoLooksFailing();
    await pi.toolPage("frob_tool", "See what the model suggests", ...during);
    await finish();
    assert.ok(pi.ui.notices.some((notice) => notice.type === "warning" && /the provider is down/.test(notice.message)), "the look failed");
    await check(pi);
    await pi.fire("session_shutdown");
    await check(await startPi(box, { tools, sessionId: "s2", modelRegistry: models().registry }));
  });
}

/** A first result, and a second look held until `finish()`, which then fails. */
async function twoLooksFailing() {
  const set = await setUp();
  set.faux.setResponses([step(report())]);
  await look(set.pi, "frob_tool", "Read it with");
  await set.pi.permissions.investigations.settled();
  let release;
  const held = new Promise((done) => { release = done; });
  set.faux.setResponses([async () => { await held; return fauxAssistantMessage("", { stopReason: "error", errorMessage: "the provider is down" }); }]);
  await look(set.pi, "frob_tool", "Read it with");
  return { ...set, finish: async () => { release(); await set.pi.permissions.investigations.settled(); } };
}

// The first look with a real model.

test("real model: what is cut short ends in an ellipsis, and the summary is kept short", async () => {
  const { pi, faux } = await setUp();
  const long = (word, times) => Array.from({ length: times }, () => word).join(" ");
  faux.setResponses([step(report({ summary: long("summary", 400), evidence: [{ file: "src/index.ts", line: 1, note: long("note", 100) }], unsure: [long("unsure", 100)] }))]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const shown = await pi.toolPage("frob_tool", "See what the model suggests");
  const lines = shown[2].title.split("\n");
  const summary = lines[1];
  assert.ok(summary.length <= 801, `summary of ${summary.length}`);
  assert.ok(summary.endsWith("…"), "the summary says it was cut");
  assert.ok(lines.some((line) => line.startsWith("  src/index.ts:1") && line.endsWith("…")), "a note cut short says so");
  assert.ok(lines.some((line) => line.startsWith("  - unsure") && line.endsWith("…")), "a doubt cut short says so");
});

test("real model: Pi's own packages are not offered to be read as a tool's dependencies", async () => {
  const { pi, dir, faux } = await setUp();
  for (const name of ["typebox", "@earendil-works/pi-ai", "@earendil-works/pi-coding-agent"]) {
    await mkdir(join(dir, "node_modules", name), { recursive: true });
    await writeFile(join(dir, "node_modules", name, "index.js"), "export {};\n");
  }
  faux.setResponses([step(report({ dependencies: ["typebox", "@earendil-works/pi-ai", "@earendil-works/pi-coding-agent", "frob-core"] }))]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const shown = await pi.toolPage("frob_tool", "See what the model suggests");
  assert.deepEqual(shown[2].options.filter((option) => option.startsWith("Also read")), ["Also read frob-core"]);
  assert.match(shown[2].title, /Related packages: frob-core$/m);
});

test("real model, review: a text cut short keeps whole characters", async () => {
  const { pi, faux } = await setUp();
  faux.setResponses([step(report({ summary: `${"中".repeat(798)}😀 tail`, unsure: [`${"x".repeat(298)}😀 tail`] }))]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const shown = await pi.toolPage("frob_tool", "See what the model suggests");
  const title = shown[2].title;
  assert.ok(title.isWellFormed(), "no half of a character is left at a cut");
  assert.ok(title.split("\n")[1].endsWith("…"));
});

test("once a tool has been allowed one call at a time three times, its question offers to look at its code, and the look asks its one question next", async () => {
  const LOOK = "Allow once, and let a model read its code to suggest a rule";
  const asked = [];
  const { pi, faux, used } = await setUp({ answer: (title, options) => {
    if (title.startsWith("Let a model read the code of")) return options[0];
    asked.push(options);
    return options.includes(LOOK) ? LOOK : options.find((option) => option === "Allow once");
  } });
  faux.setResponses([step(report())]);
  for (let i = 0; i < 3; i++) { assert.equal(await pi.call("frob_tool", { target: "README.md" }), undefined); await pi.permissions.counted(); }
  assert.ok(asked.every((options) => !options.includes(LOOK)), "not before it is a habit");
  // Another call waits with its own question: the look's comes before it.
  const before = pi.ui.selects.length;
  assert.deepEqual(await Promise.all([pi.call("frob_tool", { target: "README.md" }, "look"), pi.call("bash", { command: "sudo ls" }, "behind")]), [undefined, undefined], "the calls run");
  assert.ok(asked.at(-2).includes(LOOK));
  await asksModel(used, 0);
  assert.ok(consentOf(pi.ui.selects, "frob_tool"));
  assert.deepEqual(pi.ui.selects.slice(before).map(({ title }) => title.split("\n")[0].replace(/^(Let a model read the code of).*/, "$1")), ["Pi wants to use the tool frob_tool", "Let a model read the code of", "Pi wants to run a dangerous command"]);
  // Not offered for a tool already looked at, nor for Pi's own tools; a cancelled look is offered again.
  await pi.permissions.investigations.settled();
  await pi.call("frob_tool", { target: "README.md" });
  assert.ok(!asked.at(-1).includes(LOOK), "a look is there already");
  await pi.call("mcp__mail__send", { body: "x" });
  assert.ok(!asked.at(-1).includes(LOOK));
});

// After a look that failed, the question never offered one again, though nothing had been read.
test("only a result counts as looked at: after a look that failed or that the user stopped, the question offers one again; not while one reads", async () => {
  const LOOK = "Allow once, and let a model read its code to suggest a rule";
  const asked = [];
  let pick = LOOK;
  const { pi, faux, used } = await setUp({ answer: (title, options) => {
    if (title.startsWith("Let a model read the code of")) return options[0];
    asked.push(options);
    return options.includes(pick) ? pick : options.find((option) => option === "Allow once");
  } });
  faux.setResponses([]);
  for (let i = 0; i < 4; i++) { await pi.call("frob_tool", { target: "README.md" }); await pi.permissions.counted(); }
  assert.ok(asked.at(-1).includes(LOOK), "offered, and taken");
  await asksModel(used, 0);
  await pi.permissions.investigations.settled();
  pick = "Allow once";
  await pi.call("frob_tool", { target: "README.md" });
  assert.ok(asked.at(-1).includes(LOOK), "offered again after it failed");
  // While it reads, not offered; stopped by the user, offered again.
  // The model answers only after the stop: a timer here lost the race on a busy machine, and a look with a result is rightly not offered.
  let answer;
  const answering = new Promise((done) => { answer = done; });
  faux.setResponses([async () => { await answering; return step(report()); }]);
  pick = LOOK;
  const before = used.length;
  await pi.call("frob_tool", { target: "README.md" });
  await asksModel(used, before);
  await pi.permissions.counted();
  pick = "Allow once";
  await pi.call("frob_tool", { target: "README.md" });
  assert.ok(!asked.at(-1).includes(LOOK), "not while it reads");
  await pi.toolPage("frob_tool", "Stop reading its code");
  answer();
  await pi.permissions.investigations.settled();
  await pi.call("frob_tool", { target: "README.md" });
  assert.ok(asked.at(-1).includes(LOOK), "offered again after the user stopped it");
});

test("of two calls of one tool, only the one whose answer asks for a look starts one; a no to its question reads nothing", async () => {
  const LOOK = "Allow once, and let a model read its code to suggest a rule";
  let looks = 0;
  const { pi, used } = await setUp({ answer: (title, options) => (title.startsWith("Let a model read the code of") ? undefined : options.includes(LOOK) && !looks++ ? LOOK : options.find((option) => option === "Allow once")) });
  for (let i = 0; i < 3; i++) { await pi.call("frob_tool", { target: "README.md" }); await pi.permissions.counted(); }
  const before = pi.ui.selects.length;
  const [first, second] = await Promise.all([pi.call("frob_tool", { target: "a.txt" }), pi.call("frob_tool", { target: "b.txt" })]);
  assert.deepEqual([first, second], [undefined, undefined]);
  await settled();
  assert.deepEqual(pi.ui.selects.slice(before).map(({ title }) => title.split("\n")[0].replace(/^(Let a model read the code of).*/, "$1")), ["Pi wants to use the tool frob_tool", "Let a model read the code of", "Pi wants to use the tool frob_tool"]);
  assert.equal(used.length, 0);
});

// The live view of a look was lost in the refactor. Started from the tools page it opens at once
// and streams what the model says and reads, drawn with Pi's own components; Esc leaves it, the look goes on. Afterwards
// it can be opened again from the tool's choices; without a terminal there is no such view and no such choice.
test("a look started from the tools page opens its live view; it shows what the model says and reads", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const { pi, faux } = await setUp({ mode: "tui" });
  faux.setResponses([step([fauxText("I will read the source first."), fauxToolCall("read", { path: "src/index.ts" })]), step(report())]);
  const views = [];
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 60 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    (async () => {
      await pi.permissions.investigations.settled();
      views.push(component.render(100).map(strip).join("\n"));
      component.handleInput("\x1b");
    })();
  });
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  assert.equal(views.length, 1, "the live view opened once");
  assert.match(views[0], /I will read the source first\./, views[0]);
  assert.match(views[0], /src\/index\.ts/, "what it read");
  assert.match(views[0], /Finished reading the code of frob_tool/, "and that it is done");
});

// The question before a look named the folder in full and said
// "anything in node_modules" of a package that is itself in node_modules.
test("a look's one question names the folder from ~ and says which node_modules and .git are left out", async () => {
  const box = await machine();
  await trusting(box);
  const dir = await extensionPackage({ ...box, root: box.home }, "zap");
  const m = models();
  const pi = await startPi(box, { tools: [...BUILTINS, toolOf(dir, "zap")], model: m.faux.models[0], thinkingLevel: "high", modelRegistry: m.registry });
  const shown = await look(pi, "zap_tool", "Cancel");
  const question = consentOf(shown, "zap_tool");
  assert.ok(question, JSON.stringify(shown.map((dialog) => dialog.options)));
  assert.match(question.title, /~\/ext\/zap/, question.title);
  assert.ok(!question.title.includes(box.home), "not the whole home folder");
  assert.match(question.title, /node_modules and \.git folders inside it/, question.title);
});

// A tool's choices did not say which one it had.
test("a tool's choices say which one it has now", async () => {
  const { pi } = await setUp();
  let shown = await pi.toolPage("frob_tool");
  assert.match(shown[1].title, /Now: not set/, shown[1].title);
  await pi.toolPage("frob_tool", "Allow");
  shown = await pi.toolPage("frob_tool");
  assert.match(shown[1].title, /Now: allow/, shown[1].title);
});

// A row said "could not read its code" weeks after the look failed; when and why were only in the file.
test("a tool's page and its row's help say when its last look failed and why, until a look gives a result", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { pi, faux } = await setUp({ mode: "tui" });
  faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 rate limit exceeded" })]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  let shown = await pi.toolPage("frob_tool");
  assert.match(shown[1].title, /\nNow: not set\nCould not read the code of frob_tool on \d{4}-\d\d-\d\d \d\d:\d\d \(429 rate limit exceeded\)\.$/, shown[1].title);
  // The row says only that it failed; the same sentence is said under the list while the cursor is on the row.
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const drawn = async () => {
    const screens = [];
    pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve);
      const screen = () => component.render(120).map(strip).join("\n");
      for (let step = 0; step < 20 && !/→ .*frob_tool/.test(screen()); step++) component.handleInput("\x1b[B");
      screens.push(screen());
      component.handleInput("\x1b");
    }), { lists: true });
    await pi.command("tools");
    pi.ui.custom = undefined;
    return screens;
  };
  let [on] = await drawn();
  assert.match(on, /→ frob_tool +not set · could not read its code +›\n/, on);
  assert.match(on, /\n Could not read the code of frob_tool on \d{4}-\d\d-\d\d \d\d:\d\d \(429 rate limit exceeded\)\. *\n/, on);
  faux.setResponses([step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  shown = await pi.toolPage("frob_tool");
  assert.ok(!shown[1].title.includes("Could not read"), shown[1].title);
  [on] = await drawn();
  assert.doesNotMatch(on, /Could not read/, on);
});

// A tool set by hand still said "could not read its code", on its row and under the list, until a look gave a result.
test("a rule saved by hand for a tool ends what its looks left; a look that fails after it is said again", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { pi, faux } = await setUp({ mode: "tui" });
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const drawn = async () => {
    let screen = "";
    pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve);
      const now = () => component.render(120).map(strip).join("\n");
      for (let step = 0; step < 20 && !/→ .*frob_tool/.test(now()); step++) component.handleInput("\x1b[B");
      screen = now();
      component.handleInput("\x1b");
    }), { lists: true });
    await pi.command("tools");
    pi.ui.custom = undefined;
    return screen;
  };
  const fails = async () => {
    faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 rate limit exceeded" })]);
    await look(pi, "frob_tool", "Read it with");
    await pi.permissions.investigations.settled();
  };
  await fails();
  assert.match(await drawn(), /→ frob_tool +not set · could not read its code +›\n/);
  // For this session only it is not decided: the look still says what it left.
  await pi.permissions.rules.apply({ kind: "add", scope: "session", rule: { type: "tool", tool: "frob_tool", decision: "allow" } });
  assert.match(await drawn(), /→ frob_tool +.* · could not read its code +›\n/);
  await pi.permissions.rules.apply({ kind: "remove", scope: "session", rule: { type: "tool", tool: "frob_tool", decision: "allow" } });
  await pi.toolPage("frob_tool", "Allow");
  await pi.permissions.investigations.settled();
  let on = await drawn();
  assert.match(on, /→ frob_tool +allow +›\n/, on);
  assert.doesNotMatch(on, /Could not read/, on);
  assert.ok(!(await pi.toolPage("frob_tool"))[1].title.includes("Could not read"));
  await fails();
  on = await drawn();
  assert.match(on, /→ frob_tool +allow · could not read its code +›\n/, on);
  assert.match(on, /\n Could not read the code of frob_tool on /, on);
  // A result not acted on yet waits no more either.
  faux.setResponses([step(report())]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  assert.match(await drawn(), /→ frob_tool +allow · suggests: /);
  await pi.toolPage("frob_tool", "Ask");
  await pi.permissions.investigations.settled();
  on = await drawn();
  assert.match(on, /→ frob_tool +ask +›\n/, on);
});

test("answering a tool's question with Always allow ends what its looks left", async () => {
  const { pi, faux } = await setUp();
  faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 rate limit exceeded" })]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const failed = async () => (await pi.toolPage("frob_tool"))[1].title.includes("Could not read");
  assert.ok(await failed());
  pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Always allow"));
  await pi.call("frob_tool", { query: "x" });
  pi.ui.answer = () => undefined;
  // Saved while the call goes on, and the looks told after.
  await waitUntil(async () => !(await failed()), "the failure no longer said");
});

// An accepted result leaves the file's list of what waits, so a later look that failed was said nowhere.
test("a tool whose earlier result was accepted says on its page when a later look failed and why", async () => {
  const { pi, faux } = await setUp();
  faux.setResponses([step(report({ changes: "no", sendsOut: "no" }))]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  await pi.toolPage("frob_tool", "See what the model suggests", "Always allow frob_tool");
  faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 rate limit exceeded" })]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const shown = await pi.toolPage("frob_tool");
  assert.match(shown[1].title, /\nNow: allow\nCould not read the code of frob_tool on \d{4}-\d\d-\d\d \d\d:\d\d \(429 rate limit exceeded\)\.$/, shown[1].title);
});

// A title of two lines left its second line above the view's border; and Pi's tool rows say
// "ctrl+o to expand", which did nothing here.
test("the live view keeps a title of several lines whole on a short screen, and ctrl+o opens the tools' output as in Pi", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const { pi, faux } = await setUp({ mode: "tui" });
  faux.setResponses([
    step([fauxText(Array.from({ length: 30 }, (_, index) => `A thought, number ${index + 1}.`).join("\n")), fauxToolCall("ls", { path: "." })]),
    step(report()),
  ]);
  const screens = [];
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 18 } }, { fg: (_color, text) => text, bold: (text) => text }, { matches: (data, name) => name === "app.tools.expand" && data === "\x0f" }, resolve);
    (async () => {
      await pi.permissions.investigations.settled();
      screens.push(component.render(40).map(strip));
      for (let step = 0; step < 40; step++) component.handleInput("\x1b[A");
      const collapsed = component.render(100).map(strip).join("\n");
      component.handleInput("\x0f");
      const expanded = component.render(100).map(strip).join("\n");
      screens.push(collapsed, expanded);
      component.handleInput("\x1b");
    })();
  });
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const [narrow, collapsed, expanded] = screens;
  assert.match(narrow[0], /^─+$/, `the border is the first line:\n${narrow.join("\n")}`);
  assert.ok(narrow.length <= 18 - 4, "it fits the room");
  assert.match(narrow.join("\n"), /Finished reading/, "the title is there");
  assert.notEqual(collapsed, expanded, "ctrl+o changes what the tools show");
});

// Left while it reads, a look is watched again from wherever the user is, with one key named under Pi's
// editor while it runs: ctrl+shift+w (option+w does not reach Pi in Ghostty on a Mac), which Pi is not given as a shortcut and which is Pi's again once the look ended. Not
// from the tools pages any more, and not after it ended.
const ALT_W = "\x1b[119;6u"; // ctrl+shift+w, as a terminal with Pi's keyboard protocol sends it
const HINT = "permissions-watch";
const plain = { fg: (_color, text) => text, bold: (text) => text };

test("while a look reads in the background, ctrl+shift+w under the editor opens its live view; once it ended, the line goes and ctrl+shift+w does nothing", async (t) => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const { pi, faux } = await setUp({ mode: "tui", answer: (title, options) => (title.startsWith("Let a model read the code of") ? options[0] : undefined) });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  faux.setResponses([step([fauxText("Reading the entry point."), fauxToolCall("read", { path: "src/index.ts" })]), async () => { await held; return step(report()); }]);
  const views = [];
  let over;
  // The timers are the test's: the one view closes a few frames after what it showed is gone (screen.ts), when `closes` says so.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const closes = async () => { await settled(); t.mock.timers.tick(80); await settled(); };
  pi.ui.custom = (factory, options) => new Promise((resolve) => {
    over = options;
    const component = factory({ requestRender() {}, terminal: { rows: 12 } }, plain, {}, resolve);
    views.push(component.render(80).map(strip));
    component.handleInput("\x1b");
  });
  // Started from the tools page, its view opens at once; Esc leaves it reading.
  await look(pi, "frob_tool", "Read it with");
  await closes();
  assert.equal(views.length, 1, "it opened once");
  assert.match(strip(pi.ui.widget(HINT) ?? ""), /ctrl\+shift\+w.*frob_tool/, `named under the editor: ${pi.ui.widget(HINT)}`);
  assert.equal(pi.ui.widgets.get(HINT).options?.placement, "belowEditor");
  // Elsewhere than in Pi's editor, as on a page, the key opens the view over it; in the view itself
  // the line is not drawn and the key is not taken.
  const editor = pi.ui.focused;
  pi.ui.focused = { render: () => [] };
  const before = views.length;
  assert.equal(pi.ui.press(ALT_W), true, "taken on a page too");
  await waitUntil(() => views.length === before + 1, "the view opened");
  assert.equal(over?.overlay, true, "over the page");
  pi.ui.focused = { permissionsLookView: true, render: () => [] };
  assert.equal(pi.ui.widget(HINT), "", "not drawn while a view has the focus");
  assert.equal(pi.ui.press(ALT_W), false, "not taken in the view");
  pi.ui.focused = editor;
  // What the key opens the user asked for: the notifier is told it is this extension's own, from when it is drawn until
  // it closes, not a question from Pi.
  const claims = () => pi.events.filter((one) => one.channel === "permissions:dialog").map((one) => one.payload.open);
  const claimed = claims().length;
  assert.equal(pi.ui.press("\x1b[C"), false, "→ is the editor's");
  assert.equal(pi.ui.press("\x17"), false, "ctrl+w is the editor's");
  assert.equal(pi.ui.press(ALT_W), true, "taken in the editor");
  await settled();
  assert.equal(views.length, 3, "ctrl+shift+w opened the live view");
  await closes();
  assert.deepEqual(claims().slice(claimed), [true, false], "its own dialog while it was open");
  assert.ok(views[2].length <= 12 - 4, `within the room:\n${views[2].join("\n")}`);
  assert.ok(views[2].some((line) => /Reading the entry point|src\/index\.ts/.test(line)), views[2].join("\n"));
  assert.ok(!pi.ui.notices.some((notice) => /Tools, then/.test(notice.message)), "no way through the tools pages is told");
  release();
  await pi.permissions.investigations.settled();
  await settled();
  // Ended with a result: the line offers to decide about it; once the window was shown it goes.
  assert.match(strip(pi.ui.widget(HINT) ?? ""), /ctrl\+shift\+w review model suggestion for frob_tool/);
  pi.ui.answer = (title) => (title.startsWith("Finished reading the code of frob_tool") ? "Later" : undefined);
  assert.equal(pi.ui.press(ALT_W), true);
  await settled();
  assert.ok(pi.ui.selects.some((dialog) => dialog.title.startsWith("Finished reading the code of frob_tool")));
  assert.equal(pi.ui.widget(HINT), undefined, "the line is gone");
  assert.equal(pi.ui.press(ALT_W), false, "ctrl+shift+w is Pi's again");
  // What still listens is the watch for typing, which takes no key.
  assert.equal(pi.ui.listeners.size, 1, "nothing else listens");
  const choices = await pi.toolPage("frob_tool");
  assert.ok(!choices[1].options.some((option) => /how it read|Watch it read/.test(option)), choices[1].options.join("\n"));
});

test("a look asked for in a question during a task does not open its view; ctrl+shift+w under the editor does", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { pi, faux } = await setUp({ mode: "tui", answer: (title, options) => (title.startsWith("Let a model read the code of") ? options[0] : undefined) });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  faux.setResponses([async () => { await held; return step(report()); }]);
  let questions = 0;
  let views = 0;
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve);
    if (factory.list) { component.handleInput("\x1b"); return; }
    if (/Reading the code of frob_tool/.test(component.render(100).join("\n"))) { views++; component.handleInput("\x1b"); return; }
    questions++;
    resolve(questions > 3 ? "look" : "once");
  });
  for (let i = 0; i < 3; i++) { await pi.call("frob_tool", { target: "README.md" }); await pi.permissions.counted(); }
  assert.equal(await pi.call("frob_tool", { target: "README.md" }), undefined, "the call runs");
  await settled();
  assert.equal(views, 0, "no view over the task");
  await waitUntil(async () => !(!/ctrl\+shift\+w/.test(pi.ui.widget(HINT) ?? "")), "what the test waits for");
  assert.match(pi.ui.widget(HINT) ?? "", /ctrl\+shift\+w/, "the key is named under the editor");
  assert.equal(pi.ui.press(ALT_W), true);
  await waitUntil(async () => !(views === 0), "what the test waits for");
  assert.equal(views, 1, "ctrl+shift+w opened it");
  release();
  await pi.permissions.investigations.settled();
  await waitUntil(async () => !(!/review model suggestion/.test(pi.ui.widget(HINT) ?? "")), "what the test waits for");
  assert.match(pi.ui.widget(HINT) ?? "", /review model suggestion for frob_tool/, "ended: the line offers to decide, still not in the way");
  assert.equal(views, 1);
});

// Several looks are one view; Tab goes from one to the next. Nothing is asked first.
test("with two looks reading, ctrl+shift+w opens one view of both, Tab going from one to the other", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const box = await machine();
  await trusting(box);
  const [one, two] = [await extensionPackage(box), await extensionPackage(box, "zap")];
  const m = models();
  const pi = await startPi(box, { mode: "tui", tools: [...BUILTINS, toolOf(one), toolOf(two, "zap")], model: m.faux.models[0], thinkingLevel: "high", modelRegistry: m.registry, answer: (title, options) => (title.startsWith("Let a model read the code of") ? options[0] : undefined) });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  m.faux.setResponses([async () => { await held; return step(report()); }, async () => { await held; return step(report()); }]);
  await look(pi, "frob_tool", "Read it with");
  await look(pi, "zap_tool", "Read it with");
  await settled();
  assert.match(pi.ui.widget(HINT) ?? "", /frob_tool/);
  assert.match(pi.ui.widget(HINT) ?? "", /zap_tool/);
  const screens = [];
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve);
    for (const key of ["", "\t", "\t"]) { if (key) component.handleInput(key); screens.push(component.render(100).map(strip).join("\n")); }
    component.handleInput("\x1b");
  });
  const before = pi.ui.selects.length;
  assert.equal(pi.ui.press(ALT_W), true);
  await settled();
  assert.equal(pi.ui.selects.length, before, "nothing is asked first");
  assert.match(screens[0], /Reading the code of frob_tool .*1 of 2/, screens[0]);
  assert.match(screens[0], /tab next tool/);
  assert.match(screens[1], /Reading the code of zap_tool .*2 of 2/, screens[1]);
  assert.match(screens[2], /Reading the code of frob_tool .*1 of 2/, "and round again");
  release();
  await pi.permissions.investigations.settled();
});

test("without a terminal, nothing is named under the editor and ctrl+shift+w is not taken", async () => {
  const { pi, faux } = await setUp({ answer: (title, options) => (title.startsWith("Let a model read the code of") ? options[0] : undefined) });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  faux.setResponses([async () => { await held; return step(report()); }]);
  await look(pi, "frob_tool", "Read it with");
  await settled();
  assert.equal(pi.ui.widgets.size, 0);
  assert.equal(pi.ui.press(ALT_W), false);
  release();
  await pi.permissions.investigations.settled();
});

test("a look that ends while its tool's choices are open shows as ended back in the list", async () => {
  const { pi, faux } = await setUp();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  faux.setResponses([async () => { await held; return step(report()); }]);
  await look(pi, "frob_tool", "Read it with");
  let shownAfter;
  let opened = false;
  pi.ui.answer = (title, options) => {
    if (title.startsWith("Tools")) { if (!opened) { opened = true; return options.find((option) => option.includes("frob_tool")); } shownAfter = options; return undefined; }
    if (/^frob_tool( · |\n)/.test(title)) { release(); return pi.permissions.investigations.settled().then(() => undefined); }
    return undefined;
  };
  await pi.command("tools");
  assert.ok(shownAfter, "the list was shown again");
  assert.ok(!shownAfter.some((option) => /reading its code/.test(option)), shownAfter.join("\n"));
});

// PageUp went further back than the view shows on a narrow screen with a long title, so
// paging skipped lines; a look that ended while the tools list was being opened left "reading" and → in it; and the
// view of a look that had ended kept listening when Pi put something else in front of it.
test("paging up the live view on a narrow screen shows every line of what was said", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const { pi, faux } = await setUp({ mode: "tui" });
  faux.setResponses([step([fauxText(Array.from({ length: 50 }, (_, index) => `Line${index + 1}`).join("\n\n")), fauxToolCall("ls", { path: "." })]), step(report())]);
  const seen = new Set();
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 24 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    (async () => {
      await pi.permissions.investigations.settled();
      for (let page = 0; page < 40; page++) {
        for (const line of component.render(30).map(strip)) for (const found of line.matchAll(/Line(\d+)\b/g)) seen.add(Number(found[1]));
        component.handleInput("\x1b[5~");
      }
      component.handleInput("\x1b");
    })();
  });
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  const missing = Array.from({ length: 50 }, (_, index) => index + 1).filter((line) => !seen.has(line));
  assert.deepEqual(missing, [], "no line skipped");
});

test("a look that ends while the tools list opens shows as ended in it, with no →", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const { pi, faux } = await setUp({ mode: "tui", answer: (title, options) => (title.startsWith("Let a model read the code of") ? options[0] : undefined) });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  faux.setResponses([async () => { await held; return step(report()); }]);
  await pi.toolPage("frob_tool", "Let a model read its code", "Read it with");
  await settled();
  let screen;
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    (async () => {
      // The look ends after the page read what runs, and before the list began to listen.
      release();
      await pi.permissions.investigations.settled();
      const component = factory({ requestRender() {}, terminal: { rows: 40 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
      await settled();
      const rows = component.render(100).map(strip).filter((line) => /\[[ x]\]/.test(line));
      const at = rows.findIndex((line) => line.includes("frob_tool"));
      for (let step = 0; step < at; step++) component.handleInput("\x1b[B");
      screen = component.render(100).map(strip).join("\n");
      component.handleInput("\x1b");
    })();
  }), { lists: true });
  await pi.command("tools");
  assert.doesNotMatch(screen, /reading its code/, screen);
  assert.doesNotMatch(screen, /→ +watch/, screen);
});

test("the view of a look that has ended does not listen for more", async () => {
  const { showLook } = await import("../../extensions/permissions/pages/look-view.ts");
  let listening = 0;
  const transcript = { tool: "frob_tool", model: "faux/first", cwd: "/", definitions: {}, events: [], state: "done", fromToolSets: false, ended: "Finished.", subscribe: () => { listening++; return () => { listening--; }; } };
  // Pi put something else in front of the view, so it is never left.
  const ui = { custom: (factory) => { factory({ requestRender() {}, terminal: { rows: 24 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, () => {}); return new Promise(() => {}); } };
  for (let time = 0; time < 3; time++) void showLook(ui, roundOf(transcript));
  assert.equal(listening, 0);
});

// A look loads the live view's module for its view and for the line under the editor at
// once; Pi's loader gave the second a module still loading ("Cannot access 'LINE' before initialization") and the line
// never showed. The module is loaded in one place, and both wait for that.
test("the live view's module is loaded in one place only", async () => {
  const { readdir } = await import("node:fs/promises");
  const root = join(import.meta.dirname, "../../extensions/permissions");
  const files = (await readdir(root, { recursive: true })).filter((file) => file.endsWith(".ts"));
  const loading = [];
  for (const file of files) {
    const source = await readFile(join(root, file), "utf8");
    if (/import\(\s*["'][^"']*look-view\.ts["']\s*\)(?!\s*>)/.test(source.replace(/typeof import\([^)]*\)/g, ""))) loading.push(file);
  }
  assert.deepEqual(loading, ["runtime.ts"]);
});

// A live view in the editor's place, which a later page replaced, was closed when its tool was
// decided; Pi then put back the editor text from before the view opened, over the draft the user had typed since. As
// Pi shows an extension's view (showExtensionCustom): one in the editor's place puts back the text it found when it
// closes; one drawn over the screen is only taken away. The live view is always drawn over the screen.
// In the extension's one view (screen.ts): a view in the editor's place that another took over is not
// closed by the extension, so Pi does not put back the text it found there.
test("review A: closing the live view of a decided tool leaves the draft typed since in the editor", async () => {
  const { showLook, closeLooks } = await import("../../extensions/permissions/pages/look-view.ts");
  const { hold } = await import("../../extensions/shared/screen.ts");
  const editor = { text: "old draft", component: { getText: () => editor.text } };
  const screen = { focusedComponent: editor.component, requestRender() {}, terminal: { rows: 24 } };
  const ui = { custom: (factory, options) => {
    const saved = editor.text;
    return new Promise((resolve) => {
      let closed = false;
      screen.focusedComponent = factory(screen, { fg: (_color, text) => text, bold: (text) => text }, {}, (result) => {
        if (closed) return;
        closed = true;
        if (!options?.overlay) editor.text = saved;
        resolve(result);
      });
    });
  } };
  const transcript = { tool: "frob_tool", model: "faux/first", cwd: "/", definitions: {}, events: [], state: "done", fromToolSets: false, ended: "Finished.", subscribe: () => () => {} };
  for (const over of [false, true]) {
    editor.text = "old draft";
    const shown = hold({ mode: "tui", ui }, { over });
    const left = showLook(shown.context.ui, roundOf(transcript), over).finally(shown.end);
    // The user goes on with another page, then back in the editor types something new.
    screen.focusedComponent = { render: () => [] };
    screen.focusedComponent = editor.component;
    editor.text = "new unsent draft";
    closeLooks(["frob_tool"]);
    await left;
    await tick();
    assert.equal(editor.text, "new unsent draft", over ? "drawn over a page" : "opened from the line under the editor");
  }
});

// Watched, a result that could not be saved said only that the reading had finished.
test("watched, a look whose result cannot be saved says so in the view", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const { pi, faux, box } = await setUp({ mode: "tui" });
  const state = join(box.runtimeDir, "permissions", "state");
  await mkdir(state, { recursive: true });
  faux.setResponses([step(report())]);
  const views = [];
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, { fg: (_color, value) => value, bold: (value) => value }, {}, resolve);
    (async () => { await pi.permissions.investigations.settled(); views.push(component.render(100).map(strip).join("\n")); component.handleInput("\x1b"); })();
  });
  await chmod(state, 0o555);
  try { await pi.toolPage("frob_tool", "Let a model read its code", "Read it with"); await pi.permissions.investigations.settled(); } finally { await chmod(state, 0o755); }
  assert.ok(views.some((view) => view.includes(text.investigation.notKept("frob_tool").slice(0, 60))), views.join("\n---\n"));
});

// What a look found is one result, wherever it was asked for and whatever became of it in /permissions.
const toolsetPage = async (pi, ...picks) => {
  const from = pi.ui.selects.length;
  const previous = pi.ui.answer;
  pi.ui.answer = (_title, options) => { const text = picks.shift(); return text === undefined ? undefined : options.find((option) => option.includes(text)); };
  try { await pi.commands.get("toolset").handler("", pi.context); } finally { pi.ui.answer = previous; }
  return pi.ui.selects.slice(from);
};

test("a result accepted in /permissions stays for the tool sets' page, says what the tool does, and costs no second look", async () => {
  const { pi, faux, used } = await setUp();
  faux.setResponses([step(report({ changes: "no", sendsOut: "yes" }))]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  await pi.toolPage("frob_tool", "See what the model suggests", "Always allow frob_tool");
  assert.equal(stored(pi)[0]?.rule.decision, "allow");
  const asked = used.length;
  let shown = await pi.page("tools");
  assert.ok(!shown[0].options.some((option) => option.includes("suggests")), "no longer waits in /permissions");
  shown = await toolsetPage(pi, "Change a tool set", "read-only");
  const rows = shown.flatMap((dialog) => dialog.options).filter((option) => option.includes("frob_tool"));
  assert.ok(rows.some((row) => row.includes("only reads, sends data to the network")), rows.join("\n"));
  assert.equal(used.length, asked, "nothing sent");
});

test("a look asked for on the tool sets' page shows on the row there and in /permissions, and opens no window for deciding", async () => {
  const { pi, faux, used } = await setUp();
  faux.setResponses([step(report({ changes: "yes", sendsOut: "no" }))]);
  await toolsetPage(pi, "Change a tool set", "read-only", "Read the code of a tool", "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  assert.equal(used.length, 1);
  assert.ok(!pi.ui.widgets.size || !pi.ui.widget("permissions-watch")?.includes("decide"));
  const shown = await pi.page("tools");
  assert.ok(shown[0].options.some((option) => /^frob_tool .*suggests: allow$/.test(option)), shown[0].options.join("\n"));
  const rows = (await toolsetPage(pi, "Change a tool set", "read-only")).flatMap((dialog) => dialog.options).filter((option) => option.includes("frob_tool"));
  assert.ok(rows.some((row) => row.includes("makes changes")), rows.join("\n"));
  assert.equal(stored(pi).length, 0, "a look decides nothing");
});

test("an accepted result survives a later look that fails, stays accepted, and a new result waits again", async () => {
  const { pi, faux } = await setUp();
  faux.setResponses([step(report({ changes: "no", sendsOut: "no" }))]);
  await look(pi, "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  await pi.toolPage("frob_tool", "See what the model suggests", "Always allow frob_tool");
  // Read again, from the tool sets' page: the model fails.
  faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "no" })]);
  await toolsetPage(pi, "Change a tool set", "read-only", "Read the code of a tool", "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  let rows = (await toolsetPage(pi, "Change a tool set", "read-only")).flatMap((dialog) => dialog.options).filter((option) => option.includes("frob_tool"));
  assert.ok(rows.some((row) => row.includes("only reads")), rows.join("\n"));
  let shown = await pi.page("tools");
  assert.ok(!shown.flatMap((dialog) => dialog.options).some((option) => option.includes("suggests")), "still accepted");
  // Read again, and it comes back with something new: that one waits.
  faux.setResponses([step(report({ changes: "yes", sendsOut: "no" }))]);
  await toolsetPage(pi, "Change a tool set", "read-only", "Read the code of a tool", "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  shown = await pi.page("tools");
  assert.ok(shown.flatMap((dialog) => dialog.options).some((option) => option.includes("suggests")));
  rows = (await toolsetPage(pi, "Change a tool set", "read-only")).flatMap((dialog) => dialog.options).filter((option) => option.includes("frob_tool"));
  assert.ok(rows.some((row) => row.includes("makes changes")), rows.join("\n"));
});

test("a look cancelled or failed on the tool sets' page does not take the window for deciding from a later one", async () => {
  for (const prior of ["cancel", "failed"]) {
    const { pi, faux } = await setUp();
    if (prior === "cancel") await toolsetPage(pi, "Change a tool set", "read-only", "Read the code of a tool", "frob_tool");
    else {
      faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "no" })]);
      await toolsetPage(pi, "Change a tool set", "read-only", "Read the code of a tool", "frob_tool", "Read it with");
      await pi.permissions.investigations.settled();
    }
    let release;
    const waiting = new Promise((done) => { release = done; });
    faux.setResponses([async () => { await waiting; return step(report()); }]);
    await look(pi, "frob_tool", "Read it with");
    release();
    await pi.permissions.investigations.settled();
    assert.ok(pi.permissions.investigations.deciding().includes("frob_tool"), `${prior}: it waits to be decided about`);
  }
});

test("by construction: where a look was asked for is part of that look, so a later one from /permissions waits, and one from the page does not", async () => {
  const { pi, faux } = await setUp();
  faux.setResponses([step(report())]);
  await toolsetPage(pi, "Change a tool set", "read-only", "Read the code of a tool", "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  assert.deepEqual(pi.permissions.investigations.deciding(), [], "from the page: no window");
  let release;
  const waiting = new Promise((done) => { release = done; });
  faux.setResponses([async () => { await waiting; return step(report({ summary: "Later." })); }]);
  await pi.toolPage("frob_tool", "Let a model read its code again", "Read it with");
  release();
  await pi.permissions.investigations.settled();
  assert.deepEqual(pi.permissions.investigations.deciding(), ["frob_tool"], "from /permissions: it waits");
});

test("second round: a look from the page tried again from its view stays from the page", async () => {
  const { watchReading } = await import("../../extensions/permissions/pages/investigation.ts");
  for (const fromToolSets of [true, undefined]) {
    const { dir, registry, faux } = await setUp();
    const jobs = [];
    const views = ["frob_tool", undefined];
    const investigations = { running: () => ["frob_tool"], looks: () => [{ tool: "frob_tool" }], job: () => ({ roots: [dir], ...(fromToolSets ? { fromToolSets } : {}) }), start: (job) => jobs.push(job) };
    const context = { mode: "tui", model: faux.models[0], thinkingLevel: "off", modelRegistry: registry, ui: { notify() {}, select: async (_title, options) => options.find((option) => option.startsWith("Read it with")) } };
    await watchReading(context, {
      investigations: async () => investigations, identify: () => ({ source: "s", schema: "s", params: [] }), tool: () => toolOf(dir), toolNames: () => ["frob_tool"], thinking: () => "off",
      view: async () => ({ showLook: async () => views.shift() }),
    });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].fromToolSets === true, fromToolSets === true);
  }
});

test("second round: a look from the page over a result that waited: that result no longer waits, and no window opens", async () => {
  const { pi, faux } = await setUp();
  let release;
  const waiting = new Promise((done) => { release = done; });
  faux.setResponses([async () => { await waiting; return step(report()); }]);
  await look(pi, "frob_tool", "Read it with");
  release();
  await pi.permissions.investigations.settled();
  assert.deepEqual(pi.permissions.investigations.deciding(), ["frob_tool"]);
  faux.setResponses([step(report({ summary: "Later." }))]);
  await toolsetPage(pi, "Change a tool set", "read-only", "Read the code of a tool", "frob_tool", "Read it with");
  await pi.permissions.investigations.settled();
  assert.deepEqual(pi.permissions.investigations.deciding(), []);
  const shown = await pi.page("tools");
  assert.ok(shown[0].options.some((option) => option.includes("suggests")), "it can still be decided about on its row");
});

// A view of 10 finished and said nothing while 4 from an earlier batch still read, and the window that
// came then said 22, with 3 failed looks in neither. The review and the design review that followed: what waits for a
// decision has one owner, keyed by the result and not the tool; pages only ask it.
async function liveRound(names = ["aaa", "bbb", "ccc", "ddd", "eee"]) {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const box = await machine();
  await trusting(box);
  const tools = [];
  for (const name of names) tools.push(toolOf(await extensionPackage(box, name), name));
  const m = models();
  // Each tool's requests wait for `answer`, by the tool named in the request: a batch's requests start in no set order.
  const waiting = new Map();
  const given = new Map();
  const answer = (tool, message = step(report())) => {
    const held = waiting.get(tool);
    if (held?.length) held.shift()(message);
    else given.set(tool, [...(given.get(tool) ?? []), message]);
  };
  const respond = (context) => {
    const tool = names.map((name) => `${name}_tool`).find((name) => JSON.stringify(context.messages).includes(name));
    const ready = given.get(tool);
    if (ready?.length) return ready.shift();
    return new Promise((done) => waiting.set(tool, [...(waiting.get(tool) ?? []), done]));
  };
  m.faux.setResponses(Array.from({ length: 40 }, () => respond));
  const pi = await startPi(box, { mode: "tui", tools: [...BUILTINS, ...tools], model: m.faux.models[0], thinkingLevel: "off", modelRegistry: m.registry });
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  let view;
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    let mine;
    const tui = { requestRender() {}, terminal: { rows: 60 }, get focusedComponent() { return view; }, getFocusedComponent() { return view; } };
    mine = factory(tui, plain, {}, (result) => { if (view === mine) view = undefined; resolve(result); });
    view = mine;
    view.focused = true;
  }), { whole: true, lists: true });
  const screen = () => (view?.render(120) ?? []).map(strip).join("\n");
  /** Until what a key or an answer set going has run as far as it can (it was a time once, of whatever length). */
  const pause = () => settled();
  /** Until the screen matches, as what is shown next may read a file first. */
  const until = (pattern) => waitUntil(() => pattern.test(screen()), () => `shown: ${pattern}\n${screen()}`);
  const gone = (pattern) => waitUntil(() => !pattern.test(screen()), () => `gone: ${pattern}\n${screen()}`);
  const press = (...keys) => { for (const key of keys) view?.handleInput(key); };
  const page = /^[─\s]*Tools from extensions/;
  /** Moves the arrow to the row, in the list or among the actions. */
  const to = async (pattern) => {
    for (let i = 0; i < 60; i++) {
      const line = screen().split("\n").find((row) => /^\s*→/.test(row));
      if (line && pattern.test(line)) return;
      press(i % 15 === 14 ? "\t" : "\x1b[B");
      await pause();
    }
    assert.fail(`no row ${pattern}\n${screen()}`);
  };
  const choose = async (pattern) => { await to(pattern); press("\r"); };
  /** From the tools page: the tools ticked, read with the current model; ends in their live view. */
  const read = async (...tools) => {
    await until(page);
    for (const name of tools) { await to(new RegExp(`\\[ \\] ${name}`)); press(" "); await until(new RegExp(`\\[x\\] ${name}`)); }
    await choose(/With selected/);
    await until(/Choose what to do with the selected/);
    await choose(tools.length === 1 ? /Let a model read the code of the selected tool \(1\)/ : /Let a model read the code of the selected tools/);
    await until(tools.length === 1 ? /Read it with the current model/ : /Read them with the current model/);
    press("\r");
    await until(/Reading the code of/);
  };
  /** Back on the tools page, and out of it to the editor. */
  const leavePage = async (running) => { await until(page); press("\x1b"); await running; };
  const key = () => pi.ui.press("\x1b[119;6u");
  // Whatever a test left open goes when the file ends: a live view that waits keeps a spinner, and so the process, going.
  after(async () => {
    for (const held of waiting.values()) for (const done of held.splice(0)) done(step(report()));
    for (let i = 0; i < 12 && view; i++) { press("\x1b"); await pause(); }
    await pi.permissions.investigations.settled();
  });
  return { pi, answer, screen, until, gone, press, to, choose, read, leavePage, key, page, pause, m };
}
const failure = () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 rate limit exceeded" });

test("two batches are one round: the view counts them all, Tab reaches them all, and the window names the same tools and those that failed", async () => {
  const { pi, answer, screen, until, press, read, page, leavePage } = await liveRound();
  const running = pi.command("tools");
  await read("aaa_tool", "bbb_tool", "ccc_tool");
  await until(/1 of 3[\s\S]*3 reading/);
  press("\x1b");
  await read("ddd_tool", "eee_tool");
  // The new batch first, in the round with the one before.
  await until(/Reading the code of ddd_tool .*4 of 5[\s\S]*5 reading/);
  answer("aaa_tool");
  await until(/1 done · 4 reading/);
  answer("bbb_tool", failure());
  await until(/1 done · 3 reading · 1 failed/);
  press("\t", "\t");
  await until(/1 of 5/);
  answer("ccc_tool");
  answer("ddd_tool");
  await until(/3 done · 1 reading · 1 failed/);
  assert.doesNotMatch(screen(), /Accept all/, "the window waits for the last one, which the counts show");
  answer("eee_tool");
  await until(/Finished reading the code of 4 tools[\s\S]*Could not read the code of bbb_tool\. To try again, open \/permissions → Tools from extensions\.[\s\S]*Accept all 4 suggestions/);
  assert.doesNotMatch(screen(), /bbb_tool:/, "no suggestion for it");
  // Accepted, the view goes with it, though a failed look is in it: there is nothing left to decide.
  press("\r");
  await until(page);
  assert.equal(stored(pi).length, 4);
  // A new round starts from nothing: what failed reads alone now, with no count and no earlier failure.
  await read("bbb_tool");
  assert.doesNotMatch(screen(), / of \d|\d (done|reading|failed)/);
  answer("bbb_tool");
  await until(/Finished reading the code of bbb_tool\. The model suggests:[\s\S]*Accept the suggestion/);
  assert.doesNotMatch(screen(), /Could not read/);
  press("\r");
  await leavePage(running);
  await pi.permissions.investigations.settled();
});

test("off the page too, what was left joins the next batch: the view and the window count the same tools, with the failure in both", async () => {
  const { pi, answer, screen, until, press, read, leavePage, key } = await liveRound();
  let running = pi.command("tools");
  await read("aaa_tool", "bbb_tool", "ccc_tool");
  press("\x1b");
  await leavePage(running);
  answer("aaa_tool");
  answer("bbb_tool");
  answer("ccc_tool", failure());
  await pi.permissions.investigations.settled();
  assert.match(pi.ui.widget(HINT) ?? "", /review model suggestions for aaa_tool and bbb_tool/);
  running = pi.command("tools");
  await read("ddd_tool", "eee_tool");
  await until(/2 done · 2 reading · 1 failed/);
  assert.match(screen(), /4 of 5/);
  press("\x1b");
  await leavePage(running);
  answer("ddd_tool");
  answer("eee_tool");
  await pi.permissions.investigations.settled();
  assert.deepEqual(pi.permissions.investigations.deciding(), ["aaa_tool", "bbb_tool", "ddd_tool", "eee_tool"]);
  key();
  await until(/Finished reading the code of 4 tools[\s\S]*Could not read the code of ccc_tool\./);
  press("\x1b");
});

test("Esc leaves the results waiting and the line stays; Later ends it; a later round then shows only its own", async () => {
  const { pi, answer, until, gone, press, read, choose, leavePage, key, page } = await liveRound(["aaa", "bbb", "ccc"]);
  let running = pi.command("tools");
  await read("aaa_tool", "bbb_tool");
  answer("aaa_tool");
  answer("bbb_tool");
  await until(/Accept all 2 suggestions/);
  // Esc: no answer. The view under it is back, and the results wait.
  press("\x1b");
  await until(/Finished reading the code of aaa_tool\. The model suggests: allow\./);
  press("\x1b");
  await leavePage(running);
  await pi.permissions.investigations.settled();
  assert.match(pi.ui.widget(HINT) ?? "", /review model suggestions for aaa_tool and bbb_tool/);
  key();
  await until(/Accept all 2 suggestions/);
  await choose(/Later/);
  await gone(/Accept all/);
  assert.equal(pi.ui.widget(HINT), undefined, "Later: the line goes");
  assert.deepEqual(pi.permissions.investigations.deciding(), []);
  assert.equal(stored(pi).length, 0, "Later saves nothing");
  running = pi.command("tools");
  await read("ccc_tool");
  answer("ccc_tool");
  await until(/Finished reading the code of ccc_tool\. The model suggests:[\s\S]*Accept the suggestion/);
  await choose(/Later/);
  // Later: the view under the window stays, with what was said to read.
  await until(/Finished reading the code of ccc_tool\. The model suggests: allow\.[\s\S]*escape/);
  press("\x1b");
  await until(page);
  await leavePage(running);
});

test("a tool read again that fails keeps its result waiting, and the window still comes", async () => {
  const { pi, answer, screen, until, press, read, choose, page } = await liveRound(["aaa", "bbb"]);
  void pi.command("tools");
  await read("aaa_tool", "bbb_tool");
  answer("aaa_tool");
  await until(/1 done · 1 reading/);
  press("\x1b");
  await until(page);
  await choose(/aaa_tool/);
  await until(/Let a model read its code again/);
  await choose(/Let a model read its code again/);
  await until(/Read it with the current model/);
  press("\r");
  await until(/Reading the code of aaa_tool/);
  answer("aaa_tool", failure());
  await until(/Could not read the code of aaa_tool/);
  answer("bbb_tool", failure());
  await until(/Finished reading the code of aaa_tool\. The model suggests:[\s\S]*Accept the suggestion/);
  assert.match(screen(), /Could not read the code of bbb_tool\./);
  assert.match(screen(), /The last reading of aaa_tool failed, so its suggestion is from an earlier reading\./);
  press("\x1b");
});

test("a result accepted on its own page waits no more, and accepting the rest closes the view", async () => {
  const { pi, answer, screen, until, press, read, choose, page, key } = await liveRound(["aaa", "bbb"]);
  void pi.command("tools");
  await read("aaa_tool", "bbb_tool");
  answer("aaa_tool");
  await until(/1 done · 1 reading/);
  press("\x1b");
  await until(page);
  await choose(/aaa_tool/);
  await choose(/Use the suggestion/);
  await until(page);
  assert.equal(stored(pi).length, 1);
  key();
  await until(/Reading the code of bbb_tool/);
  answer("bbb_tool");
  await until(/Finished reading the code of bbb_tool\. The model suggests:[\s\S]*Accept the suggestion/);
  assert.doesNotMatch(screen(), /aaa_tool:/);
  press("\r");
  await until(page);
  assert.equal(stored(pi).length, 2);
  press("\x1b");
});

test("a tool read again while the window goes through results gets a window of its own once that one closes; only one at a time", async () => {
  const { pi, answer, screen, until, press, read, choose, page } = await liveRound(["aaa", "bbb"]);
  void pi.command("tools");
  await read("aaa_tool", "bbb_tool");
  answer("aaa_tool");
  answer("bbb_tool");
  await until(/Accept all 2 suggestions/);
  await choose(/Review them one by one/);
  // Gone through: the first page reads it again; the look ends while the window's flow is still on the screen.
  await until(/Read it again/);
  await choose(/Read it again/);
  await until(/Read it with the current model/);
  press("\r");
  await until(/Reading the code of \w+_tool/);
  const again = /Reading the code of (\w+_tool)/.exec(screen())[1];
  answer(again);
  await until(/Finished reading the code of \w+_tool\. The model suggests: allow\./);
  assert.doesNotMatch(screen(), /Accept/, "no window over the flow that is open");
  press("\x1b");
  // The rest of the one-by-one, left; then the new result, which that window never showed, is offered.
  for (let i = 0; i < 6 && !/Accept (the suggestion|all)/.test(screen()); i++) { press("\x1b"); await settled(); }
  await until(/Accept (the suggestion|all)/);
  assert.match(screen(), new RegExp(again));
  press("\x1b");
  assert.ok(page);
});

test("the tool sets' results are not offered, also when /permissions is open as they end, and the view says where they are", async () => {
  const { pi, answer, screen, until, press, to, pause } = await liveRound(["aaa", "bbb"]);
  void pi.commands.get("toolset").handler("", pi.context);
  await until(/Which tool set should Pi use/);
  press("\t", "\r");
  await pause();
  press("\r");
  await until(/Read the code of a tool/);
  press("\t");
  await to(/Read the code of a tool/);
  press("\r");
  await until(/Which tool's code should a model read/);
  press(" ", "\x1b[B", " ", "\t", "\r");
  await until(/Read them with the current model/);
  press("\r");
  await until(/2 reading/);
  // Out to the editor, then /permissions while they end.
  for (let i = 0; i < 6 && screen(); i++) { press("\x1b"); await pause(); }
  const running = pi.command("tools");
  await until(/Tools from extensions/);
  answer("aaa_tool");
  answer("bbb_tool");
  await pi.permissions.investigations.settled();
  await pause();
  assert.doesNotMatch(screen(), /Accept/);
  assert.deepEqual(pi.permissions.investigations.deciding(), []);
  assert.equal(pi.ui.widget(HINT), undefined);
  pi.ui.press("\x1b[119;6u");
  press("\x1b");
  await running;
});

test("the view opened again by the key shows the whole round, one still reading first", async () => {
  const { pi, answer, until, press, read, choose, leavePage, page } = await liveRound(["aaa", "bbb", "ccc"]);
  const running = pi.command("tools");
  await read("aaa_tool", "bbb_tool", "ccc_tool");
  press("\x1b");
  answer("aaa_tool");
  await until(/suggests: allow/);
  pi.ui.press("\x1b[119;6u");
  await until(/Reading the code of bbb_tool .*2 of 3[\s\S]*1 done · 2 reading/);
  press("\x1b");
  answer("bbb_tool");
  answer("ccc_tool");
  await until(/Finished reading the code of 3 tools/);
  await choose(/Later/);
  await until(page);
  await leavePage(running);
});

test("a round from the tool sets' page says where its result is, and no window comes", async () => {
  const { pi, answer, screen, until, press, to, pause } = await liveRound(["aaa", "bbb"]);
  void pi.commands.get("toolset").handler("", pi.context);
  await until(/Which tool set should Pi use/);
  press("\t", "\r");
  await pause();
  press("\r");
  await until(/Read the code of a tool/);
  press("\t");
  await to(/Read the code of a tool/);
  press("\r");
  await until(/Which tool's code should a model read/);
  press(" ", "\x1b[B", " ", "\t", "\r");
  await until(/Read them with the current model/);
  press("\r");
  await until(/2 reading/);
  answer("aaa_tool");
  answer("bbb_tool");
  await until(/2 done[\s\S]*The result is shown beside the tool in \/toolset\./);
  await pi.permissions.investigations.settled();
  await pause();
  assert.doesNotMatch(screen(), /Accept all/);
});

test("the counts read as a whole line with any of them at zero, and the failures with one or several", () => {
  const words = text.investigation;
  assert.equal(words.watchCounts({ done: 22, reading: 1, failed: 2, stopped: 0 }), "22 done · 1 reading · 2 failed");
  assert.equal(words.watchCounts({ done: 0, reading: 3, failed: 0, stopped: 0 }), "3 reading");
  assert.equal(words.watchCounts({ done: 1, reading: 0, failed: 0, stopped: 1 }), "1 done · 1 stopped");
  const item = { tool: "a", recommend: "ask", paths: [], outdated: false };
  assert.doesNotMatch(words.decide.title([item], []), /Could not/);
  assert.match(words.decide.title([item], ["b"]), /Could not read the code of b\. To try again, open \/permissions → Tools from extensions\.$/);
  assert.match(words.decide.title([item], ["b", "c", "d"]), /Could not read the code of b, c and d\. /);
  // A tool whose result stands, though its last reading failed: the window says which reading the suggestion is from.
  assert.equal(words.decide.title([item], ["a"]).split("\n").at(-1), "The last reading of a failed, so its suggestion is from an earlier reading.");
  const other = { ...item, tool: "b" };
  assert.match(words.decide.title([item, other], ["a", "b", "c"]), /Could not read the code of c\. To try again, open \/permissions → Tools from extensions\.\nThe last readings of a and b failed, so their suggestions are from earlier readings\.$/);
});

test("tried again, a look uses the job it ran with: what it read, an earlier result only if it had one, and where it was asked for", async () => {
  const { tryAgain } = await import("../../extensions/permissions/pages/investigation.ts");
  const { dir, registry, faux } = await setUp();
  const finding = { summary: "kept in the file" };
  const context = { mode: "rpc", model: faux.models[0], thinkingLevel: "off", modelRegistry: registry, ui: { notify() {}, select: async (_title, options) => options.find((option) => option.startsWith("Read it with")) } };
  const run = async (job) => {
    const started = [];
    await tryAgain(context, {
      investigations: async () => ({ job: () => job, all: async () => [{ tool: "frob_tool", roots: [dir, join(dir, "src")], finding }], start: (made) => started.push(made), transcript: () => undefined, looks: () => [] }),
      identify: () => ({ source: "s", schema: "s", params: [] }), tool: () => toolOf(dir), toolNames: () => ["frob_tool"], thinking: () => "off",
      view: async () => ({ showLook: async () => undefined }),
    }, "frob_tool");
    assert.equal(started.length, 1);
    return started[0];
  };
  const extra = join(dir, "src");
  const plainly = await run({ roots: [dir, extra] });
  assert.equal(plainly.roots.length, 2, "what it read");
  assert.equal(plainly.earlier, undefined, "no earlier result it did not have, though the file holds one");
  assert.equal(plainly.fromToolSets, undefined);
  const fromPage = await run({ roots: [dir], earlier: finding, fromToolSets: true });
  assert.equal(fromPage.roots.length, 1);
  assert.equal(fromPage.earlier, finding);
  assert.equal(fromPage.fromToolSets, true);
});

// A model that never answers kept the window from ever coming. The limit is on silence, not on the
// whole look: `intercom` took 8 minutes 45 seconds in real use, and went on making progress.
const lookOf = (m, dir) => (investigations, tool = "frob_tool", more = {}) => investigations.start({ tool, identity: { source: "s", schema: "x", params: ["target"] }, description: "", parameters: {}, roots: [dir], model: m.faux.models[0], thinking: "off", registry: m.registry, ...more });
const madeOf = async (box, name, more = {}) => {
  const { createInvestigations } = await import("../../extensions/permissions/investigate.ts");
  return createInvestigations({ file: join(box.root, `${name}.json`), kept: () => false, onChange: () => undefined, ...more });
};
/** A model that answers after `ms`, by the timers of the test that holds them. */
const later = (ms, message) => async () => { await byTimers(ms); return message; };
const never = () => new Promise(() => {});
/**
 * The timers are the test's from here on, and `passing(promise)` lets them pass, 10 ms at a time, until `promise` settles:
 * a look's silence, a model's delay. Each step once the process has nothing left to do but wait for them, so what
 * passes is the same on any machine. Gives how many milliseconds passed.
 */
const ownTimers = (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  return async (promise) => {
    let over = false;
    let passed = 0;
    Promise.resolve(promise).then(() => { over = true; }, () => { over = true; });
    for (; !over; passed += 10) { await settled(); if (over) break; assert.ok(passed < 3_600_000, "it did not end in an hour of the test's time"); t.mock.timers.tick(10); }
    await promise;
    return passed;
  };
};
/** A failure, not a stuck test file, when what should end does not. */
const inTime = (promise) => ends(promise, "what should end");

test("a look that gets nothing for too long ends, and the round goes on; one that keeps going is never cut off", async (t) => {
  const passing = ownTimers(t);
  const box = await machine();
  const dir = await extensionPackage(box);
  const m = models();
  const look = lookOf(m, dir);
  // Never answers, and ignores being stopped.
  const silent = await madeOf(box, "silent", { idleMs: 60 });
  m.faux.setResponses([never]);
  look(silent);
  // The limit is the one given: it ends when that much of the test's time has passed, not at some later time
  // (a limit a hundred times longer passed).
  const quiet = await passing(silent.settled());
  assert.ok(quiet >= 60 && quiet <= 80, `ended after ${quiet} ms of silence, with a limit of 60`);
  const ended = silent.transcript("frob_tool");
  assert.equal(ended.state, "failed");
  assert.equal(ended.ended, "Could not read the code of frob_tool because the model sent nothing for 6 minutes.");
  assert.deepEqual(silent.running(), []);

  // Four turns, each shorter than the limit, the whole much longer.
  const going = await madeOf(box, "going", { idleMs: 200 });
  m.faux.setResponses([later(120, step(fauxToolCall("read", { path: "src/index.ts" }))), later(120, step(fauxToolCall("read", { path: "package.json" }))), later(120, step(fauxToolCall("ls", {}))), later(120, step(report()))]);
  look(going);
  const took = await passing(going.settled());
  assert.ok(took > 400, `longer than the limit in all: ${took} ms`);
  assert.equal(going.transcript("frob_tool").state, "done");

  // One silent look does not hold up the others: the round ends, with one result waiting.
  const round = await madeOf(box, "round", { idleMs: 80 });
  m.faux.setResponses([never, step(report())]);
  look(round, "first_tool");
  look(round, "second_tool");
  const held = await passing(round.settled());
  assert.ok(held >= 80 && held <= 100, `the round ended after ${held} ms, with a limit of 80`);
  assert.deepEqual(round.looks().map((item) => item.state).sort(), ["done", "failed"]);
  assert.equal(round.waiting().length, 1);
});

test("stop, reading again and closing end a look at once, also when the model's request ignores them", async () => {
  const box = await machine();
  const dir = await extensionPackage(box);
  const m = models();
  const look = lookOf(m, dir);
  // The limit is far away: only the stop can end these, and that they end at all is the stop at work.
  const stopped = await madeOf(box, "stopped", { idleMs: 60_000 });
  m.faux.setResponses([never]);
  look(stopped);
  await settled();
  stopped.stop("frob_tool");
  await inTime(stopped.settled());
  assert.equal(stopped.transcript("frob_tool").state, "stopped");

  const replaced = await madeOf(box, "replaced", { idleMs: 60_000 });
  m.faux.setResponses([never, step(report())]);
  look(replaced);
  await settled();
  look(replaced);
  await inTime(replaced.settled());
  assert.equal(replaced.transcript("frob_tool").state, "done");
  assert.equal(replaced.waiting().length, 1);

  const closed = await madeOf(box, "closed", { idleMs: 60_000 });
  m.faux.setResponses([never]);
  look(closed);
  await settled();
  await inTime(closed.shutdown());
  assert.equal(closed.transcript("frob_tool").state, "stopped");
  assert.equal((await closed.list())[0].reason, "closed");
});

test("closing the session stops a look still reading, and keeps it as stopped", async () => {
  const { box, faux, pi } = await setUp();
  faux.setResponses([never]);
  await look(pi, "frob_tool", "Read it with");
  const file = join(box.runtimeDir, "permissions", "state", "investigations.json");
  const items = async () => (JSON.parse(await readFile(file, "utf8").catch(() => "{}")).items ?? []).filter((item) => item.tool === "frob_tool");
  let now = [];
  await waitUntil(async () => (now = await items()).some((item) => item.state === "running"), () => `no look running: ${JSON.stringify(now)}`);
  await inTime(pi.fire("session_shutdown"));
  const [kept] = await items();
  assert.equal(kept.state, "stopped");
  assert.equal(kept.reason, "closed");
});

test("a look replaced as its result lands, then read from the tool sets' page, offers nothing; another window's result is not offered", async () => {
  const box = await machine();
  const dir = await extensionPackage(box);
  const m = models();
  const look = lookOf(m, dir);
  const here = await madeOf(box, "shared");
  m.faux.setResponses([step(report())]);
  look(here);
  await here.settled();
  assert.equal(here.waiting().length, 1);
  // From the tool sets' page: what waited waits no more, and neither does what comes of it.
  m.faux.setResponses([step(report())]);
  look(here, "frob_tool", { fromToolSets: true });
  assert.equal(here.waiting().length, 0);
  await here.settled();
  assert.equal(here.waiting().length, 0);
  // Another window reads the same tool, for the same file: its result is on the row, and not this window's to ask about.
  const here2 = await madeOf(box, "other");
  const there = await madeOf(box, "other");
  m.faux.setResponses([step(report())]);
  look(here2);
  await here2.settled();
  assert.equal(here2.waiting().length, 1);
  m.faux.setResponses([step(report())]);
  look(there);
  await there.settled();
  assert.equal(there.waiting().length, 1);
  assert.equal(here2.waiting().length, 0, "the result in the file is not the one this window was to ask about");
});

test("any order of starts, stops, failures and answers keeps the one owner true", async (t) => {
  const passing = ownTimers(t);
  const box = await machine();
  const dir = await extensionPackage(box);
  const m = models();
  const tools = ["a", "b", "c", "d", "e"];
  for (let seed = 1; seed <= 6; seed++) {
    let state = seed * 2654435761 % 4294967296;
    const random = (limit) => { state = (state * 1664525 + 1013904223) % 4294967296; return Math.floor(state / 65536) % limit; };
    const ended = [];
    const investigations = await madeOf(box, `random-${seed}`, { idleMs: 40, onEnded: () => ended.push(investigations.waiting().length) });
    const look = lookOf(m, dir);
    m.faux.setResponses(Array.from({ length: 200 }, () => async () => {
      const pick = random(4);
      await byTimers(random(8));
      return pick === 0 ? failure() : pick === 1 ? never() : step(report());
    }));
    /** Results this window showed and got an answer about, which must never be asked about again. */
    const answered = new Set();
    /** Results made for this window and not answered, as far as the test has seen them. */
    const check = () => {
      const looks = investigations.looks();
      assert.equal(new Set(looks.map((item) => item.tool)).size, looks.length, "one record for each tool");
      assert.deepEqual([...investigations.running()].sort(), looks.filter((item) => item.state === "reading").map((item) => item.tool).sort(), "reading has one answer");
      const waiting = investigations.waiting();
      for (const item of waiting) {
        assert.ok(looks.some((other) => other.tool === item.tool), "what waits is in the view");
        assert.ok(!answered.has(item.finding.made.id), "an answered result does not come back");
        assert.ok(!item.decided);
      }
    };
    for (let step = 0; step < 60; step++) {
      const tool = tools[random(tools.length)];
      const op = random(6);
      if (op <= 2) look(investigations, tool, random(5) === 0 ? { fromToolSets: true } : {});
      else if (op === 3) investigations.stop(tool);
      else if (op === 4) {
        const shown = investigations.waiting();
        for (const item of shown) answered.add(item.finding.made.id);
        investigations.answered(shown);
      } else {
        const item = investigations.waiting()[0];
        if (item) { answered.add(item.finding.made.id); await investigations.accepted(item.tool, item.finding); }
      }
      check();
      await settled();
      t.mock.timers.tick(random(12));
      await settled();
      check();
    }
    await passing(investigations.settled());
    check();
    assert.deepEqual(investigations.running(), [], "every look ends");
    assert.ok(investigations.looks().every((item) => item.state !== "reading"));
    for (const fired of ended) assert.ok(fired > 0, "fired only with something waiting");
  }
});

test("an answer closes the view only with nothing left to read or decide", async () => {
  const { decideRound } = await import("../../extensions/permissions/pages/investigation.ts");
  const item = { tool: "t", finding: { recommend: "ask", pathFields: [], made: { id: "1", source: "s", schema: "x" } } };
  const run = async ({ reading = [], left = [], answer }) => {
    let closed = 0;
    const answered = [];
    let shown = true;
    const investigations = { waiting: () => (shown ? [item] : left), running: () => reading, looks: () => [], answered: (items) => answered.push(...items) };
    const ui = { ask: async (render) => { await render({}); shown = false; return answer; } };
    await decideRound({ ui: { notify() {} } }, ui, { investigations: async () => investigations, identify: () => undefined, view: async () => ({ closeLooks: () => { closed++; } }), back: "b", ignore: "i" }, async () => true, () => undefined);
    return { closed, answered: answered.length };
  };
  assert.deepEqual(await run({ answer: "accept" }), { closed: 1, answered: 1 }, "nothing left");
  assert.deepEqual(await run({ answer: "accept", reading: ["t2"] }), { closed: 0, answered: 1 }, "a look reads");
  assert.deepEqual(await run({ answer: "later", left: [item] }), { closed: 0, answered: 1 }, "later: what was said stays to read");
  assert.deepEqual(await run({ answer: undefined }), { closed: 0, answered: 0 }, "no answer: it still waits");
});

test("a view that is open follows the round: a look that joins counts, and a tool read again is its new look", async () => {
  const { showLook } = await import("../../extensions/permissions/pages/look-view.ts");
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const box = await machine();
  const dir = await extensionPackage(box);
  const m = models();
  const look = lookOf(m, dir);
  const investigations = await madeOf(box, "follows");
  const gates = [];
  const held = () => new Promise((done) => gates.push(() => done(step(report()))));
  m.faux.setResponses([held, held, held]);
  look(investigations, "one_tool");
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  let view;
  const left = showLook({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve); }) }, investigations);
  const screen = () => view.render(100).map(strip).join("\n");
  assert.doesNotMatch(screen(), / of \d/, "one look alone has no count");
  look(investigations, "two_tool");
  assert.match(screen(), /Reading the code of one_tool .*1 of 2[\s\S]*2 reading/);
  view.handleInput("\t");
  assert.match(screen(), /Reading the code of two_tool .*2 of 2/);
  // Read again: the same place, the new look, which is the one followed.
  look(investigations, "two_tool");
  assert.match(screen(), /Reading the code of two_tool .*2 of 2[\s\S]*2 reading/);
  await waitUntil(async () => !(gates.length < 2), "what the test waits for");
  for (const gate of gates.splice(0)) gate();
  await investigations.settled();
  assert.match(screen(), /Finished reading the code of two_tool\..*2 of 2[\s\S]*2 done/);
  view.handleInput("\x1b");
  await left;
});

test("a window that cannot be drawn is not opened again and again; only a result that came after it opened gets another", async () => {
  const { pi, answer, screen, until, press, read, page, pause, leavePage } = await liveRound(["aaa", "bbb", "ccc"]);
  const running = pi.command("tools");
  await read("aaa_tool");
  press("\x1b");
  await until(page);
  const rules = pi.permissions.rules;
  const real = rules.checkStale;
  let tries = 0;
  // Only as the window opens: the page underneath has to go on.
  rules.checkStale = (...args) => { if (!new Error().stack.includes("recovery")) return real.apply(rules, args); tries++; throw new Error("settings fault"); };
  answer("aaa_tool");
  // That these two come back is the event loop going on: a window opened again and again never gave it a turn.
  await pi.permissions.investigations.settled();
  await pause();
  rules.checkStale = real;
  assert.ok(tries <= 2, `${tries} attempts`);
  assert.match(screen(), page, "the page still has the keys");
  assert.deepEqual(pi.permissions.investigations.deciding(), ["aaa_tool"], "the result still waits");
  await leavePage(running);
});

test("a look ended by Pi closing asks nothing; a failure after the model answered does not leave it reading", async () => {
  const box = await machine();
  const dir = await extensionPackage(box);
  const m = models();
  const look = lookOf(m, dir);
  let ended = 0;
  const closing = await madeOf(box, "closing", { onEnded: () => { ended++; } });
  // One result waits while another look reads; Pi closes, which ends the last look: nothing is shown any more.
  m.faux.setResponses([step(report()), never]);
  look(closing, "first_tool");
  await waitUntil(() => closing.waiting().length, "the first result waits");
  look(closing, "second_tool");
  await settled();
  assert.equal(ended, 1, "the first look ended with nothing else reading");
  await inTime(closing.shutdown());
  assert.equal(ended, 1, "nothing more once Pi closes");

  let throwing = false;
  const faulty = await madeOf(box, "faulty", { onChange: () => { if (throwing) { throwing = false; throw new Error("drawing failed"); } } });
  let answerFaulty;
  m.faux.setResponses([() => new Promise((done) => { answerFaulty = done; })]);
  look(faulty);
  await waitUntil(async () => !(!answerFaulty), "what the test waits for");
  throwing = true;
  answerFaulty(step(report()));
  await inTime(faulty.settled());
  assert.notEqual(faulty.transcript("frob_tool").state, "reading");
  assert.deepEqual(faulty.running(), []);
});

test("settings paused as a round ends: the question closes once and the page comes back", async () => {
  const { pi, answer, screen, until, press, read, page, pause, leavePage } = await liveRound(["aaa", "bbb"]);
  const running = pi.command("tools");
  await read("aaa_tool");
  press("\x1b");
  await until(page);
  const rules = pi.permissions.rules;
  const real = rules.current;
  rules.current = () => ({ ...real(), paused: "newer" });
  answer("aaa_tool");
  await until(/Close/);
  const question = screen();
  press("\r");
  await pause();
  rules.current = real;
  assert.notEqual(screen(), question, "it does not come back");
  await until(page);
  assert.deepEqual(pi.permissions.investigations.deciding(), ["aaa_tool"], "the result still waits");
  await leavePage(running);
});

// The timers are the test's: the silence passes when the test says so, once Pi has asked for the summary. With a real
// 400 ms, a step that took longer on a slow machine ended the look as silent before Pi asked (seen on a slow
// machine).
test("a real compaction counts as silence: a summary that never answers ends the look, and one that answers lets it go on", async (t) => {
  const { createInvestigations } = await import("../../extensions/permissions/investigate.ts");
  // A failure, not a stuck test file, when the look does not end: on the real clock, taken before the timers are the test's.
  const [realSet, realClear] = [setTimeout, clearTimeout];
  const ends = (promise) => { let timer; return Promise.race([promise.finally(() => realClear(timer)), new Promise((_, fail) => { timer = realSet(() => fail(new Error("the look did not end in 30 seconds")), 30_000); })]); };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const box = await machine();
  const dir = await extensionPackage(box);
  for (const name of ["one", "two", "three"]) await writeFile(join(dir, "src", `${name}.txt`), `${name} ${"word ".repeat(30)}\n`.repeat(2_000));
  const run = async (name, summary) => {
    const faux = fauxProvider({ provider: "faux", models: [{ id: "small", contextWindow: 30_000 }] });
    const registry = { stream: (model, context, options) => faux.provider.stream(model, context, options), streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options) };
    let summaries = 0;
    const read = (file) => step(fauxToolCall("read", { path: `src/${file}.txt` }));
    // The reads fill the small window; the reply ends the turn, and Pi then compacts: a request of its own, without the look's system prompt.
    const script = [read("one"), read("two"), read("three"), fauxAssistantMessage("I have read them."), step(report())];
    faux.setResponses(Array.from({ length: 12 }, () => (context) => {
      if (JSON.stringify(context.messages).includes("You look at the source code")) return script.shift();
      summaries++;
      return summary();
    }));
    const investigations = createInvestigations({ file: join(box.root, `${name}.json`), kept: () => false, onChange: () => undefined, idleMs: 400 });
    investigations.start({ tool: "frob_tool", identity: { source: "s", schema: "x", params: ["target"] }, description: "", parameters: {}, roots: [dir], model: faux.models[0], thinking: "off", registry });
    await ends(investigations.settled());
    return { summaries, look: investigations.transcript("frob_tool"), waiting: investigations.waiting().length };
  };
  const silent = await run("compaction-silent", () => { nextTurn(() => t.mock.timers.tick(400)); return never(); });
  assert.equal(silent.summaries, 1, "Pi asked for a summary");
  assert.equal(silent.look.state, "failed");
  assert.equal(silent.look.ended, "Could not read the code of frob_tool because the model sent nothing for 6 minutes.");
  const answered = await run("compaction-answered", () => fauxAssistantMessage("Summary of what was read."));
  assert.ok(answered.summaries >= 1, "Pi asked for a summary");
  assert.equal(answered.look.state, "done", "a compaction that answers does not end the look");
  assert.equal(answered.waiting, 1);
});

test("← on one of several results goes back to the tools, not to the next result, and decides nothing", async () => {
  const { pi, answer, until, gone, press, read, to, choose, page, screen } = await liveRound(["aaa", "bbb"]);
  void pi.command("tools");
  await read("aaa_tool", "bbb_tool");
  answer("aaa_tool");
  answer("bbb_tool");
  // The window of the round, then the live view, left.
  await until(/Accept all 2 suggestions/);
  press("\x1b");
  await gone(/Accept all 2 suggestions/);
  press("\x1b");
  await until(page);
  for (const name of ["aaa_tool", "bbb_tool"]) {
    await to(new RegExp(`\\] ${name}`));
    if (!screen().includes(`[x] ${name}`)) press(" ");
    await until(new RegExp(`\\[x\\] ${name}`));
  }
  await choose(/With selected/);
  await until(/Choose what to do with the selected/);
  await choose(/Use the suggestions for selected/);
  await until(/Review them one by one/);
  await choose(/Review them one by one/);
  await until(/Always allow aaa_tool/);
  assert.match(screen(), /←\/escape\/ctrl\+c back/);
  press("\x1b[D");
  await until(/Always allow bbb_tool|^[─\s]*Tools from extensions/);
  assert.match(screen(), page);
  assert.equal(stored(pi).length, 0);
});

test("the window after a round: what a result or the question before a look opens goes back to it with ←, and says so", async () => {
  const { pi, answer, until, gone, press, read, choose, screen } = await liveRound(["aaa", "bbb"]);
  void pi.command("tools");
  await read("aaa_tool", "bbb_tool");
  answer("aaa_tool");
  answer("bbb_tool");
  await until(/Accept all 2 suggestions/);
  press("\x1b");
  await gone(/Accept all 2 suggestions/);
  press("\x1b");
  await until(/Tools from extensions/);
  press("\x1b");
  await until(/^\s*$/);
  // From the editor: no list is open under the window.
  pi.ui.press("\x1b[119;6u");
  await until(/Review them one by one/);
  assert.match(screen(), /escape\/ctrl\+c close/);
  await choose(/Review them one by one/);
  await until(/Always allow aaa_tool/);
  await choose(/Change which inputs are file paths/);
  await until(/Which inputs of aaa_tool are file paths/);
  assert.match(screen(), /←\/escape\/ctrl\+c back/);
  press("\x1b[D");
  await until(/Always allow aaa_tool/);
  await choose(/Read it again/);
  await until(/Read it with the current model/);
  await choose(/another model/);
  await until(/Which model/);
  assert.match(screen(), /←\/escape\/ctrl\+c back/);
  press("\x1b[D");
  await until(/Read it with the current model/);
});

test("the question before a model reads a tool's code, opened from the tools, goes back to them with ←", async () => {
  const { pi, until, press, to, choose, page, screen } = await liveRound(["aaa", "bbb"]);
  void pi.command("tools");
  await until(page);
  for (const name of ["aaa_tool", "bbb_tool"]) { await to(new RegExp(`\\[ \\] ${name}`)); press(" "); await until(new RegExp(`\\[x\\] ${name}`)); }
  await choose(/With selected/);
  await until(/Choose what to do with the selected/);
  await choose(/Let a model read the code of the selected tools/);
  await until(/Read them with the current model/);
  assert.match(screen(), /←\/escape\/ctrl\+c back/);
  press("\x1b[D");
  await until(page);
  assert.doesNotMatch(screen(), /Reading the code/);
});

test("reviewed one by one, what was left undecided still waits; what was decided does not", async () => {
  const { pi, answer, until, press, read, choose, key, page, screen, pause } = await liveRound(["aaa", "bbb"]);
  void pi.command("tools");
  await read("aaa_tool", "bbb_tool");
  answer("aaa_tool");
  answer("bbb_tool");
  await until(/Accept all 2 suggestions/);
  await choose(/Review them one by one/);
  // The first result left for later, the second accepted.
  await until(/Always allow aaa_tool/);
  await choose(/Later/);
  await until(/Always allow bbb_tool/);
  await choose(/Always allow bbb_tool/);
  await pause();
  assert.equal(stored(pi).length, 1);
  assert.deepEqual(pi.permissions.investigations.deciding(), ["aaa_tool"]);
  // The view stays, as something still waits; the line under the editor offers what was left.
  assert.match(screen(), /Finished reading the code of aaa_tool\. The model suggests: allow\./);
  assert.match(pi.ui.widget(HINT) ?? "", /review model suggestion for aaa_tool/);
  press("\x1b");
  await until(page);
  key();
  await until(/Finished reading the code of aaa_tool\. The model suggests:[\s\S]*Later/);
  await choose(/Later/);
  await until(page);
  assert.deepEqual(pi.permissions.investigations.deciding(), []);
  assert.equal(pi.ui.widget(HINT), undefined, "Later ends it");
});

test("a stop of Pi takes away the look's questions, both of them, so that nothing waits behind them and no model reads, nor after a yes that comes too late", async () => {
  const LOOK = "Allow once, and let a model read its code to suggest a rule";
  for (const [change, late] of [[false, false], [true, false], [false, true]]) {
    const stop = new AbortController(), seen = [];
    const { pi, used } = await setUp({ answer: (title, options, opts) => {
      const consent = title.startsWith("Let a model read the code of");
      if (consent && change && !seen.length) { seen.push("consent"); return options.find((option) => /another model/i.test(option)); }
      if (options.includes(LOOK)) return LOOK;
      if (options.includes("Allow once")) return "Allow once";
      seen.push(`${consent ? "consent" : "models"}: ${opts?.signal ? "open" : "cannot be taken away"}`);
      // As Pi's own dialog: a stop closes it, without an answer.
      return opts?.signal && new Promise((resolve) => { onStop(opts.signal, () => resolve(late ? options[0] : undefined)); if (!stop.signal.aborted) stop.abort(); });
    } });
    for (let i = 0; i < 3; i++) { await pi.call("frob_tool", { target: "README.md" }); await pi.permissions.counted(); }
    pi.context.signal = stop.signal;
    const asked = pi.ui.selects.length;
    const [look, behind] = await Promise.all([pi.call("frob_tool", { target: "README.md" }, "look"), pi.call("bash", { command: "sudo ls" }, "behind")]);
    assert.deepEqual([look, behind?.block], [undefined, true], "the call runs, and the one behind is over");
    await settled();
    assert.deepEqual(seen, change ? ["consent", "models: open", "consent: open"] : ["consent: open"]);
    assert.ok(!pi.ui.selects.slice(asked).some(({ title }) => title.includes("dangerous")), "nobody is asked about a call that is over");
    assert.equal(used.length, 0);
  }
});
