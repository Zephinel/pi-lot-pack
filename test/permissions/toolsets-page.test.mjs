// The tool sets' page in the real list view and the one view: what each row says, the keys, and
// removing a set.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ends, settled } from "../support/time.mjs";

import { initTheme } from "@earendil-works/pi-coding-agent";

import { openToolsets } from "../../extensions/toolsets/pages.ts";
import { piScreen } from "./support/pi-screen.mjs";
import { roomOf } from "../../extensions/shared/frame.ts";

const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const DOWN = "\x1b[B";
const UP = "\x1b[A";
const ENTER = "\r";
const ESC = "\x1b";
const PRESETS = [{ name: "read-only", tools: ["read", "grep", "find", "ls"], bash: "read-only", network: true }, { name: "chat-only", tools: [], bash: "off" }];
const MINE = { name: "mine", tools: [], bash: "off" };

/** The page opened on a screen: `go` presses keys and gives what is drawn after them. */
async function opened(start = [...PRESETS, MINE], { rows = 60, width = 100, sandboxed = true, hasSandbox = true, canLook = true, removes = true, saves = true, tools = ["read"], look = async () => undefined } = {}) {
  try { initTheme(); } catch { /* already */ }
  const terminal = piScreen({ rows, width });
  let sets = start;
  const removed = [];
  const saved = [];
  let closed = false;
  // As the command gives it: not held yet. The screen's own dialogs throw, so this shows that the page stays in one view.
  const page = openToolsets({ mode: "tui", ui: terminal.ui }, {
    sets: () => sets, active: () => "normal", use: () => undefined,
    save: async (set) => { saved.push(set); if (!saves) return false; sets = sets.some((one) => one.name === set.name) ? sets.map((one) => (one.name === set.name ? set : one)) : [...sets, set]; return true; },
    remove: async (name) => { removed.push(name); if (!removes) return false; sets = sets.filter((set) => set.name !== name); return true; },
    sandboxed: () => sandboxed, hasSandbox: () => hasSandbox, canLook: () => canLook,
    tools: async () => [...tools.map((name) => ({ name, lookable: false })), { name: "write", source: "npm:x", lookable: true }],
    look,
  }).finally(() => { closed = true; });
  const shown = () => terminal.shown().map(strip);
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return shown(); };
  await settled();
  const close = async () => { for (let i = 0; i < 8 && !closed; i++) { terminal.press(ESC); await settled(); } await ends(page, "the page"); };
  return { go, shown, removed, saved, close, notices: terminal.ui.notices, saw: (message) => terminal.saw(message), setSets: (next) => { sets = next; } };
}
const has = (screen, words) => screen.some((line) => line.includes(words));

test("the presets say what they do when chosen; a set of the user's has nothing made up for it", async () => {
  const { go, shown, close } = await opened();
  const normal = shown();
  assert.ok(has(normal, "permission rules still apply"), normal.join("\n"));
  const readOnly = await go(DOWN);
  assert.ok(has(readOnly, "cannot change files"), readOnly.join("\n"));
  assert.ok(!has(normal, "cannot change files"), "only the row with the cursor");
  assert.ok(has(await go(DOWN), "cannot use tools or run commands"));
  const mine = await go(DOWN);
  assert.ok(!has(mine, "permission rules") && !has(mine, "cannot"), mine.join("\n"));
  assert.ok(has(await go(DOWN), "without extensions, skills"));
  await close();
});

test("read-only: commands can use the internet unless the set turns it off; a set that does not say so has it on", async () => {
  const { PRESETS: shipped, READ_ONLY_NAME } = await import("../../src/toolsets/model.ts");
  assert.equal(shipped.find((set) => set.name === READ_ONLY_NAME).network, true);
  const page = await opened([{ name: "mine", tools: [], bash: "read-only" }]);
  await page.go(DOWN, DOWN, DOWN, ENTER);
  await settled();
  await page.go(ENTER);
  await settled();
  const row = page.shown();
  assert.ok(has(row, "[x] Internet for read-only commands"), row.join("\n"));
  const on = await page.go(DOWN, DOWN, DOWN);
  assert.ok(has(on, "space turn on or off"), on.join("\n"));
  await page.go(" ");
  assert.equal(page.saved.at(-1).network, false, "space turns it, as every switch");
  await settled();
  assert.ok(has(page.shown(), "[ ] Internet for read-only commands"));
  await page.close();
});

test("a preset the user changed no longer says what the preset does", async () => {
  const { go, close } = await opened([{ name: "read-only", tools: ["read", "write"], bash: "all" }]);
  const changed = await go(DOWN);
  assert.ok(!has(changed, "cannot change files"), changed.join("\n"));
  await close();
});

test("a set of the user's can be removed from the first page, with the key the permission pages use; a preset cannot", async () => {
  const { go, removed, close } = await opened();
  const preset = await go(DOWN);
  assert.ok(!has(preset, "d remove"), preset.join("\n"));
  await go("d");
  assert.deepEqual(removed, []);
  const mine = await go(DOWN, DOWN);
  assert.ok(has(mine, "d remove"), mine.join("\n"));
  const after = await go("d");
  assert.deepEqual(removed, ["mine"]);
  assert.ok(!after.some((line) => /\bmine\b/.test(line)), after.join("\n"));
  await close();
});

/** On the page of the set `mine`: through "Change a tool set". */
const onMine = () => onMineWith();
async function onMineWith(options) {
  const page = await opened(undefined, options);
  await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await page.go(DOWN, DOWN, ENTER);
  await settled();
  return page;
}

test("on a set's page the rows name what they are, each says what it is for, and All tools turns with space", async () => {
  const { go, shown, saved, close } = await onMine();
  const first = shown();
  assert.ok(has(first, "in tool set mine"), first.join("\n"));
  assert.ok(has(first, "Commands Pi can run: none"));
  assert.ok(has(first, "Shortcut: none"));
  assert.ok(!first.some((line) => /\bKey:/.test(line)));
  assert.ok(has(first, "Remove this tool set"));
  assert.ok(has(await go(DOWN, DOWN), "Choose all, read-only or none"));
  const all = await go(DOWN);
  assert.ok(has(all, "including tools added later"), all.join("\n"));
  assert.ok(has(all, "space turn on or off"), "the keys say so");
  assert.ok(has(await go(DOWN), "sends data to the network"));
  assert.ok(has(await go(DOWN), "switches to this tool set"));
  await go(UP, UP, " ");
  assert.ok(saved.some((set) => set.tools === "all"), "space on All tools saved it");
  await close();
});

test("Commands goes round its three values, and the shortcut's question says what it is", async () => {
  const { go, saved, close } = await onMine();
  await go(DOWN, DOWN, ENTER);
  assert.equal(saved[0].bash, "all");
  await settled();
  await close();
  const again = await onMine();
  const asked = await again.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  assert.ok(has(asked, "Shortcut for this tool set"), asked.join("\n"));
  await again.close();
});

/** Types a name in the box and answers it. */
const named = async (page, name) => { await page.go(...name, ENTER); await settled(); };
/** Opens the question that "New tool set" asks. */
const newSet = async (page) => { await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN); return page.go(ENTER); };

test("a new set starts from nothing or from a preset; chat-only is nothing already; Esc makes nothing", async () => {
  const page = await opened();
  const asked = await newSet(page);
  assert.ok(has(asked, "What should the new tool set start from?"), asked.join("\n"));
  assert.ok(has(asked, "Nothing selected"));
  assert.ok(has(asked, "Based on normal"));
  assert.ok(has(asked, "Based on read-only"));
  assert.ok(!has(asked, "Based on chat-only"));
  assert.ok(!has(asked, "Based on mine"), "only the presets");
  await page.close();
  assert.deepEqual(page.saved, []);
});

test("nothing selected: no tools, no commands, and nothing to go back to", async () => {
  const page = await opened();
  await newSet(page);
  await page.go(ENTER);
  await named(page, "fresh");
  assert.deepEqual(page.saved[0], { name: "fresh", tools: [], bash: "off" });
  const shown = page.shown();
  assert.ok(has(shown, "in tool set fresh"), shown.join("\n"));
  assert.ok(has(shown, "[ ] read"));
  assert.ok(!has(shown, "Back to"));
  await page.close();
});

test("based on a preset: its choices, as it is now; more can be ticked; Back to it restores them and keeps the shortcut", async () => {
  // The user's own read-only, changed from what ships: what they see is what they start from.
  const theirs = { name: "read-only", tools: ["read", "grep"], bash: "read-only", network: false };
  const page = await opened([theirs, MINE]);
  await page.go(DOWN, DOWN, DOWN, DOWN, DOWN);
  await page.go(ENTER);
  await page.go(DOWN, DOWN, ENTER);
  await named(page, "base");
  assert.deepEqual(page.saved[0], { name: "base", tools: ["read", "grep"], bash: "read-only", network: false, from: "read-only" });
  const start = page.shown();
  assert.ok(has(start, "[x] read"), start.join("\n"));
  assert.ok(has(start, "Remove this tool set"));
  assert.ok(!has(start, "Restore read-only"), "nothing changed yet");
  await page.go(DOWN, " ");
  await settled();
  assert.deepEqual(page.saved.at(-1).tools, ["read", "grep", "write"]);
  const changed = page.shown();
  assert.ok(has(changed, "Restore read-only"), changed.join("\n"));
  await page.close();
});

test("Back to the preset: the tools, commands and internet come back; the name, the shortcut and where it came from stay", async () => {
  const base = { name: "base", tools: ["read", "write"], bash: "off", network: false, key: "ctrl+alt+b", from: "read-only", instructions: "Do not write." };
  const page = await opened([...PRESETS, base]);
  await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await page.go(DOWN, DOWN, ENTER);
  await settled();
  const shown = page.shown();
  assert.ok(has(shown, "Restore read-only"), shown.join("\n"));
  const rows = shown.filter((line) => /Commands Pi|All tools|Read the code|Shortcut|Instructions for|Restore |Remove this/.test(line)).length;
  await page.go(DOWN, ...Array.from({ length: rows - 1 }, () => DOWN), ENTER);
  await settled();
  assert.deepEqual(page.saved.at(-1), { name: "base", tools: ["read", "grep", "find", "ls"], bash: "read-only", network: true, key: "ctrl+alt+b", from: "read-only", instructions: "Do not write." });
  await page.close();
});

test("the same choices in another order are the same choices", async () => {
  const { sameChoices, readSet } = await import("../../src/toolsets/model.ts");
  assert.equal(sameChoices({ tools: ["a", "b"], bash: "off" }, { tools: ["b", "a"], bash: "off" }), true);
  assert.equal(sameChoices({ tools: ["a"], bash: "off" }, { tools: ["a", "b"], bash: "off" }), false);
  assert.equal(sameChoices({ tools: "all", bash: "all" }, { tools: ["a"], bash: "all" }), false);
  assert.equal(sameChoices({ tools: [], bash: "read-only" }, { tools: [], bash: "read-only", network: true }), true, "on unless it says no");
  assert.equal(sameChoices({ tools: [], bash: "read-only", network: false }, { tools: [], bash: "read-only" }), false);
  assert.equal(sameChoices({ tools: [], bash: "off", network: false }, { tools: [], bash: "off" }), true, "only commands use it");
  assert.equal(readSet("x", { tools: [], bash: "off", from: "read-only" }).from, "read-only");
  assert.equal(readSet("x", { tools: [], bash: "off", from: 3 }), undefined);
  assert.equal(readSet("x", { tools: [], bash: "off", instructions: "  Only answer.  " }).instructions, "Only answer.");
  assert.equal("instructions" in readSet("x", { tools: [], bash: "off", instructions: "   " }), false, "blank is none");
  assert.equal(readSet("x", { tools: [], bash: "off", instructions: 3 }), undefined);
});

test("without the sandbox the words say what happens: commands cannot reach the internet", async () => {
  const page = await opened([...PRESETS, { name: "mine", tools: [], bash: "read-only" }], { sandboxed: false });
  const help = (await page.go(DOWN)).join(" ");
  assert.match(help, /cannot reach the internet/);
  assert.doesNotMatch(help, /can download/);
  assert.doesNotMatch(help, /cannot change files/, "without the sandbox that is not known");
  await page.go(DOWN, DOWN, DOWN, DOWN, ENTER);
  await page.go(DOWN, DOWN, ENTER);
  await settled();
  const row = (await page.go(DOWN, DOWN, DOWN)).join(" ");
  assert.match(row, /only when the sandbox is on/);
  await page.close();
  const { words } = await import("../../extensions/toolsets/copy.ts");
  const off = words.toModel.section(PRESETS[0], false, []);
  assert.match(off, /cannot reach the network/);
  assert.doesNotMatch(off, /can read from the network/);
  assert.match(words.toModel.section({ name: "x", tools: [], bash: "read-only" }, true, []), /can read from the network/, "no field: on");
  assert.match(words.toModel.section({ name: "x", tools: [], bash: "read-only", network: false }, true, []), /cannot reach the network/);
});

test("space on a row among the actions that is no switch leaves the list and the search alone", async () => {
  const page = await onMine();
  const before = await page.go(DOWN, DOWN);
  const after = await page.go(" ");
  assert.deepEqual(after, before);
  assert.deepEqual(page.saved, []);
  await page.close();
});

test("a short screen: the tools scroll, and the row with the cursor still says what it is for", async () => {
  const tools = Array.from({ length: 13 }, (_, index) => `tool${index}`);
  const page = await opened([...PRESETS, MINE], { rows: 24, tools });
  await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await page.go(DOWN, DOWN, ENTER);
  await settled();
  const shown = await page.go(...Array.from({ length: 14 }, () => DOWN));
  assert.ok(shown.length <= roomOf({ terminal: { rows: 24 } }), String(shown.length));
  assert.ok(has(shown, "Choose all, read-only or none"), shown.join("\n"));
  assert.ok(has(shown, "→ Commands Pi can run"));
  await page.close();
});

test("a removal that fails says so, and the set stays; the page of the set stays open", async () => {
  const first = await opened([...PRESETS, MINE], { removes: false });
  await first.go(DOWN, DOWN, DOWN, "d");
  await settled();
  assert.ok(first.saw(/mine was not removed/));
  assert.ok(has(first.shown(), "mine"));
  await first.close();
});

test("after the last set of the user's goes, the cursor is not on pure-pi, where Enter restarts Pi", async () => {
  const page = await opened();
  const after = await page.go(DOWN, DOWN, DOWN, "d");
  assert.ok(has(after, "→ chat-only"), after.join("\n"));
  await page.close();
});

test("Back to takes away what the preset does not have; the shortcut stays only if there is one, and the help says so", async () => {
  const base = { name: "base", tools: ["read"], bash: "read-only", network: false, from: "normal" };
  const page = await opened([...PRESETS, base]);
  await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await page.go(DOWN, DOWN, ENTER);
  await settled();
  // read, write, Commands, Internet, All tools, Read the code, Shortcut, Instructions, Back to.
  const on = await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN);
  assert.ok(has(on, "→ Restore normal"), on.join("\n"));
  assert.ok(!has(on, "shortcut stays"), "there is none");
  await page.go(ENTER);
  assert.deepEqual(page.saved.at(-1), { name: "base", tools: "all", bash: "all", from: "normal" });
  await page.close();
});

test("going back says what stays: the shortcut, the instructions for Pi, both, or nothing", async () => {
  for (const [added, words] of [[{}, undefined], [{ key: "ctrl+b" }, "The shortcut stays."], [{ instructions: "Only answer." }, "The instructions for Pi stay."], [{ key: "ctrl+b", instructions: "Only answer." }, "The shortcut and the instructions for Pi stay."]]) {
    const page = await opened([...PRESETS, { name: "base", tools: ["read"], bash: "off", from: "normal", ...added }]);
    await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
    await page.go(DOWN, DOWN, ENTER);
    await settled();
    let on = page.shown();
    for (let i = 0; i < 12 && !has(on, "→ Restore normal"); i++) on = await page.go(DOWN);
    assert.ok(has(on, "→ Restore normal"), on.join("\n"));
    // The help wraps: read as one text.
    const help = on.map((line) => line.trim()).join(" ");
    assert.ok(words ? help.includes(words) : !help.includes(" stay"), `${JSON.stringify(added)}\n${on.join("\n")}`);
    await page.close();
  }
  const preset = await opened([{ name: "read-only", tools: ["read"], bash: "read-only", instructions: "Only answer." }, PRESETS[1]]);
  await preset.go(DOWN, DOWN, DOWN, DOWN, ENTER);
  await preset.go(ENTER);
  await settled();
  let on = preset.shown();
  for (let i = 0; i < 12 && !has(on, "→ Restore the preset"); i++) on = await preset.go(DOWN);
  assert.ok(on.map((line) => line.trim()).join(" ").includes("Removes your changes to the tools and commands. The instructions for Pi stay."), on.join("\n"));
  await preset.close();
});

test("a from that names no preset offers nothing to go back to", async () => {
  const page = await opened([...PRESETS, { name: "other", tools: ["read"], bash: "off" }, { name: "base", tools: [], bash: "off", from: "other" }]);
  await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await page.go(DOWN, DOWN, DOWN, ENTER);
  await settled();
  const shown = page.shown();
  assert.ok(has(shown, "in tool set base"), shown.join("\n"));
  assert.ok(!has(shown, "Restore "));
  await page.close();
});

test("a preset with only a shortcut, or its tools in another order, is still that preset; going back keeps the shortcut", async () => {
  const page = await opened([{ name: "read-only", tools: ["ls", "read", "grep", "find"], bash: "read-only", network: true, key: "ctrl+alt+r" }, PRESETS[1]]);
  const help = await page.go(DOWN);
  assert.ok(has(help, "only read"), help.join("\n"));
  await page.go(DOWN, DOWN, DOWN, ENTER);
  await page.go(ENTER);
  await settled();
  assert.ok(!has(page.shown(), "Restore the preset"), page.shown().join("\n"));
  await page.close();
});

test("a name that cannot be used asks for the name again, and the start chosen is kept", async () => {
  const page = await opened();
  await newSet(page);
  await page.go(DOWN, DOWN, ENTER);
  await named(page, "read-only");
  // Said above the name box, until the next key.
  const box = page.shown().join("\n");
  assert.ok(/already exists[\s\S]*Name of the new tool set/.test(box), box);
  assert.ok(has(page.shown(), "Name of the new tool set"), page.shown().join("\n"));
  const typing = await page.go("\x7f");
  assert.ok(!typing.join("\n").includes("already exists"), typing.join("\n"));
  await page.go(...Array.from({ length: 8 }, () => "\x7f"));
  await named(page, "ok");
  assert.equal(page.saved[0].from, "read-only");
  assert.equal(page.saved[0].name, "ok");
  await page.close();
});

test("a change on the page keeps what another window saved meanwhile", async () => {
  const page = await onMine();
  page.setSets([...PRESETS, { name: "mine", tools: [], bash: "all", key: "ctrl+alt+m" }]);
  await page.go(" ");
  const last = page.saved.at(-1);
  assert.equal(last.bash, "all");
  assert.equal(last.key, "ctrl+alt+m");
  assert.deepEqual(last.tools, ["read"]);
  await page.close();
});

test("every failure on a set's page says so, each in words that are true for it", async () => {
  const removing = await opened([...PRESETS, MINE], { removes: false });
  await removing.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await removing.go(DOWN, DOWN, ENTER);
  await settled();
  await removing.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await settled();
  assert.ok(removing.saw(/mine was not removed/));
  assert.ok(has(removing.shown(), "in tool set mine"), "the page stays");
  await removing.close();
  const changed = { name: "read-only", tools: ["read"], bash: "read-only" };
  const resetting = await opened([changed, PRESETS[1]], { removes: false });
  await resetting.go(DOWN, DOWN, DOWN, DOWN, ENTER);
  await resetting.go(ENTER);
  await settled();
  await resetting.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await settled();
  assert.ok(resetting.saw(/read-only was not changed/));
  assert.ok(!resetting.saw(/applies to this session/), "nothing applies: the set is as it was");
  await resetting.close();
  const saving = await onMineWith({ saves: false });
  await saving.go(" ");
  await settled();
  assert.ok(saving.saw(/not saved/));
  await saving.close();
});

test("going back to a preset keeps the shortcut and the instructions, each only if there is one", async () => {
  for (const [added, kept] of [[{ key: "ctrl+alt+r" }, { key: "ctrl+alt+r" }], [{ instructions: "Only answer." }, { instructions: "Only answer." }], [{ key: "ctrl+alt+r", instructions: "Only answer." }, { key: "ctrl+alt+r", instructions: "Only answer." }]]) {
    const page = await opened([{ name: "read-only", tools: ["read"], bash: "read-only", ...added }, PRESETS[1]]);
    await page.go(DOWN, DOWN, DOWN, DOWN, ENTER);
    await page.go(ENTER);
    await settled();
    const on = await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN);
    assert.ok(has(on, "→ Restore the preset"), on.join("\n"));
    await page.go(ENTER);
    await settled();
    assert.deepEqual(page.saved.at(-1), { name: "read-only", tools: ["read", "grep", "find", "ls"], bash: "read-only", network: true, ...kept });
    await page.close();
  }
});

test("a name with characters that cannot be used also asks again, with the start kept", async () => {
  const page = await opened();
  await newSet(page);
  await page.go(DOWN, DOWN, ENTER);
  await named(page, "bad name!");
  assert.ok(page.saw(/letters, numbers/));
  assert.ok(has(page.shown(), "Name of the new tool set"), page.shown().join("\n"));
  await named(page, "ok");
  assert.equal(page.saved[0].from, "read-only");
  await page.close();
});

test("instructions for Pi: the row shows them, the box starts with them to change, and empty removes them", async () => {
  const BACKSPACE = "\x7f";
  const onInstructions = async (set) => {
    const page = await opened([...PRESETS, set]);
    await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
    await page.go(DOWN, DOWN, ENTER);
    await settled();
    return page;
  };
  const none = await onInstructions(MINE);
  assert.ok(has(none.shown(), "Instructions for Pi: none"), none.shown().join("\n"));
  const asked = await none.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  assert.ok(has(asked, "Instructions for Pi while this tool set is in use"), asked.join("\n"));
  await named(none, "  Only answer.  ");
  assert.deepEqual(none.saved.at(-1), { ...MINE, instructions: "Only answer." });
  await none.close();

  const some = await onInstructions({ ...MINE, instructions: "Only" });
  assert.ok(has(some.shown(), "Instructions for Pi: Only"), some.shown().join("\n"));
  await some.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await named(some, " answer.");
  assert.deepEqual(some.saved.at(-1), { ...MINE, instructions: "Only answer." }, "typing goes on after the saved text");
  await some.close();

  const cleared = await onInstructions({ ...MINE, key: "ctrl+x", instructions: "Only" });
  await cleared.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await named(cleared, [BACKSPACE, BACKSPACE, BACKSPACE, BACKSPACE]);
  assert.deepEqual(cleared.saved.at(-1), { ...MINE, key: "ctrl+x" }, "the shortcut stays");
  await cleared.close();

  const long = await onInstructions({ ...MINE, instructions: "Answer only. ".repeat(30).trim() });
  const drawn = long.shown();
  assert.ok(has(drawn, "Instructions for Pi: Answer only."), drawn.join("\n"));
  assert.ok(drawn.every((line) => line.length <= 100), "a long text is cut to the width");
  await long.close();

  const gone = await onInstructions(MINE);
  await gone.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  gone.setSets([...PRESETS]);
  await named(gone, "Only answer.");
  assert.deepEqual(gone.saved, [], "a set removed in another window stays removed");
  await gone.close();
});

test("the shortcut keeps what another window saved, and does not bring back a set it removed", async () => {
  const page = await onMine();
  page.setSets([...PRESETS, { name: "mine", tools: ["read"], bash: "all" }]);
  await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await named(page, "ctrl+x");
  assert.deepEqual(page.saved.at(-1), { name: "mine", tools: ["read"], bash: "all", key: "ctrl+x" });
  await page.close();
  const gone = await onMine();
  await gone.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  gone.setSets([...PRESETS]);
  await named(gone, "ctrl+x");
  assert.deepEqual(gone.saved, []);
  await gone.close();
});

test("a short screen with the most rows a set can have still says what the row is for", async () => {
  const set = { name: "based", tools: ["read"], bash: "read-only", from: "read-only" };
  // 24 rows, as a terminal opens by default: one row less does not hold the help as well as this many rows.
  for (const rows of [24, 25]) {
    const page = await opened([...PRESETS, set], { rows, width: 80 });
    await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
    await page.go(DOWN, DOWN, ENTER);
    await settled();
    const shown = await page.go(DOWN, DOWN);
    assert.ok(shown.length <= roomOf({ terminal: { rows } }), String(shown.length));
    assert.ok(has(shown, "→ Commands Pi can run"), shown.join("\n"));
    assert.ok(has(shown, "Read-only commands"), `${rows} rows:\n${shown.join("\n")}`);
    await page.close();
  }
});

test("a search stays while switches are turned, so several found tools can be ticked", async () => {
  const page = await onMine();
  await page.go("/", "w", "r");
  await page.go(" ");
  await settled();
  const after = page.shown();
  assert.deepEqual(page.saved.at(-1).tools, ["write"]);
  assert.ok(has(after, "> wr"), after.join("\n"));
  assert.ok(!has(after, "[ ] read"), "still narrowed");
  await page.close();
});

test("the keys offer space only where space does something", async () => {
  const page = await opened([...PRESETS, MINE]);
  await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await page.go(DOWN, DOWN, ENTER);
  await settled();
  assert.ok(!has(await page.go(DOWN, DOWN), "space"), "Commands is no switch");
  await page.close();
});

test("the help on the internet says what happens with sites that are not listed", async () => {
  const page = await opened();
  assert.ok(has(await page.go(DOWN), "asks"), "read-only");
  await page.close();
});

// A look started from Read the code of a tool… is given the page's own context: what it says (no model, a tool it
// cannot read) shows in the page, not at the top of the chat.
test("what a look started from a set's page says shows in the page", async () => {
  const page = await onMineWith({ look: async (tools, context) => { context.ui.notify(`Cannot read ${tools.join(", ")}.`, "info"); } });
  for (let i = 0; i < 20 && !page.shown().some((line) => /→ Read the code of a tool/.test(line)); i++) await page.go(DOWN);
  const tools = await page.go(ENTER);
  assert.ok(has(tools, "write"), tools.join("\n"));
  await page.go(ENTER);
  assert.ok(page.saw("Cannot read write."), page.shown().join("\n"));
  assert.deepEqual(page.notices, [], "not in the chat");
  await page.close();
});
