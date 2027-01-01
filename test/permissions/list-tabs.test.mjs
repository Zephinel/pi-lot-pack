// The tabs of a page, rows that stand for several things, and actions in blocks, in the real views.
import assert from "node:assert/strict";
import test from "node:test";
import { settled, until } from "../support/time.mjs";

import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";

import { dialogs } from "../../extensions/shared/dialog.ts";
import { roomOf } from "../../extensions/shared/frame.ts";
import { showList } from "../../extensions/shared/list-view.ts";
import { hold } from "../../extensions/shared/screen.ts";
import { piScreen } from "./support/pi-screen.mjs";

try { initTheme(); } catch { /* already */ }
const plain = { fg: (_color, text) => text, bold: (text) => text };
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b_[^\x07]*\x07/g, "");
const flat = (lines) => lines.join(" ").replace(/\s+/g, " ");
const [DOWN, RIGHT, ENTER, ESC, TAB, BACKTAB, UP] = ["\x1b[B", "\x1b[C", "\r", "\x1b", "\t", "\x1b[Z", "\x1b[A"];
const TABS = [{ id: "branch", label: "Branch" }, { id: "files", label: "Configurations" }, { id: "sessions", label: "Sessions" }];

const open = (items, actions, options = {}, rows = 40, title = "Page") => {
  let view;
  const picked = showList({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows } }, plain, {}, resolve); }) }, title, items, actions, options);
  const lines = (width = 80) => view.render(width).map(strip);
  return { picked, lines, press: (...keys) => { for (const key of keys) view.handleInput(key); }, at: () => lines().find((line) => line.startsWith(" → "))?.slice(3).trim() };
};

/** A page in the terminal, whose state another window can change between two keys. */
const page = (render, options, seen = () => undefined) => {
  const terminal = piScreen();
  const notices = [];
  const ui = Object.create(terminal.ui, { notify: { value: (message) => notices.push(message) } });
  const visit = dialogs({ mode: "tui", ui }, { fresh: async () => undefined, seen }).list(render, options);
  const shown = () => (terminal.frames.at(-1)?.lines ?? []).map(strip).join("\n");
  const cursor = () => shown().split("\n").find((line) => line.startsWith(" → "))?.slice(3).trim();
  const press = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } };
  return { visit, notices, shown, cursor, press, on: (text) => until(() => shown().includes(text), text) };
};

test("tabs: the one shown is in brackets, the others keep its room, and the keys say how to switch; with one tab there is no line and no key", async () => {
  const lineOf = (tab) => open(["a"], [], { tabs: TABS, tab }).lines().find((line) => line.includes("Branch"));
  assert.equal(lineOf("branch"), " [ Branch ]   Configurations     Sessions  ");
  assert.equal(lineOf("sessions"), "   Branch     Configurations   [ Sessions ]");
  assert.match(flat(open(["a"], ["Act"], { tabs: TABS, tab: "branch" }).lines()), /↑↓ move tab go to Act ` switch tabs enter choose/);
  assert.match(flat(open([], [], { tabs: TABS, tab: "branch" }).lines()), /` switch tabs escape/);
  const one = open(["a"], [], { tabs: TABS.slice(0, 1), tab: "branch" });
  assert.doesNotMatch(one.lines().join("\n"), /Branch|switch tabs/);
  one.press("`", ENTER);
  assert.deepEqual(await one.picked, { item: 0, key: "0" });
});

test("tabs: ` and · give the next tab, the first after the last, with the row the cursor was on; also where nothing is listed", async () => {
  for (const key of ["`", "·", "\x1b[96u"]) for (const [place, next] of [[0, "files"], [1, "sessions"], [2, "branch"]]) {
    const list = open(["a", "b"], ["Act"], { tabs: TABS, tab: TABS[place].id });
    list.press(DOWN, key);
    assert.deepEqual(await list.picked, { tab: next, at: { key: "1" } }, `${key} on ${TABS[place].id}`);
  }
  const top = open(["a", "b"], [], { tabs: TABS, tab: "branch" });
  top.press("`");
  assert.deepEqual((await top.picked).at, { key: "0" });
  const action = open(["a"], ["Act"], { tabs: TABS, tab: "branch" });
  action.press(DOWN, "`");
  assert.deepEqual((await action.picked).at, { action: 0 });
  const text = open([], [], { tabs: TABS, tab: "files" });
  assert.match(flat(text.lines()), /\[ Configurations \]/);
  text.press("`");
  assert.deepEqual(await text.picked, { tab: "sessions" });
});

test("tabs: in an open search ` and · are typed, and the key is not said; once it is closed they switch again", async () => {
  const list = open(["a`·", "b"], [], { tabs: TABS, tab: "branch", search: true });
  list.press("/");
  assert.doesNotMatch(flat(list.lines()), /switch tabs/);
  list.press("`", "·");
  assert.match(flat(list.lines()), /> `·/);
  list.press(ESC, "`");
  assert.equal((await list.picked).tab, "files");
});

test("tabs: on a narrow screen only the one shown is said, then without its place, never wider than the screen", () => {
  const list = open(["a"], [], { tabs: TABS, tab: "files" });
  const at = (width) => list.lines(width).find((line) => line.includes("Config"));
  assert.equal(at(43).trimEnd(), "   Branch   [ Configurations ]   Sessions");
  assert.equal(at(40), " [ Configurations ]  2 of 3");
  assert.equal(at(25), " [ Configurations ]");
  for (let width = 20; width <= 80; width++) for (const line of list.lines(width)) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
});

test("tabs: a page is as tall as the tab shown, with no spare lines, and never taller than the screen has room for", () => {
  const list = (items, rows = 60) => open(items, ["Act", "Sync now"], { tabs: TABS, tab: "branch", actionApart: [, true] }, rows).lines().map((line) => line.trimEnd());
  const border = "─".repeat(80);
  assert.deepEqual(list(["a"]), [border, "", " Page", "", " [ Branch ]   Configurations     Sessions", "", " → a", "", "   Act", "", "   Sync now", "", " ↑↓ move  tab go to Act  ` switch tabs  enter choose  escape/ctrl+c close", "", border]);
  assert.equal(list(["a", "b", "c"]).length, list(["a"]).length + 2);
  const many = Array.from({ length: 30 }, (_, index) => `row ${index}`);
  for (let rows = 12; rows <= 60; rows++) for (const items of [["a"], many]) assert.ok(list(items, rows).length <= roomOf({ terminal: { rows } }), `${rows} rows`);
});

test("tabs: the one shown stands out by color too; a page of text has its keys under it and says that it scrolls", () => {
  const view = (title, theme) => { let made; void showList({ custom: (factory) => { made = factory({ requestRender() {}, terminal: { rows: 40 } }, theme, {}, () => undefined); return new Promise(() => undefined); } }, title, [], [], { tabs: TABS, tab: "files" }); return made.render(160); };
  const colored = view("Page", { fg: (name, text) => `<${name}>${text}</>`, bold: (text) => `*${text}*` }).find((line) => line.includes("Branch"));
  assert.equal(colored, " <muted>  Branch  </> <accent>*[ Configurations ]*</> <muted>  Sessions  </>");
  const short = view("Page\n\nShort", plain).map((line) => strip(line).trim());
  assert.equal(short.indexOf("Page"), 2);
  assert.equal(short.findIndex((line) => line.includes("switch tabs")), short.indexOf("Short") + 2);
  assert.doesNotMatch(short.join(" "), /scroll/);
  assert.match(flat(view(`Page\n\n${"line\n".repeat(60)}`, plain).map(strip)), /↑↓ scroll ` switch tabs/);
});

test("blocks: a search that finds nothing still says where Tab goes", () => {
  const list = open(["a", "b"], ["Act"], { search: true });
  list.press("/", "z");
  assert.match(flat(list.lines()), /No matching items.*tab go to Act/);
});

test("blocks: a blank line sets each apart; Tab and Shift+Tab stop at each, and the keys name the row that Tab lands on", () => {
  const list = open(["a", "b"], ["Add", "Edit", "Sync now", "Remove"], { actionApart: [, , true] });
  const lines = list.lines();
  const row = (text) => lines.findIndex((line) => line.trim().replace("→ ", "") === text);
  assert.deepEqual([row("Add") - row("b"), row("Edit") - row("Add"), row("Sync now") - row("Edit"), row("Remove") - row("Sync now")], [2, 1, 2, 1]);
  assert.equal(lines[row("Sync now") - 1].trim(), "");
  list.press(DOWN);
  const seen = [];
  for (const key of [TAB, TAB, TAB, BACKTAB, BACKTAB, BACKTAB]) { seen.push(/tab (.*?) {2}/.exec(list.lines().join("\n"))?.[1]); list.press(key); seen.push(list.at()); }
  assert.deepEqual(seen, ["go to Add", "Add", "go to Sync now", "Sync now", "back to list", "b", "go to Add", "Sync now", "back to list", "Add", "go to Sync now", "b"]);
  // From inside a block, to the first row of the next.
  list.press(TAB, DOWN, TAB);
  assert.equal(list.at(), "Sync now");
});

test("blocks: with nothing listed Tab goes between the blocks of actions; what can be done with the ticked ones may be a block of its own", () => {
  const actions = open([], ["Add", "Sync now"], { actionApart: [, true] });
  assert.match(flat(actions.lines()), /tab go to Sync now/);
  actions.press(TAB);
  assert.equal(actions.at(), "Sync now");
  assert.match(flat(actions.lines()), /tab go to Add/);
  // The first block is set apart by the list already: no second blank line.
  const first = open(["a"], ["Sync now"], { actionApart: [true] }).lines().map((line) => line.trim());
  assert.equal(first.indexOf("Sync now"), first.indexOf("→ a") + 2);
  const ticking = open(["a", "b"], ["Sync now"], { actionApart: [true], batch: () => [{ label: "With selected" }] });
  ticking.press(TAB, TAB);
  assert.equal(ticking.at(), "Sync now");
});

test("blocks: on a short screen blank lines, help and rows give way before the title and the tabs, and the keys and the cursor always show", () => {
  const items = Array.from({ length: 12 }, (_, index) => `row ${index}`);
  const actions = ["Add", "Edit", "Sync now", "Preview", "Remove"];
  for (let rows = 12; rows <= 40; rows++) {
    const list = open(items, actions, { tabs: TABS, tab: "files", inside: true, actionApart: [undefined, undefined, true, undefined, undefined], descriptions: items.map(() => "What it is for") }, rows);
    for (let step = 0; step < items.length + actions.length; step++) {
      const lines = list.lines();
      const said = `${rows} rows, step ${step}\n${lines.join("\n")}`;
      assert.ok(lines.length <= roomOf({ terminal: { rows } }), said);
      assert.equal(lines.filter((line) => line.startsWith(" → ")).length, 1, said);
      assert.match(flat(lines), /first page/, said);
      // Title, tabs, three rows, the line under them, five actions and two lines of keys are thirteen.
      if (roomOf({ terminal: { rows } }) >= 13) {
        assert.match(flat(lines), /Page/, said);
        assert.match(flat(lines), /\[ Configurations \]/, said);
        assert.ok(lines.filter((line) => /row \d/.test(line)).length >= 3, said);
      }
      list.press(DOWN);
    }
  }
});

test("a box for part of several things reads [-]; on a row that opens a page Space turns it and Enter and → open it", async () => {
  const options = { toggles: ["some", true, false], turns: [true], opens: [true] };
  const drawn = open(["some", "all", "none"], ["part"], { ...options, actionToggles: ["some"] }).lines();
  for (const row of ["[-] some", "[x] all", "[ ] none"]) assert.ok(drawn.some((line) => line.includes(row)), row);
  assert.match(flat(drawn), /enter\/→ open space turn on or off/);
  for (const [key, turn] of [[" ", { turn: true }], [ENTER, {}], [RIGHT, {}]]) {
    const list = open(["some", "all"], [], options);
    list.press(key);
    assert.deepEqual(await list.picked, { item: 0, key: "0", ...turn });
  }
  // A row that opens nothing is turned by both, as before.
  for (const key of [" ", ENTER]) {
    const list = open(["some", "all"], [], options);
    list.press(DOWN, key);
    assert.deepEqual(await list.picked, { item: 1, key: "1" });
  }
  const action = open(["a"], ["part"], { actionToggles: ["some"], actionTurns: [true], actionOpens: [true] });
  action.press(DOWN, " ");
  assert.deepEqual(await action.picked, { action: 0, turn: true });
});

/** Projects with sessions, some of them on, as a page shows them. */
const projects = (state, log = []) => Object.keys(state).map((name) => {
  const on = state[name].filter(Boolean).length;
  return {
    id: name, label: name, value: `${on} of ${state[name].length}`, opens: true, toggle: on === 0 ? false : on === state[name].length ? true : "some",
    act: () => { log.push(`open ${name}`); }, turn: (all) => { log.push(`${name} ${all}`); state[name] = state[name].map(() => all); },
  };
});

test("[-] turned with Space is all on, then all off, then all on; Enter only opens", async () => {
  const state = { one: [true, false] };
  const log = [];
  const { visit, shown, press, on } = page(() => ({ title: "Page", items: projects(state, log) }));
  await on("[-] one");
  await press(" ");
  assert.match(shown(), /\[x\] one +2 of 2/);
  await press(" ");
  assert.match(shown(), /\[ \] one +0 of 2/);
  await press(" ", ENTER);
  assert.match(shown(), /\[x\] one/);
  assert.deepEqual(log, ["one true", "one false", "one true", "open one"]);
  await press(ESC);
  await visit;
});

test("a row without a page of its own is turned by Enter too, from what it stands for", async () => {
  const turned = [];
  const { visit, shown, press, on } = page(() => ({ title: "Page", items: [{ id: "a", label: "a", toggle: "some", turn: (all) => { turned.push(all); }, remove: () => undefined }] }));
  await on("[-] a");
  assert.doesNotMatch(shown(), /enter/, "Space is said, as on any box");
  await press(ENTER, " ", ESC);
  await visit;
  assert.deepEqual(turned, [true, true]);
});

test("what another window changed is not turned over: the box or its count reads otherwise; opening it goes on", async () => {
  for (const change of [[true, true, true], [true, true, false], [false, false, false]]) {
    const state = { one: [true, false, false] };
    const log = [];
    const { visit, notices, shown, press, on } = page(() => ({ title: "Page", items: projects(state, log) }));
    await on("[-] one");
    state.one = change;
    await press(" ");
    assert.deepEqual([log, notices.length, state.one], [[], 1, change]);
    assert.match(shown(), new RegExp(`${change.filter(Boolean).length} of 3`));
    state.one = [true, false, false];
    await press(ENTER, ESC);
    await visit;
    assert.deepEqual(log, ["open one"]);
  }
});

test("the box alone changed, or the words alone, is a change too; a page that a row opens is opened whatever changed", async () => {
  for (const change of [{ toggle: true }, { label: "other" }]) {
    let row = { id: "a", label: "a", value: "v", toggle: "some", opens: true };
    const log = [];
    const { visit, notices, press, on } = page(() => ({ title: "Page", items: [{ ...row, act: () => { log.push("open"); }, turn: () => { log.push("turn"); } }] }));
    await on("[-] a");
    row = { ...row, ...change };
    await press(" ");
    assert.deepEqual([log, notices.length], [[], 1]);
    row = { ...row, label: "again", toggle: false };
    await press(ENTER);
    assert.deepEqual([log, notices.length], [["open"], 1]);
    await press(ESC);
    await visit;
  }
});

test("in a question too, an answer that opens something is not held back because its words changed", async () => {
  const terminal = piScreen();
  const notices = [];
  const ui = Object.create(terminal.ui, { notify: { value: (message) => notices.push(message) } });
  let label = "Change";
  let opened = 0;
  const answer = dialogs({ mode: "tui", ui }, { fresh: async () => undefined, seen: () => undefined }).ask(() => ({ title: "Sure?", actions: [{ id: "a", label, opens: true, act: () => { opened++; } }] }));
  await until(() => terminal.frames.at(-1)?.lines.some((line) => line.includes("Change")), "the question");
  label = "Change it";
  terminal.press(ENTER);
  assert.equal(await answer, "a");
  assert.deepEqual([opened, notices], [1, []]);
});

test("an action may be such a row too: Space turns it and Enter opens it", async () => {
  const log = [];
  const { visit, shown, press, on } = page(() => ({ title: "Page", actions: [{ id: "a", label: "a", toggle: "some", opens: true, act: () => { log.push("open"); }, turn: (all) => { log.push(all); } }] }));
  await on("[-] a");
  assert.match(shown().replace(/\s+/g, " "), /enter\/→ open space turn/);
  await press(" ", ENTER, ESC);
  await visit;
  assert.deepEqual(log, [true, "open"]);
});

test("pages: left on what can be done with the ticked rows, a tab has its cursor there again", async () => {
  const { visit, cursor, press, on } = page((_seen, tab) => ({ title: "Page", items: ["one", "two"].map((id) => ({ id, label: `${tab} ${id}`, act: () => undefined })), batch: [{ id: "take", label: () => `Take in ${tab}`, act: async () => [] }] }), { tabs: () => TABS });
  await on("[ Branch ]");
  await press(TAB, "`");
  assert.match(cursor(), /files one/);
  await press("`", "`");
  assert.equal(cursor(), "Take in branch");
  await press(ESC);
  await visit;
});

test("pages: each tab keeps its cursor, its filter and its ticks; only the tab shown is worked out; opened again, the first one shows", async () => {
  const worked = [];
  const render = (_seen, tab) => {
    worked.push(tab);
    return {
      title: "Page", search: true, filter: ["new", "old"],
      items: ["one", "two", "three"].map((name, index) => ({ id: name, label: `${tab} ${name}`, opens: true, state: index ? "old" : "new", act: () => undefined })),
      batch: [{ id: "take", label: (rows) => `Take ${rows.length}`, act: async () => [] }],
      actions: [{ id: "sync", label: "Sync now", apart: true, act: () => undefined }],
    };
  };
  const first = page(render, { tabs: () => TABS });
  await first.on("[ Branch ]");
  await first.press(DOWN, " ", "f", "f");
  assert.match(first.cursor(), /branch two/);
  assert.doesNotMatch(first.shown(), /branch one/);
  worked.length = 0;
  await first.press("`");
  assert.deepEqual(worked, ["files"]);
  assert.match(first.shown(), /\[ Configurations \]/);
  assert.match(first.cursor(), /files one/);
  assert.match(first.shown(), /Take 0/);
  // On an action when it is left, and there again when it comes back.
  await first.press(TAB, TAB);
  assert.equal(first.cursor(), "Sync now");
  await first.press("·", "`");
  assert.match(first.shown(), /\[ Branch \]/);
  assert.match(first.cursor(), /\[x\] branch two/);
  assert.match(first.shown(), /Take 1/);
  assert.doesNotMatch(first.shown(), /branch one/);
  await first.press("`");
  assert.equal(first.cursor(), "Sync now");
  await first.press(ENTER);
  assert.match(first.shown(), /\[ Configurations \]/, "after an act, the same tab");
  await first.press(ESC);
  await first.visit;
  const again = page(render, { tabs: () => TABS });
  await again.on("[ Branch ]");
  await again.press(ESC);
  await again.visit;
});

test("pages: back from a page that a row opened, the same tab and row show", async () => {
  const state = { now: undefined };
  const terminal = piScreen();
  const shown = () => (terminal.frames.at(-1)?.lines ?? []).map(strip).join("\n");
  const press = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } };
  const ask = dialogs({ mode: "tui", ui: terminal.ui }, { fresh: async () => undefined, seen: () => state });
  const visit = ask.list((_seen, tab) => ({ title: "Page", items: ["one", "two"].map((name) => ({ id: name, label: `${tab} ${name}`, opens: true, act: async () => { await ask.list(() => ({ title: "Inner", items: [{ id: "x", label: "x", act: () => undefined }] })); } })) }), { tabs: () => TABS });
  await until(() => shown().includes("[ Branch ]"), "the page");
  for (const key of ["\x1b[D", ESC]) {
    await press("`", DOWN, ENTER);
    assert.match(shown(), /Inner/);
    assert.doesNotMatch(shown(), /switch tabs/);
    await press(key);
    assert.match(shown(), /→ (files|sessions) two/);
  }
  await press(ESC);
  await visit;
});

test("pages: a tab that another window took away does nothing that was chosen in it; the first shows, and it is said", async () => {
  for (const [key, options] of [[ENTER, {}], [" ", {}], ["d", {}], ["batch", { batch: true }]]) {
    let tabs = TABS;
    const did = [];
    const { visit, notices, shown, press, on } = page((_seen, tab) => ({
      title: "Page",
      items: ["one", "two"].map((id) => ({ id, label: id, act: () => { did.push(tab); }, remove: () => { did.push(tab); }, ...(options.batch ? {} : { toggle: false, turn: () => { did.push(tab); } }) })),
      ...(options.batch ? { batch: [{ id: "take", removes: true, label: () => "Take", act: async () => { did.push(tab); return []; } }] } : {}),
    }), { tabs: () => tabs });
    await on("[ Branch ]");
    await press("`");
    if (key === "batch") await press(" ", TAB);
    tabs = TABS.filter((one) => one.id !== "files");
    await press(key === "batch" ? ENTER : key);
    assert.deepEqual([did, notices.length], [[], 1], key);
    assert.match(shown(), /\[ Branch \]/);
    await press(ESC);
    await visit;
  }
});

test("pages: the tab to go to was taken away meanwhile: the first one shows, and it is said once", async () => {
  let tabs = TABS;
  const { visit, notices, shown, press, on } = page((_seen, tab) => ({ title: "Page", items: [{ id: "a", label: `${tab} a`, act: () => undefined }] }), { tabs: () => tabs });
  await on("[ Branch ]");
  await press("`");
  assert.equal(notices.length, 0);
  tabs = TABS.slice(0, 2);
  await press("`");
  assert.match(shown(), /\[ Branch \]/);
  assert.equal(notices.length, 1);
  await press("`");
  assert.match(shown(), /\[ Configurations \]/);
  assert.equal(notices.length, 1);
  await press(ESC);
  await visit;
});

test("pages: another tab that comes or goes meanwhile does not stop what was chosen", async () => {
  let tabs = TABS;
  const did = [];
  const { visit, notices, shown, press, on } = page((_seen, tab) => ({ title: "Page", items: [{ id: "a", label: "a", act: () => { did.push(tab); } }] }), { tabs: () => tabs });
  await on("[ Branch ]");
  tabs = TABS.slice(0, 1);
  await press(ENTER);
  assert.deepEqual([did, notices], [["branch"], []]);
  assert.doesNotMatch(shown(), /Branch/, "one tab has no line");
  await press(ESC);
  await visit;
});

test("pages: a live list draws its tabs again, and one whose tab is gone says so when it is answered", async () => {
  let tabs = TABS;
  let update;
  const did = [];
  const { visit, notices, shown, press, on } = page((_seen, tab) => ({ title: "Page", items: [{ id: "a", label: `${tab} a`, act: () => { did.push(tab); } }] }), { tabs: () => tabs, live: (draw) => { update = draw; return () => undefined; } });
  await on("[ Branch ]");
  tabs = TABS.slice(0, 2);
  update();
  await until(() => !shown().includes("Sessions"), "the tab gone from the line");
  await press("`");
  tabs = TABS.slice(0, 1);
  update();
  await settled();
  assert.match(shown(), /files a/);
  await press(ENTER);
  assert.deepEqual([did, notices.length], [[], 1]);
  assert.match(shown(), /branch a/);
  await press(ESC);
  await visit;
});

test("without the terminal view the title says the tab, each other one has a row, and [-] is said", async () => {
  const asked = [];
  const answers = ["Go to Sessions", "Go to Branch", "[-] branch", "Sync now", undefined];
  const did = [];
  const ui = { notify: () => undefined, select: async (title, options) => { asked.push([title, options]); return answers.shift(); } };
  await dialogs({ mode: "rpc", ui }, { fresh: async () => undefined, seen: () => undefined }).list((_seen, tab) => ({
    title: "Page\n\nMore", items: [{ id: "a", label: tab, toggle: "some", opens: true, act: () => { did.push(`open ${tab}`); }, turn: () => { did.push("turned"); } }],
    actions: [{ id: "sync", label: "Sync now", apart: true, act: () => { did.push(`sync ${tab}`); } }],
  }), { tabs: () => TABS });
  assert.deepEqual(asked.slice(0, 2), [
    ["Page (Branch)\n\nMore", ["[-] branch", "Sync now", "Go to Configurations", "Go to Sessions", "Back"]],
    ["Page (Sessions)\n\nMore", ["[-] sessions", "Sync now", "Go to Branch", "Go to Configurations", "Back"]],
  ]);
  assert.deepEqual(did, ["open branch", "sync branch"]);
});

test("without the terminal view a page with one tab names none, and Back leaves it", async () => {
  const asked = [];
  const ui = { notify: () => undefined, select: async (title, options) => { asked.push([title, options]); return asked.length > 1 ? undefined : "Back"; } };
  await dialogs({ mode: "rpc", ui }, { fresh: async () => undefined, seen: () => undefined }).list(() => ({ title: "Page", items: [{ id: "a", label: "a", act: () => undefined }] }), { tabs: () => TABS.slice(0, 1) });
  assert.deepEqual(asked, [["Page", ["a", "Back"]]]);
});

test("an action waits on its page: said in place of its row with a turning mark, nothing chosen meanwhile, the tabs still go round; Esc stops it and the page stays", async () => {
  const terminal = piScreen();
  const ui = Object.create(terminal.ui, { notify: { value: () => undefined } });
  const d = dialogs({ mode: "tui", ui }, { fresh: async () => undefined, seen: () => undefined });
  let finish;
  let signal;
  const results = [];
  let chosen = 0;
  const visit = d.list((_seen, tab) => ({
    title: "Page", items: [{ id: "row", label: `row of ${tab}`, act: () => { chosen++; } }],
    actions: [{ id: "go", label: "Go", act: async () => {
      results.push(await d.wait("Working on it…", (given) => { signal = given; return new Promise((done) => { finish = done; given.addEventListener("abort", () => done("stopped")); }); }, async () => "elsewhere"));
    } }],
  }), { tabs: () => TABS });
  const shown = () => (terminal.frames.at(-1)?.lines ?? []).map(strip).join("\n");
  const press = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } };
  await until(() => shown().includes("row of branch"), "the page");
  await press(DOWN, ENTER);
  await until(() => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Working on it…/.test(shown()), shown);
  assert.match(flat(shown().split("\n")), /\[ Branch \].*row of branch.*→ [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Working on it….*` switch tabs .*stop/);
  await press(UP, ENTER, " ");
  assert.equal(chosen, 0, "nothing is chosen while it waits");
  await press("`");
  await until(() => shown().includes("[ Configurations ]") && shown().includes("Working on it…"), shown);
  finish("done");
  await until(() => results.length === 1 && !shown().includes("Working on it…"), shown);
  assert.deepEqual(results, ["done"]);
  assert.ok(shown().includes("[ Configurations ]") && shown().includes("row of files"), shown());
  await press(DOWN, ENTER);
  await until(() => shown().includes("Working on it…"), shown);
  await press(ESC);
  await until(() => results.length === 2, shown);
  assert.equal(signal.aborted, true);
  assert.equal(results[1], undefined);
  await until(() => shown().includes("row of files") && !shown().includes("Working on it…"), "the page stays");
  await press(ESC);
  await visit;
  // With no list in the terminal's own view, it waits as the caller says.
  assert.equal(await d.wait("Working on it…", async () => "here", async () => "elsewhere"), "elsewhere");
});

test("what waits is said in place of its row's words, which come back after it; an action that this tab does not have, or no row, leaves it under the title", async () => {
  const wait = (options, items = ["a", "b"], width = 80) => {
    const controller = new AbortController();
    const list = open(items, ["Sync now", `Delete ${"long-".repeat(30)}…`], { tabs: TABS, tab: "branch", busy: true, waiting: "Working…", signal: controller.signal, ...options });
    const lines = list.lines(width);
    controller.abort();
    assert.equal(lines.filter((line) => line.includes("Working…")).length, 1, lines.join("\n"));
    for (const line of lines) assert.ok(visibleWidth(line) <= width, line);
    return { at: lines.findIndex((line) => line.includes("Working…")), said: lines.find((line) => line.includes("Working…")).trimEnd(), lines };
  };
  const turning = "[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Working…";
  const action = wait({ waitingOn: { action: 0 }, selected: { action: 0 } });
  assert.match(action.said, new RegExp(`^ → ${turning}$`));
  assert.ok(!action.lines.some((line) => line.includes("Sync now")));
  // The page has the same lines as before it waited: nothing moved.
  const before = open(["a", "b"], ["Sync now", "Other"], { tabs: TABS, tab: "branch", selected: { action: 0 } }).lines();
  assert.equal(action.at, before.findIndex((line) => line.includes("Sync now")));
  for (const width of [40, 80]) assert.match(wait({ waitingOn: { action: 1 }, selected: { action: 1 } }, ["a"], width).said, new RegExp(`^ → ${turning}$`));
  assert.match(wait({ waitingOn: { key: "1" }, selected: { key: "1" } }).said, new RegExp(`^ → ${turning}$`));
  assert.match(wait({ waitingOn: { batch: 0 }, selected: { batch: 0 }, batch: () => [{ label: "Take" }] }).said, new RegExp(`^ → ${turning}$`));
  for (const options of [{}, { waitingOn: { key: "gone" } }, { waitingOn: { key: "1" }, selected: { key: "0" } }]) {
    const under = wait(options);
    assert.match(under.said, new RegExp(`^ ${turning}$`));
    assert.ok(under.at < under.lines.findIndex((line) => line.includes("→ a")), "under the title");
  }
});

test("what waits is seen on every height, on its row or under the title, wherever the cursor is", () => {
  const items = Array.from({ length: 12 }, (_, index) => `row ${index}`);
  const actions = ["All", "Selected", "Sync now", "Preview", "Sign in", "Remove"];
  // Its row is on this tab, or only on the one it was chosen from; the cursor is on the first row, or on the last.
  for (const waitingOn of [{ action: 2 }, undefined]) for (const selected of [{ key: "0" }, { action: 5 }]) for (const title of ["Page", `Page\n\n${"Some text of the page. ".repeat(12)}`]) for (let rows = 12; rows <= 40; rows++) {
    const controller = new AbortController();
    const list = open(items, actions, { tabs: TABS, tab: "branch", search: true, busy: true, waiting: "Working…", ...(waitingOn ? { waitingOn } : {}), selected, actionApart: [, , true], descriptions: items.map(() => "A line of help."), signal: controller.signal }, rows, title);
    const lines = list.lines();
    controller.abort();
    const at = `${rows} rows, ${JSON.stringify({ waitingOn, selected })}, ${title.length}\n${lines.join("\n")}`;
    assert.equal(lines.filter((line) => line.includes("Working…")).length, 1, at);
    assert.ok(lines.some((line) => line.includes("switch tabs")) && lines.length <= roomOf({ terminal: { rows } }), at);
  }
});

test("what an action says when it is done stays until a key, also when the page waits or is read again after it", async () => {
  const terminal = piScreen();
  const held = hold({ mode: "tui", ui: terminal.ui });
  const d = dialogs(held.context, { fresh: async () => undefined, seen: () => undefined });
  let finish;
  let readIn;
  let reading;
  const visit = d.list(() => ({
    title: "Page", items: [{ id: "row", label: "row", act: () => undefined }], ...(reading ? { reading } : {}),
    actions: [{ id: "go", label: "Go", act: async () => {
      held.context.ui.notify("It is done.");
      await d.wait("Reading again…", () => new Promise((done) => { finish = done; }), async () => undefined);
      reading = new Promise((done) => { readIn = () => { reading = undefined; done(); }; });
    } }],
  }));
  const shown = () => (terminal.frames.at(-1)?.lines ?? []).map(strip).join("\n");
  const press = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } };
  await until(() => shown().includes("row"), "the page");
  await press(DOWN, ENTER);
  await until(() => shown().includes("Reading again…") && shown().includes("It is done."), shown);
  finish();
  await until(() => !shown().includes("Reading again…"), shown);
  assert.ok(shown().includes("It is done."), shown());
  readIn();
  await settled();
  assert.ok(shown().includes("It is done."), shown());
  assert.equal(shown().split("It is done.").length, 2, "said once");
  await press(UP);
  assert.ok(!shown().includes("It is done."), shown());
  await press(ESC);
  await visit;
  held.end();
  assert.deepEqual(terminal.ui.notices, [], "said in the page, not again in the chat");
});

test("a page that is read again while it waits (what it reads behind itself came in) still waits: the work goes on and its result comes", async () => {
  const terminal = piScreen();
  const ui = Object.create(terminal.ui, { notify: { value: () => undefined } });
  const d = dialogs({ mode: "tui", ui }, { fresh: async () => undefined, seen: () => undefined });
  let finish;
  let signal;
  let read = "reading";
  let readIn;
  const reading = new Promise((done) => { readIn = () => { read = "read"; done(); }; });
  const results = [];
  const visit = d.list(() => ({
    title: "Page", items: [{ id: "row", label: `sessions: ${read}` }], ...(read === "reading" ? { reading } : {}),
    actions: [{ id: "go", label: "Go", act: async () => {
      results.push(await d.wait("Working on it…", (given) => { signal = given; return new Promise((done) => { finish = done; }); }, async () => "elsewhere"));
    } }],
  }));
  const shown = () => (terminal.frames.at(-1)?.lines ?? []).map(strip).join("\n");
  const press = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } };
  await until(() => shown().includes("sessions: reading"), "the page");
  await press(DOWN, ENTER);
  await until(() => shown().includes("Working on it…"), shown);
  readIn();
  await until(() => /sessions: read(?!ing)/.test(shown()), shown);
  assert.ok(shown().includes("Working on it…"), shown());
  assert.equal(signal.aborted, false, "the work was not stopped");
  finish("done");
  await until(() => results.length === 1, shown);
  assert.deepEqual(results, ["done"]);
  await press(ESC);
  await visit;
});

test("what one tab reads behind the page draws that tab again, not another: a row being typed in on another tab keeps its text", async () => {
  const terminal = piScreen();
  const ui = Object.create(terminal.ui, { notify: { value: () => undefined } });
  const d = dialogs({ mode: "tui", ui }, { fresh: async () => undefined, seen: () => undefined });
  let read = "reading";
  let readIn;
  const reading = new Promise((done) => { readIn = () => { read = "read"; done(); }; });
  let renders = 0;
  const made = [];
  const visit = d.list((_seen, tab) => {
    renders++;
    return tab === "sessions"
      ? { title: "Page", items: [{ id: "row", label: `sessions: ${read}` }], ...(read === "reading" ? { waiting: "Reading…", reading } : {}) }
      : { title: "Page", items: [{ id: "note", label: `${tab} tab` }], actions: [{ id: "new", label: "New", typed: { placeholder: "name", done: (text) => { made.push(text); } }, act: () => undefined }] };
  }, { tabs: () => TABS, tab: "sessions" });
  const shown = () => (terminal.frames.at(-1)?.lines ?? []).map(strip).join("\n");
  const press = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } };
  await until(() => shown().includes("sessions: reading"), shown);
  await press("`");
  await until(() => shown().includes("branch tab"), shown);
  await press(ENTER, "a", "b", "c");
  await until(() => shown().includes("→ abc"), shown);
  const before = renders;
  readIn();
  await settled();
  assert.equal(renders, before, "the branch tab is not read again");
  assert.ok(shown().includes("→ abc"), shown());
  await press(ENTER);
  await until(() => made.length === 1, shown);
  assert.deepEqual(made, ["abc"]);
  await press("`", "`");
  await until(() => /sessions: read(?!ing)/.test(shown()), shown);
  await press(ESC);
  await visit;
});

test("a list that Pi takes away unanswered stops its turning mark; while it waits with a search open, ` still goes to the next tab", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let renders = 0;
  let view;
  showList({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() { renders++; }, terminal: { rows: 40 } }, plain, {}, resolve); }) }, "Page", ["a"], [], { waiting: "Working on it…" });
  t.mock.timers.tick(800);
  assert.ok(renders > 0, "it turns");
  view.dispose();
  renders = 0;
  t.mock.timers.tick(800);
  assert.equal(renders, 0, "stopped");
  const busy = open(["a", "b"], ["Act"], { tabs: TABS, tab: "branch", search: true, filter: "a", busy: true });
  assert.match(flat(busy.lines()), /` switch tabs/);
  busy.press("`");
  return busy.picked.then((picked) => assert.equal(picked.tab, "files"));
});
