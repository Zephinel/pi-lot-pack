// The lists of the permission pages in the terminal: what is listed, then a blank line, then what can
// be done, drawn like Pi's own selector; no Back row, Esc closes it. Pi's real components and theme, no fakes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { settled, until } from "../support/time.mjs";

import { initTheme } from "@earendil-works/pi-coding-agent";

const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const DOWN = "\x1b[B";
const UP = "\x1b[A";

async function open(title, items, actions, keys, options) {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  let screens = [];
  const ui = { custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, {}, {}, resolve);
    screens.push(component.render(80).map(strip));
    for (const key of keys) { component.handleInput(key); screens.push(component.render(80).map(strip)); }
    // A list that was only looked at is closed with Esc, as the user would.
    component.handleInput("\x1b");
  }) };
  const place = await showList(ui, title, items, actions, options);
  // What was picked, by its place; given back here as its words, which these tests read more easily.
  const picked = place === undefined || "quit" in place ? undefined : "item" in place ? items[place.item] : "action" in place ? actions[place.action] : { action: options.batch(place.chosen)[place.batch].label, chosen: place.chosen };
  return { picked, screens, place };
}

test("list: what is picked is its place: an item, an action, or an action for the ticked ones with which", async () => {
  assert.deepEqual((await open("t", ["same", "same"], ["Add"], ["\x1b[B", "\r"])).place, { item: 1, key: "1" });
  assert.deepEqual((await open("t", ["a"], ["Add", "Back"], ["\x1b[B", "\r"])).place, { action: 0 });
  assert.deepEqual((await open("t", ["a", "b"], ["Add"], [" ", "\x1b[B", "\x1b[B", "\r"], { batch: (chosen) => [{ label: `Remove selected (${chosen.length})` }] })).place, { batch: 0, chosen: [0], keys: ["0"] });
});

test("list: the items, a blank line, then the actions; no Back row; the hint says Esc closes it", async () => {
  const { screens } = await open("Rules for commands", ["rtk wc  allow", "rtk read  allow"], ["Add a rule…", "Back"], []);
  const lines = screens[0];
  const at = (text) => lines.findIndex((line) => line.includes(text));
  assert.equal(lines[at("rtk read")+ 1].trim(), "", "a blank line after the last item");
  assert.equal(at("Add a rule"), at("rtk read") + 2);
  assert.equal(at("Back"), -1, "Esc closes it; no row for it");
  assert.match(lines.join("\n"), /esc.*close/i);
  assert.match(lines[at("rtk wc")], /→ rtk wc/, "the first item is chosen");
  for (const line of lines) assert.ok(line.length <= 80, line);
});

test("list: the arrows go across the blank line and stop at the ends; Enter picks, Esc picks nothing", async () => {
  const across = await open("t", ["a", "b"], ["Add"], [DOWN, DOWN, DOWN, "\r"]);
  assert.equal(across.picked, "Add");
  assert.ok(across.screens[2].some((line) => /→ Add/.test(line)));
  const back = await open("t", ["a", "b"], ["Add"], [DOWN, DOWN, UP, "\r"]);
  assert.equal(back.picked, "b");
  const top = await open("t", ["a"], ["Add"], [UP, "\r"]);
  assert.equal(top.picked, "a");
  const esc = await open("t", ["a"], ["Add"], ["\x1b"]);
  assert.equal(esc.picked, undefined);
});

test("list: only actions, or only items, show no blank line between; a title of several paragraphs keeps them", async () => {
  const actions = (await open("Remove it?", [], ["Remove", "Back"], [])).screens[0];
  assert.deepEqual(actions.filter((line) => /Remove$/.test(line.trim())).length, 1);
  const titled = (await open("Clear all 2 suggestions?\n\nWhat you keep allowing will come back.", ["x"], [], [])).screens[0];
  const first = titled.findIndex((line) => line.includes("Clear all 2"));
  assert.equal(titled[first + 1].trim(), "");
  assert.match(titled[first + 2], /What you keep allowing/);
});

test("list: a long list shows ten items at a time around the chosen one, says where it is, and keeps the actions in view", async () => {
  const names = Array.from({ length: 17 }, (_, index) => `NAME_${index + 1}`);
  const { screens, picked } = await open("Settings", names, ["Add a name…"], [...Array(12).fill(DOWN), "\r"]);
  const first = screens[0].filter((line) => /NAME_/.test(line));
  assert.ok(first.length >= 9, "as many as a 24-line screen has room for, ten at most");
  // Where it is: at the right, on the line above the actions, not as a row of the list.
  const at = screens[0].findIndex((line) => line.trimEnd().endsWith("1 of 17"));
  assert.ok(at !== -1 && screens[0][at + 1].includes("Add a name") && screens[0][at].trimEnd().length > 70, screens[0].join("\n"));
  assert.ok(screens[0].some((line) => line.includes("Add a name")), "the action is on the first screen");
  const later = screens[12];
  assert.ok(later.some((line) => /→ NAME_13/.test(line)), later.join("\n"));
  assert.ok(later.filter((line) => /NAME_/.test(line)).length >= 9);
  assert.ok(later.some((line) => line.trimEnd().endsWith("13 of 17")), later.join("\n"));
  assert.equal(picked, "NAME_13");
});

// On the actions the cursor is in no place of the list: no place is said, and the line stays.
test("list: on the actions, the place in the list is not said", async () => {
  const names = Array.from({ length: 17 }, (_, index) => `NAME_${index + 1}`);
  const { screens } = await open("Settings", names, ["Add a name…"], ["\t"]);
  assert.ok(!screens[1].some((line) => / of 17$/.test(line.trimEnd())), screens[1].join("\n"));
  assert.equal(screens[1].length, screens[0].length, "nothing moves");
});

// Several at once. Space ticks the item under the cursor; the actions for the ticked ones come first
// among the actions; Enter on an item still opens that one. They are there before anything is ticked,
// so ticking does not move the page.
const batch = { batch: (chosen) => [{ label: `Remove selected (${chosen.length})` }] };

test("list: space ticks items; the actions for the ticked ones are there from the start and count them; picking one says which were ticked", async () => {
  const { picked, screens } = await open("Rules", ["a", "b", "c"], ["Add…"], [" ", DOWN, DOWN, " ", DOWN, "\r"], batch);
  assert.ok(screens[0].some((line) => /\[ \] a/.test(line)), screens[0].join("\n"));
  assert.ok(screens[0].some((line) => /Remove selected \(0\)/.test(line)), "shown before anything is ticked");
  assert.ok(screens[1].some((line) => /\[x\] a/.test(line)));
  assert.equal(screens[1].length, screens[0].length, "ticking does not move the page");
  assert.equal(screens[1].findIndex((line) => /Remove selected/.test(line)), screens[0].findIndex((line) => /Remove selected/.test(line)));
  assert.ok(screens[4].some((line) => /Remove selected \(2\)/.test(line)), screens[4].join("\n"));
  assert.match(screens[0].join("\n"), /space +select/i);
  assert.deepEqual(picked, { action: "Remove selected (2)", chosen: [0, 2] });
});

// An action for the ticked ones that has nothing to act on, such as one that counts none of them, cannot
// be used: it is dimmed like the others before anything is ticked, and Enter on it says why and keeps the list.
test("list: an action for the ticked ones the page says cannot be used now is dimmed; Enter says why and keeps the list", async () => {
  const using = (chosen) => chosen.filter((at) => at === 0).length;
  const options = { batch: (chosen) => [{ label: `Remove selected (${chosen.length})` }, { label: `Use selected (${using(chosen)})`, ...(using(chosen) ? {} : { unusable: "None of these can be used." }) }] };
  const { picked, screens } = await open("Rules", ["a", "b"], [], [DOWN, " ", DOWN, DOWN, "\r", UP, UP, UP, " ", DOWN, DOWN, DOWN, "\r"], options);
  assert.match(screens[5].join("\n"), /None of these can be used\./);
  assert.doesNotMatch(screens[6].join("\n"), /None of these can be used/, "the next key brings the keys back");
  assert.deepEqual(picked, { action: "Use selected (1)", chosen: [0, 1] });
  // Drawn with a theme that names its colors, to see which rows are dimmed.
  const named = { fg: (color, words) => `<${color}>${words}</${color}>`, bold: (words) => words };
  const { showList } = await import("../../extensions/shared/list-view.ts");
  let lines = [];
  await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, named, {}, resolve);
    component.handleInput(DOWN);
    component.handleInput(" ");
    lines = component.render(80);
    component.handleInput("\x1b");
  }) }, "Rules", ["a", "b"], [], options);
  const row = (words) => lines.find((line) => line.includes(words)) ?? "";
  assert.match(row("Use selected (0)"), /<dim>/, lines.join("\n"));
  assert.doesNotMatch(row("Remove selected (1)"), /<dim>/, lines.join("\n"));
});

test("list: an action for the ticked ones chosen with none ticked says how to tick and keeps the list; a list of one has no ticking", async () => {
  const { picked, screens } = await open("Rules", ["a", "b"], [], [DOWN, DOWN, "\r", UP, UP, " ", DOWN, DOWN, "\r"], batch);
  assert.match(screens[3].join("\n"), /Nothing is selected\. Press Space/);
  assert.doesNotMatch(screens[4].join("\n"), /Nothing is selected yet/, "the next key brings the keys back");
  assert.deepEqual(picked, { action: "Remove selected (1)", chosen: [0] });
  const one = await open("Rules", ["a"], ["Add…"], [" ", "\r"], batch);
  assert.ok(!one.screens[0].some((line) => /Remove selected|\[ \]/.test(line)), one.screens[0].join("\n"));
  assert.equal(one.picked, "a");
});

// Going into a page from the list and back kept nothing ticked. The page keeps what is ticked.
test("list: what is ticked is kept by the page and drawn ticked when the list is shown again", async () => {
  const ticked = new Set();
  await open("Rules", ["a", "b", "c"], [], [DOWN, " ", "\r"], { ...batch, ticked });
  assert.deepEqual([...ticked], ["1"]);
  const again = await open("Rules", ["a", "b", "c"], [], [], { ...batch, ticked });
  assert.ok(again.screens[0].some((line) => /\[x\] b/.test(line)), again.screens[0].join("\n"));
  assert.ok(again.screens[0].some((line) => /Remove selected \(1\)/.test(line)));
  // Back from what the action opened, the cursor is on that action, so Enter does not open the first item.
  const back = await open("Rules", ["a", "b", "c"], [], ["\r"], { batch: (chosen) => [{ label: `Change selected (${chosen.length})…` }, { label: `Remove selected (${chosen.length})` }], ticked, selected: { batch: 1 } });
  assert.ok(back.screens[0].some((line) => /→ Remove selected \(1\)/.test(line)), back.screens[0].join("\n"));
  assert.deepEqual(back.picked, { action: "Remove selected (1)", chosen: [1] });
});

test("list: a row among the actions says what it is for, and a switch among them turns with space as the items do", async () => {
  const options = { search: true, toggles: [false], actionToggles: [undefined, false], actionDescriptions: ["What the setting does.", "What the switch does."] };
  const { screens, picked } = await open("Set", ["read"], ["Setting", "[ ] Switch"], [DOWN, DOWN, " "], options);
  assert.ok(screens[1].some((line) => line.includes("What the setting does.")), screens[1].join("\n"));
  assert.ok(!screens[0].some((line) => line.includes("What the setting does.")), "only for the row with the cursor");
  assert.ok(screens[2].some((line) => line.includes("What the switch does.")));
  assert.ok(screens[2].some((line) => /space turn on or off/.test(line)), "the keys say so, as on an item");
  assert.ok(!screens[2].some((line) => /enter/.test(line)));
  assert.ok(screens[1].some((line) => /enter/.test(line)), "a row that is no switch keeps Enter");
  assert.equal(picked, "[ ] Switch");
  assert.equal(new Set(screens.map((screen) => screen.length)).size, 1, "the page keeps its height as the cursor moves");
});

test("list: on a page with actions only, what a row is for is under the actions, with a blank line before it", async () => {
  const { screens } = await open("How?", [], ["Use a token", "Try again"], [DOWN], { actionDescriptions: ["Opens the page.", "Checks again."] });
  for (const [screen, help] of [[screens[0], "Opens the page."], [screens[1], "Checks again."]]) {
    const lines = screen.map((line) => line.trim().replace(/^→ /, ""));
    const at = lines.indexOf("Use a token");
    assert.deepEqual(lines.slice(at - 2, at + 4), ["How?", "", "Use a token", "Try again", "", help], screen.join("\n"));
  }
});

test("list: the keys offer space only on a row where it does something", async () => {
  const { screens } = await open("Rules", ["a", "b"], ["Add…"], [DOWN, DOWN], batch);
  assert.ok(screens[0].some((line) => /space select/.test(line)), screens[0].join("\n"));
  assert.ok(!screens[2].some((line) => /space select/.test(line)), screens[2].join("\n"));
});

test("list: space on an action that is no switch does nothing", async () => {
  const { place } = await open("Set", ["read"], ["Setting"], [DOWN, " "], { search: true, toggles: [false], actionToggles: [undefined] });
  assert.equal(place, undefined);
});

test("list: Enter on an item opens that item, ticked or not; space again unticks", async () => {
  const one = await open("Rules", ["a", "b"], [], [" ", DOWN, "\r"], batch);
  assert.equal(one.picked, "b");
  const none = await open("Rules", ["a", "b"], ["Add…"], [" ", " ", DOWN, DOWN, DOWN, "\r"], batch);
  assert.equal(none.picked, "Add…", "unticked again: past the action for the ticked ones");
});

// With nothing listed there is nothing to search, so the list does not offer it; items that come into a
// live list bring it back.
test("list: with no items the search line is not shown and typing does nothing; it comes back with the items", async () => {
  let items = [];
  let listener;
  const { screens, picked } = await open("Tools", [], ["Done (3)…"], ["/", "x", DOWN, "\r"], { search: true, live: { items: () => items, actions: () => ["Done (3)…"], on: (update) => { listener = update; return () => undefined; } } });
  assert.ok(!screens[0].some((line) => /to search|^ *>/.test(line)), screens[0].join("\n"));
  assert.ok(!screens[2].some((line) => /^ *> x/.test(line)), "typing with nothing listed does nothing");
  assert.equal(picked, "Done (3)…");
  // Items that come into the live list while it is open bring the search line back.
  items = [];
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const drawn = [];
  await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, {}, {}, resolve);
    drawn.push(component.render(80).map(strip));
    items = ["alpha"];
    listener();
    drawn.push(component.render(80).map(strip));
    component.handleInput("\x1b");
  }) }, "Tools", [], ["Done (3)…"], { search: true, live: { items: () => items, actions: () => ["Done (3)…"], on: (update) => { listener = update; return () => undefined; } } });
  assert.ok(!drawn[0].some((line) => /type \/ to search/.test(line)), drawn[0].join("\n"));
  assert.ok(drawn[1].some((line) => /type \/ to search/.test(line)), drawn[1].join("\n"));
});

test("list: typing narrows the list; what is ticked is counted in the whole list; Backspace widens it again", async () => {
  const names = ["subagent", "todo", "subagent_supervisor", "web_search"];
  const { picked, screens } = await open("Tools", names, [], ["/", "s", "u", "b", DOWN, " ", "\x7f", "\x7f", "\x7f", DOWN, DOWN, DOWN, "\r"], { ...batch, search: true });
  const narrowed = screens[4];
  assert.ok(narrowed.some((line) => line.includes("> sub")), narrowed.join("\n"));
  assert.equal(narrowed.filter((line) => /subagent|todo|web_search/.test(line)).length, 2);
  assert.ok(screens.at(-2).some((line) => /todo/.test(line)), "Backspace shows all again");
  assert.deepEqual(picked, { action: "Remove selected (1)", chosen: [2] });
});

test("list: a row longer than the screen is cut short on one line, as Pi's lists do; the title still wraps", async () => {
  const long = `12:15  ran  edit ${"/Users/someone/.pi-scratch/a-rather-long-folder-name".repeat(3)}/file.md`;
  const { screens } = await open("Recent decisions", [long, "short"], [], []);
  const rows = screens[0].filter((line) => line.includes("12:15"));
  assert.equal(rows.length, 1);
  assert.ok(rows[0].length <= 80, rows[0]);
  assert.match(rows[0], /(\.\.\.|…)$/);
  assert.ok(screens[0].some((line) => /^ {3}short$/.test(line)));
});

test("list: a label of several lines is drawn on one line, and picking it gives the label as it is", async () => {
  const rule = "cat <<EOF\nhello\nEOF";
  const { picked, screens } = await open("Rules", [rule, "ls"], [], ["\r"]);
  for (const line of screens[0]) assert.doesNotMatch(line, /[\r\n]/);
  assert.ok(screens[0].some((line) => line.includes("cat <<EOF") && line.includes("hello")), screens[0].join("\n"));
  assert.equal(picked, rule);
});

test("list: the search takes spaces where nothing is ticked, other scripts, and pasted text", async () => {
  const items = ["12:01  ran  git status", "12:02  ran  gitstatus-helper", "12:03  ran  cat 报告/说明.md", "12:04  ran  npm run build"];
  const spaced = await open("Recent", items, [], ["/", ..."git status", "\r"], { search: true });
  assert.ok(spaced.screens.at(-2).some((line) => line.includes("> git status")), spaced.screens.at(-2).join("\n"));
  assert.equal(spaced.picked, items[0]);
  const chinese = await open("Recent", items, [], ["/", "报告", "\r"], { search: true });
  assert.equal(chinese.picked, items[2]);
  const pasted = await open("Recent", items, [], ["/", "\x1b[200~npm run\x1b[201~", "\r"], { search: true });
  assert.equal(pasted.picked, items[3]);
});

// Keys as Pi reads them where the terminal speaks the Kitty keyboard protocol.
test("list: letters, Space and Backspace sent the Kitty way are typed, ticked and erased as any others", async () => {
  const items = ["bash", "abc", "zzz"];
  const typed = await open("Recent", items, [], ["\x1b[47u", "\x1b[98u", "\x1b[97u", "\r"], { search: true });
  assert.ok(typed.screens[3].some((line) => line.includes("> ba")), typed.screens[3].join("\n"));
  assert.equal(typed.picked, "bash");
  const erased = await open("Recent", items, [], ["/", "\x1b[122u", "\x1b[127u", DOWN, DOWN, "\r"], { search: true });
  assert.equal(erased.picked, "zzz", "erased again: the whole list");
  const ticked = await open("Rules", items, [], ["\x1b[32u", DOWN, DOWN, DOWN, "\r"], batch);
  assert.deepEqual(ticked.picked, { action: "Remove selected (1)", chosen: [0] });
});

test("list: on a page of text opened from another, ← goes back one and Esc to the first, and the keys say so; on a first one Esc closes it and ← does nothing", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const press = async (key, options) => {
    const screens = [];
    const place = await showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {} }, {}, {}, resolve);
      screens.push(component.render(80).map(strip));
      component.handleInput(key);
    }) }, "Nothing here", [], [], options);
    return { screen: screens[0].join("\n"), place };
  };
  const back = await press("\x1b[D", { inside: true });
  assert.ok(back.screen.includes("← back") && back.screen.includes("first page"), back.screen);
  assert.equal(back.place, undefined);
  assert.deepEqual((await press("\x1b", { inside: true })).place, { quit: true });
  const first = await press("\x1b", {});
  assert.ok(!first.screen.includes("←") && !first.screen.includes("first page") && first.screen.includes("close"), first.screen);
  assert.equal(first.place, undefined);
});

// With many items, Tab goes from the items to the actions and back to where the cursor was.
test("list: Tab jumps to the first action and back to the item it left; Shift+Tab too; it is never typed into the search", async () => {
  const names = Array.from({ length: 15 }, (_, index) => `item ${index + 1}`);
  const there = await open("Suggestions", names, ["Clear all", "Add…"], [DOWN, DOWN, "\t", "\r"]);
  assert.equal(there.picked, "Clear all");
  assert.match(there.screens[0].join("\n"), /tab +go to actions/);
  assert.match(there.screens[3].join("\n"), /tab +back to list/);
  const back = await open("Suggestions", names, ["Clear all"], [DOWN, DOWN, "\t", "\t", "\r"]);
  assert.match(back.screens[0].join("\n"), /tab +go to Clear all/, "one action: Tab says which");
  assert.equal(back.picked, "item 3");
  // A ticked action is named without its box; a name too long for the line gives way to "actions", never split.
  const ticked = await open("Suggestions", names, ["[x] Play a sound"], []);
  assert.match(ticked.screens[0].join("\n"), /tab +go to Play a sound  /, ticked.screens[0].join("\n"));
  const goTo = await open("Suggestions", names, ["Go to…"], []);
  assert.match(goTo.screens[0].join("\n"), /tab +go to actions/, "not \"go to Go to\"");
  const long = `Connect ${"the extension ".repeat(6)}`;
  const longer = await open("Suggestions", names, [long], []);
  assert.match(longer.screens[0].join("\n"), /tab +go to actions/, longer.screens[0].join("\n"));
  const shifted = await open("Suggestions", names, ["Clear all"], ["\x1b[Z", "\r"]);
  assert.equal(shifted.picked, "Clear all");
  const searching = await open("Recent", ["git status", "ls"], ["Clear"], ["/", "g", "\x1b[9u", "\r"], { search: true });
  assert.equal(searching.picked, "Clear");
  assert.ok(searching.screens[3].some((line) => line.includes("> g")) && !searching.screens[3].some((line) => line.includes("> g\t")));
  const alone = await open("Settings", ["a", "b"], [], ["\t", "\r"]);
  assert.equal(alone.picked, "a", "no actions: Tab does nothing");
  assert.doesNotMatch(alone.screens[0].join("\n"), /tab/);
});

// What was blocked stands out; a page with nothing to choose says only how to go back;
// PageDown and PageUp move a page at a time.
test("list: an item may be drawn with color; the chosen row is one color; the search and what is picked use the label as it is", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const items = ["10:02  allowed  ls", "10:01  blocked  rm -rf build"];
  const screens = [];
  const picked = await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, { fg: (color, text) => `<${color}>${text}</${color}>`, bold: (text) => text }, {}, resolve);
    screens.push(component.render(80).join("\n"));
    component.handleInput("\x1b[B");
    screens.push(component.render(80).join("\n"));
    for (const key of [..."rm", "\r"]) component.handleInput(key);
  }) }, "Recent decisions", items, [], { search: true, style: (item, paint) => item.replace("blocked", paint("error", "blocked")) });
  assert.match(screens[0], /<error>blocked<\/error>/, screens[0]);
  assert.doesNotMatch(screens[0], /<error>allowed/);
  assert.match(screens[1], /<accent>→ 10:01  blocked  rm -rf build<\/accent>/, `the chosen row is one color, all of it: ${screens[1]}`);
  assert.deepEqual(picked, { item: 1, key: "1" });
});

test("list: with nothing to choose there is no empty row and the hint says only how to close it", async () => {
  const lines = (await open("set -euo pipefail\n\nThe command is too complicated.", [], [], [])).screens[0];
  const hint = lines.find((line) => /close/.test(line));
  assert.ok(hint, lines.join("\n"));
  assert.doesNotMatch(hint, /enter|navigate/, hint);
  const text = lines.join("\n");
  assert.doesNotMatch(text, /\n\s*\n\s*\n\s*\n/, "no run of empty rows where the options would be");
});

test("list: PageDown and PageUp move ten items at a time and stop at the ends", async () => {
  const names = Array.from({ length: 25 }, (_, index) => `NAME_${index + 1}`);
  const down = await open("Settings", names, [], ["\x1b[6~", "\x1b[6~", "\r"]);
  assert.equal(down.picked, "NAME_21");
  const end = await open("Settings", names, [], ["\x1b[6~", "\x1b[6~", "\x1b[6~", "\r"]);
  assert.equal(end.picked, "NAME_25");
  const up = await open("Settings", names, [], ["\x1b[6~", "\x1b[6~", "\x1b[5~", "\r"]);
  assert.equal(up.picked, "NAME_11");
});

// Back from a page, the cursor was at the top again; it stays on the row that was opened.
test("list: it can open on a given item; the window of a long list follows it", async () => {
  const names = Array.from({ length: 17 }, (_, index) => `NAME_${index + 1}`);
  const { screens, picked } = await open("Settings", names, ["Add…"], ["\r"], { selected: { item: 13 } });
  assert.ok(screens[0].some((line) => /→ NAME_14/.test(line)), screens[0].join("\n"));
  assert.equal(picked, "NAME_14");
  const action = await open("Settings", ["a", "b"], ["Add…"], ["\r"], { selected: { action: 0 } });
  assert.equal(action.picked, "Add…");
});

// Three decisions that read alike; back from the third, the cursor was on the first.
test("pages: back from one of several rows that read alike, the cursor is on that one, and Enter opens it again", async () => {
  try { initTheme(); } catch { /* already */ }
  const { appendFile, mkdir } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { machine, startPi, trusting } = await import("./support/fake-pi.mjs");
  const box = await machine();
  await trusting(box);
  const directory = join(box.runtimeDir, "permissions", "logs");
  await mkdir(directory, { recursive: true });
  const at = new Date(Date.now() - 60_000);
  at.setSeconds(1);
  for (const n of [1, 2, 3]) {
    const time = new Date(at.getTime() + n * 1000).toISOString();
    await appendFile(join(directory, `log.${time.slice(0, 10)}.jsonl`), `${JSON.stringify({ time, tool: "bash", outcome: "allow", decision: "ask", reason: "complex-command", by: "user", answer: "once", summary: `python3 - <<'PY'\nprint(${n})\nPY` })}\n`);
  }
  const pi = await startPi(box, { mode: "tui" });
  const screens = [];
  const steps = [["\x1b[B", "\x1b[B", "\r"], ["\x1b"], ["\r"], ["\x1b"]];
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    screens.push(component.render(100).map(strip).join("\n"));
    for (const key of steps.shift() ?? ["\x1b"]) component.handleInput(key);
  }), { lists: true });
  await pi.command("log");
  // The list, the third (oldest) one's page, the list again, its page again.
  assert.match(screens[1], /print\(1\)/, screens[1]);
  assert.match(screens[3], /print\(1\)/, `back, Enter opens the same one again: ${screens[3]}`);
});

test("pages: back from a page of /permissions, the cursor is on the row that opened it, on the main page and in a list", async () => {
  try { initTheme(); } catch { /* already */ }
  const { machine, startPi, trusting } = await import("./support/fake-pi.mjs");
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { mode: "tui" });
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["npm", "test"], decision: "allow" } });
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  const screens = [];
  const steps = [
    [...Array(4).fill("\x1b[B"), "\r"], // the main page: down to "Rules for commands"
    ["\x1b[B", "\r"], // the rules: the second one
    ["\x1b"], // its choices: back
    [], // the rules again: what is chosen is looked at, then back
    [], // the main page again
  ];
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    screens.push(component.render(100).map(strip).join("\n"));
    const keys = steps.shift() ?? ["\x1b"];
    for (const key of keys.length ? keys : ["\x1b"]) component.handleInput(key);
  }), { lists: true });
  await pi.command("");
  const rules = screens[3];
  const main = screens[4];
  assert.match(rules, /→ .*make/, `the rule that was opened: ${rules}`);
  assert.match(main, /→ Rules for commands/, `the row that was opened: ${main}`);
});

// The settings on the sandbox and Approve for me pages line up in two columns, as on the main page.
// The page says which rows are a name and a value; nothing is guessed from the words, and on a narrow
// screen the value stays in view.
test("list: rows the page gives as a name and a value line up; others stay as they are; on a narrow screen the value stays", async () => {
  const items = ["Sandbox: off", "Sites it can download from: package sites", "Model: typesafe/jev-latest", "~/Library/Caches/tool: old"];
  const columns = [["Sandbox", "off"], ["Sites it can download from", "package sites"], ["Model", "typesafe/jev-latest"], undefined];
  const { screens, picked } = await open("Sandbox", items, ["Run the guide again"], ["\x1b[B", "\x1b[B", "\r"], { columns });
  const lines = screens[0];
  const at = (name, value) => lines.find((row) => row.includes(name) && row.includes(value))?.indexOf(value);
  assert.ok(at("Sandbox", "off") === at("Sites it can download from", "package sites") && at("Model", "typesafe") === at("Sandbox", "off"), lines.join("\n"));
  assert.ok(lines.some((row) => row.includes("~/Library/Caches/tool: old")), "a row not given as a pair is drawn as it is");
  assert.equal(picked, "Model: typesafe/jev-latest", "what is picked is the row, as it is");
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const long = "A setting with a name far longer than any screen of forty-four columns";
  for (const width of [44, 30, 27, 20]) {
    let narrow;
    await showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {} }, {}, {}, resolve);
      narrow = component.render(width).map(strip);
      component.handleInput("\x1b");
    }) }, "Approve for me", ["Show while it decides: on", `${long}: off`], [], { columns: [["Show while it decides", "on"], [long, "off"]] });
    assert.ok(narrow.some((row) => /Show while.*\bon$/.test(row.trimEnd())), `${width}: the value is in view:\n${narrow.join("\n")}`);
    assert.ok(narrow.some((row) => /\boff$/.test(row.trimEnd())), `${width}: a long name is cut, not the value:\n${narrow.join("\n")}`);
  }
  // On a wide screen every value of the Approve for me page is whole and lined up;
  // on a narrow one a name gives way only while it keeps its first twelve characters. Past that the value is cut at its
  // end, and the whole of it is shown under the list while the cursor is on its row.
  const delegate = [["Approve for me", "off, what it sends has changed"], ["Confidence needed", "high"], ["Show while it decides", "on"], ["Model", "typesafe/jev-latest"]];
  for (const width of [80, 44, 30]) {
    let shown;
    await showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {} }, {}, {}, resolve);
      shown = component.render(width).map(strip).map((row) => row.trimEnd());
      component.handleInput("\x1b");
    }) }, "Approve for me", delegate.map(([name, value]) => `${name}: ${value}`), [], { columns: delegate });
    for (const [name, value] of delegate) {
      const row = shown.find((line) => line.trim() !== "Approve for me" && line.includes(name.slice(0, 12)));
      assert.ok(row, `${width}: "${name}" keeps its start:\n${shown.join("\n")}`);
      assert.ok(row.endsWith(` ${value}`) || row.endsWith("…"), `${width}: "${value}" whole or cut at its end:\n${shown.join("\n")}`);
    }
    if (width === 80) assert.equal(new Set(delegate.map(([, value]) => shown.find((row) => row.endsWith(` ${value}`)).indexOf(value))).size, 1, "on a wide screen they line up");
    // The cursor starts on the first row: cut, its value is whole under the list.
    if (shown.find((line) => line.includes("→")).endsWith("…")) assert.ok(shown.some((line) => line.trim() === "off, what it sends has changed" || line.includes("what it sends")), `${width}: whole under the list:\n${shown.join("\n")}`);
  }
});

// The sandbox's cache folders cut the row's name to "Cac…". The name stays whole; the long value is cut
// and shown whole under the list, with what the row is for; the page keeps its height as the cursor moves.
test("list: a long value is cut, not the name, and is shown whole under the list with the row's help", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const caches = "~/.npm, ~/Library/Caches/pip, ~/Library/pnpm/store, ~/.bun/install/cache, ~/.cargo/registry, ~/go/pkg/mod";
  const columns = [["Sandbox", "off"], ["Cache folders it can change", caches], ["Use your SSH agent", "off"]];
  const screens = [];
  await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, {}, {}, resolve);
    screens.push(component.render(80).map(strip).map((row) => row.trimEnd()));
    component.handleInput("\x1b[B");
    screens.push(component.render(80).map(strip).map((row) => row.trimEnd()));
    component.handleInput("\x1b");
  }) }, "Sandbox", columns.map(([name, value]) => `${name}: ${value}`), [], { columns, descriptions: ["What the sandbox does.", "Package tools keep downloaded files here.", undefined] });
  const [first, second] = screens;
  assert.ok(first.some((line) => line.includes("Cache folders it can change") && line.endsWith("…")), first.join("\n"));
  assert.ok(first.some((line) => line.includes("What the sandbox does.")), first.join("\n"));
  assert.ok(second.some((line) => line.includes("~/go/pkg/mod") && !line.includes("Cache folders")), `the whole value under the list:\n${second.join("\n")}`);
  assert.ok(second.some((line) => line.includes("Package tools keep downloaded files here.")), second.join("\n"));
  assert.equal(first.length, second.length, "the page keeps its height");
});

// The Approve for me page did not fit 80 by 24 and its first lines were cut. The
// help under the items gives way first: two lines, then none.
test("list: on a short screen the help under the items gives way before the title", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const columns = Array.from({ length: 7 }, (_, index) => [`Setting number ${index}`, "on"]);
  const help = "A help text that is long enough to take three lines at eighty columns, because it says what the setting does, what each of its values means, and what happens when it is off.";
  const title = ["Approve for me", "A line that says what this page is for.", "", "A state line.", "Another line.", "", "The cost of this session."].join("\n");
  for (const rows of [24]) {
    let shown;
    await showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {}, terminal: { rows } }, {}, {}, resolve);
      shown = component.render(80).map(strip);
      component.handleInput("\x1b");
    }) }, title, columns.map(([name, value]) => `${name}: ${value}`), [], { columns, descriptions: columns.map(() => help) });
    assert.ok(shown.some((line) => line.includes("Approve for me")), `${rows} rows: the title is in view:\n${shown.join("\n")}`);
    assert.ok(shown.some((line) => /move/.test(line)), `${rows} rows: the keys are in view`);
  }
});

// Each setting's words start with its name, so the page can draw it in two columns; a change to one wording that broke
// this would leave its row unaligned without a sound.
test("settings: the rows of the sandbox and Approve for me pages start with their names", async () => {
  const { sandboxText } = await import("../../extensions/permissions/sandbox-copy.ts");
  const { delegateText } = await import("../../extensions/permissions/delegate-copy.ts");
  const { asSetting } = await import("../../extensions/shared/dialog.ts");
  const page = sandboxText.page;
  const words = delegateText.delegate;
  for (const [name, label] of [
    [page.settings.state, page.state(false)], [page.settings.caches, page.caches(["~/.npm"])], [page.settings.sites, page.sites(2)],
    [page.settings.variables, page.variables([])], [page.settings.ssh, page.ssh(true)], [page.settings.outside, page.outside(["docker compose"])],
    [words.settings.bar, words.bar("high")], [words.settings.show, words.show(false)], [words.settings.model, words.model("x/y")],
    [words.settings.mode, words.mode(true)],
  ]) assert.ok(asSetting(name, label), `${label} starts with ${name}`);
});

// A look that ended while its tool's list was open still read "reading its code" there. A list the page
// keeps live is drawn again when what it shows changes; the cursor stays on its row.
test("list: a live list is drawn again when what it shows changes, and stops listening when it closes", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  let labels = ["ask_user_question   allow", "todo                allow · reading its code"];
  let listener;
  let stopped = false;
  const screens = [];
  const picked = await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, {}, {}, resolve);
    component.handleInput("\x1b[B");
    screens.push(component.render(80).map(strip).join("\n"));
    labels = ["ask_user_question   allow", "todo                allow"];
    listener();
    screens.push(component.render(80).map(strip).join("\n"));
    component.handleInput("\r");
  }) }, "Tools", labels, [], { live: { items: () => labels, on: (update) => { listener = update; return () => { stopped = true; }; } } });
  assert.match(screens[0], /reading its code/);
  assert.doesNotMatch(screens[1], /reading its code/, screens[1]);
  assert.match(screens[1], /→ .*todo/, "the cursor stays on its row");
  assert.deepEqual(picked, { item: 1, key: "1" });
  assert.ok(stopped, "it stops listening");
});

// A list drawn again while the cursor was on an action for the ticked ones put it back on the first item.
test("list: drawn again by its page, the cursor stays on the action it was on", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  let listener;
  const items = ["ask_user_question   allow", "todo                allow · reading its code"];
  const picked = await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, {}, {}, resolve);
    for (const key of [" ", "\t"]) component.handleInput(key);
    listener();
    component.handleInput("\r");
  }) }, "Tools", items, [], { batch: (chosen) => [{ label: `Change selected (${chosen.length})…` }], live: { items: () => items, on: (update) => { listener = update; return () => undefined; } } });
  assert.deepEqual(picked, { batch: 0, chosen: [0], keys: ["0"] });
});

// A tool whose code was read moves from the list to Done while the list is open. The ticks stay on the
// rows they were on, and the count of Done follows.
test("list: a row that leaves a live list takes no other row's tick; its actions are drawn again with it", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  let listener;
  let rows = ["a", "b", "c"];
  let done = 0;
  const screens = [];
  const picked = await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, {}, {}, resolve);
    for (const key of ["\x1b[B", "\x1b[B", " "]) component.handleInput(key);
    rows = ["a", "c"]; done = 1;
    listener();
    screens.push(component.render(80).map(strip));
    for (const key of ["\t", "\r"]) component.handleInput(key);
  }) }, "Tools", rows, ["Done (0)…", "Back"], { ...batch, keys: rows, live: { items: () => rows, keys: () => rows, actions: () => [`Done (${done})…`, "Back"], on: (update) => { listener = update; return () => undefined; } } });
  assert.ok(screens[0].some((line) => /\[x\] c/.test(line)) && screens[0].some((line) => /\[ \] a/.test(line)), screens[0].join("\n"));
  assert.ok(screens[0].some((line) => /Done \(1\) +›/.test(line)), screens[0].join("\n"));
  assert.deepEqual(picked, { batch: 0, chosen: [1], keys: ["c"] });
});

// A look that ends while the page is open is said on the page, above the keys, not only in a notice
// that may scroll out of sight.
test("list: a live list says what just happened above its keys", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  let listener;
  let said = [];
  const screens = [];
  await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, {}, {}, resolve);
    screens.push(component.render(80).map(strip));
    said = ["Finished reading the code of a. The model suggests: allow. It is under Done."];
    listener();
    screens.push(component.render(80).map(strip));
    component.handleInput("\x1b");
  }) }, "Tools", ["a", "b"], ["Back"], { live: { items: () => ["a", "b"], status: () => said, on: (update) => { listener = update; return () => undefined; } } });
  assert.ok(!screens[0].some((line) => /Finished reading/.test(line)));
  const at = screens[1].findIndex((line) => /Finished reading the code of a/.test(line));
  const keys = screens[1].findIndex((line) => /move/.test(line));
  assert.ok(at !== -1 && at < keys, screens[1].join("\n"));
});

// In the list of suggestions two rows with a long source cut their own names and stood out of line.
test("list: two columns share one width so that the widest value fits, the names cut alike", async () => {
  const pairs = [["Allow fffind", "from reading its code (possibly out of date)"], ["Keep asking about fetch_content", "from reading its code (possibly out of date)"], ["Allow get_goal", "from reading its code"]];
  const { screens } = await open("Suggestions", pairs.map(([what, from]) => `${what}   ${from}`), [], [], { columns: pairs, ...batch });
  const starts = screens[0].filter((line) => line.includes("from reading")).map((line) => line.indexOf("from reading"));
  assert.equal(starts.length, 3, screens[0].join("\n"));
  assert.equal(new Set(starts).size, 1, screens[0].join("\n"));
  assert.ok(screens[0].some((line) => line.includes("(possibly out of date)")), "the value whole");
});

// The first-run question asks in a turn; stopping the turn closes it as Esc would.
test("list: stopping what asked closes the list as Esc would, also when stopped before it opens", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const stop = new AbortController();
  let opened = 0;
  const ui = { custom: (factory) => new Promise((resolve) => { opened++; factory({ requestRender() {} }, {}, {}, resolve); }) };
  const shown = showList(ui, "Where?", [], ["This folder", "Nowhere yet"], { signal: stop.signal });
  stop.abort();
  assert.equal(await shown, undefined);
  assert.equal(await showList(ui, "Where?", [], ["This folder"], { signal: stop.signal }), undefined);
  assert.equal(opened, 1, "a list stopped before it opens is not drawn");
});

// A live list drawn again kept the cursor by its place, so a row taken away above it put the
// cursor on the next tool, and Enter opened that one. The cursor stays on its row by its key; when its row goes, at
// its place.
test("list: in a live list the cursor stays on its row by its key, whatever comes or goes around it", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const run = async (before, after, keys, search = false) => {
    let rows = before;
    let listener;
    return showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {} }, {}, {}, resolve);
      for (const key of keys) component.handleInput(key);
      rows = after;
      listener();
      component.handleInput("\r");
    }) }, "Tools", rows, ["Done…"], { search, keys: rows, live: { items: () => rows, keys: () => rows, actions: () => ["Done…"], on: (update) => { listener = update; return () => undefined; } } });
  };
  assert.equal((await run(["a", "b", "c"], ["b", "c"], [DOWN])).key, "b", "a row before it goes");
  assert.equal((await run(["a", "b", "c"], ["x", "a", "b", "c"], [DOWN])).key, "b", "a row comes before it");
  assert.equal((await run(["a", "b", "c"], ["c", "b", "a"], [DOWN])).key, "b", "the rows change order");
  assert.equal((await run(["a", "b", "c"], ["a", "c"], [DOWN])).key, "c", "its own row goes: the one now at its place");
  assert.equal((await run(["apple", "banana", "blueberry"], ["avocado", "banana", "blueberry"], ["/", "b", DOWN], true)).key, "blueberry", "while the list is searched");
  assert.deepEqual(await run(["a", "b", "c"], ["b", "c"], [DOWN, DOWN, DOWN]), { action: 0 }, "on an action, it stays there");
});

// An option that changes something in place made the whole page flash: the page went, Pi's editor
// was drawn in its place, then the page came back. Pi draws right after it hands a view a key, before anything the key
// set going. In the one view (screen.ts) Pi is shown something every time, from the first page to the last, and opens
// one view for the whole visit; also when an answer is written first, and when going back.
test("pages: from one page to the next, Pi never draws its editor or an empty view in between, and opens one view", async () => {
  try { initTheme(); } catch { /* already */ }
  const { machine, startPi, trusting } = await import("./support/fake-pi.mjs");
  const { piScreen } = await import("./support/pi-screen.mjs");
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { mode: "tui" });
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["npm", "test"], decision: "allow" } });
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  const terminal = piScreen();
  pi.ui.custom = Object.assign((factory, options) => terminal.ui.custom(factory, options), { whole: true });
  const steps = [
    [...Array(4).fill(DOWN), "\r"], // the main page: Rules for commands
    [DOWN, "\r"], // the rules: make
    [DOWN, "\r"], // its decisions: another one, written at once
    ["\x1b"], // the rules again: back
    ["\x1b"], // the main page again: closed
  ];
  const visit = pi.command("");
  // Each key goes to the page it is for: a page is drawn when it is ready, and a fixed wait lost the race on a busy machine.
  const titles = [/^Permissions$/, /^Rules for commands$/, /make/, /^Rules for commands$/, /^Permissions$/];
  const plain = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();
  for (const [index, keys] of steps.entries()) {
    const title = () => terminal.shown().map(plain).find((line) => line && !/^─+$/.test(line)) ?? "";
    await until(() => !terminal.editorShown && titles[index].test(title()), () => `the page for step ${index}: ${title()}`);
    assert.match(title(), titles[index], `the page for step ${index}`);
    terminal.press(...keys);
  }
  await visit;
  await until(() => terminal.editorShown, "the view closed");
  assert.notEqual(pi.permissions.rules.current().entries.find((entry) => entry.rule.type === "command" && entry.rule.prefix[0] === "make")?.rule.decision, "allow", "the decision was written");
  assert.equal(terminal.opened, 1, "one view for the visit");
  const first = terminal.frames.findIndex((frame) => !frame.editor);
  const last = terminal.frames.findLastIndex((frame) => !frame.editor);
  const between = terminal.frames.slice(first, last + 1);
  assert.deepEqual(between.filter((frame) => frame.editor || frame.empty), [], terminal.frames.map((frame) => (frame.editor ? "editor" : frame.empty ? "empty" : frame.lines.find((line) => line.trim() && !line.includes("─"))?.trim().slice(0, 20))).join(" | "));
  assert.ok(terminal.editorShown, "closed at the end");
});

// A question stopped listening for the turn's stop only when the stop came, so each answered question
// left a listener on the turn's signal.
test("question: answered, it stops listening for a stop", async () => {
  try { initTheme(); } catch { /* already */ }
  const { showPrompt } = await import("../../extensions/shared/prompt-view.ts");
  const { getEventListeners } = await import("node:events");
  const turn = new AbortController();
  const answer = await showPrompt({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    assert.equal(getEventListeners(turn.signal, "abort").length, 1, "it listens while it is open");
    component.handleInput("\r");
  }) }, { title: "Pi wants to run a command", why: "No rule covers this.", summary: "docker ps", tool: "bash", cwd: "/a", category: "command", options: [{ choice: "once", label: "Allow once" }, { choice: "deny", label: "Deny" }] }, turn.signal);
  assert.equal(answer, "once");
  assert.equal(getEventListeners(turn.signal, "abort").length, 0);
});

const RIGHT = "\x1b[C";
const LEFT = "\x1b[D";

test("list: → opens a row that leads on, as Enter does, and does nothing on any other; b does nothing", async () => {
  const items = ["page", "plain", "switch", "toggle"];
  const options = { inside: true, opens: [true], switches: [, , true], toggles: [, , , false], actionOpens: [, true] };
  const at = (place, ...keys) => open("t", items, ["Act", "More"], [...Array(place).fill(DOWN), ...keys], options);
  assert.deepEqual((await at(0, RIGHT)).place, { item: 0, key: "0" });
  assert.deepEqual((await at(5, RIGHT)).place, { action: 1 });
  // Nothing picked: the Esc that the helper ends with goes to the first page.
  for (const place of [1, 2, 3, 4]) assert.deepEqual((await at(place, RIGHT)).place, { quit: true }, `row ${place}`);
  assert.deepEqual((await at(0, "b")).place, { quit: true });
  // A switch whose name ends in dots is still a switch.
  assert.deepEqual((await open("t", ["cut short…"], [], [RIGHT], { inside: true, toggles: [true] })).place, { quit: true });
  // Kitty's way to send an arrow that is pressed.
  assert.deepEqual((await at(0, "\x1b[1;1:1C")).place, { item: 0, key: "0" });
  // The keys say → only where it does something.
  const hint = async (place) => (await at(place)).screens.at(-1).join(" ").replace(/\s+/g, " ");
  assert.match(await hint(0), /enter\/→ open/);
  assert.match(await hint(1), /enter choose/);
  for (const place of [1, 2, 3, 4]) assert.doesNotMatch(await hint(place), /\/→/);
});

test("list: → on an action for the ticked ones says why it cannot be used, as Enter does, and opens it once it can", async () => {
  const several = { batch: (chosen) => [{ label: `With selected (${chosen.length})…` }] };
  const none = await open("t", ["a", "b"], [], [DOWN, DOWN, RIGHT], several);
  assert.match(none.screens.at(-1).join("\n"), /Nothing is selected/);
  assert.equal(none.place, undefined);
  assert.deepEqual((await open("t", ["a", "b"], [], [" ", DOWN, DOWN, RIGHT], several)).place, { batch: 0, chosen: [0], keys: ["0"] });
});

test("list: ← goes back in a list inside another and in a question opened from one, and does nothing on a first one; the keys say which", async () => {
  const hint = (shown) => shown.screens[0].join(" ").replace(/\s+/g, " ");
  // Esc, which the helper ends with, would give quit in a list inside another: ← came first.
  const inside = await open("t", ["a"], [], [LEFT], { inside: true });
  assert.equal(inside.place, undefined);
  assert.match(hint(inside), /← back escape\/ctrl\+c first page/);
  const question = await open("t", [], ["Yes"], [LEFT, "\r"], { question: true });
  assert.equal(question.place, undefined, "← closed it before Enter");
  assert.match(hint(question), /←\/escape\/ctrl\+c back/);
  const first = await open("t", ["a"], [], [LEFT, "\r"], {});
  assert.deepEqual(first.place, { item: 0, key: "0" }, "← left it open for Enter");
  assert.match(hint(first), /escape\/ctrl\+c close/);
  assert.doesNotMatch(hint(first), /←|back/);
  // Text alone: the same.
  assert.match(hint(await open("text", [], [], [LEFT], { question: true })), /←\/escape\/ctrl\+c back/);
  let closed = false;
  const { showList } = await import("../../extensions/shared/list-view.ts");
  let text;
  void showList({ custom: (factory) => new Promise((resolve) => { text = factory({ requestRender() {} }, {}, {}, resolve); }) }, "text", [], [], {}).then(() => { closed = true; });
  text.handleInput(LEFT);
  text.handleInput("b");
  await settled();
  assert.equal(closed, false, "a first page of text stays");
});

test("list: while a search is open ← and → move in what is typed and neither open nor leave, at its ends too", async () => {
  const options = { search: true, inside: true, opens: [true, true] };
  const moved = await open("t", ["ab", "b"], [], ["/", "b", LEFT, "a", RIGHT, "x", "\x1b"], options);
  assert.ok(moved.screens.at(-2).some((line) => line.includes("> abx")), moved.screens.at(-2).join("\n"));
  const ends = await open("t", ["ab", "b"], [], ["/", LEFT, RIGHT, "b", LEFT, LEFT, LEFT, RIGHT, RIGHT, RIGHT, "\x1b"], options);
  const last = ends.screens.at(-2).join(" ").replace(/\s+/g, " ");
  assert.ok(last.includes("> b") && last.includes("enter open") && !/[←]|\/→/.test(last), last);
});

test("Tab goes to the next block and Shift+Tab to the one before, round the ends, however many there are", async () => {
  const { nextBlock } = await import("../../extensions/shared/list-view.ts");
  const starts = [0, 4, 7];
  const round = (from, step) => { const seen = []; for (let at = from, i = 0; i < 3; i++) seen.push(at = nextBlock(starts, at, step)); return seen; };
  assert.deepEqual(round(0, 1), [4, 7, 0]);
  assert.deepEqual(round(0, -1), [7, 4, 0]);
  for (const within of [4, 5, 6]) assert.deepEqual([nextBlock(starts, within, 1), nextBlock(starts, within, -1)], [7, 0], `${within}`);
  for (const within of [7, 9]) assert.deepEqual([nextBlock(starts, within, 1), nextBlock(starts, within, -1)], [0, 4], `${within}`);
  // On no row, as after a search that found nothing: the first one, or the last.
  assert.deepEqual([nextBlock(starts, -1, 1), nextBlock(starts, -1, -1)], [0, 7]);
  assert.deepEqual([nextBlock([0], -1, 1), nextBlock([0], -1, -1)], [0, 0]);
});

test("list: what can be done with the ticked ones and the actions are one block: one Tab from the items, one back", async () => {
  const several = { batch: () => [{ label: "With selected" }] };
  for (const key of ["\t", "\x1b[Z"]) {
    const { screens } = await open("t", ["a", "b", "c"], ["Act"], [DOWN, key, key], several);
    assert.ok(screens[2].some((line) => line.includes("→ With selected")), screens[2].join("\n"));
    assert.ok(screens[3].some((line) => /→ .*b$/.test(line.trimEnd())), screens[3].join("\n"));
  }
});
