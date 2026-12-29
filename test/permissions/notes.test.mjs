// A note typed with the answer to a question: with a no it is the reason the model is given; with a yes to this one
// call the model gets it as a message once the call has run, never in the call's result.
import assert from "node:assert/strict";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createAgentSession, DefaultResourceLoader, initTheme, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER } from "@earendil-works/pi-tui";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";

import { showPrompt } from "../../extensions/shared/prompt-view.ts";
import { toModel } from "../../extensions/permissions/model-copy.ts";
import { noteRenderer } from "../../extensions/shared/note-view.ts";
import { words } from "../../extensions/shared/copy.ts";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { writeSettings } from "./support/settings.mjs";
import { temporarySync } from "../support/temporary.mjs";

initTheme("dark");
const allowed = (result) => assert.equal(result, undefined);
const blockedWith = (result, pattern) => { assert.equal(result?.block, true); assert.match(result.reason, pattern); };
const UP = "\x1b[A", DOWN = "\x1b[B", TAB = "\t", ENTER = "\r", ESC = "\x1b", PASTE = (text) => `\x1b[200~${text}\x1b[201~`;
const visible = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const theme = { fg: (_color, value) => value, bold: (value) => value };
const { prompt } = words;

/** The prompt in a terminal of `rows` lines: `press` gives it keys, `screen` is what it draws. */
function opened({ rows = 30, options = [{ choice: "once", label: "Allow once" }, { choice: "always", label: "Always allow" }, { choice: "deny", label: "Deny" }], keys, ...more } = {}) {
  let view;
  const answer = showPrompt({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows } }, theme, undefined, resolve); }) }, { title: "Run a command", summary: "npm test", why: "No rule covers this command.", cwd: "/work", tool: "bash", options, ...more }, undefined, keys);
  return { answer, view, press: (...data) => { for (const one of data) view.handleInput(one); }, screen: (width = 80) => view.render(width).map(visible) };
}
const shows = (lines, words) => lines.some((line) => line.includes(words));

test("the keys at the bottom say what Tab does for the option chosen, and the box says when Pi reads what is typed", () => {
  const asked = opened();
  assert.ok(shows(asked.screen(), `tab ${prompt.addNote}`), asked.screen().join("\n"));
  asked.press(DOWN);
  assert.ok(!shows(asked.screen(), "tab "), "an answer that lasts takes no note");
  asked.press(TAB);
  assert.ok(!shows(asked.screen(), prompt.noteHelp) && !shows(asked.screen(), prompt.whyHelp));
  asked.press(DOWN);
  assert.ok(shows(asked.screen(), `tab ${prompt.sayWhy}`));
  asked.press(TAB);
  assert.ok(shows(asked.screen(), prompt.whyHelp));
  assert.ok(shows(asked.screen(), `enter ${prompt.deny}`) && shows(asked.screen(), prompt.back) && !shows(asked.screen(), prompt.choose));
  asked.press(ESC, UP, UP, TAB);
  assert.ok(shows(asked.screen(), prompt.noteHelp));
  assert.ok(shows(asked.screen(), `enter ${prompt.allow}`));
});

test("a question whose call Pi makes again says so in the box, for a yes only", () => {
  const asked = opened({ noteHelp: "Pi reads your note, then makes this call again." });
  asked.press(TAB);
  assert.ok(shows(asked.screen(), "makes this call again") && !shows(asked.screen(), prompt.noteHelp));
  asked.press(ESC, UP, TAB);
  assert.ok(shows(asked.screen(), prompt.whyHelp));
});

test("the note goes with the answer; nothing typed, or only spaces, is the plain answer", async () => {
  for (const [keys, expected] of [
    [[TAB, PASTE("only the unit tests"), ENTER], { choice: "once", note: "only the unit tests" }],
    [[UP, TAB, PASTE("too slow"), ENTER], { choice: "deny", note: "too slow" }],
    [[TAB, ENTER], "once"],
    [[TAB, PASTE("   "), ENTER], "once"],
    [[UP, TAB, ENTER], "deny"],
    // Digits are text here, and no answer.
    [[TAB, "1", "2", ENTER], { choice: "once", note: "12" }],
  ]) {
    const asked = opened();
    asked.press(...keys);
    assert.deepEqual(await asked.answer, expected);
  }
});

test("Esc in the box goes back to the options and keeps what was typed, for either answer; Esc there stops", async () => {
  const asked = opened();
  asked.press(TAB, PASTE("wait for CI"), ESC);
  assert.ok(!shows(asked.screen(), "wait for CI"));
  asked.press(UP, TAB);
  assert.ok(shows(asked.screen(), "wait for CI"));
  asked.press(ENTER);
  assert.deepEqual(await asked.answer, { choice: "deny", note: "wait for CI" });
  const stopped = opened();
  stopped.press(TAB, ESC, ESC);
  assert.equal(await stopped.answer, "deny-stop");
});

test("on a short screen the title, the command and the box stay, at any width", () => {
  for (const rows of [10, 12, 16, 24]) for (const width of [40, 80]) {
    const asked = opened({ rows });
    asked.press(TAB, PASTE("a note"));
    const lines = asked.screen(width);
    for (const line of lines) assert.ok(line.length <= width, `${rows}x${width}: ${line}`);
    for (const what of ["Run a command", "npm test", "> a note"]) assert.ok(shows(lines, what), `${rows}x${width}: ${what}\n${lines.join("\n")}`);
  }
});

test("a long question still says how to scroll while the box is open", () => {
  const asked = opened({ rows: 16, whole: Array.from({ length: 40 }, (_, at) => `echo ${at}`).join("\n") });
  asked.press(TAB);
  asked.screen();
  assert.ok(shows(asked.screen(), prompt.scroll), asked.screen().join("\n"));
  const before = asked.screen().join("\n");
  asked.press("\x1b[6~");
  assert.notEqual(asked.screen().join("\n"), before);
});

test("the message names a call by its first line", () => {
  assert.equal(toModel.note("cat <<X\n# title\nX", "ok"), "The user allowed this call and added a note: cat <<X …\n\nok");
  assert.equal(toModel.note("x".repeat(200), "ok").split("\n")[0].length, 45 + 120);
});

test("while the box is open the text cursor is in it, where an input method puts its window; else nowhere", () => {
  const asked = opened();
  asked.view.focused = true;
  const marked = () => asked.view.render(80).join("\n").includes(CURSOR_MARKER);
  assert.equal(marked(), false);
  asked.press(TAB);
  assert.equal(marked(), true);
  asked.view.focused = false;
  assert.equal(marked(), false, "not when something else has the focus");
  asked.view.focused = true;
  asked.press(ESC);
  assert.equal(marked(), false);
});

test("in the chat a note has a title in the user's words, the call and the note; another message is left to Pi", () => {
  const colors = { fg: (_color, value) => value, bg: (_color, value) => value, bold: (value) => value };
  const render = noteRenderer("Your note for Pi");
  const draw = (details) => render({ content: "what the model reads, in any form", details }, { expanded: false, outputPad: 1 }, colors)?.render(60).map((line) => visible(line).trim()).filter(Boolean);
  assert.deepEqual(draw({ about: ["curl http://a.b: x"], note: "one\n\ntwo: 2" }), ["Your note for Pi", "curl http://a.b: x", "one", "two: 2"]);
  assert.deepEqual(draw({ about: ["a.b", "curl -sI https://a.b", "npm test"], note: "use the mirror" }), ["Your note for Pi", "a.b", "curl -sI https://a.b", "npm test", "use the mirror"]);
  assert.equal(draw(undefined), undefined);
  assert.equal(draw({ about: "x", note: "y" }), undefined);
  const escaped = render({ content: "", details: { about: ["printf \x1b[31m\r"], note: "a\x1b]0;title\x07b" } }, { expanded: false, outputPad: 1 }, colors).render(60).join("\n");
  assert.doesNotMatch(escaped, /\x1b\]0|\x07|\r|\x1b\[31m/);
});

test("a question whose no is named no takes a reason as Deny does, and says in the box what its answers do", async () => {
  const asked = opened({ options: [{ choice: "once", label: "Allow until no sandbox commands are running" }, { choice: "no", label: "Deny" }], noteHelp: "It goes on.", whyHelp: "It cannot reach the site." });
  asked.press(TAB);
  assert.ok(shows(asked.screen(), "It goes on.") && !shows(asked.screen(), prompt.noteHelp));
  asked.press(ESC, DOWN);
  assert.ok(shows(asked.screen(), `tab ${prompt.sayWhy}`));
  asked.press(TAB);
  assert.ok(shows(asked.screen(), "It cannot reach the site.") && !shows(asked.screen(), prompt.whyHelp));
  assert.ok(shows(asked.screen(), `enter ${prompt.deny}`));
  asked.press(PASTE("not that one"), ENTER);
  assert.deepEqual(await asked.answer, { choice: "no", note: "not that one" });
});

// ---- The gate and the model.

const pick = (text) => (_title, options) => options.find((option) => option === text) ?? options.find((option) => option.startsWith(text));
const NOTE = "Allow once, and add a note", WHY = "Deny, and tell Pi why";
const ran = (pi, id) => pi.fire("tool_result", { toolName: "bash", toolCallId: id, isError: false, content: [] });

test("a note with a yes is sent once the call has run, once, as a message that names the call", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: pick(NOTE) });
  pi.ui.typed.push("leave the snapshots");
  allowed(await pi.call("bash", { command: "npm test" }, "c1"));
  assert.deepEqual(pi.sent, [], "not before it has run");
  assert.equal(pi.ui.inputs[0], "Add a note for Pi. The call runs as it is. Pi reads your note afterward.\n\nnpm test");
  ran(pi, "other");
  assert.deepEqual(pi.sent, []);
  assert.equal(await ran(pi, "c1"), undefined, "Pi's result stays as it is");
  ran(pi, "c1");
  assert.deepEqual(pi.sent, [{ customType: "permissions-note", content: "The user allowed this call and added a note: npm test\n\nleave the snapshots", details: { about: ["npm test"], note: "leave the snapshots" }, display: true, options: { triggerTurn: false } }]);
  assert.equal(pi.permissions.log.recent().at(-1).answer, "once");
  await pi.permissions.log.flush();
});

test("a call that never ran takes its note with it, and a plain yes sends nothing", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: pick(NOTE) });
  pi.ui.typed.push("a note", "");
  allowed(await pi.call("bash", { command: "npm test" }, "c1"));
  await pi.fire("agent_end", {});
  ran(pi, "c1");
  allowed(await pi.call("bash", { command: "cargo build" }, "c2"));
  ran(pi, "c2");
  assert.deepEqual(pi.sent, []);
});

test("a later call with the same id, blocked or allowed plainly, does not take an earlier note", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: pick(NOTE) });
  pi.ui.typed.push("a note", "");
  allowed(await pi.call("bash", { command: "npm test" }, "c1"));
  // Another extension blocked it: no result. The next turn's call has its id.
  allowed(await pi.call("bash", { command: "cargo build" }, "c1"));
  ran(pi, "c1");
  assert.deepEqual(pi.sent, []);
});

test("the same call twice: the note goes with the one it was typed for", async () => {
  const box = await machine();
  await trusting(box);
  let asked = 0;
  const pi = await startPi(box, { answer: (...given) => pick(asked++ ? "Allow once" : NOTE)(...given) });
  pi.ui.typed.push("a note");
  const both = await Promise.all([pi.call("bash", { command: "npm test" }, "c1"), pi.call("bash", { command: "npm test" }, "c2")]);
  both.forEach((result) => allowed(result));
  assert.equal(pi.ui.selects.length, 2, "each is asked about");
  ran(pi, "c2");
  assert.equal(pi.sent.length, 0);
  ran(pi, "c1");
  assert.equal(pi.sent.length, 1);
});

test("in a plain dialog, leaving the box goes back to the question; a reason goes with the no; no box allows on a stop", async () => {
  const box = await machine();
  await trusting(box);
  const answers = [NOTE, WHY];
  const pi = await startPi(box, { answer: (_title, options) => pick(answers.shift())(_title, options) });
  pi.ui.typed.push(undefined, "not now");
  blockedWith(await pi.bash("npm test"), /The user said no\. Their reason: not now\./);
  assert.equal(pi.ui.selects.length, 2);
  assert.equal(pi.ui.inputs[1], "Tell Pi why you deny this. Pi reads your answer before it continues.\n\nnpm test");
  assert.deepEqual(pi.sent, []);
  const stop = new AbortController();
  pi.context.signal = stop.signal;
  pi.ui.answer = pick(NOTE);
  pi.ui.input = async () => { stop.abort(); return undefined; };
  blockedWith(await pi.bash("make"), /The user cancelled the question/);
  assert.equal(pi.permissions.log.recent().at(-1).answer, "cancel");
});

test("in the terminal, the note reaches the model with a yes and with a no", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { mode: "tui" });
  const pressing = (...keys) => { pi.ui.custom = (factory) => new Promise((resolve) => { const view = factory({ requestRender() {} }, theme, undefined, resolve); for (const key of keys) view.handleInput(key); }); };
  pressing(TAB, PASTE("then lint"), ENTER);
  allowed(await pi.call("bash", { command: "npm test" }, "c1"));
  ran(pi, "c1");
  assert.match(pi.sent[0].content, /npm test\n\nthen lint$/);
  pressing(UP, TAB, PASTE("run only the unit tests"), ENTER);
  const result = await pi.bash("cargo build");
  blockedWith(result, /The user said no\. Their reason: run only the unit tests\. Do not try/);
  assert.equal(result.terminate, undefined, "the turn goes on");
  pressing(UP, TAB, ENTER);
  blockedWith(await pi.bash("make"), /The user said no\. Do not try/);
  assert.equal(pi.permissions.log.recent().at(-1).answer, "deny");
});

test("a note does not count as a message of the user: a stop stays", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: pick("Deny, and stop") });
  assert.equal((await pi.bash("npm test")).terminate, true);
  pi.fire("message_start", { message: { role: "custom", customType: "permissions-note", content: "x", display: true } });
  blockedWith(await pi.bash("make"), /stopped this turn/);
});

test("in a real Pi, calls made together: each note comes as a message after their results, before the model's next answer", async () => {
  const root = realpathSync(temporarySync("plp-notes-pi-"));
  const agentDir = join(root, "agent"), project = join(root, "project");
  mkdirSync(project, { recursive: true });
  writeSettings(join(agentDir, "pi-lot-pack"), { level: "balanced", rules: { directories: [{ path: project, access: "read-and-change" }] } });
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const faux = fauxProvider({ provider: "plp-notes", models: [{ id: "scripted" }], tokensPerSecond: 100000 });
  const credentials = { read: async () => undefined, list: async () => [], modify: async (_id, change) => change(undefined), delete: async () => {} };
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.create(project, agentDir);
  const resourceLoader = new DefaultResourceLoader({ cwd: project, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: [new URL("../../extensions/permissions/index.ts", import.meta.url).pathname] });
  await resourceLoader.reload();
  const sessionManager = SessionManager.create(project, join(root, "sessions"));
  const { session: pi } = await createAgentSession({ cwd: project, agentDir, modelRuntime, model: faux.getModel(), resourceLoader, settingsManager, sessionManager });
  const errors = [];
  const typed = ["leave the snapshots", "then lint"];
  const ui = new Proxy({ select: async (title, options) => pick(NOTE)(title, options), input: async () => typed.shift() }, { get: (target, key) => target[key] ?? (() => undefined) });
  try {
    await pi.bindExtensions({ mode: "rpc", uiContext: ui, onError: (error) => errors.push(error) });
    let heard;
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("bash", { command: "node -e 'console.log(1)'" }), fauxToolCall("bash", { command: "python3 -c 'print(2)'" })], { stopReason: "toolUse" }),
      (context) => { heard = context.messages; return fauxAssistantMessage("done"); },
    ]);
    await pi.prompt("go");
    assert.deepEqual(errors, []);
    const last = heard.slice(-4);
    assert.deepEqual(last.map((message) => message.role), ["toolResult", "toolResult", "user", "user"], JSON.stringify(heard));
    const notes = last.slice(2).map((message) => JSON.stringify(message.content)).join("\n");
    assert.match(notes, /added a note: node[^\n]*leave the snapshots/);
    assert.match(notes, /added a note: python3[^\n]*then lint/);
    assert.doesNotMatch(JSON.stringify(last.slice(0, 2)), /snapshots|lint/);
    const kept = sessionManager.getEntries().find((entry) => entry.type === "custom_message" && entry.customType === "permissions-note");
    assert.ok(kept, "kept in the session");
    // Drawn from what the session kept, as when it is opened again.
    const drawn = pi.extensionRunner.getMessageRenderer("permissions-note")(kept, { outputPad: 1 }, { fg: (_c, v) => v, bg: (_c, v) => v, bold: (v) => v }).render(40).map((line) => visible(line).trim());
    assert.equal(drawn[1], "Your note for Pi");
    assert.ok(drawn.includes(kept.details.about[0]) && drawn.includes(kept.details.note), JSON.stringify(kept));
  } finally {
    await pi.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    pi.dispose();
    if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before;
  }
});
