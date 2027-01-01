// The pages and lists of the terminal view, each as what must hold, drawn with the real views.
import assert from "node:assert/strict";
import test from "node:test";
import { nextTurn, stays, until } from "../support/time.mjs";

import { initTheme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER } from "@earendil-works/pi-tui";

import { frame, roomOf } from "../../extensions/shared/frame.ts";
import { showList } from "../../extensions/shared/list-view.ts";
import { showPrompt } from "../../extensions/shared/prompt-view.ts";
import { HELP, why } from "../../extensions/permissions/copy.ts";
import { sandboxText } from "../../extensions/permissions/sandbox-copy.ts";
import { HARM_QUESTIONS } from "../../src/permissions/delegate/judge.ts";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { putSandbox } from "./support/settings.mjs";
import { underMutation } from "../support/mutation.mjs";

try { initTheme(); } catch { /* already */ }
const plain = { fg: (_color, text) => text, bold: (text) => text };
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b_[^\x07]*\x07/g, "");
const open = (title, items, actions, options = {}, rows = 24) => {
  let view;
  const picked = showList({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows } }, plain, {}, resolve); }) }, title, items, actions, options);
  return { view, picked, screen: () => view.render(80).map(strip).join("\n") };
};

const roundOf = (...looks) => ({ looks: () => looks, watch: () => () => undefined });
test("a page's room on a 24-line screen under Pi's own footer is 19 lines: Pi keeps a line of the conversation, the blank line above the input box and three of footer", () => {
  // Pi 1.5.0: chat-viewport.js keeps the conversation at least one line; footer.js draws two lines and one for statuses.
  // Pages below are checked against roomOf, so this number is what keeps them from being a line too tall.
  assert.equal(roomOf({ terminal: { rows: 24 } }), 19);
  assert.equal(roomOf({ terminal: { rows: 10 } }), 5);
});

test("frame: blank lines and borders go before the text scrolls", () => {
  const border = "─".repeat(10);
  const text = ["a", "b", "c", "d"];
  const fitted = frame([border, "Title"], text, ["→ item", "keys", border], 7, 0, () => "position");
  assert.deepEqual(fitted.lines, ["Title", ...text, "→ item", "keys"]);
  assert.equal(fitted.shown, 4);
});

test("the question, the options and the keys stay however long the text is", () => {
  const body = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n");
  const { view, screen } = open(`Agree?\n${body}`, ["Let it answer", "Cancel"], []);
  for (let step = 0; step < 12; step++) {
    const shown = screen();
    assert.ok(shown.split("\n").length <= roomOf({ terminal: { rows: 24 } }), shown);
    for (const part of ["Agree?", "Let it answer", "Cancel", "close", "scroll"]) assert.ok(shown.includes(part), `${part} in:\n${shown}`);
    view.handleInput("\x1b[6~");
  }
  assert.match(screen(), /line 40/);
});

test("the wheel moves the text when it scrolls, else the cursor", () => {
  const long = open(`Agree?\n${Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n")}`, ["Yes"], []);
  long.screen();
  assert.equal(long.view.handleMouse({ type: "wheel", wheelDelta: 1 }).handled, true);
  assert.match(long.screen(), /Lines 2–/);
  const short = open("Pick", ["one", "two"], []);
  short.screen();
  short.view.handleMouse({ type: "wheel", wheelDelta: 1 });
  assert.match(short.screen(), /→ two/);
});

test("frame: what can be answered stays on the shortest screens", () => {
  const { lines } = frame(["─", " title", ""], Array(30).fill("text"), ["", "→ yes", " keys", "─"], 6, 0, () => "where");
  assert.ok(lines.length <= 6);
  assert.ok(lines.includes("→ yes") && lines.includes(" keys") && lines.includes("text"));
});

test("a search that finds nothing says so, keeps away from what acts on the ticked rows, and Esc clears it first", async () => {
  let acted = false;
  const { view, picked, screen } = open("Tools", ["alpha", "beta"], [], { search: true, batch: (chosen) => [{ label: `With selected (${chosen.length})…` }] });
  view.handleInput(" ");
  for (const key of "/zz") view.handleInput(key);
  assert.match(screen(), /No matching items/);
  assert.match(screen(), /With selected \(1\)… \(1 hidden by the search\)/);
  assert.doesNotMatch(screen(), /→/, "no row has the cursor");
  view.handleInput("\r");
  void picked.then(() => { acted = true; });
  await stays(() => !acted, "Enter acts on nothing unseen", 20);
  view.handleInput("\x1b");
  assert.match(screen(), /alpha/, "the first Esc clears the search");
  view.handleInput("\x1b");
  assert.equal(await picked, undefined, "the second leaves");
});

test("in a search the terminal's cursor is in the text field, not on a row", () => {
  const { view } = open("Tools", ["alpha", "beta"], [], { search: true });
  view.focused = true;
  view.handleInput("/");
  view.handleInput("a");
  const lines = view.render(80);
  const at = lines.findIndex((line) => line.includes(CURSOR_MARKER));
  assert.ok(at !== -1 && strip(lines[at]).includes("> a"), lines.map(strip).join("\n"));
  assert.equal(lines.filter((line) => line.includes(CURSOR_MARKER)).length, 1);
});

test("a switch is a box, and Space and Enter both choose it", async () => {
  for (const key of [" ", "\r"]) {
    const { view, picked, screen } = open("Sites", ["Go", "Ruby"], [], { toggles: [true, false] });
    assert.match(screen(), /\[x\] Go/);
    assert.match(screen(), /\[ \] Ruby/);
    assert.match(screen(), /turn on or off/);
    view.handleInput(key);
    assert.deepEqual(await picked, { item: 0, key: "0" });
  }
});

test("keys that do not fit on one line break between two keys, never inside what one does", () => {
  const { screen } = open("Pick", ["alpha"], ["Go to…"], { back: "back one folder", inside: true });
  const lines = screen().split("\n");
  for (const key of ["enter choose", "← back one folder", "escape/ctrl+c first page"]) assert.ok(lines.some((line) => line.includes(key)), `${key}:\n${screen()}`);
  assert.ok(lines.every((line) => line.length <= 80), screen());
});

test("d takes a row away where the list says so, and nowhere else", async () => {
  const { view, picked, screen } = open("Rules", ["make", "npm"], [], { removable: [true, false], keys: ["r1", "r2"] });
  assert.match(screen(), /d remove/);
  view.handleInput("\x1b[B");
  assert.doesNotMatch(screen(), /d remove/);
  view.handleInput("d");
  view.handleInput("\x1b[A");
  view.handleInput("d");
  assert.deepEqual(await picked, { remove: "r1" });
  // Sent the Kitty way, as a terminal that speaks its keyboard protocol may send it.
  const kitty = open("Rules", ["make", "npm"], [], { removable: [true, false], keys: ["r1", "r2"] });
  kitty.view.handleInput("\x1b[100u");
  assert.deepEqual(await kitty.picked, { remove: "r1" });
});

test("on a row that can only be removed, Enter is not said and does nothing; d still takes it away", async () => {
  const { view, picked, screen } = open("Session", ["Folders", "npm"], [], { removable: [true, true], idle: [true, false], keys: ["folders", "npm"] });
  assert.doesNotMatch(screen(), /enter/);
  assert.match(screen(), /d remove/);
  view.handleInput("\r");
  view.handleInput("\x1b[B");
  assert.match(screen(), /enter/);
  view.handleInput("\x1b[A");
  view.handleInput("d");
  assert.deepEqual(await picked, { remove: "folders" });
});

test("p plays a row where the list says so, and the list stays; nowhere else, and not in a search", async () => {
  const heard = [];
  const { view, picked, screen } = open("Sounds", ["Kalimba", "Hum"], [], { playable: [true, false], keys: ["kalimba", "hum"], onPlay: (key) => heard.push(key) });
  assert.match(screen(), /p play/);
  view.handleInput("p");
  view.handleInput("\x1b[B");
  assert.doesNotMatch(screen(), /p play/);
  view.handleInput("p");
  assert.deepEqual(heard, ["kalimba"]);
  view.handleInput("\r");
  assert.deepEqual(await picked, { item: 1, key: "hum" });
  // In a search opened with /, p is a letter of the search: it narrows the list, and plays nothing.
  const searching = open("Sounds", ["Kalimba", "Pulses"], [], { playable: [true, true], search: true, onPlay: (key) => heard.push(key) });
  assert.match(searching.screen(), /p play/, "until the search opens");
  searching.view.handleInput("/");
  assert.doesNotMatch(searching.screen(), /p play/);
  searching.view.handleInput("p");
  assert.deepEqual(heard, ["kalimba"]);
  assert.match(searching.screen(), /Pulses/);
  assert.doesNotMatch(searching.screen(), /Kalimba/);
});

test("digits answer a question, not a dangerous one; options hold no text that a long path can cut", async () => {
  const ask = (category, extra = {}) => { let view; const answer = showPrompt({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 24 } }, plain, {}, resolve); }) }, { title: "T", why: "w", summary: "x", cwd: "/a", category, options: [{ choice: "once", label: "Allow once" }, { choice: "deny", label: "Deny" }], ...extra }); return { view, answer }; };
  const usual = ask("command");
  usual.view.handleInput("2");
  assert.equal(await usual.answer, "deny");
  const danger = ask("dangerous", { careful: true });
  danger.view.handleInput("2");
  danger.view.handleInput("\r");
  assert.equal(await danger.answer, "once", "the digit did nothing; Enter took the first");
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: () => undefined });
  await pi.call("write", { path: "/Users/someone/Library/Application Support/Some Very Long Application Name/config/x.json", content: "" });
  assert.ok(pi.ui.selects[0].options.every((option) => option.length < 40 && !option.includes("Some Very")), pi.ui.selects[0].options.join("\n"));
  assert.match(pi.ui.selects[0].title, /Some Very Long Application Name/);
});

test("one list of tools, and one row for what can be done with the ticked ones", async () => {
  const box = await machine();
  await trusting(box);
  const tools = ["alpha", "beta"].map((name) => ({ name, description: name, parameters: { type: "object", properties: {} }, sourceInfo: { source: `npm:${name}`, path: "/x" } }));
  const pi = await startPi(box, { mode: "tui", tools });
  const screens = [];
  let lists = 0;
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    lists += 1;
    const view = factory({ requestRender() {}, terminal: { rows: 30 } }, plain, {}, resolve);
    screens.push(view.render(90).map(strip).join("\n"));
    for (const key of lists === 1 ? [" ", "\t", "\r"] : ["\x1b"]) view.handleInput(key);
  }), { lists: true });
  await pi.command("tools");
  assert.match(screens[0], /With selected \(0\) +›/);
  assert.doesNotMatch(screens[0], /Done \(|Change selected/);
  assert.match(screens[1], /Choose what to do with the selected item\s*$/m);
  assert.match(screens[1], /Change selected \(1\) +›/);
});

test("what the words say holds", () => {
  assert.doesNotMatch(why("dangerous-command"), /^This command can delete or overwrite many files\.$/);
  assert.doesNotMatch(JSON.stringify(sandboxText.page.help) + sandboxText.guide.confirm([], [], 0), /temporary folder for this session/);
  assert.match(sandboxText.site.escape, /pause the sandbox/);
  assert.doesNotMatch(HELP, / {4,}/, "no columns made of spaces, which a narrow screen breaks");
});

test("a variable name that cannot be one is said to be, and is not dropped without a word", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  pi.ui.typed.push("1 bad");
  await pi.page("", "Rules for commands", "Environment variables", "Add a variable");
  assert.match(pi.ui.notices.at(-1).message, /is not a valid variable name/);
});

test("a list shows ten items where the screen has room, and a rule that would be stored can be read in full on a short screen", async () => {
  const { screen } = open("Names", Array.from({ length: 17 }, (_, index) => `NAME_${index + 1}`), ["Add…"], {}, 40);
  assert.equal(screen().split("\n").filter((line) => /NAME_/.test(line)).length, 10);
  const path = "/Users/someone/Library/Application Support/Some Very Long Application Name/config/settings";
  let view;
  void showPrompt({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 10 } }, plain, {}, resolve); }) }, { title: "T", why: "w", summary: "x", cwd: "/a", remember: [`reading and changing files in ${path}`], options: [{ choice: "once", label: "Allow once" }, { choice: "deny", label: "Deny" }] });
  const pages = [];
  for (let page = 0; page < 12; page++) { pages.push(view.render(80).map(strip).join("\n")); view.handleInput("\x1b[6~"); }
  for (const part of ["reading and changing files in", "Some Very Long Application", "config/settings"]) assert.ok(pages.join("\n").includes(part), part);
});

/** A page's list on the model of Pi's screen: what it shows, and the keys. */
const onScreen = async () => {
  const { piScreen } = await import("./support/pi-screen.mjs");
  const { dialogs } = await import("../../extensions/shared/dialog.ts");
  const terminal = piScreen();
  const notices = [];
  const ui = Object.create(terminal.ui, { notify: { value: (message) => notices.push(message) } });
  const shown = () => (terminal.frames.at(-1)?.lines ?? []).map(strip).join("\n");
  return { terminal, notices, shown, dialogs: (seen) => dialogs({ mode: "tui", ui }, { fresh: async () => undefined, seen }) };
};

test("← goes back one page and Esc to the first at once, each said in the keys; a question's Esc only closes it; on the first page Esc closes", async () => {
  const { terminal, shown, dialogs } = await onScreen();
  const page = dialogs(() => undefined);
  const drawn = [];
  const answers = [];
  const ask = async () => { answers.push(await page.ask(() => ({ title: "Sure?", actions: [{ id: "yes", label: "Yes" }] }))); };
  const third = () => page.list(() => { drawn.push("Third"); return { title: "Third", items: [{ id: "ask", label: "Ask", act: ask }] }; });
  const second = () => page.list(() => { drawn.push("Second"); return { title: "Second", items: [{ id: "third", label: "Open third", opens: true, act: third }] }; });
  const visit = page.list(() => { drawn.push("First"); return { title: "First", items: [{ id: "second", label: "Open second", opens: true, act: second }] }; });
  const on = (title) => until(() => shown().includes(title), title);
  await on("First");
  assert.ok(!shown().includes("←") && !shown().includes("first page") && shown().includes("ctrl+c close"), shown());
  terminal.press("\r");
  await on("Second");
  terminal.press("\r");
  await on("Third");
  assert.ok(shown().includes("← back") && shown().includes("first page"), shown());
  terminal.press("\r");
  await on("Sure?");
  terminal.press("\x1b");
  await until(() => answers.length === 1, "the question closed");
  assert.equal(answers[0], undefined);
  await on("Third");
  terminal.press("\x1b[D");
  await on("Second");
  terminal.press("\r");
  await on("Third");
  const before = drawn.length;
  terminal.press("\x1b");
  await on("First");
  assert.deepEqual(drawn.slice(before), ["First"], "Second is not shown on the way");
  terminal.press("\x1b");
  await visit;
});

test("← on a question goes back to the list that opened it, choosing nothing; on one that no list opened it does nothing, and Esc says close", async () => {
  const { terminal, shown, dialogs } = await onScreen();
  const page = dialogs(() => undefined);
  const did = [];
  const ask = () => page.ask(() => ({ title: "Sure?", actions: [{ id: "yes", label: "Yes", act: () => { did.push("yes"); } }] }));
  const on = (title) => until(() => shown().includes(title), title);
  const visit = page.list(() => ({ title: "First", items: [{ id: "ask", label: "Ask", opens: true, act: async () => { did.push(await ask()); } }] }));
  await on("First");
  terminal.press("\x1b[C");
  await on("Sure?");
  assert.ok(shown().includes("←/escape/ctrl+c back"), shown());
  terminal.press("\x1b[D");
  await on("First");
  assert.deepEqual(did, [undefined]);
  terminal.press("\x1b");
  await visit;
  const alone = ask();
  await on("Sure?");
  assert.ok(shown().includes("escape/ctrl+c close") && !shown().includes("←"), shown());
  terminal.press("\x1b[D", "\r");
  assert.equal(await alone, "yes", "← left it open for Enter");
});

test("Esc to the first page does not show a list that a page opens after the one it opened ended", async () => {
  const { terminal, shown, dialogs } = await onScreen();
  const page = dialogs(() => undefined);
  const drawn = [];
  const list = (title, act) => page.list(() => { drawn.push(title); return { title, items: [{ id: "open", label: "Open", opens: true, act }] }; });
  // As the sync's Add a file or folder: when the folders close, the page opens them again.
  const again = async () => { await list("Inner", () => undefined); await list("Again", () => undefined); };
  const visit = list("First", () => list("Second", again));
  const on = (title) => until(() => shown().includes(title), title);
  await on("First");
  terminal.press("\r");
  await on("Second");
  terminal.press("\r");
  await on("Inner");
  terminal.press("\x1b");
  await on("First");
  assert.ok(!drawn.includes("Again"), drawn.join(", "));
  terminal.press("\x1b");
  await visit;
});

test("a question asked again once what it opened is done: what it opens goes back to it with ← and says so, also where no list is open; then it closes as any other", async () => {
  const { terminal, shown, dialogs } = await onScreen();
  const page = dialogs(() => undefined);
  const on = (title) => until(() => shown().includes(title), title);
  const inner = [];
  let visits = 0;
  const visit = page.ask(() => ({ title: `Asked after ${visits}`, actions: [
    { id: "list", label: "A list", again: true, act: async () => { visits++; inner.push(await page.list(() => ({ title: "The list", items: [{ id: "x", label: "x", act: () => undefined }] }))); } },
    { id: "question", label: "A question", again: true, act: async () => { visits++; inner.push(await page.ask(() => ({ title: "The other", actions: [{ id: "yes", label: "Yes" }] }))); } },
    { id: "last", label: "Last", act: async () => { inner.push(await page.ask(() => ({ title: "The end", actions: [{ id: "yes", label: "Yes" }] }))); } },
  ] }));
  await on("Asked after 0");
  assert.match(shown(), /escape\/ctrl\+c close/);
  terminal.press("\r");
  await on("The list");
  assert.match(shown(), /←\/escape\/ctrl\+c back/);
  terminal.press("\x1b[D");
  await on("Asked after 1");
  terminal.press("\x1b[B");
  terminal.press("\r");
  await on("The other");
  assert.match(shown(), /←\/escape\/ctrl\+c back/);
  terminal.press("\x1b");
  await on("Asked after 2");
  // Nothing shows again after this one: it closes, and ← does nothing.
  terminal.press("\x1b[B");
  terminal.press("\x1b[B");
  terminal.press("\r");
  await on("The end");
  assert.match(shown(), /escape\/ctrl\+c close/);
  assert.ok(!shown().includes("←"), shown());
  terminal.press("\x1b[D");
  await stays(() => shown().includes("The end"), "← closed it");
  terminal.press("\r");
  assert.equal(await visit, "last");
  assert.deepEqual(inner, [undefined, undefined, "yes"]);
});

test("the same question about several things: one that is gone is passed, and going back ends them with the answers given", async () => {
  const { terminal, shown, dialogs } = await onScreen();
  const on = (title) => until(() => shown().includes(title), title);
  const asked = [];
  const answers = dialogs(() => undefined).each(["a", "gone", "b", "c", "d"], (one) => { asked.push(one); return one === "gone" ? undefined : { title: `About ${one}`, actions: [{ id: "yes", label: "Yes" }, { id: "later", label: "Later" }] }; });
  await on("About a");
  terminal.press("\r");
  await on("About b");
  terminal.press("\x1b[B");
  terminal.press("\r");
  await on("About c");
  terminal.press("\x1b");
  assert.deepEqual([...await answers], [["a", "yes"], ["b", "later"]]);
  assert.ok(!asked.includes("d"));
});

// In Pi each extension loads its own copy of the shared files; here the copy is another module of the same file.
test("a question that another extension asks from a page's list goes back to that list with ←", async () => {
  const { piScreen } = await import("./support/pi-screen.mjs");
  const { hold } = await import("../../extensions/shared/screen.ts");
  const mine = await import("../../extensions/shared/dialog.ts");
  const other = await import("../../extensions/shared/dialog.ts?another-extension");
  assert.notEqual(mine.dialogs, other.dialogs, "two copies");
  const terminal = piScreen();
  const shown = () => (terminal.frames.at(-1)?.lines ?? []).map(strip).join("\n");
  const kept = { fresh: async () => undefined, seen: () => undefined };
  const page = hold({ mode: "tui", ui: terminal.ui });
  const answers = [];
  const visit = mine.dialogs(page.context, kept).list(() => ({ title: "Page", items: [{ id: "ask", label: "Ask", opens: true, act: async () => {
    const flow = hold(page.context);
    try { answers.push(await other.dialogs(flow.context, kept).ask(() => ({ title: "Sure?", actions: [{ id: "yes", label: "Yes" }] }))); } finally { flow.end(); }
  } }] }));
  await until(() => shown().includes("Ask"), "the page");
  terminal.press("\r");
  await until(() => shown().includes("Sure?"), "the question");
  assert.match(shown(), /←\/escape\/ctrl\+c back/);
  terminal.press("\x1b[D");
  await until(() => answers.length === 1 && shown().includes("Ask"), "the page again");
  assert.deepEqual(answers, [undefined]);
  terminal.press("\x1b");
  await visit;
  page.end();
});

test("Esc to the first page does not ask again a question that a list it opened ended; the question opens its list again after", async () => {
  const { terminal, shown, dialogs } = await onScreen();
  const page = dialogs(() => undefined);
  const drawn = [];
  // As a tool's result: shown again once what it opened is done.
  const result = async () => {
    for (;;) {
      let again = false;
      await page.ask(() => { drawn.push("Result"); return { title: "Result", actions: [{ id: "change", label: "Change", opens: true, act: async () => { await page.list(() => { drawn.push("Inner"); return { title: "Inner", items: [{ id: "x", label: "x" }] }; }); again = true; } }] }; });
      if (!again) return;
    }
  };
  const visit = page.list(() => { drawn.push("First"); return { title: "First", items: [{ id: "open", label: "Open", opens: true, act: () => page.list(() => ({ title: "Second", items: [{ id: "result", label: "See result", opens: true, act: result }] })) }] }; });
  const on = (title) => until(() => shown().includes(title), title);
  await on("First");
  terminal.press("\r");
  await on("Second");
  terminal.press("\r");
  await on("Result");
  terminal.press("\r");
  await on("Inner");
  const before = drawn.length;
  terminal.press("\x1b");
  await on("First");
  assert.deepEqual(drawn.slice(before), ["First"], "the result is not shown again on the way");
  // Nothing is left going back: the next lists open.
  terminal.press("\r");
  await on("Second");
  terminal.press("\r");
  await on("Result");
  terminal.press("\r");
  await on("Inner");
  terminal.press("\x1b[D");
  await on("Result");
  terminal.press("\x1b");
  await on("Second");
  terminal.press("\x1b");
  await on("First");
  terminal.press("\x1b");
  await visit;
});

test("d does not take away a rule another window changed since it was shown, and says so; the cursor goes to the next row", async () => {
  const { terminal, notices, shown, dialogs } = await onScreen();
  let rows = ["aaa ask", "bbb ask", "ccc ask"];
  const removed = [];
  const visit = dialogs(() => rows.join()).list(() => ({ title: "Rules", items: rows.map((label) => ({ id: label.split(" ")[0], label, opens: true, act: () => undefined, remove: () => { removed.push(label); rows = rows.filter((row) => row !== label); } })) }));
  await until(() => /→ aaa ask/.test(shown()), "the list is drawn");
  rows = ["aaa ask", "bbb ask", "ccc deny"];
  terminal.press("\x1b[B", "\x1b[B", "d");
  await until(() => notices.length > 0 && /→ ccc deny/.test(shown()), "told, and the page shows the rule as it is now");
  assert.deepEqual(removed, [], "the rule that changed stays");
  assert.equal(notices.length, 1);
  assert.match(shown(), /→ ccc deny/, "the page shows it as it is now");
  terminal.press("\x1b[A", "d");
  await until(() => removed.length > 0 && /→ ccc deny/.test(shown()), "the row above is taken away");
  assert.deepEqual(removed, ["bbb ask"]);
  assert.match(shown(), /→ ccc deny/, "the next row after a removal");
  terminal.press("\x1b");
  await visit;
});

test("an answer's words match where its rules go when a command and a folder are remembered together", async () => {
  const { labelFor } = await import("../../extensions/permissions/copy.ts");
  const always = { choice: "always", save: [] };
  const command = { kind: "command", prefix: ["frob"] };
  const folder = { kind: "directory", path: "/x", access: "read-only" };
  assert.match(labelFor(always, { category: "path", offers: [command, folder], files: [] }), /commands: this project only/);
  assert.match(labelFor(always, { category: "path", offers: [folder, command], files: [] }), /commands: this project only/);
  assert.equal(labelFor(always, { category: "command", offers: [command, { kind: "command", prefix: ["zap"] }], files: [] }), "Always allow in this project");
});

test("the folder of a scripts answer is named above the options", async () => {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.project, "tools", "deep"), { recursive: true });
  await writeFile(join(box.project, "tools", "deep", "x.sh"), "#!/bin/sh\n");
  const pi = await startPi(box, { answer: () => undefined });
  await pi.bash("bash tools/deep/x.sh");
  assert.ok(pi.ui.selects[0].options.some((option) => /scripts from this folder/.test(option)));
  assert.match(pi.ui.selects[0].title, /the scripts in \S*tools\/deep/);
});

test("with nothing the ticked rows can use, With selected says why and opens nothing", async () => {
  const { terminal, shown, dialogs } = await onScreen();
  const no = { label: () => "x", unusable: () => "You cannot change these.", act: async () => [] };
  const visit = dialogs(() => undefined).list(() => ({ title: "T", items: [{ id: "a", label: "a", opens: true, act: () => undefined }, { id: "b", label: "b", opens: true, act: () => undefined }], batch: [{ ...no, id: "one" }, { ...no, id: "two" }] }));
  await until(() => /→/.test(shown()), "the list is drawn");
  terminal.press(" ", "\t", "\r");
  await until(() => /You cannot change these\./.test(shown()), "why nothing can be done");
  terminal.press("\x1b");
  await visit;
});

test("with nothing found no key puts the cursor on a row but Tab", () => {
  const { view, screen } = open("Tools", ["alpha", "beta"], [], { search: true, batch: () => [{ label: "With selected…" }] });
  view.handleInput("/");
  view.handleInput("z");
  view.handleInput("\x1b[B");
  assert.doesNotMatch(screen(), /→/);
  view.handleMouse({ type: "wheel", wheelDelta: 1 });
  assert.doesNotMatch(screen(), /→/);
});

test("on a short screen the row the cursor is on stays in view with text above it", () => {
  const { view, screen } = open(`T\n${Array.from({ length: 10 }, (_, index) => `line ${index}`).join("\n")}`, ["alpha", "beta", "gamma"], ["a1", "a2", "a3", "a4", "a5", "a6"], {}, 12);
  assert.match(screen(), /→ alpha/);
  view.handleInput("\x1b[B");
  assert.match(screen(), /→ beta/);
});

test("on 24 rows the main page keeps its groups, ten rows, its help and its keys", () => {
  const items = Array.from({ length: 10 }, (_, i) => `Row ${i}`);
  const { screen } = open("Permissions", items, [], { groups: items.map((_, i) => (i % 3 ? undefined : `Group ${i}`)).map((group, i) => (i < 9 ? group : undefined)), descriptions: items.map(() => "What it is for."), columns: items.map((item) => [item, "x"]) });
  const lines = screen().split("\n");
  assert.ok(lines.length <= roomOf({ terminal: { rows: 24 } }), screen());
  for (const part of ["Group 0", "Group 6", "Row 9", "What it is for.", "close"]) assert.ok(screen().includes(part), `${part}:\n${screen()}`);
});

test("the wait in the live view does not draw itself in a loop", async () => {
  const { showLook } = await import("../../extensions/permissions/pages/look-view.ts");
  let renders = 0;
  let view;
  const transcript = { tool: "t", model: "m", state: "reading", fromToolSets: false, events: [], definitions: {}, cwd: "/", subscribe: () => () => undefined };
  void showLook({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() { renders += 1; }, terminal: { rows: 24 } }, plain, {}, resolve); }) }, roundOf(transcript));
  renders = 0;
  for (let frame = 0; frame < 5; frame++) view.render(80);
  assert.ok(renders <= 1, `${renders} requests for five frames`);
  view.handleInput("\x1b");
});

test("as narrowed: a digit gives only Allow once or Deny; what lasts longer takes the arrows and Enter", async () => {
  const ask = () => { let view; const answer = showPrompt({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 24 } }, plain, {}, resolve); }) }, { title: "T", why: "w", summary: "x", cwd: "/a", category: "command", options: [{ choice: "once", label: "Allow once" }, { choice: "session", label: "Allow for this session" }, { choice: "always", label: "Always allow" }, { choice: "scripts", label: "Always allow scripts" }, { choice: "deny", label: "Deny" }] }); return { view, answer }; };
  const once = ask();
  const shown = once.view.render(80).map(strip).join("\n");
  assert.match(shown, /1 {2}Allow once/);
  assert.match(shown, /2 {2}Deny/);
  assert.doesNotMatch(shown, /\d {2}Allow for this session|\d {2}Always allow/);
  once.view.handleInput("1");
  assert.equal(await once.answer, "once");
  const deny = ask();
  deny.view.handleInput("2");
  assert.equal(await deny.answer, "deny");
  const none = ask();
  for (const key of ["3", "4", "5"]) none.view.handleInput(key);
  none.view.handleInput("\x1b[B");
  none.view.handleInput("\r");
  assert.equal(await none.answer, "session", "the digits did nothing");
});

// D against another window, on the real stores; the walker of open-dialogs drives Pi's own dialog,
// which has no d, so this is where d meets another window.
test("d against another window: a rule whose label hides the change stays, the user is told; another change is kept", async () => {
  const { text } = await import("../../extensions/permissions/copy.ts");
  for (const [scope, rows] of [["session", "Allowed for this session only"], ["project", "Rules for commands"]]) {
    const box = await machine();
    await trusting(box);
    const pi = await startPi(box, { mode: "tui" });
    const other = await startPi(box, { sessionId: "s1" });
    for (const prefix of ["make", "zz"]) await pi.permissions.rules.apply({ kind: "add", scope, rule: { type: "command", prefix: [prefix], decision: "allow" } });
    let step = 0;
    pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
      const view = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve);
      const now = step++;
      nextTurn(async () => {
        if (now === 0) { for (let i = 0; i < 12 && !view.render(90).map(strip).some((line) => line.includes(`→ ${rows}`)); i++) view.handleInput("\x1b[B"); view.handleInput("\r"); return; }
        if (now === 1) {
          await other.permissions.rules.apply({ kind: "add", scope, rule: { type: "command", prefix: ["make"], decision: "deny" } });
          await other.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["other"], decision: "ask" } });
          view.handleInput("d");
          return;
        }
        view.handleInput("\x1b"); view.handleInput("\x1b");
      });
    }), { lists: true });
    await pi.command("");
    const commands = pi.permissions.rules.current().entries.filter((entry) => entry.rule.type === "command").map((entry) => `${entry.scope}:${entry.rule.prefix.join(" ")}:${entry.rule.decision}`);
    assert.ok(commands.includes(`${scope}:make:deny`), `${scope}: the other window's deny stays: ${commands}`);
    assert.ok(commands.includes("global:other:ask"), `${scope}: and its other rule`);
    assert.ok(pi.ui.notices.some((notice) => notice.message.startsWith(text.page.changed)), `${scope}: the user is told`);
  }
});

test("a result not saved while watched is said in the view; each heading names only the options that store what it lists", async () => {
  const { text } = await import("../../extensions/permissions/copy.ts");
  assert.match(text.investigation.notKept("t"), /could not be saved/);
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.project, "tools", "deep"), { recursive: true });
  await writeFile(join(box.project, "tools", "deep", "x.sh"), "#!/bin/sh\n");
  const pi = await startPi(box, { answer: () => undefined });
  await pi.bash("bash tools/deep/x.sh");
  const title = pi.ui.selects[0].title;
  const scripts = title.slice(title.indexOf("“Always allow scripts"));
  assert.match(scripts, /^“Always allow scripts from this folder in this project” covers:\n {2}- the scripts in \S*tools\/deep/);
  const general = title.slice(0, title.indexOf("“Always allow scripts"));
  assert.doesNotMatch(general, /the scripts in/, "not under the heading of the other answers");
  await pi.call("edit", { path: join(box.home, ".zshrc"), oldText: "a", newText: "b" });
  const config = pi.ui.selects.at(-1).title;
  assert.match(config, /“Allow changes to this file for this session” covers:/);
  assert.doesNotMatch(config, /Always allow/);
});

// No digit where one key goes past the usual guards: a file that controls what runs later, a command
// run outside the sandbox, a site question whose no pauses the sandbox.
test("narrowed again: no digit on protected configuration, outside the sandbox, or a site question", async () => {
  const { join } = await import("node:path");
  const box = await machine();
  await trusting(box);
  const asked = [];
  const { createAsker } = await import("../../extensions/permissions/asker.ts");
  const asker = createAsker(async () => ({ showPrompt: async (_ui, request) => { asked.push(request); return "deny"; } }));
  const pi = await startPi(box, { mode: "tui", responders: [asker] });
  pi.ui.custom = () => undefined;
  await pi.call("edit", { path: join(box.home, ".zshrc"), oldText: "a", newText: "b" });
  const draw = (request) => { let view; void showPrompt({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 30 } }, plain, {}, resolve); }) }, request); return view; };
  // The digit at its option, and the keys that name both: whole, as a folder's name may hold "1/2".
  const digits = [/1 {2}Allow once/, /enter\/1\/2 choose/];
  const drawn = (request) => draw(request).render(80).map(strip).join("\n");
  for (const digit of digits) assert.doesNotMatch(drawn(asked[0]), digit, "configuration");
  // A call the model asks to run outside the sandbox, which is on.
  const other = await machine();
  await trusting(other);
  putSandbox(other.runtimeDir, { enabled: true, guided: true });
  const backend = { async initialize() {}, updateConfig() {}, async reset() {}, wrapWithSandbox: async (command) => command, getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }) };
  const sandboxed = await startPi(other, { mode: "tui", responders: [asker], sandbox: { load: async () => backend, platform: "darwin", temporary: other.temporary, run: async () => 0, environment: () => ({ PATH: process.env.PATH ?? "" }) } });
  await sandboxed.permissions.sandbox.whenStarted();
  await sandboxed.settle();
  sandboxed.ui.custom = () => undefined;
  await sandboxed.call("bash", { command: "npm test", outsideSandbox: true, outsideReason: "needs the keychain" });
  const outside = asked.at(-1);
  assert.deepEqual([outside.category, outside.title], ["command", sandboxText.sandbox.outsideTitle]);
  for (const digit of digits) assert.doesNotMatch(drawn(outside), digit, "outside the sandbox");
  await pi.bash("npm test");
  for (const digit of digits) assert.match(drawn(asked.at(-1)), digit, "a usual one has its digits");
  // What the source says, read as text: not in Stryker's runs, whose copy of the source is changed.
  if (underMutation) return;
  const { readFile } = await import("node:fs/promises");
  const sites = await readFile(new URL("../../extensions/permissions/sites.ts", import.meta.url), "utf8");
  assert.match(sites, /careful: true/, "the site question is marked");
});

// With six options, on 10 to 13 rows the question and the command went off the screen while
// Enter still answered. The options give way first: as many as fit, around the chosen one, with where it is.
test("short screens: the title and the command stay with six options; the options scroll", async () => {
  for (const rows of [10, 11, 12, 13, 16, 24]) {
    let view;
    const answer = showPrompt({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows } }, plain, {}, resolve); }) }, { title: "Pi wants to run a command", why: "No rule covers this command yet.", summary: "make deploy-everything", tool: "bash", cwd: "/a", category: "command", options: ["once", "session", "always", "scripts", "assignable", "deny"].map((choice) => ({ choice, label: `Option ${choice}` })) });
    const lines = view.render(80).map(strip);
    const shown = lines.join("\n");
    assert.ok(lines.length <= roomOf({ terminal: { rows } }), `${rows} rows: ${lines.length} lines\n${shown}`);
    for (const part of ["Pi wants to run a command", "make deploy-everything", "→", "choose"]) assert.ok(shown.includes(part), `${rows} rows: ${part}\n${shown}`);
    for (let step = 0; step < 5; step++) { view.handleInput("\x1b[B"); assert.match(view.render(80).map(strip).join("\n"), /→ .*Option/); }
    view.handleInput("\r");
    assert.equal(await answer, "deny", `${rows} rows: the last one was chosen, in view`);
  }
});

// The edges of fitting a list to the screen.
// A grid of screen sizes, kept as the property every list holds on every screen.
test("on every screen size a list draws its keys once, keeps the cursor's row, and fits", () => {
  const failures = [];
  for (const rows of [8, 10, 12, 16, 24]) for (const width of [40, 100]) for (const body of [0, 2, 40]) for (const count of [0, 2, 12]) for (const acts of [0, 3, 8]) for (const flags of [{}, { batch: true }, { search: true }, { groups: true }]) {
    const items = Array.from({ length: count }, (_, i) => `item ${i}`);
    if (!count && !acts) continue;
    const title = ["Title", ...(body ? ["", ...Array.from({ length: body }, (_, i) => `line ${i}`)] : [])].join("\n");
    const options = { ...(flags.batch ? { batch: () => [{ label: "With selected…" }] } : {}), ...(flags.search ? { search: true } : {}), ...(flags.groups ? { groups: items.map((_, i) => (i % 4 ? undefined : `G${i}`)) } : {}) };
    let view;
    void showList({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows } }, plain, {}, resolve); }) }, title, items, Array.from({ length: acts }, (_, i) => `act ${i}`), options);
    for (let step = 0; step < Math.min(count + acts + 2, 16); step++) {
      const lines = view.render(width).map(strip);
      const name = JSON.stringify({ rows, width, body, count, acts, ...flags, step });
      if (lines.length > roomOf({ terminal: { rows } })) failures.push(`too many lines ${name}`);
      if (!lines.some((line) => line.includes("→ "))) failures.push(`no cursor ${name}`);
      if (lines.filter((line) => /escape\/ctrl/.test(line)).length !== 1) failures.push(`keys not once ${name}`);
      if (!body && lines.some((line) => /pageDown/.test(line))) failures.push(`a key to scroll with no text ${name}`);
      view.handleInput("\x1b[B");
    }
  }
  const kinds = [...new Set(failures.map((failure) => failure.split(" {")[0]))];
  assert.deepEqual(kinds.map((kind) => `${kind}: ${failures.filter((failure) => failure.startsWith(kind)).length}, first ${failures.find((failure) => failure.startsWith(kind))}`), []);
});

test("on 24 rows the main page keeps its groups with a line of its own above them", () => {
  const items = Array.from({ length: 10 }, (_, i) => `Row ${i}`);
  const { screen } = open("Permissions\nFor this session only: Strict mode", items, [], { groups: items.map((_, i) => (i % 3 || i === 9 ? undefined : `Group ${i}`)), descriptions: items.map(() => "What it is for."), columns: items.map((item) => [item, "x"]) });
  for (const part of ["Group 0", "Group 3", "Group 6", "Row 9", "close"]) assert.ok(screen().includes(part), `${part}:\n${screen()}`);
});

test("a list without groups gives up its blank lines before its help: on 24 rows the help stays whole", () => {
  const items = Array.from({ length: 5 }, (_, i) => `item ${i}`);
  const { screen } = open(`Title\n${Array.from({ length: 4 }, (_, i) => `line ${i}`).join("\n")}`, items, [], { descriptions: items.map((_, i) => `Help for item ${i} that says what it is.`) });
  const lines = screen().split("\n");
  assert.ok(lines.length <= roomOf({ terminal: { rows: 24 } }), screen());
  for (const part of ["Title", "line 3", "item 4", "Help for item 0 that says what it is.", "close"]) assert.ok(screen().includes(part), `${part}:\n${screen()}`);
  assert.doesNotMatch(screen(), /…/, "nothing cut");
});

test("a text longer than a scrolling one shows is counted the same at every step: its help is not cut on a page with room for it", () => {
  const items = ["item 0", "item 1"];
  let view;
  void showList({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 24 } }, plain, {}, resolve); }) }, `Title\n${Array.from({ length: 6 }, (_, i) => `line ${i}`).join("\n")}`, items, [], { descriptions: items.map((_, i) => `Help for item ${i} that says what it is.`) });
  const lines = view.render(40).map(strip);
  assert.ok(lines.length <= roomOf({ terminal: { rows: 24 } }), lines.join("\n"));
  for (const part of ["Title", "line 5", "item 1", "Help for item 0", "close"]) assert.ok(lines.join("\n").includes(part), `${part}:\n${lines.join("\n")}`);
});

test("a text that is shown whole says no line numbers and no key to scroll", () => {
  const items = Array.from({ length: 10 }, (_, i) => `Row ${i}`);
  for (const rows of [12, 14, 16]) {
    const { screen } = open("Permissions\nFor this session only: Strict mode", items, [], { groups: items.map((_, i) => (i % 3 ? undefined : `Group ${i}`)), descriptions: items.map(() => "What it is for."), columns: items.map((item) => [item, "x"]) }, rows);
    assert.doesNotMatch(screen(), /Lines 1–1 of 1|pageDown/, `${rows} rows:\n${screen()}`);
  }
});

test("d that cannot be saved says so", async () => {
  const { chmod } = await import("node:fs/promises");
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { mode: "tui" });
  await pi.permissions.rules.apply({ kind: "add", scope: "project", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  let step = 0;
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    const view = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve);
    const now = step++;
    nextTurn(() => {
      if (now === 0) { for (let i = 0; i < 12 && !view.render(90).map(strip).some((line) => line.includes("→ Rules for commands")); i++) view.handleInput("\x1b[B"); view.handleInput("\r"); }
      else if (now === 1) view.handleInput("d");
      else { view.handleInput("\x1b"); view.handleInput("\x1b"); }
    });
  }), { lists: true });
  const { join } = await import("node:path");
  const { readdir } = await import("node:fs/promises");
  // Project rules are kept in grants.json, in the extension's own folder.
  const folder = join(box.runtimeDir, "permissions", "state");
  const files = (await readdir(folder)).filter((name) => name.endsWith(".json")).map((name) => join(folder, name));
  for (const file of files) await chmod(file, 0o444);
  await chmod(folder, 0o555);
  try { await pi.command(""); } finally { await chmod(folder, 0o755); for (const file of files) await chmod(file, 0o644); }
  assert.ok(pi.ui.notices.some((notice) => notice.type === "warning" && /not saved/.test(notice.message)), pi.ui.notices.map((notice) => notice.message).join("\n"));
});

// One option fewer adds the line that says which one is chosen, and saves nothing.
test("short screens: options are never hidden for nothing", () => {
  for (const rows of [6, 7, 8, 9, 10]) for (const count of [2, 3, 4]) {
    let view;
    void showPrompt({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows } }, plain, {}, resolve); }) }, { title: "T", why: "w", summary: "x", cwd: "/a", category: "command", options: Array.from({ length: count }, (_, i) => ({ choice: i ? "deny" : "once", label: `Option ${i}` })) });
    const lines = view.render(40).map(strip);
    const shown = lines.filter((line) => /Option \d/.test(line)).length;
    assert.ok(shown !== count - 1, `${rows} rows, ${count} options: ${shown} shown\n${lines.join("\n")}`);
  }
});

// Nor where a call may be allowed only once, or is one Approve for me did not allow.
test("narrowed once more: no digit on a once-only question", async () => {
  const box = await machine();
  await trusting(box);
  const asked = [];
  const { createAsker } = await import("../../extensions/permissions/asker.ts");
  const asker = createAsker(async () => ({ showPrompt: async (_ui, request) => { asked.push(request); return "deny"; } }));
  const registry = {
    findOfType: (type, provider, model) => (type === "classifier" ? { provider, id: model } : undefined),
    classify: async () => ({ provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { cost: { total: 0 } }, answers: Object.fromEntries(["relevant", ...HARM_QUESTIONS].map((id) => [id, { type: "bool", probability: id === "no_egress" ? 0.9 : 0.02 }])) }),
  };
  const pi = await startPi(box, { mode: "tui", responders: [asker], modelRegistry: registry });
  pi.ui.custom = () => undefined;
  await pi.bash('echo "$USER" > .env');
  assert.equal(asked[0].careful, true, JSON.stringify(asked[0]?.reason));
  // The model's ask about a call Approve for me did not allow.
  await pi.permissions.rules.apply({ kind: "delegate", settings: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  pi.say("fetch the data file");
  await pi.call("bash", { command: "curl -o data.json https://example.com/data.json" }, "call-c");
  assert.equal(asked.length, 1, "refused without a question");
  await pi.tools.find((item) => item.name === "request_approval").execute("t", { call: "call-c", reason: "needed" }, undefined, undefined, pi.context);
  assert.equal(asked.length, 2);
  let view;
  void showPrompt({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 30 } }, plain, {}, resolve); }) }, asked[1]);
  assert.match(view.render(80).map(strip).join("\n"), /Allow once/);
  assert.doesNotMatch(view.render(80).map(strip).join("\n"), /1 {2}Allow once/, "and the model's ask about a call Approve for me did not allow");
});

// With nothing typed yet, the input method's text and window went to the far right of the
// line: the cursor mark came after the line's padding.
test("the cursor of an empty search is right after the prompt, where typing starts, once / opened it", () => {
  const { view } = open("Tools", ["alpha", "beta"], [], { search: true });
  view.focused = true;
  const closed = view.render(80);
  assert.ok(!closed.some((text) => text.includes(CURSOR_MARKER)), "no search is open yet");
  // The line where the search opens says how; the keys do not say it again.
  assert.ok(closed.map(strip).some((text) => text.trim() === "type / to search"), closed.map(strip).join("\n"));
  assert.doesNotMatch(closed.map(strip).find((text) => text.includes("escape/ctrl+c")), /to search/);
  view.handleInput("/");
  const lines = view.render(80);
  const line = lines.find((text) => text.includes(CURSOR_MARKER));
  assert.ok(line, "the mark is drawn");
  assert.equal(strip(line.slice(0, line.indexOf(CURSOR_MARKER))).trimEnd(), " >", JSON.stringify(strip(line)));
  // An input method's text is the terminal's until it is chosen: nothing here can tell it has begun, so the field holds
  // no words for it to cover, as in Pi's SettingsList; the keys say that typing searches.
  assert.equal(strip(line).trim(), ">", JSON.stringify(strip(line)));
  const keys = lines.map(strip).find((text) => text.includes("escape/ctrl+c"));
  assert.match(keys, /type to search/);
});

// The groups of the main page sat too close.
test("groups have a blank line between them where the screen has room, and give it up first", () => {
  const items = Array.from({ length: 10 }, (_, i) => `Row ${i}`);
  const options = { groups: items.map((_, i) => (i % 3 || i === 9 ? undefined : `Group ${i}`)), descriptions: items.map(() => "What it is for."), columns: items.map((item) => [item, "x"]) };
  const tall = open("Permissions", items, [], options, 40).screen().split("\n").map((line) => line.trim());
  for (const group of ["Group 3", "Group 6"]) assert.equal(tall[tall.indexOf(group) - 1], "", tall.join("\n"));
  assert.equal(tall[tall.indexOf("Group 0") - 1], "", "and under the title");
  const short = open("Permissions", items, [], options, 24).screen().split("\n");
  assert.ok(short.length <= roomOf({ terminal: { rows: 24 } }), short.join("\n"));
  for (const part of ["Group 0", "Group 6", "Row 9", "close"]) assert.ok(short.join("\n").includes(part), part);
});

// What is too close together, on every kind of screen. Blank lines part what differs, as Pi's selector does.
test("spacing: a question has room inside its frame, between the command and what is said about it, and lines up with the pages", () => {
  let view;
  void showPrompt({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve); }) }, { title: "Pi wants to run a command", why: "No rule covers this.", warning: "It runs outside the sandbox.", said: "Pi says: it must.", summary: "docker ps", tool: "bash", cwd: "/a", category: "command", options: [{ choice: "once", label: "Allow once" }, { choice: "deny", label: "Deny" }] });
  const lines = view.render(80).map((line) => strip(line).trimEnd());
  const at = (text) => lines.findIndex((line) => line.includes(text));
  assert.equal(lines[1], "", "under the border");
  assert.equal(lines.at(-2), "", "above the border");
  assert.equal(lines[at("docker ps") + 1], "", "under the command");
  assert.equal(lines[at("It runs outside") + 1], "", "under what allowing it means");
  assert.equal(lines[at("Pi says") + 1], "No rule covers this.".padStart(21), "what Pi says and why stay together");
  assert.match(lines[at("Allow once")], /^ → /, "the options line up with the title");
});

test("spacing: a search stands apart from what it searches", () => {
  const { view, screen } = open("Log", ["alpha", "beta"], [], { search: true });
  view.handleInput("/");
  const lines = screen().split("\n").map((line) => line.trimEnd());
  assert.equal(lines[lines.findIndex((line) => line.includes("type to search")) + 1], "");
});

test("spacing: text of several points is in paragraphs", async () => {
  const { text } = await import("../../extensions/permissions/copy.ts");
  assert.match(sandboxText.guide.confirm(["~/.npm"], [], 1), /much less\.\n\n/);
  assert.match(text.investigation.consent(["t"], ["/x"], "m", "off"), /ask each time\.\n\n/);
  assert.match(text.delegate.consent("p", "m"), /\n\nNo file is read/);
  assert.match(text.prompt.whyTitle("x"), /continues\.\n\nx$/);
});

// One mark for a row that leads on, at the end of the line: › and no longer the dots in its words.
test("a row that opens a page ends in ›, an item, an action or one for the ticked rows; a row that does not has none", () => {
  const { view, screen } = open("Rules", ["make", "npm"], ["Add a rule…", "Stop reading"], { opens: [true, undefined], actionOpens: [true, false], batch: () => [{ label: "With selected (0)…" }] });
  const row = (text) => screen().split("\n").find((line) => line.includes(text)).trimEnd();
  assert.match(row("make"), /›$/);
  assert.doesNotMatch(row("npm"), /›/);
  assert.match(row("Add a rule"), /Add a rule +›$/);
  assert.match(row("With selected"), /With selected \(0\) +›$/);
  assert.doesNotMatch(row("Stop reading"), /›/);
  assert.doesNotMatch(screen(), /…/);
  assert.ok(screen().split("\n").every((line) => line.length <= 80));
  assert.match(screen(), /enter\/→ open/, "on a row that opens");
  view.handleInput("\x1b[B");
  assert.match(screen(), /enter choose/, "on one that does not");
});

test("on a screen with room for a few lines only, the row with the cursor stays in view, also where the keys hold an arrow", () => {
  const items = Array.from({ length: 12 }, (_, index) => `item ${index}`);
  for (const rows of [9, 10, 11, 12]) {
    const { screen } = open("Rules", items, Array.from({ length: 8 }, (_, index) => `act ${index}`), { opens: items.map(() => true), inside: true }, rows);
    assert.match(screen(), /→ item 0/, `${rows} rows:\n${screen()}`);
    assert.match(screen(), /enter\/→ open/, `${rows} rows:\n${screen()}`);
  }
});

test("in Pi's own dialog, which has no such mark, the words keep their dots", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  const [list] = await pi.page("", "Folders");
  void list;
  assert.ok(pi.ui.selects.some((dialog) => dialog.options.includes("Add a folder…")));
});

// Which tools still ask was found only by reading the whole list.
const STATES = ["Not set", "Allow", "Ask", "Deny"];
const sixTools = { items: ["ant", "bee", "cat", "dog", "eel", "fox"], stateOf: ["Not set", "Not set", "Allow", "Allow", "Allow", "Ask"] };
const rowsIn = (screen, items = sixTools.items) => items.filter((item) => new RegExp(`(→| ) (\\[.\\] )?${item}\\b`).test(screen));
test("filter: f shows the items in one state, then in the next, then all; a line says how many are in each, and leaves out a state that has none", () => {
  let kept = "none yet";
  const { view, screen } = open("Tools", sixTools.items, [], { search: true, states: STATES, stateOf: sixTools.stateOf, onState: (state) => { kept = state; } });
  assert.match(screen(), /\n +All \(6\)  Not set \(2\)  Allow \(3\)  Ask \(1\)  type f to filter *\n *\n/, screen());
  assert.deepEqual(rowsIn(screen()), sixTools.items);
  for (const [state, rows] of [["Not set", ["ant", "bee"]], ["Allow", ["cat", "dog", "eel"]], ["Ask", ["fox"]], [undefined, sixTools.items]]) {
    view.handleInput("f");
    assert.deepEqual(rowsIn(screen()), rows, screen());
    assert.equal(kept, state);
    assert.match(screen(), /All \(6\)  Not set \(2\)/, "the counts are of the whole list");
  }
});

test("filter: the state shown stands out; on a narrow screen only it is said", () => {
  let view;
  const marked = { fg: (color, text) => `<${color}>${text}</>`, bold: (text) => text };
  void showList({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 24 } }, marked, {}, resolve); }) }, "Tools", sixTools.items, [], { states: STATES, stateOf: sixTools.stateOf, state: "Allow" });
  assert.match(view.render(400).join("\n"), /<muted>Not set \(2\)<\/>  <accent>Allow \(3\)<\/>  <muted>Ask/);
  const narrow = open("Tools", sixTools.items, [], { states: STATES, stateOf: sixTools.stateOf, state: "Allow" });
  const lines = narrow.view.render(40).map(strip);
  assert.ok(lines.some((line) => /^ Allow \(3\)  type f to filter$/.test(line.trimEnd())), lines.join("\n"));
  assert.ok(lines.every((line) => line.length <= 40));
  const whole = " All (6)  Not set (2)  Allow (3)  Ask (1)  type f to filter";
  const at = (width) => narrow.view.render(width).map(strip).find((line) => line.includes("to filter")).trimEnd();
  assert.equal(at(whole.length), whole, "a line that just fits is said whole");
  assert.equal(at(whole.length - 1), " Allow (3)  type f to filter");
});

test("filter: with a search, both hold; f is a letter there; what they hide of the ticked rows is said", () => {
  const { view, screen } = open("Tools", sixTools.items, [], { search: true, states: STATES, stateOf: sixTools.stateOf, batch: (chosen) => [{ label: `Change selected (${chosen.length})…` }] });
  view.handleInput(" ");
  for (const key of ["f", "f"]) view.handleInput(key);
  assert.match(screen(), /Change selected \(1\)… \(1 hidden by the filter\)|Change selected \(1\) \(1 hidden by the filter\)/, screen());
  view.handleInput("/");
  assert.doesNotMatch(screen(), /to filter/, "the key is not offered where it types");
  view.handleInput("e");
  assert.deepEqual(rowsIn(screen()), ["eel"], "bee holds an e too, and is not set");
  assert.match(screen(), /hidden by the search and the filter/);
  view.handleInput("f");
  assert.match(screen(), /No matching items/);
  view.handleInput("\x1b");
  assert.deepEqual(rowsIn(screen()), ["cat", "dog", "eel"], "closing the search leaves the filter");
});

test("filter: the last item to leave the state shown brings all of them back, also in a list kept up to date", () => {
  let update;
  let stateOf = sixTools.stateOf;
  let kept;
  const { view, screen } = open("Tools", sixTools.items, [], { states: STATES, stateOf, state: "Ask", onState: (state) => { kept = { state }; }, live: { items: () => sixTools.items, stateOf: () => stateOf, on: (told) => { update = told; return () => undefined; } } });
  assert.deepEqual(rowsIn(screen()), ["fox"]);
  stateOf = ["Ask", ...stateOf.slice(1)];
  update();
  assert.deepEqual(rowsIn(screen()), ["ant", "fox"]);
  stateOf = stateOf.map((state) => (state === "Ask" ? "Deny" : state));
  update();
  assert.deepEqual(rowsIn(screen()), sixTools.items);
  assert.deepEqual(kept, { state: undefined }, "and it does not come back by itself");
  view.handleInput("f");
  assert.deepEqual(rowsIn(screen()), ["bee"]);
});

test("filter: a list whose items are all in one state, or that has no states, offers none, and f does nothing", () => {
  for (const options of [{ states: STATES, stateOf: sixTools.items.map(() => "Allow") }, {}]) {
    const { view, screen } = open("Tools", sixTools.items, [], options);
    const before = screen();
    assert.doesNotMatch(before, /filter|All \(/);
    view.handleInput("f");
    assert.equal(screen(), before);
  }
});

test("the tools' page: its filter counts as the main page does, a tool that changed as not set, and it stays after a tool is set", async () => {
  const box = await machine();
  await trusting(box);
  const tool = (name, properties = {}) => ({ name, description: name, parameters: { type: "object", properties }, sourceInfo: { source: `npm:${name}-pack`, path: "/x" } });
  const shape = (properties) => [tool("ant", properties), tool("bee"), tool("cat"), tool("dog")];
  const pi = await startPi(box, { mode: "tui", tools: shape({}) });
  await pi.toolPage("ant", "Allow");
  await pi.toolPage("cat", "Allow");
  await pi.toolPage("dog", "Deny");
  pi.tools = shape({ force: { type: "boolean" } });
  pi.fire("turn_start");
  assert.ok((await pi.page(""))[0].options.includes("Tools from extensions: 4 tools · 2 set · 2 not set"));
  const screens = [];
  // Each view drawn gets the next keys; its screen is kept after them.
  const keys = [["f", "\r"], ["\x1b[B", "\r"], ["f", "f"]];
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    const view = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve);
    const screen = () => view.render(120).map(strip).join("\n");
    screens.push(screen());
    const mine = keys.shift();
    if (!mine) return void view.handleInput("\x1b");
    for (const key of mine) { if (key === "\r") screens.push(screen()); view.handleInput(key); }
    if (!mine.includes("\r")) { screens.push(screen()); view.handleInput("\x1b"); }
  }), { lists: true });
  await pi.command("tools");
  pi.ui.custom = undefined;
  const names = ["ant", "bee", "cat", "dog"];
  assert.match(screens[0], /All \(4\)  Not set \(2\)  Allow \(1\)  Deny \(1\)/, screens[0]);
  assert.deepEqual(rowsIn(screens[1], names), ["ant", "bee"], screens[1]);
  assert.match(screens[1], /→ \[ \] ant +not set · asks again because the tool changed/);
  assert.match(screens[2], /Now: not set · asks again because the tool changed/, "the tool's own page says the same");
  const back = screens.find((screen, at) => at > 3 && screen.includes("to filter"));
  assert.match(back, /All \(4\)  Not set \(1\)  Allow \(2\)  Deny \(1\)/, back);
  assert.deepEqual(rowsIn(back, names), ["bee"], "the filter is kept, and the tool just allowed has left it");
  assert.deepEqual(rowsIn(screens.at(-1), names), ["dog"], screens.at(-1));
});

test("filter: a page kept up to date moves a row to its new state while the list is open", async () => {
  const { dialogs } = await import("../../extensions/shared/dialog.ts");
  let update;
  let view;
  let state = "Not set";
  const context = { mode: "tui", ui: { notify() {}, select: async () => undefined, custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 40 } }, plain, {}, resolve); }) } };
  const closed = dialogs(context, { fresh: async () => undefined, seen: () => undefined }).list(
    () => ({ title: "Tools", filter: STATES, items: [{ id: "ant", label: "ant", state, act() {} }, { id: "bee", label: "bee", state: "Not set", act() {} }, { id: "cat", label: "cat", state: "Allow", act() {} }] }),
    { live: (told) => { update = told; return () => undefined; } },
  );
  const screen = () => view.render(80).map(strip).join("\n");
  await until(() => view !== undefined && update !== undefined);
  view.handleInput("f");
  assert.deepEqual(rowsIn(screen(), ["ant", "bee", "cat"]), ["ant", "bee"]);
  state = "Allow";
  update();
  await until(() => /Allow \(2\)/.test(screen()));
  assert.deepEqual(rowsIn(screen(), ["ant", "bee", "cat"]), ["bee"], screen());
  view.handleInput("\x1b");
  await closed;
});
