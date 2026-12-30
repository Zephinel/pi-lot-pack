// What a question may cost the user: how many questions, how long, how much room; and the prompt's rendering.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { completions } from "../../extensions/permissions/commands.ts";
import { roomOf } from "../../extensions/shared/frame.ts";
import { builtin, BUILTINS, logText, machine, startPi, trusting } from "./support/fake-pi.mjs";
import fsPromises, { mkdir } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { mergeSettings } from "./support/settings.mjs";
import { until } from "../support/time.mjs";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { pace, ruler, slower, timed } from "../support/pace.mjs";
import { readsSource } from "../support/mutation.mjs";

const ROOTS = ["src/permissions", "extensions/permissions", "extensions/shared"];
const TOOLSET_ROOTS = ["src/toolsets", "extensions/toolsets", "src/investigation"];
const tsIn = (roots) => roots.flatMap((root) => readdirSync(root, { recursive: true }).filter((name) => String(name).endsWith(".ts")).map((name) => join(root, String(name))));
const sources = ROOTS.flatMap((root) => readdirSync(root, { recursive: true }).filter((name) => String(name).endsWith(".ts")).map((name) => join(root, String(name))));

test("allow path: synchronous, under 1 ms at p50 with 200 tools, no workers", async () => {
  const box = await machine();
  await trusting(box);
  const tools = [...BUILTINS, ...Array.from({ length: 200 }, (_, index) => builtin(`tool_${index}`, { query: { type: "string" } }))];
  const pi = await startPi(box, { tools });
  const calls = [["read", { path: "src/a.ts" }], ["bash", { command: "git status && cat README.md | head -5" }], ["write", { path: "src/new.ts", content: "x" }], ["bash", { command: "ls -la src" }]];
  for (const [tool, input] of calls) assert.equal(pi.call(tool, input), undefined, `${tool} is decided without a promise`);
  const denied = pi.call("read", { path: ".env" });
  assert.equal(denied instanceof Promise, false, "a refusal is synchronous too");
  // The budget is 1 ms where the machine runs as usual; the ruler, timed between the calls, says how it runs now.
  const times = [];
  const rulers = [];
  for (let round = 0; round < 500; round++) {
    pi.fire("turn_start");
    for (const [tool, input] of calls) times.push(timed(() => pi.call(tool, input)));
    rulers.push(ruler());
  }
  times.sort((a, b) => a - b);
  const p50 = times[Math.floor(times.length / 2)];
  const slow = slower(rulers);
  assert.ok(p50 < 1 * slow, `p50 ${p50.toFixed(3)} ms, on a machine running ${slow.toFixed(1)} times slower than usual`);
  for (const file of sources) assert.doesNotMatch(readFileSync(file, "utf8"), /worker_threads|new Worker\(/, file);
});

test("delegate on: a call that gets no question never reaches the model, and the allow path stays synchronous", async () => {
  const box = await machine();
  await trusting(box);
  let calls = 0;
  const modelRegistry = { findOfType: () => ({ id: "jev-latest" }), classify: async () => { calls++; return { stopReason: "stop", answers: { normal: { type: "bool", probability: 0.99 }, harm: { type: "choice", choice: "undo", probabilities: { severe: 0 } } } }; } };
  const pi = await startPi(box, { mode: "tui", modelRegistry, answer: (_title, options) => options.find((option) => /^Deny/.test(option)) });
  await pi.permissions.rules.apply({ kind: "delegate", settings: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  // Without the user's words nothing would be sent at all.
  pi.say("build and test the app");
  const rows = readFileSync("test/permissions/corpus/everyday.jsonl", "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  let synchronous = 0;
  for (const row of rows) {
    const [askedBefore, calledBefore] = [pi.ui.selects.length, calls];
    const result = pi.call(row.tool, row.input);
    if (!(result instanceof Promise)) synchronous++;
    await result;
    await pi.permissions.gate.idle();
    if (pi.ui.selects.length === askedBefore) assert.equal(calls, calledBefore, `${row.id}: no question, no model`);
  }
  assert.ok(synchronous >= 51, `${synchronous} calls decided without a promise`);
  assert.ok(calls > 0, "questions open to the delegate did reach it");
});

// This test said "touches no file" and only looked whether the folder was made; the factory read two
// files and resolved three paths. Every synchronous file call it makes is now recorded, and none is allowed.
const AT_LOAD = [];
test("extension load: the factory is quick, creates no folder, and reads no file", async () => {
  const box = await machine();
  const runtimeDir = join(box.root, "not-created-yet");
  const { default: permissions } = await import("../../extensions/permissions/index.ts");
  const fs = await import("node:fs");
  const { syncBuiltinESMExports } = await import("node:module");
  const names = Object.keys(fs.default).filter((name) => name.endsWith("Sync") && typeof fs.default[name] === "function");
  const original = new Map(names.map((name) => [name, fs.default[name]]));
  const calls = [];
  for (const name of names) fs.default[name] = function (...args) { calls.push([name, typeof args[0] === "string" ? args[0] : String(args[0])]); return original.get(name).apply(this, args); };
  syncBuiltinESMExports();
  let elapsed;
  const before = pace();
  try {
    // It may register a tool as it loads, as Pi allows: the ask-for-approval tool, shown to the model only later.
    elapsed = timed(() => permissions({ on: () => () => undefined, registerCommand: () => undefined, registerTool: () => undefined, getAllTools: () => [], events: { emit: () => undefined, on: () => () => undefined } }, { runtimeDir, home: box.home }));
  } finally {
    for (const [name, call] of original) fs.default[name] = call;
    syncBuiltinESMExports();
  }
  const slow = Math.max(before, pace());
  assert.ok(elapsed < 50 * slow, `${elapsed.toFixed(1)} ms, on a machine running ${slow.toFixed(1)} times slower than usual`);
  assert.equal(existsSync(runtimeDir), false);
  const relative = calls.map(([name, path]) => [name, path.startsWith(`${runtimeDir}/`) ? path.slice(runtimeDir.length + 1) : path]);
  assert.deepEqual(relative, AT_LOAD, JSON.stringify(relative));
});

test("Super Footer's hello in its own session start, before this extension's, draws the status apart", async () => {
  const box = await machine();
  await trusting(box);
  mergeSettings(box.runtimeDir, { delegate: { bar: "high", answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  const { default: permissions } = await import("../../extensions/permissions/index.ts");
  const handlers = new Map();
  const listeners = [];
  permissions({
    on: (name, fn) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    registerCommand: () => undefined,
    registerTool: () => undefined,
    registerFlag: () => undefined,
    registerShortcut: () => undefined,
    getAllTools: () => [],
    events: { emit: () => undefined, on: (channel, fn) => { if (channel === "super-footer:hello") listeners.push(fn); return () => undefined; } },
  }, { runtimeDir: box.runtimeDir, home: box.home });
  // Super Footer loads first and says hello in its own session start, before this extension's session start runs.
  for (const fn of listeners) fn({ v: 1 });
  const statuses = new Map();
  const ui = { notify: () => undefined, setStatus: (key, value) => (value === undefined ? statuses.delete(key) : statuses.set(key, value)) };
  await Promise.all((handlers.get("session_start") ?? []).map((fn) => fn({ reason: "startup" }, { hasUI: true, cwd: box.project, ui, sessionManager: { getSessionId: () => "s1", getSessionFile: () => undefined, getBranch: () => [] } })));
  await until(() => statuses.has("permissions-delegate"), () => [...statuses.values()].join(" | "));
  assert.equal(statuses.get("permissions-delegate"), "approve for me on");
  assert.match(statuses.get("permissions"), /^permissions: [\w ]+ mode$/, "the mode alone, without the parts after it");
});

test("startup: the short guide the first time, nothing afterwards", async () => {
  const box = await machine();
  const first = await startPi(box, { answer: (_title, options) => options[0] });
  assert.equal(first.ui.selects.length, 0, "nothing opens at the start");
  await first.fire("input", { source: "interactive", text: "go" });
  assert.equal(first.ui.selects.length, 0, "not before the message is shown");
  await first.fire("context", { messages: [] });
  assert.equal(first.ui.selects.length, 1, "the first-run question, after the first message is shown");
  const second = await startPi(box, { sessionId: "s2" });
  await second.fire("input", { source: "interactive", text: "go" });
  await second.fire("context", { messages: [] });
  assert.equal(second.ui.selects.length + second.ui.notices.length, 0);
});

test("the extension does not claim Pi's MCP connections", () => {
  assert.doesNotMatch(readFileSync("extensions/permissions/runtime.ts", "utf8"), /on\("mcp_servers_change"/);
});

test("commands: twelve at most", () => {
  assert.ok(completions("").length <= 12);
  for (const item of completions("")) assert.ok(item.description, `${item.label} has a description`);
});

test("source size: 30,000 lines in total, tool sets included; no file of thousands of lines", { skip: readsSource }, () => {
  let total = 0;
  for (const file of [...sources, ...tsIn(TOOLSET_ROOTS)]) {
    const lines = readFileSync(file, "utf8").split("\n").length;
    total += lines;
    // Files are split by topic, not by count; this only keeps out a file of thousands of lines.
    assert.ok(lines <= 1500, `${file} has ${lines} lines`);
  }
  assert.ok(total <= 30000, `${total} lines`);
});

test("only the views import UI modules", () => {
  for (const file of sources) {
    const source = readFileSync(file, "utf8");
    if (file.startsWith("src/")) assert.doesNotMatch(source, /from "@earendil-works\//, `${file} must not depend on Pi at run time`);
    // A view is a file named for it (`list-view.ts`, `screen-view.ts`, …).
    if (file.endsWith("-view.ts")) continue;
    assert.doesNotMatch(source, /from "@earendil-works\/pi-tui"/, file);
  }
  for (const file of ["gate.ts", "question.ts", "gate-log.ts", "model-asks.ts"]) assert.doesNotMatch(readFileSync(`extensions/permissions/${file}`, "utf8"), /prompt-view|asker/, `the gate knows no UI: ${file}`);
});

test("all wording lives in copy.ts", { skip: readsSource }, () => {
  // A sentence or a label in a string literal anywhere else is wording that escaped the copy file.
  const wording = /(["'`])(?:[A-Z][a-z']+(?: [A-Za-z'`]+){1,}[.?…:]?|[A-Z][a-z]+…)\1/;
  // The modules under src/ show nothing themselves; what they report to the user is a code that copy.ts words.
  // What the user reads is in copy.ts, and about the sandbox in sandbox-copy.ts; what models are told, which the user never reads, in model-copy.ts.
  const wordingFile = (name) => name.endsWith("/copy.ts") || name.endsWith("/sandbox-copy.ts") || name.endsWith("/delegate-copy.ts") || name.endsWith("/model-copy.ts") || name.endsWith("/rules-copy.ts") || name.endsWith("/diagnostics-copy.ts");
  for (const file of [...sources, ...tsIn(TOOLSET_ROOTS)].filter((name) => !wordingFile(name) && !name.includes("/evaluate/"))) {
    readFileSync(file, "utf8").split("\n").forEach((line, index) => {
      if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
      assert.doesNotMatch(line.replace(/\/\/.*$/, ""), wording, `${file}:${index + 1} holds user-facing text; move it to copy.ts`);
    });
  }
  for (const file of [...sources, ...tsIn(TOOLSET_ROOTS)].filter((name) => name.startsWith("extensions/") && !wordingFile(name))) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /\.(?:notify|select|confirm|input)\(\s*["'`]/, `${file} passes a literal to a dialog`);
  }
});

test("every rule an answer would store can be read in full at 80 columns", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already initialised or not needed */ }
  const box = await machine();
  await trusting(box);
  const directory = join(box.root, "work", "customer-production-records-of-the-northern-region");
  const line = `npm test; npm run build > ${directory}/report.txt; frob --all`;
  for (const mode of ["tui", "rpc"]) {
    const pi = await startPi(box, { mode, sessionId: mode, answer: (_title, options) => options.find((option) => option.startsWith("Always allow")) });
    let shown = "";
    pi.ui.custom = (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {}, terminal: { rows: 60 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
      const lines = component.render(80).map((text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, ""));
      for (const text of lines) assert.ok(text.length <= 80, text);
      shown = lines.join("");
      component.handleInput("\x1b[B"); component.handleInput("\x1b[B"); component.handleInput("\r");
    });
    assert.equal(await pi.bash(line), undefined);
    if (mode === "rpc") shown = `${pi.ui.selects[0].title}\n${pi.ui.selects[0].options.join("\n")}`;
    // What the answer covers stands under its own heading, apart from the command itself.
    shown = shown.slice(shown.indexOf("“Allow for this session” and “Always allow")).replace(/\s+/g, "");
    assert.ok(shown.length > 0, `${mode}: the heading`);
    const stored = pi.permissions.rules.current().entries.filter((entry) => entry.scope === "project" || (entry.rule.type === "directory" && entry.rule.path === directory));
    assert.equal(stored.length, 4, `${mode}: three commands and a directory`);
    for (const { rule } of stored) {
      const words = (rule.type === "directory" ? `reading and changing files in ${rule.path}` : `the command \`${rule.prefix.join(" ")}\``).replace(/\s+/g, "");
      assert.ok(shown.includes(words), `${mode}: "${words}" is on screen in full`);
    }
    for (const entry of stored) await pi.permissions.rules.apply({ kind: "remove", scope: entry.scope, rule: entry.rule });
  }
});

test("the directory an answer would store can be read in full, also when it is the only rule", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already initialised or not needed */ }
  const { symlink, mkdir, writeFile } = await import("node:fs/promises");
  const box = await machine();
  await trusting(box);
  const screens = [];
  for (const client of ["client-A", "client-B"]) {
    const directory = join(box.root, "work", client, "customer-production-records", "quarter-four", "reports");
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "file.txt"), "x");
    await symlink(directory, join(box.project, `alias-${client}`));
    for (const mode of ["tui", "rpc"]) {
      const pi = await startPi(box, { mode, sessionId: `${client}-${mode}` });
      let shown = "";
      pi.ui.custom = (factory) => new Promise((resolve) => {
        const component = factory({ requestRender() {} }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
        const lines = component.render(80).map((text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, ""));
        for (const text of lines) assert.ok(text.length <= 80, text);
        shown = lines.join("");
        component.handleInput("\x1b");
      });
      await pi.bash(`cat alias-${client}/file.txt`);
      if (mode === "rpc") shown = `${pi.ui.selects[0].title}\n${pi.ui.selects[0].options.join("\n")}`;
      assert.ok(shown.replace(/\s+/g, "").includes(`reading${directory}`), `${client} ${mode}: the directory in full`);
      screens.push(shown.replaceAll(`alias-${client}`, "alias"));
    }
  }
  assert.notEqual(screens[0], screens[2], "two different directories do not look the same");
});

// What is on screen while a prompt is up. Fullscreen: Pi's own chat layout and layout pass (both
// taken from the package by path; they are not public). Regular: Pi prints everything and the
// terminal shows the last rows.
async function screenOf(component, rows, width, mode = "fullscreen") {
  const { Container, Text } = await import("@earendil-works/pi-tui");
  const strip = (text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const block = (count, word) => new Text(Array.from({ length: count }, (_unused, index) => `${word} ${index}`).join("\n"), 0, 0);
  const slot = new Container();
  slot.addChild(component);
  const parts = { document: block(50, "chat"), pendingMessages: new Container(), status: block(1, "status"), editor: slot, footer: block(2, "footer") };
  let lines;
  if (mode === "fullscreen") {
    const { renderLayoutFrame } = await import("../../node_modules/@earendil-works/pi-tui/dist/layout.js");
    const { createChatViewport } = await import("../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js");
    lines = renderLayoutFrame(createChatViewport(parts).root, width, rows, () => {}).lines.map(strip);
    assert.equal(lines.length, rows);
  } else {
    lines = [parts.document, parts.status, slot, parts.footer].flatMap((part) => part.render(width)).map(strip).slice(-rows);
  }
  return lines.filter((text) => !/^(chat|status|footer) \d/.test(text)).join("\n");
}

test("a command is read whole with the page keys, the title, options and keys stay, on any screen", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already initialised or not needed */ }
  const box = await machine();
  await trusting(box);
  const script = (count) => `python3 <<'EOF'\n${Array.from({ length: count }, (_unused, index) => `step_${index} = ${index}`).join("\n")}\nopen('/work/client/out.txt', 'w')\nEOF`;
  const keys = { "tui.select.up": "\x1b[A", "tui.select.down": "\x1b[B", "tui.select.pageUp": "\x1b[5~", "tui.select.pageDown": "\x1b[6~", "tui.select.confirm": "\r", "tui.select.cancel": "\x1b" };
  const keybindings = { matches: (data, name) => keys[name] === data };
  for (const [count, rows, width] of [[60, 30, 80], [60, 15, 80], [60, 15, 100], [60, 24, 80], [60, 10, 80], [6, 15, 80], [6, 10, 80]]) {
    const label = `${count} lines, ${rows} rows, ${width} wide`;
    const pi = await startPi(box, { mode: "tui", sessionId: label });
    let failure;
    pi.ui.custom = (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {}, terminal: { rows } }, { fg: (_color, text) => text, bold: (text) => text }, keybindings, resolve);
      (async () => {
        const pages = [];
        for (let page = 0; page < 130; page++) {
          const lines = component.render(width);
          assert.ok(lines.length <= roomOf({ terminal: { rows } }), `${label}: ${lines.length} lines fit`);
          // Every option where the screen has room; on a short one they give way, the chosen one in view.
          if (rows >= 15) for (const option of ["Allow once", "Deny"]) assert.ok(lines.join("\n").includes(option), `${label}: "${option}" stays`);
          assert.match(lines.join("\n"), /→ /, `${label}: the chosen option stays`);
          assert.ok(lines.join("\n").includes("Pi wants to"), `${label}: the title stays`);
          pages.push(lines.join("\n"));
          component.handleInput("\x1b[6~");
        }
        const all = pages.join("\n");
        for (let index = 0; index < count; index++) assert.ok(all.includes(`step_${index} = ${index}`), `${label}: line ${index} was on screen`);
        assert.ok(all.includes("open('/work/client/out.txt', 'w')"), `${label}: the end of the command was on screen`);
        // Scrolling answers nothing; the answer given then is the option under the cursor.
        component.handleInput("\r");
      })().catch((error) => { failure = error; resolve("cancel"); });
    });
    const result = await pi.bash(script(count));
    if (failure) throw failure;
    assert.equal(result, undefined, `${label}: allowed`);
    // A line this complex offers no rule to remember, so allowing it once saves none.
    assert.equal(pi.permissions.rules.current().entries.filter((entry) => entry.scope === "session").length, 0, `${label}: no rule saved`);
  }
  // Without a screen the dialog holds the command whole.
  const plain = await startPi(box, { sessionId: "plain", answer: () => undefined });
  await plain.bash(script(60));
  assert.ok(plain.ui.selects[0].title.includes("open('/work/client/out.txt', 'w')"));
});

// The options of a question named a folder in the home folder from its left end, cut short.
test("a question's options name a folder in the home folder from ~; the rule stored is the folder itself", async () => {
  const box = await machine();
  await trusting(box);
  const notes = join(box.home, "notes", "q3");
  await mkdir(notes, { recursive: true });
  const pi = await startPi(box, { answer: (_title, options) => options.find((option) => option.startsWith("Always allow")) });
  await pi.bash(`cat ${notes}/summary.txt`);
  const asked = pi.ui.selects.at(-1);
  assert.ok(asked.options.includes("Always allow"), asked.options.join("\n"));
  assert.match(asked.title, /reading ~\/notes\/q3/, "what it covers is said above the options");
  assert.ok(!asked.title.includes(`reading ${box.home}`), asked.title);
  assert.ok(pi.permissions.rules.current().entries.some((entry) => entry.rule.type === "directory" && [notes, "~/notes/q3"].includes(entry.rule.path)), "the folder itself is stored");
});

// On a screen of 24 rows the Approve for me page showed its long text and cut off the
// options below it. A list keeps its options and its keys in view, as the question does; the text above gives way.
test("a list with a long text keeps its options and its keys on a short screen; the text is what is cut", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const title = ["Approve for me", ...Array.from({ length: 30 }, (_, index) => `A line of the report, number ${index + 1}.`)].join("\n");
  for (const mode of ["fullscreen", "regular"]) {
    let screen;
    await showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {} }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
      screenOf(component, 24, 80, mode).then((text) => { screen = text; component.handleInput("\x1b"); });
    }) }, title, ["Confidence needed: high", "Model: x/y"], ["Stop watching", "Back"]);
    for (const shown of ["Confidence needed", "Model: x/y", "Stop watching", "close"]) assert.ok(screen.includes(shown), `${mode}: "${shown}" on screen:\n${screen}`);
  }
  // A page of text alone, with nothing to choose, keeps its beginning in view instead.
  let text;
  await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, { fg: (_color, value) => value, bold: (value) => value }, {}, resolve);
    screenOf(component, 24, 80, "fullscreen").then((lines) => { text = lines; component.handleInput("\x1b"); });
  }) }, title, [], ["Back"]);
  assert.ok(text.includes("A line of the report, number 1."), text);
});

// On a short screen the chosen row could be out of view while Enter still
// chose it; a page of text longer than the screen could not be read to its end.
test("a list on a short screen keeps the chosen row in view, however it got there", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const items = Array.from({ length: 20 }, (_, index) => `ITEM_${index}`);
  for (const [name, keys] of [["at the start", []], ["ticked", [" "]], ["a page down", ["\x1b[6~"]], ["far down", Array(13).fill("\x1b[B")], ["down and up", [...Array(15).fill("\x1b[B"), ...Array(9).fill("\x1b[A")]]]) {
    for (const rows of [15, 12]) {
      let screen;
      let picked;
      await showList({ custom: (factory) => new Promise((resolve) => {
        const component = factory({ requestRender() {}, terminal: { rows } }, { fg: (_color, text) => text, bold: (text) => text }, {}, (value) => { picked = value; resolve(value); });
        for (const key of keys) component.handleInput(key);
        screenOf(component, rows, 80, "fullscreen").then((text) => { screen = text; component.handleInput("\r"); });
      }) }, "Tools\nSome words about the tools.", items, ["Add…", "Back"], { batch: (chosen) => [{ label: `Remove the ${chosen.length} selected` }] });
      assert.ok(picked && "item" in picked, `${name}: ${JSON.stringify(picked)}`);
      assert.match(screen, new RegExp(`→ \\[[ x]\\] ${items[picked.item]}\\b`), `${name}, ${rows} rows: ${items[picked.item]} is chosen, and on screen:\n${screen}`);
    }
  }
});

test("a page of text longer than the screen can be read to its end with the arrow and page keys", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const title = ["Built in", "", ...Array.from({ length: 40 }, (_, index) => `Rule number ${index + 1}`)].join("\n");
  for (const keys of [Array(40).fill("\x1b[B"), ["\x1b[6~", "\x1b[6~", "\x1b[6~", "\x1b[6~"]]) {
    const seen = [];
    await showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {}, terminal: { rows: 24 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
      (async () => {
        seen.push(await screenOf(component, 24, 44, "fullscreen"));
        for (const key of keys) { component.handleInput(key); seen.push(await screenOf(component, 24, 44, "fullscreen")); }
        component.handleInput("\x1b");
      })();
    }) }, title, [], ["Back"]);
    assert.match(seen[0], /Rule number 1\b/, "it starts at the beginning");
    assert.match(seen.at(-1), /Rule number 40/, `the end can be read:\n${seen.at(-1)}`);
  }
});

// With two actions for the ticked ones, on 44×12 and 44×10, the chosen row left the screen.
test("a list keeps the chosen row in view on a narrow, short screen while actions for ticked ones come and go", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const items = Array.from({ length: 20 }, (_, index) => `ITEM_${index}`);
  for (const [rows, mode] of [[12, "regular"], [10, "fullscreen"], [12, "fullscreen"], [10, "regular"]]) {
    const keys = [" ", "\x1b[B", " ", "\x1b[6~", "\x1b[B", "\t", "\x1b[B", "\t", "\x1b[A", " "];
    const screens = [];
    let picked;
    await showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {}, terminal: { rows } }, { fg: (_color, text) => text, bold: (text) => text }, {}, (value) => { picked = value; resolve(value); });
      (async () => {
        for (const key of keys) { component.handleInput(key); screens.push(await screenOf(component, rows, 44, mode)); }
        component.handleInput("\x1b");
      })();
    }) }, "Suggestions", items, ["Clear all suggestions", "Back"], { batch: (chosen) => [{ label: `Accept the ${chosen.length} selected` }, { label: `Do not suggest the ${chosen.length} selected again` }] });
    void picked;
    screens.forEach((screen, step) => assert.match(screen, /→ /, `${mode} ${rows} rows, after key ${step + 1}: the chosen row is on screen:\n${screen}`));
  }
});

test("a list narrowed to nothing by typing comes back with Backspace, and Enter picks what is chosen", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const items = ["today 10:01 allowed you ls", "today 10:02 allowed you pwd"];
  let screen;
  const picked = await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 24 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    for (const key of ["/", "z", "\x7f", "p", "w"]) component.handleInput(key);
    screen = component.render(80).join("\n");
    component.handleInput("\r");
  }) }, "Recent decisions", items, ["Back"], { search: true });
  assert.match(screen, /> pw/, screen);
  assert.deepEqual(picked, { item: 1, key: "1" });
});

test("paging through a page of text shows every line of it, with a search line or without", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const title = ["Built in", "", ...Array.from({ length: 40 }, (_, index) => `Rule number ${index + 1}.`)].join("\n");
  for (const [mode, search] of [["fullscreen", false], ["regular", false], ["fullscreen", true]]) {
    let seen = "";
    await showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {}, terminal: { rows: 24 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
      (async () => {
        seen += await screenOf(component, 24, 80, mode);
        for (let step = 0; step < 6; step++) { component.handleInput("\x1b[6~"); seen += `\n${await screenOf(component, 24, 80, mode)}`; }
        component.handleInput("\x1b");
      })();
    }) }, title, [], ["Back"], { search });
    for (let line = 1; line <= 40; line++) assert.ok(seen.includes(`Rule number ${line}.`), `${mode}${search ? ", with a search line" : ""}: line ${line} was seen`);
  }
});

// A look's result longer than the screen showed only its end beside the options; what the model found
// could not be read before accepting it. Ctrl+O reads the whole text, as in a question; it goes back to the options.
test("a list whose text is longer than the screen keeps its title, rows and keys, and the text scrolls", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const title = ["Let a model answer?", ...Array.from({ length: 40 }, (_, index) => `Finding number ${index + 1}.`)].join("\n");
  const seen = [];
  let picked;
  await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 24 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, (value) => { picked = value; resolve(value); });
    for (let step = 0; step < 6; step++) { seen.push(component.render(80).join("\n")); component.handleInput("\x1b[6~"); }
    seen.push(component.render(80).join("\n"));
    component.handleInput("\r");
  }) }, title, ["Let it answer", "Cancel"], []);
  for (const screen of seen) {
    assert.ok(screen.split("\n").length <= roomOf({ terminal: { rows: 24 } }), screen);
    assert.match(screen, /Let a model answer\?/, "the question stays");
    assert.match(screen, /Let it answer/, "the options stay");
    assert.match(screen, /Lines \d+–\d+ of 40/, "where the text is");
    assert.match(screen, /close/, "the keys stay");
  }
  assert.match(seen[0], /Finding number 1\./, "it starts at the beginning");
  assert.match(seen.at(-1), /Finding number 40\./, "and reaches the end");
  assert.deepEqual(picked, { item: 0, key: "0" });
});

// Reading the whole question still cut the folder short on a narrow screen.
test("reading the whole question shows the whole folder on a narrow screen", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { showPrompt } = await import("../../extensions/shared/prompt-view.ts");
  const place = "~/Development/customer-platform/packages/payment-service";
  const request = { id: "1", category: "command", reason: "no-command-rule", tool: "bash", title: "Pi wants to run a command", why: "No rule covers this command yet.", summary: "npm test", cwd: "/homes/u/Development/customer-platform/packages/payment-service", place, facts: { tool: "bash", paths: [], commands: [], network: false }, options: [{ choice: "once", label: "Allow once" }, { choice: "deny", label: "Deny" }], delegable: false };
  let reading;
  await showPrompt({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    component.handleInput("\x0f");
    reading = component.render(44).join("\n").replace(/\x1b[\]_][^\x07]*\x07/g, "");
    component.handleInput("\x0f");
    component.handleInput("\r");
  }) }, request);
  assert.match(reading.replace(/\s+/g, ""), /payment-service/, reading);
});

// Pi reports a dialog that waits for the user to the terminal (OSC 7501) only when told: the title goes out, no command.
test("a question tells Pi that it waits for the user, with the title and not the command", async () => {
  const { showPrompt } = await import("../../extensions/shared/prompt-view.ts");
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  initTheme("dark");
  let told;
  const request = { id: "1", category: "command", reason: "no-command-rule", tool: "bash", title: "Pi wants to run a command", why: "No rule covers this command yet.", summary: "curl -H 'Authorization: Bearer abc'", cwd: "/p", options: [{ label: "Allow once", choice: "once" }, { label: "No", choice: "deny" }] };
  await showPrompt({ custom: (_factory, options) => { told = options; return Promise.resolve("once"); } }, request);
  assert.deepEqual(told?.blocked, { kind: "permission", message: "Pi wants to run a command" });
});

// A question about an extension's tool named only the tool; what it would do with which inputs was not shown.
test("a tool's question shows its inputs, one line each, and the folder from ~; the whole on reading; the log keeps none of it", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const visible = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const box = await machine();
  await trusting(box);
  const cwd = join(box.home, "code", "site");
  await mkdir(cwd, { recursive: true });
  const fetch = { name: "web_fetch", description: "fetch", parameters: { type: "object", properties: { url: { type: "string" }, format: { type: "string" }, note: { type: "string" } } }, sourceInfo: { source: "npm:pi-web", path: "/x/node_modules/pi-web/index.ts" } };
  const input = { url: "https://example.com/docs/getting-started", format: "markdown", note: "first line\nsecond line" };
  const pi = await startPi(box, { mode: "tui", cwd, tools: [...BUILTINS, fetch] });
  let shown;
  let narrow;
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 30 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    shown = component.render(80).map(visible);
    narrow = component.render(44).map(visible);
    component.handleInput("\r");
  });
  await pi.call("web_fetch", input);
  const text = shown.join("\n");
  assert.match(text, /url\s+https:\/\/example\.com\/docs\/getting-started/, text);
  assert.match(text, /format\s+markdown/);
  const column = (name, value) => shown.find((line) => line.includes(`${name} `))?.indexOf(value);
  assert.ok(column("url", "https") === column("format", "markdown") && column("url", "https") === column("note", "first"), "the values line up");
  assert.match(text, /second line/, "a text of several lines shows whole");
  assert.match(text, /~\/code\/site/, "the folder is written from ~");
  assert.ok(!text.includes(box.home), "not the whole home folder");
  for (const line of shown) assert.ok(line.length <= 80, line);
  // Narrow: the folder goes on its own line, whole, not broken where the title ends.
  const title = narrow.findIndex((line) => line.includes("Pi wants to use the tool web_fetch"));
  assert.equal(narrow[title + 1].trim(), "in ~/code/site", narrow.join("\n"));
  await pi.permissions.log.flush();
  assert.doesNotMatch(await logText(box), /example\.com|first line/, "the log keeps no input");

  // Without the terminal, Pi's own dialog says the same.
  const rpc = await startPi(box, { mode: "rpc", cwd, tools: [...BUILTINS, fetch], sessionId: "s2", answer: (_title, options) => options.find((option) => option.startsWith("Deny")) });
  await rpc.call("web_fetch", input);
  const heading = rpc.ui.selects.at(-1).title;
  assert.match(heading, /https:\/\/example\.com\/docs\/getting-started/);
  assert.match(heading, /second line/);
  assert.match(heading, /~\/code\/site/);
});

test("the prompt fits 80 and 120 columns and puts refusal first for dangerous commands", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already initialised or not needed */ }
  const { showPrompt } = await import("../../extensions/shared/prompt-view.ts");
  const { labelFor, title, text: { prompt } } = await import("../../extensions/permissions/copy.ts");
  const theme = { fg: (_color, text) => text, bold: (text) => text };
  const visible = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  for (const [category, suggestion, summary] of [
    ["command", { kind: "command", prefix: ["npm", "test"] }, "npm test -- --coverage --reporter=verbose --a-very-long-flag=with-a-very-long-value-that-goes-on-and-on-and-on-and-on"],
    ["dangerous", undefined, "rm -rf dist"],
    ["path", { kind: "directory", path: "/Users/someone/Development/a-project-with-a-long-name/packages/inner", access: "read-only" }, "read /Users/someone/Development/a-project-with-a-long-name/packages/inner/file.ts"],
  ]) {
    const items = category === "dangerous" ? [{ choice: "deny" }, { choice: "once" }] : [{ choice: "once" }, { choice: "session", save: [] }, { choice: "always", save: [] }, { choice: "deny" }];
    const options = items.map((item) => ({ choice: item.choice, label: labelFor(item, { category, offers: suggestion ? [suggestion] : [], files: [] }) }));
    const request = { id: "1", category, reason: "no-command-rule", tool: "bash", title: title(category, { facts: { tool: "bash" } }), why: "No rule covers this command yet.", summary, cwd: "/Users/someone/Development/foo", facts: { tool: "bash", paths: [], commands: [], network: false }, suggestion, options, delegable: false };
    let component;
    let result;
    const ui = { custom: (factory) => new Promise((resolve) => { component = factory({ requestRender() {} }, theme, {}, (value) => { result = value; resolve(value); }); }) };
    const shown = showPrompt(ui, request);
    for (const width of [80, 120]) {
      const lines = component.render(width).map(visible);
      for (const line of lines) assert.ok(line.length <= width, `${category} at ${width}: "${line}" is ${line.length} wide`);
      const text = lines.join("\n");
      assert.ok(text.includes(request.title));
      for (const option of request.options) assert.ok(text.includes(option.label.slice(0, 20)), `${category} at ${width}: option "${option.label}"`);
      // The keys, Tab (a note with the chosen answer) and Esc (deny and stop) among them, on one line: none folds onto another. The way to read
      // all of it is named only when the options leave something out: here they show it all.
      assert.ok(lines.some((line) => line.includes(category === "dangerous" ? prompt.sayWhy : prompt.addNote) && line.includes(prompt.stop)), `${category} at ${width}: the keys on one line`);
      assert.ok(!text.includes(prompt.readAll), `${category} at ${width}: nothing left out, so no key to read it all`);
    }
    component.handleInput("\r");
    assert.equal(await shown, request.options[0].choice);
    assert.equal(result, category === "dangerous" ? "deny" : "once", "Enter takes the first option");
  }
});

test("switches read on or off everywhere, never yes or no", async () => {
  const { text } = await import("../../extensions/permissions/copy.ts");
  const { sandboxText } = await import("../../extensions/permissions/sandbox-copy.ts");
  const rows = [
    text.delegate.mode, text.delegate.show, sandboxText.page.ssh,
    sandboxText.page.state,
  ];
  for (const row of rows) {
    assert.match(row(true), /\bon$/, row(true));
    assert.match(row(false), /\boff$/, row(false));
  }
  assert.deepEqual(text.page.rows.sandboxValues, ["off", "on"]);
});

// Each page is made again when it is opened and when the user comes back to it: what is read for it then is waited for
// at every key. Every row of the main page is taken, so a page added later is held to this too.
test("with nothing new in the log, opening each page of /permissions and going back reads none of it", async (t) => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  await pi.bash("ls");
  await pi.command("");
  await pi.permissions.counted();
  const read = [];
  for (const name of ["open", "readFile"]) {
    const real = fsPromises[name];
    t.mock.method(fsPromises, name, (path, ...rest) => { if (/log\.[\d-]+\.jsonl$/.test(String(path))) read.push(String(path)); return real(path, ...rest); });
  }
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const main = pi.ui.selects.at(-1).title;
  const readers = [];
  let at = -1, rows = 0, row;
  const told = () => { if (row !== undefined && read.length) readers.push(row); read.length = 0; };
  pi.ui.answer = (title, options) => {
    if (title !== main) return undefined;
    told();
    rows = options.length;
    row = options[++at];
    return row;
  };
  // A row that closes the page ends the command: the next one goes on from the row after it.
  do { row = undefined; await pi.command(""); await pi.permissions.counted(); told(); } while (at < rows);
  assert.ok(rows > 8, `${rows} rows`);
  // Its entries are the log's own; it alone reads them, when it is opened.
  assert.deepEqual(readers.map((label) => label.split(/: | {2,}/)[0]), ["Recent decisions"]);
});
