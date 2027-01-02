// The extension's one view (screen.ts: an option that changed something in place would otherwise make the whole
// page flash). Everything the extension shows in the terminal takes the place of what it showed before, in one view Pi opens
// once: Pi never draws its editor, or an empty view, between two things the extension shows. The screen is Pi's as far
// as the views meet it (support/pi-screen.mjs); the questions are the gate's, with Pi's real components and theme.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { afterEach, beforeEach, mock } from "node:test";

import { initTheme } from "@earendil-works/pi-coding-agent";

import { changeText, hold, said } from "../../extensions/shared/screen.ts";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { piScreen } from "./support/pi-screen.mjs";
import { settled, tick, until as waitUntil } from "../support/time.mjs";
import { SENDS } from "../../src/permissions/delegate/state.ts";

try { initTheme(); } catch { /* already */ }
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const text = (terminal) => terminal.shown().map(strip).join("\n");
/** Frames between the first and the last that showed something: none may be Pi's editor or an empty view. */
const gaps = (terminal) => {
  const first = terminal.frames.findIndex((frame) => !frame.editor);
  const last = terminal.frames.findLastIndex((frame) => !frame.editor);
  return terminal.frames.slice(first, last + 1).filter((frame) => frame.editor || frame.empty).length;
};
/** A view that shows `name` and answers the key it is given with `name:key`. */
const view = (name) => (_tui, _theme, _keys, done) => ({ name, render: () => [name], handleInput: (key) => done(`${name}:${key}`) });
/** Waits until the screen shows `pattern`. */
const until = (terminal, pattern) => waitUntil(() => pattern.test(text(terminal)), () => `shown: ${pattern}\n${text(terminal)}`);

// The timers are the test's, in every test here. The view waits a moment (50 ms) before it closes, for what comes next
// to take it over: on the real clock these tests asked whether this machine does the next thing in 50 ms, and a loaded
// one does not (a known limit). `pause` lets that moment pass.
beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());
const pause = async (ms = 80) => { mock.timers.tick(ms); await tick(); await tick(); };

test("one view: what a flow shows takes the place of what it showed; what answered takes no keys and stays until then", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui });
  const first = flow.context.ui.custom(view("a"));
  await tick();
  terminal.press("x");
  assert.equal(await first, "a:x");
  terminal.press("y");
  await tick();
  assert.deepEqual(terminal.shown(), ["a"], "still drawn, the key not taken");
  const second = flow.context.ui.custom(view("b"));
  await tick();
  assert.deepEqual(terminal.shown(), ["b"]);
  terminal.press("z");
  assert.equal(await second, "b:z");
  flow.end();
  assert.deepEqual(terminal.shown(), ["b"], "left drawn until the view closes");
  await pause();
  assert.ok(terminal.editorShown, "closed once no flow is left");
  assert.equal(terminal.opened, 1);
  assert.equal(gaps(terminal), 0);
});

test("one view: a flow that starts just as the last one ended takes the view over; a nested flow's last view stays until the outer one shows", async () => {
  const terminal = piScreen();
  const outer = hold({ mode: "tui", ui: terminal.ui });
  const page = outer.context.ui.custom(view("page"));
  await tick();
  terminal.press("enter");
  await page;
  // What the page's option opens: a flow of its own, inside the page's.
  const inner = hold(outer.context);
  const question = inner.context.ui.custom(view("question"));
  await tick();
  terminal.press("y");
  await question;
  inner.end();
  await pause();
  assert.deepEqual(terminal.shown(), ["question"], "not the page as it was before the answer");
  const again = outer.context.ui.custom(view("page again"));
  await tick();
  assert.deepEqual(terminal.shown(), ["page again"]);
  terminal.press("esc");
  await again;
  outer.end();
  // The next question in line, a moment later: the same view.
  const next = hold({ mode: "tui", ui: terminal.ui });
  const asked = next.context.ui.custom(view("next"));
  await tick();
  terminal.press("y");
  await asked;
  next.end();
  await pause();
  assert.equal(terminal.opened, 1, "one view throughout");
  assert.equal(gaps(terminal), 0);
});

test("one view: a question that comes while a page waits for keys is drawn over it, and the page is back once it is answered", async () => {
  const terminal = piScreen();
  const pages = hold({ mode: "tui", ui: terminal.ui });
  const page = pages.context.ui.custom(view("page"));
  await tick();
  const asking = hold({ mode: "tui", ui: terminal.ui });
  const question = asking.context.ui.custom(view("question"));
  await tick();
  assert.deepEqual(terminal.shown(), ["question"]);
  terminal.press("y");
  assert.equal(await question, "question:y", "the key went to the question");
  asking.end();
  await tick();
  assert.deepEqual(terminal.shown(), ["page"], "the page, which waits for keys, is back");
  terminal.press("esc");
  assert.equal(await page, "page:esc");
  pages.end();
  await pause();
  assert.ok(terminal.editorShown);
  assert.equal(gaps(terminal), 0);
});

test("one view: a flow that shows nothing, such as a question waiting for Approve for me, does not keep a page that was left", async () => {
  const terminal = piScreen();
  // Held as the gate holds a question's screen: it may wait long, and says when it is shown next.
  const waiting = hold({ mode: "tui", ui: terminal.ui }, { waiting: true });
  const pages = hold({ mode: "tui", ui: terminal.ui });
  const page = pages.context.ui.custom(view("page"));
  await tick();
  terminal.press("esc");
  await page;
  pages.end();
  // Another question starts waiting for Approve for me just as the page is left.
  const later = hold({ mode: "tui", ui: terminal.ui }, { waiting: true });
  await pause();
  assert.ok(terminal.editorShown, "closed although the questions still wait");
  waiting.end();
  later.end();
});

test("one view: what a flow showed and did not answer, when it shows something else, answers nothing", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui });
  const first = flow.context.ui.custom(view("a"));
  await tick();
  const second = flow.context.ui.custom(view("b"));
  assert.equal(await first, undefined);
  await tick();
  terminal.press("x");
  assert.equal(await second, "b:x");
  flow.end();
});

test("one view: what answered stops all it does at once, under what is drawn over it too, and stays drawn; it is told so once", async () => {
  const terminal = piScreen();
  const stopped = { wait: 0, page: 0, quick: 0, late: 0, left: 0, next: 0 };
  /** Like a wait's spinner: it goes on until it is told to stop. */
  const counted = (name) => (_tui, _theme, _keys, done) => ({ name, render: () => [name], handleInput: (key) => done(key), dispose: () => { stopped[name]++; } });
  const page = hold({ mode: "tui", ui: terminal.ui });
  const wait = page.context.ui.custom(counted("wait"));
  await tick();
  terminal.press("x");
  await wait;
  assert.equal(stopped.wait, 1, "stopped as it answered");
  assert.deepEqual(terminal.shown(), ["wait"], "still drawn");
  // Another flow's page over it, as /sync shows its lines after the wait: the wait, under it, does nothing more.
  const lines = hold({ mode: "tui", ui: terminal.ui });
  const over = lines.context.ui.custom(counted("page"));
  await tick();
  assert.deepEqual(terminal.shown(), ["page"]);
  terminal.press("y");
  await over;
  lines.end();
  // Answered while it is made.
  const quick = page.context.ui.custom((_tui, _theme, _keys, done) => { done("now"); return { render: () => ["quick"], dispose: () => { stopped.quick++; } }; });
  assert.equal(await quick, "now");
  await tick();
  assert.equal(stopped.quick, 1, "stopped once it is drawn");
  // A flow that ended before what it shows was made: it is stopped when it comes.
  const coming = hold({ mode: "tui", ui: terminal.ui });
  let make;
  void coming.context.ui.custom(() => new Promise((made) => { make = made; }));
  await waitUntil(() => make, "the view asked for");
  coming.end();
  make({ render: () => ["late"], dispose: () => { stopped.late++; } });
  await tick();
  assert.equal(stopped.late, 1, "stopped as it comes");
  // A flow that ended without an answer leaves its view drawn; something newer takes it away and stops it.
  const unanswered = hold({ mode: "tui", ui: terminal.ui });
  void unanswered.context.ui.custom(counted("left"));
  await tick();
  page.end();
  unanswered.end();
  assert.equal(stopped.left, 0, "drawn, not answered");
  const next = hold({ mode: "tui", ui: terminal.ui });
  void next.context.ui.custom(counted("next"));
  await tick();
  assert.equal(stopped.left, 1, "stopped when taken away");
  next.end();
  await pause();
  assert.ok(terminal.editorShown);
  assert.deepEqual(stopped, { wait: 1, page: 1, quick: 1, late: 1, left: 1, next: 1 }, "each told once, also when the view closes");
});

test("the modelled screen: a frame asked for and not drawn yet is in the frames once they are looked at, and drawn once", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui });
  let said = "a";
  void flow.context.ui.custom(() => ({ render: () => [said], handleInput: (key) => { said = key; } }));
  await settled();
  said = "b";
  terminal.screen.requestRender();
  assert.ok(terminal.saw("b"), "asked for with requestRender");
  terminal.press("c");
  const drawn = terminal.frames.length;
  assert.ok(terminal.saw("c"), "after a key");
  await settled();
  assert.equal(terminal.frames.length, drawn, "not drawn again later");
  flow.end();
  await pause();
});

test("one view: another view that took the screen meanwhile is not closed by it", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui });
  const shown = flow.context.ui.custom(view("ours"));
  await tick();
  terminal.press("x");
  await shown;
  // Another extension's dialog in the editor's place.
  const theirs = { render: () => ["theirs"] };
  terminal.screen.focusedComponent = theirs;
  flow.end();
  await pause();
  assert.equal(terminal.screen.focusedComponent, theirs, "Pi was not told to put its editor back");
});

test("one view: Pi's own text box and yes-or-no question are drawn in it, with Pi's components", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui });
  const typed = flow.context.ui.input("Command to add");
  await until(terminal, /Command to add/);
  terminal.press(..."make", "\r");
  assert.equal(await typed, "make");
  const sure = flow.context.ui.confirm("Allow every site?", "This lets commands download from any site.");
  await until(terminal, /Allow every site\?/);
  assert.match(text(terminal), /Yes[\s\S]*No/);
  terminal.press("\r");
  assert.equal(await sure, true);
  const picked = flow.context.ui.select("Which?", ["one", "two"]);
  await until(terminal, /Which\?/);
  terminal.press("\x1b[B", "\r");
  assert.equal(await picked, "two");
  flow.end();
  await pause();
  assert.equal(terminal.opened, 1);
  assert.equal(gaps(terminal), 0);
});

test("one view: where no view can be drawn, the context is as it was", () => {
  const ui = { select: async () => "x" };
  const context = { mode: "rpc", ui };
  assert.equal(hold(context).context, context);
  assert.equal(hold({ mode: "tui", ui }).context.ui, ui, "no ui.custom");
});

test("a saved text to change: where no view is drawn, Pi's editor starts with it, as Pi's own box cannot; with none, Pi's box", async () => {
  const asked = [];
  const ui = { editor: async (title, text) => { asked.push(["editor", title, text]); return `${text}!`; }, input: async (title, ...rest) => { asked.push(["input", title, ...rest]); return "typed"; } };
  const { context } = hold({ mode: "rpc", ui });
  assert.equal(await changeText(context.ui, "Instructions", "Only answer."), "Only answer.!");
  assert.equal(await changeText(context.ui, "Instructions", ""), "typed");
  assert.deepEqual(asked, [["editor", "Instructions", "Only answer."], ["input", "Instructions"]]);
  assert.equal(await changeText({ input: async () => "typed" }, "Instructions", "Only answer."), "typed", "no editor: the box, as before");
  assert.equal(await changeText(undefined, "Instructions", "x"), undefined);
});

test("a saved text to change, held in the view: the view's box starts with it and goes on after it", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui });
  const typed = changeText(flow.context.ui, "Instructions", "Only");
  await until(terminal, /Instructions/);
  assert.match(text(terminal), /Only/);
  terminal.press(..." answer.", "\r");
  assert.equal(await typed, "Only answer.");
  flow.end();
});

/** The model Approve for me asks, answering when the test says, with no harm found. */
const KEYS = ["relevant", "no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"];
const reply = () => ({ provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 300, output: 10, totalTokens: 310, cost: { total: 0.0005 } },
  answers: Object.fromEntries(KEYS.map((key) => [key, { type: "bool", probability: 0.05 }])) });
const ON = { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } };

/** Until the wait for Approve for me is on the screen: it shows 0.3 seconds after the model is asked, by the test's timers. */
const asking = async (terminal) => { await settled(); await pause(300); await until(terminal, /Approve for me is asking/); };

/** Pi in the terminal with the screen above, and a model for Approve for me that answers when told. */
async function terminalPi() {
  const box = await machine();
  await trusting(box);
  const held = [];
  const registry = {
    findOfType: (type, provider, model) => (type === "classifier" && provider === "typesafe" && model === "jev-latest" ? { provider, id: model } : undefined),
    classify: () => new Promise((resolve) => held.push(() => resolve(reply()))),
  };
  const pi = await startPi(box, { mode: "tui", modelRegistry: registry });
  const terminal = piScreen();
  pi.ui.custom = Object.assign((factory, options) => terminal.ui.custom(factory, options), { whole: true });
  return { pi, terminal, release: () => { for (const answer of held.splice(0)) answer(); } };
}

test("one view: the wait for Approve for me, Esc, the question, Tab and the box for a reason take each other's place", async () => {
  const { pi, terminal, release } = await terminalPi();
  await pi.permissions.rules.apply({ kind: "delegate", settings: ON });
  pi.say("build the app");
  const call = pi.bash("npm run build");
  await asking(terminal);
  terminal.press("\x1b");
  await until(terminal, /Allow once/);
  // The last option is Deny.
  terminal.press("\x1b[A", "\t");
  await until(terminal, /The call does not run\. Pi reads your reason\./);
  terminal.press(..."not now", "\r");
  const result = await call;
  assert.ok(result?.block, "refused");
  assert.match(result.reason, /not now/);
  release();
  await pi.permissions.gate.idle();
  await pause();
  // Opened once more for the question: only a view opened as waiting tells Pi so. Nothing shows in between.
  assert.equal(terminal.opened, 2, "the wait, then the question with its box");
  assert.equal(gaps(terminal), 0, "nothing between them");
  assert.ok(terminal.editorShown, "closed after");
});

test("one view: two questions in a row, and a question while /permissions is open, never show Pi's editor between", async () => {
  const { pi, terminal } = await terminalPi();
  const first = pi.bash("npm run build");
  const second = pi.bash("make deploy-notes");
  await until(terminal, /npm run build/);
  terminal.press("\r");
  await until(terminal, /make deploy-notes/);
  terminal.press("\r");
  assert.equal(await first, undefined);
  assert.equal(await second, undefined);
  await pause();
  assert.equal(terminal.opened, 1, "the second took the first one's view");
  assert.equal(gaps(terminal), 0);
  terminal.frames.length = 0;
  // The pages are open; a question comes; once answered, the page is back.
  const visit = pi.command("");
  await until(terminal, /Permission mode/);
  const asked = pi.bash("cargo publish --dry-run");
  await until(terminal, /cargo publish/);
  terminal.press("\r");
  assert.equal(await asked, undefined);
  await until(terminal, /Permission mode/);
  terminal.press("\x1b");
  await visit;
  await pause();
  assert.equal(gaps(terminal), 0, terminal.frames.map((frame) => (frame.editor ? "editor" : frame.empty ? "empty" : "view")).join(" "));
  assert.ok(terminal.editorShown);
});

// Each failed before its fix.
// R1. Another extension opens an overlay (Pi's showOverlay remembers what had the focus, our view, as preFocus) while
// our view is in the editor's place. Our flow ends meanwhile; closeSoon sees the focus elsewhere and does not tell Pi
// to close. The overlay closes, Pi gives the focus back to our view: an empty view in the editor's place that takes
// every key. Pi's editor never comes back.
test("an overlay of another extension over the one view: once both are gone, Pi's editor is back", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui });
  const answer = flow.context.ui.custom(view("question"));
  await tick();
  // Another extension's overlay (raw Pi ui.custom with overlay: true).
  let closeTheirs;
  void terminal.ui.custom((_tui, _theme, _keys, done) => { closeTheirs = done; return { render: () => ["theirs"], handleInput() {} }; }, { overlay: true });
  await tick();
  // Our question is answered some other way (the turn is stopped, say) and the flow ends.
  flow.end();
  await pause();
  await answer.catch(() => undefined);
  closeTheirs(undefined);
  await pause();
  assert.ok(terminal.editorShown, `Pi's editor is back (shown: ${JSON.stringify(terminal.shown())}, focus on ${terminal.screen.focusedComponent?.name ?? "our view"})`);
});

// R2. Two flows one after another, the second showing after real I/O (a file read, as the asker reads a script's head;
// as /permissions reads after the first-run guide). The view closes in between: Pi draws its editor, then a second view.
test("a flow that starts as the last one ends and shows after reading a file takes over the view", async () => {
  const terminal = piScreen();
  const first = hold({ mode: "tui", ui: terminal.ui });
  const one = first.context.ui.custom(view("first"));
  await tick();
  terminal.press("y");
  await one;
  const second = hold({ mode: "tui", ui: terminal.ui });
  first.end();
  await readFile(new URL(import.meta.url));
  const two = second.context.ui.custom(view("second"));
  await tick();
  terminal.press("y");
  await two;
  second.end();
  assert.ok(!terminal.editorShown, "the view stays for what may come next");
  await pause();
  assert.ok(terminal.editorShown, "and closes once its time has passed");
  assert.equal(terminal.opened, 1, "one view");
  assert.equal(gaps(terminal), 0, terminal.frames.map((frame) => (frame.editor ? "editor" : frame.empty ? "empty" : frame.lines[0])).join(" | "));
});

// The view closed when 50 ms had passed with nothing shown, though a flow was there that had yet to
// show its first thing; on a loaded machine that one needed longer, and Pi's editor showed between two questions. A flow
// keeps the view from the moment it holds it; the time is only for a flow that starts after the last one ended.
test("a flow that has yet to show its first thing keeps the view, however long it takes; a key meanwhile closes it and goes to Pi's editor", async () => {
  const terminal = piScreen();
  const first = hold({ mode: "tui", ui: terminal.ui });
  const one = first.context.ui.custom(view("first"));
  await tick();
  terminal.press("y");
  await one;
  const second = hold({ mode: "tui", ui: terminal.ui });
  first.end();
  await pause(60_000);
  assert.ok(!terminal.editorShown, "the view is still there after a minute");
  assert.deepEqual(terminal.shown(), ["first"], "with what the last flow left drawn");
  const two = second.context.ui.custom(view("second"));
  await tick();
  assert.deepEqual(terminal.shown(), ["second"]);
  terminal.press("y");
  await two;
  second.end();
  await pause();
  assert.ok(terminal.editorShown, "closed once no flow is left");
  assert.equal(terminal.opened, 1, "one view");
  assert.equal(gaps(terminal), 0);

  // A key while the next thing is on its way is typing: the view closes at once and Pi's editor gets the key.
  const typed = [];
  const again = piScreen();
  again.screen.focusedComponent.handleInput = (key) => typed.push(key);
  const a = hold({ mode: "tui", ui: again.ui });
  const shown = a.context.ui.custom(view("a"));
  await tick();
  again.press("y");
  await shown;
  const b = hold({ mode: "tui", ui: again.ui });
  a.end();
  again.press("x");
  await tick();
  assert.ok(again.editorShown, "closed by the key");
  assert.deepEqual(typed, ["x"], "and the key is the editor's");
  b.end();
});

test("a flow that only waits does not keep the view; once it says that it shows next, it does", async () => {
  const terminal = piScreen();
  const first = hold({ mode: "tui", ui: terminal.ui });
  const one = first.context.ui.custom(view("first"));
  await tick();
  terminal.press("y");
  await one;
  // As a question that waits for Approve for me, or behind another question.
  const waiting = hold({ mode: "tui", ui: terminal.ui }, { waiting: true });
  first.end();
  await pause();
  assert.ok(terminal.editorShown, "the view closed: nothing is on its way");
  // Its turn has come, with something to read first.
  const next = hold({ mode: "tui", ui: terminal.ui });
  const two = next.context.ui.custom(view("second"));
  await tick();
  terminal.press("y");
  await two;
  waiting.coming();
  next.end();
  await pause(60_000);
  assert.ok(!terminal.editorShown, "kept for the flow that shows next");
  const three = waiting.context.ui.custom(view("third"));
  await tick();
  assert.deepEqual(terminal.shown(), ["third"]);
  terminal.press("y");
  await three;
  waiting.end();
  await pause();
  assert.ok(terminal.editorShown);
  assert.equal(terminal.opened, 2, "one view for the first, one for the two after it");
});

// R2, through the gate: two questions in a row; the second command runs a script in the project, whose first lines the
// question reads from the disk.
test("two questions in a row, the second about a script, never show Pi's editor between", async () => {
  const box = await machine();
  await trusting(box);
  await writeFile(join(box.project, "build.sh"), "#!/bin/sh\necho build\n");
  await chmod(join(box.project, "build.sh"), 0o755);
  const pi = await startPi(box, { mode: "tui" });
  const terminal = piScreen();
  pi.ui.custom = Object.assign((factory, options) => terminal.ui.custom(factory, options), { whole: true });
  const first = pi.bash("npm run build");
  const second = pi.bash("sh ./build.sh");
  await until(terminal, /npm run build/);
  terminal.press("\r");
  // A second passes with every turn of the event loop while the second question reads its script: no time is short enough to lose the view.
  for (let turns = 0; !/build\.sh/.test(text(terminal)); turns++) { assert.ok(turns < 100_000, `the second question never showed:\n${text(terminal)}`); mock.timers.tick(1000); await tick(); }
  terminal.press("\r");
  await first; await second;
  await pause();
  assert.ok(terminal.editorShown, "closed once its time has passed");
  assert.equal(terminal.opened, 1, "the second question took the first one's view");
  assert.equal(gaps(terminal), 0, terminal.frames.map((frame) => (frame.editor ? "editor" : frame.empty ? "empty" : "view")).join(" "));
});

// R3. Another extension's dialog takes the editor's place while a page of ours waits for keys; once it is answered, Pi
// puts its editor back, not our view. A permission question that comes now must be on the screen, as it was when each
// question opened a view of its own.
test("a question after another extension's dialog took the editor's place is seen", async () => {
  const terminal = piScreen();
  const page = hold({ mode: "tui", ui: terminal.ui });
  void page.context.ui.custom(view("page"));
  await tick();
  const closeTheirs = terminal.other();
  await tick();
  closeTheirs();
  assert.ok(terminal.editorShown, "set-up: the editor is back, as after the other extension's dialog");
  const question = hold({ mode: "tui", ui: terminal.ui });
  void question.context.ui.custom(view("permission question"));
  await pause();
  assert.match(terminal.shown().join("\n"), /permission question/, "the question is on the screen");
  question.end(); page.end();
});

// R4. Whatever a flow does with Pi's own dialogs after it ended goes to Pi's own dialog in the editor's place, over the
// one view if another flow has it open: the case R3 then follows from, made by the extension itself.
test("a flow's text box after the flow ended is not Pi's own dialog over the one view", async () => {
  const terminal = piScreen();
  const page = hold({ mode: "tui", ui: terminal.ui });
  void page.context.ui.custom(view("page"));
  await tick();
  const late = hold({ mode: "tui", ui: terminal.ui });
  late.end();
  let outcome = "waits in the view";
  void late.context.ui.input("Typed after the end").then(() => { outcome = "answered"; }, (error) => { outcome = error.message; });
  await settled();
  assert.equal(outcome, "waits in the view");
  page.end();
});

test("when the pages close, what is drawn last is the last page, not a text box answered earlier", async () => {
  const terminal = piScreen();
  const pages = hold({ mode: "tui", ui: terminal.ui });
  const list = hold(pages.context);
  const first = list.context.ui.custom(view("rules list"));
  await tick();
  terminal.press("enter");
  await first;
  const typed = pages.context.ui.custom(view("text box: Command to add"));
  await tick();
  terminal.press("make");
  await typed;
  const again = list.context.ui.custom(view("rules list again"));
  await tick();
  terminal.press("esc");
  await again;
  list.end();
  pages.end();
  await new Promise((done) => process.nextTick(done));
  const frames = terminal.frames.length;
  await pause();
  const drawn = terminal.frames.slice(frames - 1).filter((frame) => !frame.editor).map((frame) => frame.lines[0]);
  assert.ok(!drawn.includes("text box: Command to add"), `drawn after the last answer: ${JSON.stringify(drawn)}`);
});

// R6, on the pages: Rules for commands, Add a rule, type "make", Esc three times. After the last Esc Pi draws the text
// box "How the command starts" again until the view closes.
test("after Add a rule and Esc out of /permissions, the text box answered earlier is not drawn again", async () => {
  const box = await machine(); await trusting(box);
  const pi = await startPi(box, { mode: "tui" });
  const terminal = piScreen();
  pi.ui.custom = Object.assign((factory, options) => terminal.ui.custom(factory, options), { whole: true });
  const visit = pi.command("");
  await until(terminal, /Rules for commands/);
  terminal.press(...Array(4).fill("\x1b[B"), "\r");
  await until(terminal, /Add a rule/);
  terminal.press("\r");
  await until(terminal, /How the command starts/);
  terminal.press(..."make", "\r");
  await until(terminal, /Commands starting with "make"/);
  terminal.press("\x1b");
  await until(terminal, /Add a rule/);
  terminal.press("\x1b");
  await until(terminal, /Permission mode/);
  const from = terminal.frames.length;
  terminal.press("\x1b");
  await visit;
  await pause();
  const after = terminal.frames.slice(from).filter((frame) => !frame.editor).map((frame) => frame.lines.map(strip).find((line) => line.trim() && !line.includes("─"))?.trim());
  assert.ok(!after.some((line) => /How the command starts/.test(line ?? "")), JSON.stringify(after));
});

// Pi tells the terminal that it waits for the user (OSC 7501) only for a view opened with `blocked`, and a view cannot be
// marked once it is open: the one view has to be opened so, or opened again, with no frame of Pi's editor between.
const waits = { blocked: { kind: "permission", message: "Pi wants to run a command" } };

test("a view that waits for the user is opened as such; one that does not is not", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui });
  void flow.context.ui.custom(view("question"), waits);
  await tick();
  assert.deepEqual(terminal.ui.opens.at(-1)?.blocked, waits.blocked);
  flow.end();
  await pause();
  const page = hold({ mode: "tui", ui: terminal.ui });
  void page.context.ui.custom(view("page"));
  await tick();
  assert.equal(terminal.ui.opens.at(-1)?.blocked, undefined);
  page.end();
  await pause();
});

test("a question after the wait for Approve for me: the view is opened again as waiting, Pi's editor never shows and keeps its text", async () => {
  const terminal = piScreen();
  terminal.editor.text = "draft";
  const flow = hold({ mode: "tui", ui: terminal.ui });
  void flow.context.ui.custom(view("thinking"));
  await tick();
  terminal.editor.text = "draft and more";
  const answer = flow.context.ui.custom(view("question"), waits);
  await tick();
  await tick();
  assert.equal(terminal.opened, 2);
  assert.deepEqual(terminal.ui.opens.at(-1)?.blocked, waits.blocked);
  assert.deepEqual(terminal.shown(), ["question"]);
  assert.equal(gaps(terminal), 0);
  terminal.press("y");
  assert.equal(await answer, "question:y");
  flow.end();
  await pause();
  assert.equal(terminal.editor.text, "draft and more");
});

test("what follows a question in its view does not open it again: the key that went on to it draws no gap", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui });
  void flow.context.ui.custom(view("question"), waits);
  await tick();
  void flow.context.ui.custom(view("say why"));
  await tick();
  assert.equal(terminal.opened, 1);
  assert.deepEqual(terminal.shown(), ["say why"]);
  flow.end();
  await pause();
});

test("a question over a page that is open: drawn on top, the page and its keys come back after it", async () => {
  const terminal = piScreen();
  const page = hold({ mode: "tui", ui: terminal.ui });
  const picked = page.context.ui.custom(view("page"));
  await tick();
  const question = hold({ mode: "tui", ui: terminal.ui });
  const answer = question.context.ui.custom(view("question"), waits);
  await tick();
  await tick();
  assert.deepEqual(terminal.shown(), ["question"]);
  assert.deepEqual(terminal.ui.opens.at(-1)?.blocked, waits.blocked);
  terminal.press("y");
  assert.equal(await answer, "question:y");
  question.end();
  await tick();
  assert.deepEqual(terminal.shown(), ["page"]);
  terminal.press("p");
  assert.equal(await picked, "page:p");
  page.end();
  await pause();
});

test("an overlay cannot report waiting, and a question in one is shown all the same", async () => {
  const terminal = piScreen();
  const flow = hold({ mode: "tui", ui: terminal.ui }, { over: true });
  void flow.context.ui.custom(view("question"), waits);
  await tick();
  assert.equal(terminal.opened, 1);
  assert.equal(terminal.ui.opens.at(-1)?.blocked, undefined);
  assert.equal(terminal.ui.opens.at(-1)?.overlay, true);
  flow.end();
  await pause();
});

test("through the gate: a question tells Pi that it waits, after the wait for Approve for me too, which does not", async () => {
  const { pi, terminal, release } = await terminalPi();
  await pi.permissions.rules.apply({ kind: "delegate", settings: ON });
  pi.say("build the app");
  const call = pi.bash("npm run build");
  await asking(terminal);
  assert.equal(terminal.ui.opens.at(-1)?.blocked, undefined, "the model decides; nobody is waited for");
  terminal.press("\x1b");
  await until(terminal, /Allow once/);
  assert.deepEqual(terminal.ui.opens.at(-1)?.blocked, { kind: "permission", message: "Pi wants to run a command" });
  assert.equal(gaps(terminal), 0);
  terminal.press("\x1b");
  release();
  await call;
  await pause();
});

// What a page says with notify while it is open waits for that page's next list or box drawn in the view; no other
// flow's list shows it. What it never drew by the time it ended goes to Pi's chat then, even while another flow stays
// open (a permission question waiting for Approve for me), so nothing said is lost or shown late in another page.
test("what a flow says waits for its own next list; never drawn, it goes to Pi's chat when that flow ends", async () => {
  try { initTheme(); } catch { /* already */ }
  const terminal = piScreen();
  const waiting = hold({ mode: "tui", ui: terminal.ui }, { waiting: true });
  const page = hold({ mode: "tui", ui: terminal.ui });
  const other = hold({ mode: "tui", ui: terminal.ui });
  void waiting.context.ui.custom(view("waiting"));
  await settled();
  // A list of the page is a flow held from the page's own: what the page says is for it, and its end leaves the rest.
  const list = hold(page.context);
  page.context.ui.notify("Kept.", "info");
  assert.deepEqual(said(list.context.ui), [{ message: "Kept.", type: "info" }]);
  page.context.ui.notify("Saved.", "info");
  list.end();
  assert.deepEqual(terminal.ui.notices, [], "left for the page's next list");
  // Another flow's list does not take it.
  assert.deepEqual(said(other.context.ui), []);
  other.end();
  assert.deepEqual(terminal.ui.notices, []);
  page.end();
  assert.deepEqual(terminal.ui.notices, ["Saved."], "in the chat once its page ended, with a flow still open");
  waiting.end();
  await settled();
  assert.deepEqual(terminal.ui.notices, ["Saved."]);
});

test("piScreen.close keeps pressing Esc across an async subprocess gap after a wait stops, and surfaces a page error", async () => {
  mock.timers.reset();
  const terminal = piScreen();
  const page = (async () => {
    const flow = hold({ mode: "tui", ui: terminal.ui });
    try {
      await flow.context.ui.custom(view("waiting"));
      // Subprocess gap (not an FSReq): settled() returns before it exits, while the view stays non-live.
      await new Promise((done, fail) => execFile(process.execPath, ["-e", ""], (error) => (error ? fail(error) : done())));
      await flow.context.ui.custom(view("location"));
      await flow.context.ui.custom(view("main"));
      return "done";
    } finally {
      flow.end();
    }
  })();
  await waitUntil(() => /waiting/.test(text(terminal)), "the wait opened");
  assert.equal(await terminal.close(page), "done");
  assert.ok(terminal.editorShown);

  const failing = piScreen();
  const broken = (async () => {
    const flow = hold({ mode: "tui", ui: failing.ui });
    try {
      await flow.context.ui.custom(view("broken"));
      throw new Error("boom");
    } finally {
      flow.end();
    }
  })();
  await waitUntil(() => /broken/.test(text(failing)), "the broken page opened");
  await assert.rejects(() => failing.close(broken), /boom/);
});
