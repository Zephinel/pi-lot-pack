// The settings page in the browser: the footer drawn by the terminal's view and read back into runs, the changes
// the page asks for, the server's guards, and the whole way from /super-footer web to a saved change.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { request, Server } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { settled, stays, tick, until } from "../../../test/support/time.mjs";
import vm from "node:vm";

import { initTheme } from "@earendil-works/pi-coding-agent";
import { colorToRgb, indexedColor, parseColor, visibleWidth } from "@earendil-works/pi-tui";

import { compose } from "../compose.ts";
import { contrast, READABLE } from "../contrast.ts";
import { words } from "../copy.ts";
import superFooter from "../index.ts";
import { SAMPLE } from "../preview.ts";
import { DEFAULTS, parseSettings } from "../settings.ts";
import { COLOR_TONES, PALETTE_NAMES } from "../palettes.ts";
import { FILL_COLORS } from "../fill-color.ts";
import { CONNECTED_JOINS, EDGES, DEFAULT_END, DEFAULT_JOIN, END_SIDES, ENDS, FILLS, JOINS, SEPARATE_JOINS } from "../skins.ts";
import { changeFor, readAction, rowKey } from "../web/actions.ts";
import { EMPTY, PRESETS } from "../presets.ts";
import { clustersOf, markItem, runsOf, SAMPLE_IDS, surroundOf } from "../web/render.ts";
import { startWebServer } from "../web/server.ts";
import { AUTO_THEMES, PAGE_THEME_CHOICES, PAGE_THEMES } from "../web/themes.ts";
import { frameNow, newlyUnreadable, stateOf, unreadableNow, variantsNow } from "../web/state.ts";
import { temporarySync } from "../../../test/support/temporary.mjs";
import { bothEnds, LOOKS } from "./looks.mjs";
import { fakeBrowser, loadPage } from "./page-fake.mjs";

/** Blocks joined at arrows, solid: how the arrows were first drawn. */
const ARROW = { ...LOOKS.arrow, fill: "solid" };

const THEMES = join(import.meta.dirname, "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme");
const { loadThemeFromPath } = await import(join(THEMES, "theme.js"));
const THEME = loadThemeFromPath(join(THEMES, "dark.json"), "256color");
const inputs = (settings = DEFAULTS, snapshot = { ...SAMPLE, statuses: [{ key: "caveman", text: "caveman level: FULL" }] }) =>
  ({ theme: THEME, settings: { ...settings, glyphs: "nerd" }, words, snapshot, segments: [], width: 120, at: 0, problem: undefined });

test("a drawn line reads back as runs: true color, one of the 256, bold, and the module each belongs to", () => {
  const line = `a\x1b[1m\x1b[38;2;255;136;0;48;2;0;0;0m${markItem("cwd", "b\x1b[22mc")}\x1b[0m d\x1b[38;5;3me`;
  assert.deepEqual(runsOf(line), [
    { text: "a", w: 1, clusters: [{ text: "a", cells: 1 }] },
    { text: "b", fg: "#ff8800", bg: "#000000", bold: true, id: "cwd", w: 1, clusters: [{ text: "b", cells: 1 }] },
    { text: "c", fg: "#ff8800", bg: "#000000", id: "cwd", w: 1, clusters: [{ text: "c", cells: 1 }] },
    { text: " d", w: 2, clusters: [{ text: " ", cells: 1 }, { text: "d", cells: 1 }] },
    { fg: "#808000", text: "e", w: 1, clusters: [{ text: "e", cells: 1 }] },
  ]);
});

test("the spaces around the text are a setting of the page only while a module has a block", () => {
  const blocks = (over) => stateOf(inputs({ ...DEFAULTS, ...over })).changes.padding;
  assert.deepEqual([blocks({}), blocks({ fill: "soft" }), blocks({ fill: "solid" }), blocks({ join: "slant" })], [false, true, true, true]);
  assert.deepEqual([blocks({ styles: { cwd: { block: "soft" } } }), blocks({ fill: "text", styles: { cwd: { block: "solid" } } })], [true, true], "one module's own");
  const row = [{ left: ["cwd"], right: [] }];
  const hide = ["status.caveman"];
  assert.deepEqual([blocks({ rows: row, hide, fill: "soft", styles: { cwd: { block: "text" } } }), blocks({ rows: row, styles: { model: { block: "soft" } } })], [false, false], "no module in the rows has one");
  // What other extensions show has no name in the rows: it goes to `*`, or to the last row without one.
  const status = { "status.caveman": { block: "solid" } };
  for (const rows of [[{ left: ["*"], right: [] }], row]) {
    assert.deepEqual([blocks({ rows, styles: status }), blocks({ rows, hide, styles: status }), blocks({ rows, styles: { "status.gone": { block: "solid" } } })], [true, false, false]);
  }
  // A full row: only the count of the items left out has a block.
  const segments = ["a.one", "a.two"].map((id, at) => ({ id, text: "Running the integration tests", tone: "muted", priority: 10 * (at + 1) }));
  const full = { ...DEFAULTS, rows: [{ left: ["*"], right: [] }], fill: "soft", styles: { "a.one": { block: "text" }, "a.two": { block: "text" } }, hide };
  assert.deepEqual([40, 120].map((width) => stateOf({ ...inputs(full), segments, width }).changes.padding), [true, false]);
  // Connected, a module without a block has an outline, in round ends only: the ends change it, the spaces do not.
  const outline = (over) => stateOf(inputs({ ...DEFAULTS, rows: row, hide, join: "slant", styles: { cwd: { block: "text" } }, ...over })).changes;
  assert.deepEqual([outline({}), outline({ ends: { outer: "flat", inner: "flat" } }), outline({ join: undefined })], [{ padding: false, ends: true }, { padding: false, ends: true }, { padding: false, ends: false }]);
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  const hidden = (over) => { page.dispatch("state", stateOf(inputs({ ...DEFAULTS, ...over }))); return page.element("padding-field").hidden; };
  assert.deepEqual([hidden({}), hidden({ fill: "soft" }), hidden({})], [true, false, true]);
});

test("each run carries its characters with the columns Pi counts for each, together as many as the run's", () => {
  const texts = ["~/projects 1.0 $", "中文字", "👨‍👩‍👧 🇨🇳 ❤️ ✓", "é e\u0301", "\ue0b6\ue0b0\ue0bc\ue0c0", "██▎░▒▓", " "];
  for (const text of texts) {
    const clusters = clustersOf(text);
    assert.equal(clusters.map((one) => one.text).join(""), text);
    assert.equal(clusters.reduce((sum, one) => sum + one.cells, 0), visibleWidth(text), text);
    const [run] = runsOf(`\x1b[38;2;1;2;3m${text}\x1b[0m`);
    assert.deepEqual(run.clusters, clusters);
    assert.equal(run.w, visibleWidth(text));
  }
  // A character of several code points is one: a family, a flag, a heart in color, a letter with its accent.
  assert.deepEqual(clustersOf("👨‍👩‍👧🇨🇳❤️e\u0301").map((one) => one.cells), [2, 2, 2, 1]);
  assert.deepEqual(clustersOf("中a").map((one) => one.cells), [2, 1]);
});

test("the README's pictures read a footer's line into the same runs as the page is sent", async () => {
  const { runsOfLine } = await import("../../../scripts/readme-runs.mjs");
  const settings = { ...DEFAULTS, ...LOOKS.pill, ends: bothEnds("round") };
  for (const look of [settings, { ...DEFAULTS, ...ARROW }]) {
    const rows = compose({ ...SAMPLE, statuses: [] }, { ...look, glyphs: "nerd" }, words, []);
    const { createFooterView } = await import("../view.ts");
    const view = createFooterView(Object.create(THEME, { getColorMode: { value: () => "truecolor" } }), { rows: () => rows, fallback: () => "", look: () => ({ palette: look.palette, effects: look.effects, busy: false, plain: false, rowGap: false }) }, undefined, () => 0);
    const lines = view.render(120);
    assert.ok(lines.some((line) => runsOf(line).some((run) => run.bg && run.fg)), "lines with fills and letters");
    for (const line of lines) {
      const shown = (runs) => runs.map(({ text, fg, bg, bold, w, clusters }) => ({ text, fg, bg, bold, w, clusters }));
      assert.deepEqual(shown(runsOfLine(line)), shown(runsOf(line)));
    }
  }
});

test("the page's footer is the terminal's, in true color even when the terminal has 256 colors, each module marked", () => {
  const state = { ...stateOf(inputs()), frame: frameNow(inputs()) };
  const ids = new Set(state.frame.rows.flat().map((run) => run.id).filter(Boolean));
  for (const id of ["cwd", "git.branch", "model", "context", "status.caveman"]) assert.ok(ids.has(id), `${id} in ${[...ids]}`);
  assert.ok(state.frame.rows.flat().some((run) => /^#[0-9a-f]{6}$/.test(run.fg ?? "")), "true color");
  assert.equal(state.frame.rows.length, DEFAULTS.rows.length);
  // Every module has a chip in the look, those not placed too; `*` has none, it is a place.
  assert.ok(state.chips.speed?.length && state.chips["status.caveman"]?.length && !state.chips["*"]);
  assert.equal(typeof state.widthSaid, "string", "texts that take a value arrive made");
  assert.ok(!JSON.stringify(state).includes("=>"), "no function in what is sent");
  // A frame moves on with time; the same moment is the same frame.
  assert.deepEqual(frameNow(inputs()), frameNow(inputs()));
});

test("a module with nothing to show in the session now is drawn from the sample on the page, never on the terminal", async () => {
  const empty = { ...SAMPLE, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }, cacheHit: undefined, subscription: false, statuses: [] };
  const settings = { ...DEFAULTS, rows: [{ left: ["tokens", "cache", "cost"], right: [] }] };
  const state = stateOf(inputs(settings, empty));
  const ids = new Set(frameNow(inputs(settings, empty)).rows.flat().map((run) => run.id));
  for (const id of ["tokens", "cache", "cost"]) {
    assert.ok(ids.has(id), `${id} drawn`);
    assert.ok(state.sampled.includes(id), `${id} said to be sample`);
  }
  const { compose } = await import("../compose.ts");
  assert.deepEqual(compose(empty, settings, words)[0].left.map((item) => item.id), [], "the terminal draws nothing for them");
});

test("with sample data off, the page's footer draws only what the terminal does now; the rest of the page keeps the sample", () => {
  const empty = { ...SAMPLE, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }, cacheHit: undefined, subscription: false, statuses: [] };
  const rows = [{ left: ["cwd", "tokens", "cache", "cost"], right: ["model"] }];
  const on = { ...DEFAULTS, rows };
  const off = { ...on, sampleData: false };
  const idsOf = (settings) => frameNow(inputs(settings, empty)).rows.flat().map((run) => run.id).filter(Boolean);
  assert.deepEqual([...new Set(idsOf(on))], ["cwd", "tokens", "cache", "cost", "model"]);
  assert.deepEqual([...new Set(idsOf(off))], ["cwd", "model"]);
  // What it hides is still said to be sample, and still drawn as a chip in Not shown and on the cards.
  const state = stateOf(inputs(off, empty));
  assert.equal(state.sampleData, false);
  assert.deepEqual(state.sampled, stateOf(inputs(on, empty)).sampled);
  assert.deepEqual(state.chips, stateOf(inputs(on, empty)).chips);
  assert.deepEqual(state.samples, stateOf(inputs(on, empty)).samples);
  // A session with something to show for each, while Pi works: the same footer either way.
  assert.deepEqual(frameNow(inputs(off)), frameNow(inputs(on)));
  // While Pi is idle: no demo turn and nothing moves, as in the terminal; with the sample, the demo plays.
  const idle = { ...SAMPLE, busy: false, activity: { tools: [] }, context: { percent: 12, tokens: 24_000, window: 200_000 }, statuses: [] };
  const lively = { ...off, rows: [{ left: ["activity", "context", "thinking", "model"], right: [] }], effects: { rainbow: true, flow: true, shimmer: true, breath: true, border: true } };
  const at = (settings, ms) => frameNow({ ...inputs(settings, idle), at: ms });
  assert.deepEqual(at(lively, 0), at(lively, 4000), "idle: drawn the same at any moment, the line under the input box too");
  const text = (frame) => frame.rows.flat().map((run) => run.text).join("");
  assert.ok(text(at(lively, 0)).includes("12%") && !text(at(lively, 0)).includes("bash"), text(at(lively, 0)));
  assert.equal(at(lively, 0).border, undefined, "idle: Pi's own line under the input box, as in the terminal");
  // A /compact with Pi otherwise idle: it works, so what moves moves, the line too.
  const compacting = { ...idle, activity: { tools: [], phase: "compacting" } };
  const during = (ms) => frameNow({ ...inputs(lively, compacting), at: ms });
  assert.notDeepEqual(during(0).rows, during(4000).rows, "compacting: the effects move");
  assert.ok(during(0).border && during(0).border.length === 120, "compacting: the moving line");
  const demo = { ...lively, sampleData: true };
  assert.notDeepEqual(at(demo, 0).rows, at(demo, 4000).rows, "with the sample, the demo turn plays");
  assert.notDeepEqual(at(demo, 0).border, at(demo, 4000).border, "and moves");
});

test("with sample data off, a placed module with nothing to show is in Not shown and says why, not that there is no room", () => {
  const empty = { ...SAMPLE, pr: undefined, statuses: [] };
  const settings = { ...DEFAULTS, rows: [{ left: ["cwd", "pr"], right: [] }], sampleData: false };
  const page = pageDom({ ...stateOf(inputs(settings, empty)), frame: frameNow(inputs(settings, empty)) });
  assert.equal(page.run("notDrawnWhy('pr')"), "sampleOff");
  assert.equal(page.run("notDrawnWhy('cwd')"), undefined);
  assert.ok(page.find("tray-chips", "pr", "chip"), "a chip in Not shown, to drag");
  const on = { ...settings, sampleData: true };
  const shown = pageDom({ ...stateOf(inputs(on, empty)), frame: frameNow(inputs(on, empty)) });
  assert.equal(shown.run("notDrawnWhy('pr')"), undefined, "drawn from the sample");
});

test("sample data is the page's own: outside every preset, kept by Restore defaults, on by default and then not written", () => {
  const apply = (document, action, settings = DEFAULTS) => { const read = readAction(action); assert.ok(read, JSON.stringify(action)); changeFor(read, settings).change(document); return document; };
  assert.equal(DEFAULTS.sampleData, true);
  assert.equal(parseSettings("{}", words).settings.sampleData, true);
  const document = apply({ presets: { balanced: {} } }, { type: "sampleData", on: false });
  assert.equal(document.sampleData, false, "at the top of the file");
  assert.deepEqual(document.presets, { balanced: {} });
  const read = parseSettings(JSON.stringify(document), words);
  assert.ok(read.ok && read.settings.sampleData === false && read.unknown.length === 0);
  apply(document, { type: "restore" }, read.settings);
  assert.equal(document.sampleData, false, "Restore defaults is the footer's");
  apply(document, { type: "sampleData", on: true });
  assert.ok(!("sampleData" in document), "on is the default: the file says nothing");
  assert.equal(readAction({ type: "sampleData", on: "no" }), undefined);
  const wrong = parseSettings(JSON.stringify({ sampleData: "no" }), words);
  assert.equal(wrong.ok, false);
  assert.equal(wrong.why, words.settings.sampleData);
});

test("the switch for sample data stands by the footer, says what it does, and sends the change", async () => {
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  const button = page.element("sample-data").children[0];
  assert.equal(button.attributes["aria-checked"], "true");
  assert.equal(button.children[0].textContent, words.web.sampleData);
  assert.equal(button.dataset.tip, words.web.sampleDataHelp);
  await button.onclick();
  await tick();
  assert.deepEqual(page.sent(), [{ type: "sampleData", on: false }]);
  page.dispatch("state", stateOf(inputs({ ...DEFAULTS, sampleData: false })));
  assert.equal(page.element("sample-data").children[0].attributes["aria-checked"], "false");
});

test("every built-in module has something to show in the sample, so none is a bare name on the page", async () => {
  const { MODULES } = await import("../modules/index.ts");
  const { moduleForms } = await import("../compose.ts");
  const empty = [...MODULES.values()].filter((module) => !moduleForms(module, SAMPLE, words, {})).map((module) => module.id);
  assert.deepEqual(empty, []);
});

test("the page's footer moves with time, as the terminal's does while Pi works, the line under the input box too", () => {
  const settings = { ...DEFAULTS, ...LOOKS.pill, effects: { rainbow: true, flow: true, shimmer: true, breath: true, border: true } };
  const at = (ms) => frameNow({ ...inputs(settings), at: ms });
  assert.notDeepEqual(at(0).rows, at(4000).rows, "the moving effects are drawn at the moment asked");
  assert.equal(at(0).border.length, 120);
  assert.notDeepEqual(at(0).border, at(4000).border);
  assert.equal(frameNow(inputs({ ...settings, effects: { ...settings.effects, border: false } })).border, undefined);
});

test("while Pi is idle the page shows a turn step by step, so each effect is seen, breath too", async () => {
  const { DEMO_STEP } = await import("../web/state.ts");
  const idle = { ...SAMPLE, busy: false, activity: { tools: [] }, statuses: [] };
  const texts = [0, 1, 2, 3].map((step) => frameNow({ ...inputs(DEFAULTS, idle), at: step * DEMO_STEP }).rows.flat().filter((run) => run.id === "activity").map((run) => run.text).join("").trim());
  assert.deepEqual(texts, [words.modules.activity.running(["bash ×2"]), words.modules.activity.waiting, words.modules.activity.thinking, words.modules.activity.writing]);
  const compacting = frameNow({ ...inputs(DEFAULTS, idle), at: 4 * DEMO_STEP }).rows.flat().filter((run) => run.id === "activity").map((run) => run.text).join("").trim();
  assert.equal(compacting, words.modules.activity.compacting, "compacting, which breathes too");
  // While Pi works, what it does is shown, not the demo.
  const working = { ...SAMPLE, busy: true, activity: { tools: [["read", 1]] }, statuses: [] };
  assert.match(frameNow({ ...inputs(DEFAULTS, working), at: DEMO_STEP }).rows.flat().filter((run) => run.id === "activity").map((run) => run.text).join(""), /read/);
});

test("in the page's turn the context fills up to the compaction, breathes while it compacts, and starts low again", async () => {
  const { DEMO_STEP } = await import("../web/state.ts");
  const idle = { ...SAMPLE, busy: false, activity: { tools: [] }, statuses: [] };
  const settings = { ...DEFAULTS, ...ARROW, effects: { ...DEFAULTS.effects, breath: true }, rows: [{ left: ["context.bar"], right: [] }] };
  const bar = (at) => frameNow({ ...inputs(settings, idle), at }).rows.flat().filter((run) => run.id === "context.bar");
  const percent = (at) => Number(bar(at).map((run) => run.text).join("").match(/([\d.]+)%/)[1]);
  const fills = [0, 1, 2, 3, 4, 5].map((step) => percent(step * DEMO_STEP));
  assert.ok(fills.slice(0, 5).every((fill, at, all) => !at || fill > all[at - 1]), `it fills up: ${fills}`);
  assert.ok(fills[4] >= 90, `nearly full when it compacts: ${fills}`);
  assert.equal(fills[5], fills[0], "the next turn starts low again");
  const grounds = (at) => JSON.stringify(bar(at).map((run) => run.bg));
  assert.notEqual(grounds(4 * DEMO_STEP), grounds(4 * DEMO_STEP + 15 * 80), "it breathes while it compacts");
  assert.equal(grounds(3 * DEMO_STEP), grounds(3 * DEMO_STEP + 15 * 80), "and is still before");
});

test("a breathing block breathes under the arrow that stands on it, on both sides (a block stayed bright)", async () => {
  const { DEMO_STEP } = await import("../web/state.ts");
  const idle = { ...SAMPLE, busy: false, activity: { tools: [] }, statuses: [] };
  for (const side of ["left", "right"]) {
    const settings = { ...DEFAULTS, ...ARROW, glyphs: "nerd", effects: { ...DEFAULTS.effects, breath: true }, rows: [side === "left" ? { left: ["elapsed", "activity"], right: [] } : { left: [], right: ["activity", "elapsed"] }] };
    // The wait for the model breathes; half a breath in, its color is between its two levels.
    const runs = frameNow({ ...inputs(settings, idle), at: DEMO_STEP + 15 * 80 }).rows[0];
    const pill = runs.find((run) => run.id === "activity" && run.bg && run.text.trim());
    // elapsed's arrow points into the breathing block and stands on it: the joint between the two.
    const arrow = runs.find((run) => /[\ue0b0\ue0b2]/.test(run.text) && run.bg);
    assert.ok(pill && arrow, JSON.stringify(runs));
    assert.equal(arrow.bg, pill.bg, `${side}: the arrow's ground is the breathing pill as it is now`);
  }
});

test("each value a format may show comes with a name in words and what it shows now", async () => {
  const module = stateOf(inputs()).modules.find((one) => one.id === "context.left");
  assert.deepEqual(module.values, [{ name: "left", label: "Tokens left before compaction", now: words.units.tokens(SAMPLE.compactAt - SAMPLE.context.tokens) }]);
  // Every value of every built-in module has a name in words, and no name is left for a value that is gone.
  const { MODULES } = await import("../modules/index.ts");
  for (const one of MODULES.values()) assert.deepEqual(Object.keys(words.web.valueNames[one.id] ?? {}), Object.keys(one.values), one.id);
  assert.deepEqual(Object.keys(words.web.valueNames).sort(), [...MODULES.keys()].sort());
});

test("both lines of the terminal's input box flow while Pi works; Pi's working status stays as Pi draws it", async () => {
  const { lineEditor } = await import("../editor-line.ts");
  const theme = { borderColor: (text) => `<${text}>`, selectList: { selectedPrefix: (t) => t, selectedText: (t) => t, description: (t) => t, scrollInfo: (t) => t, noMatch: (t) => t } };
  const tui = { requestRender: () => {}, terminal: { rows: 24, columns: 40 } };
  const keys = { matches: () => false };
  let look;
  const editor = lineEditor(() => look)(tui, theme, keys);
  editor.setWorkingStatusIndicator({ renderInBorder: () => "\x1b[33m⠋ Working\x1b[39m", renderSpinnerInBorder: () => "⠋" });
  const at = (lines) => [lines[0], lines.at(-1)];
  const [restTop, restBottom] = at(editor.render(40));
  assert.match(restTop, /^<── >.*Working.*< ─+>$/, "at rest the top is Pi's own");
  assert.match(restBottom, /^<─+>$/);
  look = { moving: true, frame: 0, mode: "truecolor" };
  const [top, bottom] = at(editor.render(40));
  assert.ok(!/<[─━]/.test(top) && !/<[─━]/.test(bottom), "no dash in Pi's border color");
  assert.match(top, /\x1b\[33m⠋ Working\x1b\[39m/, "Pi's status kept");
  // The theme here draws Pi's border color as visible < >: what is left is the line's 40 columns.
  assert.equal(visibleWidth(top.replace(/[<>]/g, "")), 40);
  // Each dash in the moving colors; a space beside them as Pi drew it.
  const dashes = [...top.replace(/\x1b\[[\d;]*m/g, "")].filter((char) => char === "━").length;
  assert.equal((top.match(/38;2;/g) ?? []).length, dashes, "each dash colored");
  assert.ok(dashes >= 40 - "⠋ Working".length - 3, `${dashes} dashes`);
  look = { moving: true, frame: 30, mode: "truecolor" };
  assert.notEqual(at(editor.render(40))[0], top, "it flows");
});

test("a module's choices are drawn as they would be: each color, each letter color and each effect", () => {
  const variants = variantsNow(inputs(), "cwd");
  const nine = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink", "gray"];
  const colors = ["default", ...nine, ...nine.flatMap((color) => [`${color}-deep`, `${color}-light`]), "accent", "success", "warning", "error", "muted", "dim", "text"];
  assert.deepEqual(Object.keys(variants.texts), colors);
  assert.deepEqual(Object.keys(variants.effects), ["default", "none", "rainbow", "flow", "shimmer", "breath"]);
  // A color is a block's: each under each fill that is one, the footer's only while it gives blocks.
  assert.deepEqual(Object.keys(variants.fillColors), ["soft", "solid"], "no block in plain with no fill");
  const capsule = variantsNow(inputs({ ...DEFAULTS, ...LOOKS.pill }), "cwd");
  assert.deepEqual(Object.keys(capsule.fillColors), ["default", "soft", "solid"]);
  for (const [fill, drawn] of Object.entries(capsule.fillColors)) {
    assert.deepEqual(Object.keys(drawn), colors, fill);
    assert.equal(new Set(nine.map((color) => drawn[color].fill)).size, 9, `${fill}: each in its own color`);
  }
  assert.notEqual(capsule.fillColors.soft.red.fill, capsule.fillColors.solid.red.fill, "each as it is in its fill");
  const fill = (runs) => runs.find((run) => run.bg)?.bg;
  // A letter color keeps the pill as it is and changes only the letters.
  const letters = (runs) => runs.find((run) => run.id === "cwd" && run.text.includes("pi-lot-pack"))?.fg;
  assert.equal(fill(capsule.texts.red), fill(capsule.texts.default));
  assert.ok(letters(capsule.texts.red) && letters(capsule.texts.red) !== letters(capsule.texts.blue));
});

test("the page's changes are those of the terminal pages, into the one in use; what cannot be is refused", () => {
  const settings = { ...DEFAULTS, rows: [{ left: ["cwd", "model"], right: ["*"] }, { left: [], right: [] }], hide: ["model"] };
  const apply = (action) => {
    const read = readAction(action);
    assert.ok(read, JSON.stringify(action));
    const change = changeFor(read, settings);
    if ("refused" in change) return change.refused;
    const document = {};
    change.change(document);
    return document;
  };
  const rows = settings.rows;
  // A row is named by its key (Pi's, in the state): a few letters, however long the row.
  const aim = (row) => rowKey(row);
  assert.match(aim({ left: Array.from({ length: 400 }, (_, at) => `status.${"x".repeat(170)}${at}`), right: [] }), /^[0-9a-f]{16}$/);
  assert.deepEqual(apply({ type: "move", id: "model", row: 0, side: "right", index: 0, aimed: aim(rows[0]) }).presets.balanced, { rows: [{ left: ["cwd"], right: ["model", "*"] }, { left: [], right: [] }], hide: [] });
  assert.deepEqual(apply({ type: "move", id: "speed", row: 1, side: "left", index: 9, aimed: aim(rows[1]) }).presets.balanced.rows[1], { left: ["speed"], right: [] });
  // A row number means the row the page drew: changed there since (another window, the terminal), nothing is taken.
  const before = [{ left: ["cwd"], right: ["*"] }, { left: [], right: [] }];
  assert.equal(apply({ type: "move", id: "speed", row: 0, side: "left", index: 0, aimed: aim(before[0]) }), "rowsChanged");
  assert.equal(apply({ type: "removeRow", row: 0, aimed: aim(before[0]) }), "rowsChanged");
  assert.equal(apply({ type: "move", id: "speed", row: 2, side: "left", index: 0, aimed: aim({ left: [], right: [] }) }), "rowsChanged", "a row gone since");
  assert.equal(aim({ ...rows[1], above: false }), aim(rows[1]), "`above: false` is a row below, as one that does not say");
  assert.deepEqual(apply({ type: "color", id: "cwd", color: "#3a0ca3", block: null }).presets.balanced.styles, { cwd: { color: "#3a0ca3" } });
  assert.deepEqual(apply({ type: "removeRow", row: 1, aimed: aim(rows[1]) }).presets.balanced.rows, [{ left: ["cwd", "model"], right: ["*"] }]);
  assert.equal(apply({ type: "takeOut", id: "*" }), "othersStay");
  assert.deepEqual(apply({ type: "show", id: "status.permissions", shown: false }).presets.balanced.hide, ["model", "status.permissions"]);
  // A row with modules goes too: they go out of the rows, and `*` to where the footer puts it.
  assert.deepEqual(apply({ type: "removeRow", row: 0, aimed: aim(rows[0]) }).presets.balanced.rows, [{ left: [], right: ["*"] }]);
  assert.equal(changeFor(readAction({ type: "removeRow", row: 0, aimed: aim(rows[0]) }), { ...settings, rows: [settings.rows[0]] }).refused, "lastRow");
  assert.equal(apply({ type: "use", name: "custom" }).use, "custom");
  // Nothing else is taken: an unknown step, a color that is not one, a value of the wrong kind.
  for (const wrong of [{ type: "eval" }, { type: "color", id: "cwd", color: "url(x)", block: null }, { type: "skin", skin: "plain" }, { type: "move", id: "cwd", row: "0", side: "left", index: 0, aimed: "0123456789abcdef" }, { type: "move", id: "cwd", row: 0, side: "left", index: 0 },
    { type: "move", id: "cwd", row: 0, side: "left", index: 0, aimed: "x".repeat(16) }, { type: "removeRow", row: 0, aimed: "0".repeat(17) }, null, "move",
    { type: "text", id: "cwd", color: "beige" }, { type: "bold", id: "cwd", on: "yes" }, { type: "format", id: "cwd", format: 3 }, { type: "lines", id: "context", warn: 120, error: null },
    { type: "level", id: "thinking", level: "huge", effect: "rainbow" }, { type: "level", id: "thinking", level: "high", effect: "glow" }]) assert.equal(readAction(wrong), undefined, JSON.stringify(wrong));
});

test("the page sets a module's letter color, bold, format, warning lines and an effect for a thinking level; clearing one takes it out", () => {
  // As the store does: a change is taken only when the settings read; otherwise the last good ones stay.
  let document = {};
  const apply = (action) => {
    const read = readAction(action);
    assert.ok(read, JSON.stringify(action));
    const change = changeFor(read, parseSettings(JSON.stringify(document), words).settings);
    assert.ok(!("refused" in change), JSON.stringify(change));
    const next = structuredClone(document);
    change.change(next);
    const parsed = parseSettings(JSON.stringify(next), words);
    if (parsed.ok) document = next;
    return parsed;
  };
  const styles = () => document.presets.balanced.styles;
  assert.equal(apply({ type: "text", id: "cwd", color: "accent" }).ok, true);
  assert.equal(apply({ type: "bold", id: "cwd", on: true }).ok, true);
  assert.equal(apply({ type: "format", id: "cwd", format: "[{name}]" }).ok, true);
  assert.equal(apply({ type: "lines", id: "context", warn: 50, error: 80 }).ok, true);
  assert.equal(apply({ type: "level", id: "thinking", level: "low", effect: "shimmer" }).ok, true);
  assert.deepEqual(styles(), { cwd: { text: "accent", bold: true, format: "[{name}]" }, context: { warn: 50, error: 80 }, thinking: { levels: { low: "shimmer" } } });
  // A format that does not read is written, and the settings refuse it with the reason; the store keeps the last good one.
  const wrong = apply({ type: "format", id: "cwd", format: "{nope}" });
  assert.equal(wrong.ok, false);
  assert.match(wrong.why, /cwd uses \{nope\}/);
  assert.equal(styles().cwd.format, "[{name}]", "the last good format stays");
  apply({ type: "format", id: "cwd", format: null });
  apply({ type: "bold", id: "cwd", on: false });
  apply({ type: "text", id: "cwd", color: null });
  apply({ type: "lines", id: "context", warn: null, error: null });
  apply({ type: "level", id: "thinking", level: "low", effect: null });
  assert.equal(document.presets, undefined, "every look cleared: no empty styles or preset entry is left");
});

/** One HTTP request to the server, as a browser or another page would send it. */
function call(url, { method = "GET", headers = {}, body, firstEvent = false, events = 1 } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { data += chunk; if (firstEvent && data.split("\n\n").length > events) { req.destroy(); resolve({ status: res.statusCode, headers: res.headers, data }); } });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, data }));
    });
    req.on("error", (error) => (firstEvent ? undefined : reject(error)));
    if (body) req.write(body);
    req.end();
  });
}

// The idle time runs on the test's clock: on the real one, requests slower than 400 ms closed the server under them
// (on a loaded machine).
test("the server answers only its token and its own host name, takes changes only as JSON from its own page, and closes when idle", async () => {
  let acted = 0;
  let closed = false;
  let clock = 0;
  const server = await startWebServer({ state: () => ({ a: 1 }), frame: () => ({ b: 2 }), variants: () => ({}), act: () => { acted += 1; return { ok: true }; } }, { idleMs: 400, lonelyMs: 10_000, frameMs: 20, now: () => clock, onClose: () => { closed = true; } });
  const url = new URL(server.url);
  const origin = `http://${url.host}`;
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{43}\/$/);
  const page = await call(server.url);
  assert.equal(page.status, 200);
  assert.match(page.headers["content-security-policy"], /default-src 'none'; script-src 'self'/);
  assert.equal((await call(`${origin}/wrong/`)).status, 404);
  assert.equal((await call(server.url, { headers: { Host: "evil.example:80" } })).status, 403, "a rebound name");
  const json = { "Content-Type": "application/json" };
  assert.equal((await call(`${server.url}act`, { method: "POST", headers: { ...json, Origin: "http://evil.example" }, body: "{}" })).status, 403, "another site");
  assert.equal((await call(`${server.url}act`, { method: "POST", headers: { "Content-Type": "text/plain", Origin: origin }, body: "{}" })).status, 403, "a form");
  assert.equal(acted, 0);
  // A change names the page it comes from: what that page can take back is its own.
  assert.equal((await call(`${server.url}act`, { method: "POST", headers: { ...json, Origin: origin }, body: "{\"type\":\"restore\"}" })).status, 400, "no page named");
  assert.equal(acted, 0);
  assert.equal((await call(`${server.url}act`, { method: "POST", headers: { ...json, Origin: origin }, body: JSON.stringify({ page: "p".repeat(20), action: { type: "restore" } }) })).status, 200);
  assert.equal(acted, 1);
  const first = await call(`${server.url}events`, { firstEvent: true });
  assert.match(first.data, /^event: state\ndata: \{"a":1\}/);
  clock += 400;
  await stays(() => !closed, "open until the idle time has passed", 60);
  clock += 1;
  await until(() => closed, "closed after the idle time");
  await assert.rejects(call(server.url));
});

/** Super Footer in a Pi with a footer drawn and a caveman status, as the terminal page tests have it. */
function pi(statuses = new Map([["caveman", "caveman level: FULL"]]), events = { on: () => () => {}, emit: () => {} }, others = () => {}) {
  try { initTheme(); } catch { /* already */ }
  const agentDir = temporarySync("super-footer-web-");
  const handlers = new Map();
  const commands = new Map();
  const notices = [];
  const opened = [];
  const record = {};
  const COLORS = Object.fromEntries(["text", "muted", "dim", "accent", "success", "warning", "error", "border", "selectedBg"].map((token, index) => [token, parseColor(`#${(0x404040 + index * 0x101010).toString(16)}`)]));
  const ctx = {
    mode: "tui", hasUI: true, isProjectTrusted: () => true, cwd: agentDir,
    ui: {
      notify: (text, level) => notices.push([text, level]),
      setFooter: (factory) => { record.footer = factory({ requestRender: () => {}, terminal: { rows: 40 } }, { fg: (_tone, text) => text, getColorMode: () => "truecolor", colors: COLORS, appearance: "dark" }, { getGitBranch: () => null, getExtensionStatuses: () => statuses, onBranchChange: () => () => {} }); },
      setWidget: () => {}, getEditorComponent: () => undefined, setEditorComponent: () => {},
    },
    sessionManager: { getCwd: () => agentDir, getSessionId: () => "s1", getLeafId: () => "l", getEntries: () => [], getSessionName: () => undefined, getHeader: () => null },
    model: { id: "claude-opus-5-5", provider: "anthropic", reasoning: true, contextWindow: 200_000 },
    getContextUsage: () => ({ tokens: 1000, contextWindow: 200_000, percent: 0.5 }),
    modelRegistry: { isUsingOAuth: () => false },
  };
  superFooter({
    on: (name, handler) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
    events,
    registerCommand: (name, command) => commands.set(name, command),
    exec: async (command, args) => { if (["open", "xdg-open", "cmd"].includes(command)) { opened.push(args.at(-1)); return { stdout: "", code: 0, killed: false, truncated: false }; } return { stdout: "", code: 1, killed: false, truncated: false }; },
    getSettings: () => ({ packages: [] }),
    getThinkingLevel: () => "off",
  }, { agentDir: () => agentDir, nerdFound: () => false, remote: () => false });
  // Extensions loaded after this one: Pi loads every one before the first session starts.
  others();
  for (const handler of handlers.get("session_start") ?? []) handler({ reason: "startup" }, ctx);
  record.footer.render(100);
  const file = join(agentDir, "pi-lot-pack", "super-footer.json");
  return {
    ctx, notices, opened, record, file,
    /** `over`: what this run's context has instead. */
    run: (args, over = {}) => commands.get("super-footer").handler(args, { ...ctx, ...over }),
    write: (text) => { mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true }); writeFileSync(file, text); },
    saved: () => JSON.parse(readFileSync(file, "utf8")),
    /** The file's text as it is, or undefined when there is none. */
    text: () => (existsSync(file) ? readFileSync(file, "utf8") : undefined),
    end: () => { for (const handler of handlers.get("session_shutdown") ?? []) handler({}, ctx); },
  };
}

test("/super-footer web opens the page in the browser; a color picked there is saved and drawn in the terminal at once; the page closes with the session", async () => {
  const host = pi();
  await host.run("web");
  assert.equal(host.opened.length, 1);
  const url = host.opened[0];
  assert.deepEqual(host.notices.at(-1), [words.web.opened(url), "info"]);
  const first = await call(`${url}events`, { firstEvent: true, events: 2 });
  const [state, frame] = first.data.split("\n\n").filter(Boolean).map((one) => JSON.parse(one.split("data: ")[1]));
  assert.ok(state.chips["status.caveman"]?.length, "the session's own status text as a chip");
  assert.ok(frame.rows.flat().some((run) => run.id === "status.caveman"), "and in the footer");
  const before = host.record.footer.render(100).join("\n");
  const origin = new URL(url).origin;
  const answer = await call(`${url}act`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ page: "w".repeat(20), action: { type: "text", id: "status.caveman", color: "#3a0ca3" } }) });
  assert.deepEqual(JSON.parse(answer.data), { ok: true, changed: true, undo: 1 });
  assert.deepEqual(host.saved().presets.balanced.styles, { "status.caveman": { text: "#3a0ca3" } });
  assert.notEqual(host.record.footer.render(100).join("\n"), before, "the terminal's footer took it");
  // A second ask shows the same page again; a refusal says why in words.
  await host.run("web");
  assert.equal(host.opened[1], url);
  const refused = await call(`${url}act`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ page: "w".repeat(20), action: { type: "takeOut", id: "*" } }) });
  assert.deepEqual(JSON.parse(refused.data), { ok: false, why: words.web.refused.othersStay });
  host.end();
  await assert.rejects(call(url));
});

test("an extension loaded before or after the footer says in advance which status it has: the page has it, the terminal does not", async () => {
  for (const first of [true, false]) {
    const listeners = new Map();
    const events = { on: (channel, handler) => { listeners.set(channel, [...(listeners.get(channel) ?? []), handler]); return () => {}; }, emit: (channel, data) => { for (const handler of listeners.get(channel) ?? []) handler(data); } };
    const todo = () => events.on("super-footer:hello", () => events.emit("super-footer:status", { v: 1, key: "todo", sample: "todo 3/7" }));
    if (first) todo();
    const statuses = new Map();
    const host = pi(statuses, events, first ? undefined : todo);
    try {
      await host.run("web");
      const url = host.opened[0];
      const state = async () => JSON.parse((await call(`${url}events`, { firstEvent: true })).data.split("\n\n")[0].split("data: ")[1]);
      assert.ok((await state()).sampled.includes("status.todo"));
      const { body } = await post(url, "act", { page: "w".repeat(20), action: { type: "move", id: "status.todo", row: 0, side: "left", index: 0, aimed: rowKey((await state()).rows[0]) } });
      assert.equal(body.ok, true, JSON.stringify(body));
      assert.equal(host.saved().presets.balanced.rows[0].left[0], "status.todo");
      assert.doesNotMatch(host.record.footer.render(100).join("\n"), /todo/, "nothing in the terminal while it has no text");
      statuses.set("todo", "todo 5/7");
      assert.match(host.record.footer.render(100).join("\n"), /todo 5\/7/, "its text comes at the place it was given");
      assert.ok(!(await state()).sampled.includes("status.todo"));
    } finally { host.end(); }
  }
});

test("a color for the fill picked on the page is drawn in the terminal at once", async () => {
  const host = pi();
  try {
    await host.run("web");
    const pick = async (set) => { assert.equal((await post(host.opened[0], "act", { page: "w".repeat(20), action: { type: "fillColor", fill: "soft", set } })).body.ok, true); return host.record.footer.render(100).join("\n"); };
    const blue = await pick({ color: "blue" });
    assert.notEqual(await pick({ lightness: 40 }), blue);
    assert.equal(await pick({ lightness: 0 }), blue);
  } finally { host.end(); }
});

test("over SSH the page is not offered: /super-footer web says why", async () => {
  const host = pi();
  // The same Pi as over SSH, by its option.
  host.end();
  const agentDir = temporarySync("super-footer-web-");
  const commands = new Map();
  const notices = [];
  superFooter({ on: () => {}, events: { on: () => () => {}, emit: () => {} }, registerCommand: (name, command) => commands.set(name, command), exec: async () => ({ code: 1 }), getSettings: () => ({}), getThinkingLevel: () => "off" }, { agentDir: () => agentDir, remote: () => true });
  await commands.get("super-footer").handler("web", { mode: "tui", ui: { notify: (text, level) => notices.push([text, level]) }, cwd: agentDir });
  assert.deepEqual(notices, [[words.web.remote, "warning"]]);
});

test("without a UI the page is not offered, as it would close with Pi at once: /super-footer web says why and opens no browser", async () => {
  const host = pi();
  try {
    for (const mode of ["print", "json"]) {
      const notices = [];
      await host.run("web", { mode, hasUI: false, ui: { notify: (text, level) => notices.push([text, level]) } });
      assert.deepEqual([notices, host.opened], [[[words.web.noScreen, "warning"]], []], mode);
    }
    // Where Pi stays open, also without a terminal view, the page is offered.
    await host.run("web", { mode: "rpc" });
    assert.equal(host.opened.length, 1);
  } finally { host.end(); }
});

test("a color the user chose wins over the colors of states in a pill, and is not drawn with no pill; Restore this module brings the states back", () => {
  const snapshot = { ...SAMPLE, statuses: [], git: { staged: 1, modified: 2, untracked: 0, conflicts: 0, ahead: 1, behind: 0 } };
  const text = (runs) => runs.filter((run) => run.id === "git.status" && /[0-9]/.test(run.text));
  for (const [skin, way] of Object.entries({ ...LOOKS, arrow: ARROW })) {
    const drawn = (style) => text(frameNow(inputs({ ...DEFAULTS, ...way, rows: [{ left: ["git.status"], right: [] }], styles: { "git.status": style } }, snapshot)).rows.flat());
    const look = (style) => JSON.stringify(drawn(style).map((run) => [run.fg, run.bg]));
    assert.ok(drawn({ color: "red" }).length, skin);
    if (skin === "plain") { assert.equal(look({ color: "red" }), look({}), `${skin}: no pill, no color`); continue; }
    assert.notEqual(look({ color: "red" }), look({ color: "blue" }), `${skin}: red and blue differ`);
    assert.notEqual(look({ color: "red" }), look({}), `${skin}: red is not the states' colors`);
  }
  // Back to default: the states' colors again, as before any choice.
  const settings = { ...DEFAULTS, ...ARROW, styles: { "git.status": { color: "red" } } };
  const change = changeFor(readAction({ type: "restoreModule", id: "git.status" }), settings);
  const document = {};
  change.change(document);
  assert.deepEqual(document, {}, "no module looks left: none written, nor an empty preset entry");
  // Each preset comes with no module looks, which is what writing none of them means.
  for (const [name, profile] of Object.entries({ ...PRESETS, EMPTY })) assert.deepEqual(profile.styles, {}, name);
  // Another module's look stays; Custom's entry stays even empty, as it says Custom started.
  const kept = { presets: { balanced: { styles: { cwd: { bold: true }, "git.status": { color: "red" } } } } };
  changeFor(readAction({ type: "restoreModule", id: "git.status" }), { ...settings, styles: kept.presets.balanced.styles }).change(kept);
  assert.deepEqual(kept, { presets: { balanced: { styles: { cwd: { bold: true } } } } });
  const custom = { use: "custom", presets: { custom: { styles: { "git.status": { color: "red" } } } } };
  changeFor(readAction({ type: "restoreModule", id: "git.status" }), { ...settings, use: "custom", customStarted: true }).change(custom);
  assert.deepEqual(custom, { use: "custom", presets: { custom: {} } });
});

test("the page turns a footer effect on or off for one module, and back to the footer's", () => {
  const apply = (settings, action) => { const read = readAction(action); assert.ok(read, JSON.stringify(action)); const document = {}; changeFor(read, settings).change(document); return document.presets?.balanced?.styles; };
  assert.deepEqual(apply(DEFAULTS, { type: "stateEffect", id: "activity", name: "shimmer", on: false }), { activity: { effects: { shimmer: false } } });
  assert.deepEqual(apply({ ...DEFAULTS, styles: { activity: { effects: { shimmer: false } } } }, { type: "stateEffect", id: "activity", name: "shimmer", on: null }), undefined);
  // Only an effect the module's states show.
  assert.equal(readAction({ type: "stateEffect", id: "cwd", name: "shimmer", on: true }), undefined);
  assert.equal(readAction({ type: "stateEffect", id: "activity", name: "rainbow", on: true }), undefined);
  assert.deepEqual(stateOf(inputs()).modules.find((one) => one.id === "activity").stateEffects, ["shimmer", "breath"]);
});

test("a status text or another extension's item taken out of the rows goes to Not shown, not back to `*`", () => {
  const settings = { ...DEFAULTS, rows: [{ left: ["cwd", "status.todo", "other.item"], right: ["*"] }, { left: ["status.permissions", "status.lint"], right: [] }], hide: [] };
  const apply = (action) => { const change = changeFor(readAction(action), settings); const document = {}; change.change(document); return document.presets?.balanced; };
  assert.deepEqual(apply({ type: "takeOut", id: "status.todo" }).hide, ["status.todo"]);
  assert.deepEqual(apply({ type: "takeOut", id: "other.item" }).hide, ["other.item"]);
  assert.equal(apply({ type: "takeOut", id: "cwd" }).hide, undefined, "a module out of the rows is not drawn: nothing to hide");
  // The permission extension's status too, as any status text.
  assert.deepEqual(apply({ type: "removeRow", row: 1, aimed: rowKey(settings.rows[1]) }).hide, ["status.permissions", "status.lint"]);
  // Drawn after the change: the status is not at `*`.
  const document = { presets: { balanced: { rows: settings.rows } } };
  changeFor(readAction({ type: "takeOut", id: "status.todo" }), settings).change(document);
  const after = parseSettings(JSON.stringify(document), words).settings;
  const drawn = compose({ ...SAMPLE, statuses: [{ key: "todo", text: "todo 3/7" }] }, after, words).flatMap((row) => [...row.left, ...row.right]).map((item) => item.id);
  assert.ok(!drawn.includes("status.todo"), drawn.join(" "));
});

/** The page's script in a context of its own, with the state given and no browser: its functions can be called. */
function pageWith(state) {
  const sent = [];
  const { context } = loadPage({
    document: { addEventListener() {}, querySelectorAll: () => [], body: { style: {} }, documentElement: { addEventListener() {} } },
    window: { addEventListener() {} }, EventSource: class { addEventListener() {} }, crypto: globalThis.crypto, state, sent,
  });
  vm.runInContext("S = state; W = S.words; clearTarget = () => {}; drawFrame = () => {}; drawChips = () => {}; act = (body) => sent.push(body);", context);
  return { run: (code) => vm.runInContext(code, context), sent };
}

test("a module the session has nothing for is sample, read from the session as it is; one that does not run here says so", () => {
  // The session gives git, pr and runtime nothing: a sample filled in before the check hid these from it.
  const live = { ...SAMPLE, git: undefined, pr: undefined, runtime: undefined, statuses: [] };
  const settings = { ...DEFAULTS, rows: [{ left: ["git.branch", "git.status", "git.lines", "pr", "runtime", "cost"], right: [] }] };
  const input = { ...inputs(settings, live), untrusted: ["pr", "runtime", "cost"] };
  const state = stateOf(input);
  for (const id of ["git.status", "git.lines", "pr", "runtime"]) assert.ok(state.sampled.includes(id), `${id} said to be sample`);
  assert.ok(!state.sampled.includes("git.branch") && !state.sampled.includes("cost"), "the session's own values are not sample");
  assert.deepEqual(state.untrusted, ["pr", "runtime"], "only a module drawn from the sample is said not to run here");
  const drawn = new Set(frameNow(input).rows.flat().map((run) => run.id));
  for (const id of ["git.status", "git.lines", "pr", "runtime"]) assert.ok(drawn.has(id), `${id} drawn from the sample`);
  assert.equal(state.modules.find((one) => one.id === "git.status").values.find((value) => value.name === "staged").now, "1", "a value for a format shows the sample");
});

/** A session in which nothing sets a status, and an extension that said it sometimes has one. */
const quiet = (settings = DEFAULTS, over = {}) => ({ ...inputs(settings, { ...SAMPLE, statuses: [] }), statusSamples: [{ key: "todo", text: "todo 3/7" }], ...over });
const placing = (...left) => ({ ...DEFAULTS, rows: [{ left: ["cwd", ...left], right: ["*"] }] });
const textOf = (runs, id) => runs.filter((run) => run.id === id).map((run) => run.text).join("").trim();

test("a status that an extension said in advance can be placed and styled before it shows", () => {
  const state = stateOf(quiet());
  const module = state.modules.find((one) => one.id === "status.todo");
  assert.equal(module?.group, "extensions");
  assert.equal(textOf(state.chips["status.todo"], "status.todo"), "todo 3/7");
  assert.ok(state.sampled.includes("status.todo"));
  const { texts } = variantsNow(quiet(), "status.todo");
  assert.equal(textOf(texts.default, "status.todo"), "todo 3/7", "each choice is drawn on the sample");
  // Its choices show it alone, not what other extensions say meanwhile; so do a built-in module's.
  const busy = quiet(DEFAULTS, { snapshot: { ...SAMPLE, statuses: [{ key: "other", text: "other on" }] } });
  for (const id of ["status.todo", "cwd"]) assert.deepEqual([...new Set(variantsNow(busy, id).texts.default.map((run) => run.id))], [id]);
  for (const [id, runs] of Object.entries(stateOf(busy).chips)) assert.ok(runs.every((run) => run.id === undefined || run.id === id), `the chip of ${id} is that module alone`);
  // In no row it is drawn nowhere: `*` holds what is there now, so samples never crowd it.
  assert.equal(textOf(frameNow(quiet()).rows.flat(), "status.todo"), "");
  const placed = quiet(placing("status.todo"));
  assert.equal(textOf(frameNow(placed).rows.flat(), "status.todo"), "todo 3/7");
  assert.equal(textOf(frameNow(quiet({ ...placing("status.todo"), sampleData: false })).rows.flat(), "status.todo"), "", "without sample data, as the terminal");
  assert.equal(textOf(frameNow(quiet({ ...placing("status.todo"), hide: ["status.todo"] })).rows.flat(), "status.todo"), "", "hidden");
  assert.deepEqual(compose({ ...SAMPLE, statuses: [] }, placing("status.todo"), words).flatMap((row) => [...row.left, ...row.right]).map((item) => item.id), ["cwd"], "the terminal draws nothing for it");
});

test("a status with a text now is that text, not its sample; the library keeps its order as texts come and go", () => {
  const statuses = [{ key: "alpha", text: "alpha on" }, { key: "todo", text: "todo 5/7" }];
  const live = { ...quiet(placing("status.todo")), snapshot: { ...SAMPLE, statuses } };
  assert.equal(textOf(frameNow(live).rows.flat(), "status.todo"), "todo 5/7");
  assert.ok(!stateOf(live).sampled.includes("status.todo"));
  assert.ok(!frameNow(live).sampled.includes("status.todo") && frameNow(quiet()).sampled.includes("status.todo"), "each frame says it for itself");
  const same = { ...live, snapshot: { ...SAMPLE, statuses: [{ key: "todo", text: "todo 3/7" }] } };
  assert.ok(!stateOf(same).sampled.includes("status.todo"), "a text that reads as the sample is a text");
  const order = (input) => stateOf(input).modules.map((one) => one.id).filter((id) => id.startsWith("status."));
  const both = { statusSamples: [{ key: "todo", text: "todo 3/7" }, { key: "alpha", text: "alpha on" }] };
  assert.deepEqual(order(quiet(DEFAULTS, both)), ["status.alpha", "status.todo"]);
  for (const one of statuses) assert.deepEqual(order({ ...quiet(DEFAULTS, both), snapshot: { ...SAMPLE, statuses: [one] } }), ["status.alpha", "status.todo"]);
});

test("the page says why a module is not in the footer: no room only where the footer had no room for it", () => {
  const why = (input, id) => { const page = pageWith({ ...stateOf(input), frame: frameNow(input) }); return page.run(`notDrawnWhy(${JSON.stringify(id)})`); };
  const long = { snapshot: { ...SAMPLE, statuses: [{ key: "first", text: "first ".repeat(20) }, { key: "todo", text: "todo 3/7 ".repeat(20) }] }, width: 80 };
  assert.equal(why(quiet(placing("status.todo")), "status.todo"), undefined, "its sample is drawn");
  assert.equal(why(quiet({ ...placing("status.todo"), sampleData: false }), "status.todo"), "sampleOff");
  assert.equal(why(quiet(placing("status.gone")), "status.gone"), "empty", "no extension said anything of it");
  assert.equal(why(quiet({ ...placing("status.gone"), sampleData: false }), "status.gone"), "empty");
  assert.equal(why(quiet(placing("other.item")), "other.item"), "empty", "an item whose extension sends nothing now");
  assert.equal(why(quiet(placing("status.first", "status.todo"), long), "status.todo"), "noRoom");
  assert.equal(why(quiet(placing(), long), "status.todo"), "noRoom", "at `*`");
  assert.equal(why(quiet({ ...placing("status.todo"), hide: ["status.todo"] }), "status.todo"), "hidden");
  assert.equal(why(quiet(), "status.todo"), "atOthers", "in no row: not \"not placed\", as its text comes at `*`");
  assert.equal(why(quiet(), "host"), "notPlaced");
  const without = { ...DEFAULTS, rows: [{ left: ["cwd", "status.first"], right: [] }] };
  assert.equal(why(quiet(without, long), "*"), "notPlaced", "a text with no `*` to go to stands at the end of the last row");
  assert.equal(why(quiet(without, long), "status.todo"), "noRoom");
  assert.equal(why(quiet(), "*"), "others");
  assert.equal(why(quiet(placing(), long), "*"), undefined, "one of the two at `*` is drawn");
  assert.equal(why(quiet(placing("status.first"), long), "*"), "noRoom", "there is something for `*`, and no room for it");
  assert.equal(why(quiet(DEFAULTS, { snapshot: { ...SAMPLE, statuses: [{ key: "todo", text: "todo 5/7" }] } }), "*"), undefined);
  // An item placed by name with no room for it is counted (`+1`): the count is nothing at `*`.
  const item = { segments: [{ id: "build.state", text: "build running", short: undefined, tone: "text", priority: 0 }], width: 20 };
  const counted = quiet({ ...DEFAULTS, rows: [{ left: ["cwd", "build.state"], right: ["*"] }] }, item);
  assert.ok(frameNow(counted).rows.flat().some((run) => run.text.includes("+1")), "the item is counted");
  assert.equal(why(counted, "build.state"), "noRoom");
  assert.equal(why(counted, "*"), "others");
});

test("the page: a status with no room at `*` is not drawn; dropped on the library from `*` it is hidden", () => {
  const input = inputs(DEFAULTS, { ...SAMPLE, statuses: [{ key: "permissions", text: "permissions: sandbox is on" }, { key: "todo", text: "todo 3/7 ".repeat(20) }] });
  const page = pageWith({ ...stateOf({ ...input, width: 80 }), frame: frameNow({ ...input, width: 80 }) });
  assert.equal(page.run("drawnIds().has('status.todo')"), false, "no room for it at 80 columns");
  assert.equal(page.run("notDrawnWhy('status.todo')"), "noRoom");
  const wide = pageWith({ ...stateOf(input), frame: frameNow({ ...input, snapshot: { ...input.snapshot, statuses: [{ key: "todo", text: "todo 3/7" }] } }) });
  assert.equal(wide.run("notDrawnWhy('status.todo')"), undefined, "drawn at `*`");
  wide.run("dragging = { id: 'status.todo', ghost: { remove() {} }, target: { tray: true } }; endDrag(true);");
  assert.deepEqual(JSON.parse(JSON.stringify(wide.sent)), [{ type: "show", id: "status.todo", shown: false }]);
  // Taken from the library and let go on it again: nothing changes, also for a module in a row.
  wide.run("dragging = { id: 'cwd', ghost: { remove() {} }, target: { tray: true }, fromTray: true }; endDrag(true);");
  assert.equal(wide.sent.length, 1, "from the library back onto it: nothing sent");
  // A drop into a row says which row it was aimed at: the one the drag started over.
  wide.run("dragging = { id: 'cwd', ghost: { remove() {} }, target: { row: 0, side: 'left', index: 0 }, drawn: drawnNow() }; endDrag(true);");
  assert.deepEqual(JSON.parse(JSON.stringify(wide.sent.at(-1))), { type: "move", id: "cwd", row: 0, side: "left", index: 0, aimed: rowKey(DEFAULTS.rows[0]) });
});

test("the open module's choices are not built again while nothing in them changed: a press on a rebuilt button was lost", () => {
  // Any element: whatever is asked of it is there, and what is set is kept. Only the inspector's rebuilds are counted.
  const node = () => new Proxy(function () {}, {
    get: (target, key) => (key in target ? target[key] : key === Symbol.toPrimitive ? () => 0 : (target[key] = node())),
    set: (target, key, value) => { target[key] = value; return true; },
    apply: () => node(),
  });
  const input = inputs({ ...DEFAULTS, ...LOOKS.pill });
  const state = { ...stateOf(input), frame: frameNow(input) };
  const sent = [];
  const elements = new Map();
  const made = [];
  /** How often the module's choices were built: each time makes its Restore button. */
  const builds = () => made.filter((one) => one.textContent === words.web.restoreModule).length;
  const { context } = loadPage({
    document: { addEventListener() {}, querySelectorAll: () => [], body: { style: {} }, createElement: () => { const one = node(); made.push(one); return one; }, activeElement: undefined, documentElement: { addEventListener() {} },
      getElementById: (id) => { if (!elements.has(id)) { const made = node(); made.hidden = true; elements.set(id, made); } return elements.get(id); } },
    window: { addEventListener() {}, innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state, sent,
  });
  vm.runInContext("S = state; W = S.words; act = (body) => sent.push(body); open = { id: 'cwd', anchor: { left: 0, right: 0, top: 0, bottom: 0 }, drafts: {} };", context);
  vm.runInContext("drawInspector()", context);
  assert.equal(builds(), 1);
  // Another module's text changed: Pi sends the state again, and the page draws it.
  vm.runInContext("S = { ...S, chips: { ...S.chips, git: [] } }; drawInspector(); drawInspector();", context);
  assert.equal(builds(), 1, "nothing of cwd changed");
  vm.runInContext("S = { ...S, styles: { ...S.styles, cwd: { color: 'red' } } }; drawInspector();", context);
  assert.equal(builds(), 2, "cwd's own color changed");
  // Restore this module: a format saved and one still being typed both go, the picked color too.
  vm.runInContext("S = { ...S, styles: { ...S.styles, cwd: { color: '#abd418', format: '{path} saved' } } }; open.drafts = { format: '{path} typed' }; open.hex = '#abd418'; drawInspector();", context);
  const field = () => made.filter((one) => one.dataset.draft === "format").at(-1);
  assert.equal(field().value, "{path} typed");
  // The button on the page now, not the first one ever made.
  made.filter((one) => one.textContent === words.web.restoreModule).at(-1).onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), { type: "restoreModule", id: "cwd" });
  assert.equal(field().value, "{path} saved", "until Pi says it is restored, the saved one");
  vm.runInContext("S = { ...S, styles: { ...S.styles, cwd: undefined } }; drawInspector();", context);
  assert.equal(field().value, "", "restored: the module's own text");
  assert.equal(made.filter((one) => one.className === "hex").at(-1).value, "#7aa2f7", "the picker back at its start, not at the color taken away");
});

// The inspector, the style bar, Not shown and the rows were built again by changes they
// do not show (the terminal's width, a placed module's text, the gap between rows), which replaced the button under a
// press. The press goes to the button on the page now, and the restore goes all the way through the settings.
test("panels are built again only for what they show, and Restore on the button shown restores the module", () => {
  const node = () => new Proxy(function () {}, {
    get: (target, key) => (key in target ? target[key] : key === Symbol.toPrimitive ? () => 0 : (target[key] = node())),
    set: (target, key, value) => { target[key] = value; return true; },
    apply: () => node(),
  });
  const settings = { ...DEFAULTS, ...LOOKS.pill, styles: { cwd: { format: "{path} saved", color: "#abd418", text: "#bb1122" } } };
  const input = inputs(settings);
  const state = { ...stateOf(input), frame: frameNow(input) };
  const sent = [];
  const elements = new Map();
  const made = [];
  const builds = { joins: 0, presets: 0, "tray-chips": 0, above: 0 };
  const { context } = loadPage({
    document: { addEventListener() {}, querySelectorAll: () => [], body: { style: {} }, createElement: () => { const one = node(); made.push(one); return one; }, createTextNode: () => node(), activeElement: undefined, documentElement: { addEventListener() {} },
      getElementById: (id) => {
        if (!elements.has(id)) {
          const one = node();
          one.hidden = true;
          if (id in builds) one.replaceChildren = () => { builds[id] += 1; };
          elements.set(id, one);
        }
        return elements.get(id);
      } },
    window: { addEventListener() {}, innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state, sent,
  });
  vm.runInContext("S = state; W = S.words; act = (body) => sent.push(body); open = { id: 'cwd', anchor: { left: 0, right: 0, top: 0, bottom: 0 }, drafts: {} };", context);
  const drawAll = () => vm.runInContext("drawInspector(); drawPanel(); drawPresets(); drawTray(); drawRows();", context);
  const restoreShown = () => made.filter((one) => one.textContent === words.web.restoreModule).at(-1);
  const send = (next) => { context.next = next; vm.runInContext("S = { ...next, frame: S.frame }; W = S.words;", context); drawAll(); };
  drawAll();
  const before = { ...builds };
  const pressed = restoreShown();
  assert.ok(pressed, "the inspector shows Restore");
  // Only the terminal's width changed.
  send(stateOf({ ...input, terminal: 119 }));
  assert.deepEqual(builds, before, "nothing built again for the width");
  assert.equal(restoreShown(), pressed, "the same button under the pointer");
  // A placed module's text changed: the library shows it too, faded, and is built again for it.
  const placed = settings.rows[0].left[0];
  const chips = { ...state.chips, [placed]: [{ text: "other", fg: "#ffffff" }] };
  send({ ...stateOf({ ...input, terminal: 119 }), chips });
  assert.equal(builds["tray-chips"], before["tray-chips"] + 1, "the library built again for a placed module's text");
  // The gap between rows: the rows stay, their spacing changes.
  send({ ...stateOf({ ...input, terminal: 119 }), chips, rowGap: !state.rowGap });
  assert.equal(builds.above, before.above, "rows not built again for the gap");
  // Restore on the button shown: the action, the settings it makes, and the page drawn from them.
  vm.runInContext("open.drafts = { format: '{path} typed' }; open.hex = '#123456'; inspectorKey = undefined; drawInspector();", context);
  const field = () => made.filter((one) => one.dataset.draft === "format").at(-1);
  assert.equal(field().value, "{path} typed");
  restoreShown().onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), { type: "restoreModule", id: "cwd" });
  // From a file that holds the module's style, so that what is restored is seen to go.
  const document_ = { use: "custom", customStarted: true, presets: { custom: { fill: "soft", styles: { cwd: { format: "{path} saved", color: "#abd418", text: "#bb1122" } } } } };
  assert.equal(parseSettings(JSON.stringify(document_), words).settings.styles.cwd?.format, "{path} saved", "the file holds the style");
  changeFor(readAction(sent.at(-1)), parseSettings(JSON.stringify(document_), words).settings).change(document_);
  const restored = parseSettings(JSON.stringify(document_), words);
  assert.ok(restored.ok);
  send(stateOf(inputs({ ...restored.settings, ...LOOKS.pill })));
  assert.equal(field().value, "", "the module's own text");
  assert.deepEqual(made.filter((one) => one.className === "hex").slice(-4).map((one) => one.value), Array(4).fill("#7aa2f7"), "every picker at its start: one under each fill, and the text's");
});

// Every failure of a change was said as "Pi is not responding", also when Pi answered and did not
// take it. Each says what is known: not reached, not taken, or an answer that could not be read.
test("a change that fails says how: Pi not reached, the change not taken, or Pi's answer not read", async () => {
  const node = () => new Proxy(function () {}, {
    get: (target, key) => (key in target ? target[key] : key === Symbol.toPrimitive ? () => 0 : (target[key] = node())),
    set: (target, key, value) => { target[key] = value; return true; },
    apply: () => node(),
  });
  const input = inputs();
  const state = { ...stateOf(input), frame: frameNow(input) };
  const elements = new Map();
  let answer;
  const { context } = loadPage({
    document: { addEventListener() {}, querySelectorAll: () => [], body: { style: {} }, createElement: () => node(), createTextNode: () => node(), activeElement: undefined, documentElement: { addEventListener() {} },
      getElementById: (id) => { if (!elements.has(id)) elements.set(id, node()); return elements.get(id); } },
    window: { addEventListener() {}, innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state,
    fetch: async () => answer(), setTimeout: () => 0, clearTimeout: () => {},
  });
  vm.runInContext("S = state; W = S.words;", context);
  const said = async (reply) => { answer = reply; const ok = await vm.runInContext("act({ type: 'join', join: 'dot' })", context); return { ok, text: elements.get("toast-text").textContent }; };
  assert.deepEqual(await said(() => { throw new TypeError("Failed to fetch"); }), { ok: false, text: words.web.lost });
  assert.deepEqual(await said(() => ({ ok: false, status: 403, json: async () => { throw new SyntaxError("Unexpected end of JSON input"); } })), { ok: false, text: words.web.notTaken });
  assert.deepEqual(await said(() => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token"); } })), { ok: false, text: words.web.unreadAnswer });
  assert.deepEqual(await said(() => ({ ok: true, status: 200, json: async () => ({ ok: false, why: "refused here" }) })), { ok: false, text: "refused here" });
  // agy: an answer of the wrong shape is not read; a no without a reason still says something.
  for (const shape of [null, {}, { ok: "yes" }]) assert.deepEqual(await said(() => ({ ok: true, status: 200, json: async () => shape })), { ok: false, text: words.web.unreadAnswer }, JSON.stringify(shape));
  assert.deepEqual(await said(() => ({ ok: true, status: 200, json: async () => ({ ok: false }) })), { ok: false, text: words.web.notTaken });
  for (const text of [words.web.lost, words.web.notTaken, words.web.unreadAnswer]) assert.equal(typeof text, "string");
});

test("the server closed with a page open leaves no timer behind", async () => {
  const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;
  const before = timers();
  const server = await startWebServer({ state: () => ({}), frame: () => ({}), variants: () => ({}), act: () => ({ ok: true }) }, { lonelyMs: 60_000, frameMs: 20 });
  let open = false;
  const ended = new Promise((resolve) => {
    const req = request(`${server.url}events`, (res) => { res.on("data", () => { open = true; }); res.on("close", resolve); });
    req.on("error", resolve);
    req.end();
  });
  await until(() => open, "the page is open");
  server.close();
  await ended;
  await tick();
  assert.equal(timers(), before, "the timers there were before the server");
});

test("every page gets the footer drawn in the terminal's columns; a page cannot ask for its window's", async () => {
  const server = await startWebServer({ state: (...given) => ({ state: given.length }), frame: (...given) => ({ frame: given.length }), variants: () => ({}), act: () => ({ ok: true }) }, { lonelyMs: 10_000, frameMs: 20 });
  const page = { data: "", request: undefined };
  page.request = request(`${server.url}events?page=${"a".repeat(20)}`, (res) => { res.setEncoding("utf8"); res.on("data", (chunk) => { page.data += chunk; }); });
  page.request.on("error", () => {});
  page.request.end();
  try {
    await until(() => /event: frame\ndata: /.test(page.data), "a frame");
    assert.match(page.data, /event: state\ndata: \{"state":1\}/, "the state asked by the page's name alone");
    assert.match(page.data, /event: frame\ndata: \{"frame":0\}/, "the footer asked with no columns: the terminal's");
    const origin = `http://${new URL(server.url).host}`;
    const said = await call(`${server.url}columns`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ page: "a".repeat(20), columns: 60 }) });
    assert.equal(said.status, 404, "no columns to say");
  } finally { page.request.destroy(); server.close(); }
});

test("the page's footer is the terminal's at the terminal's width: what the terminal shows is never in Not shown because the window is narrower", () => {
  // A case seen: at 218 columns the terminal showed the caveman status, the page drew 119 and put it in Not shown.
  const at = (width) => ({ ...inputs(), width });
  const ids = (width) => new Set(frameNow(at(width)).rows.flat().map((run) => run.id).filter(Boolean));
  const line = (width) => Math.max(...frameNow(at(width)).rows.map((row) => row.reduce((sum, run) => sum + (run.w ?? [...run.text].length), 0)));
  for (const width of [40, 80, 160, 218]) assert.ok(line(width) <= width, `${width}: ${line(width)}`);
  assert.ok(ids(218).has("status.caveman"), [...ids(218)].join(" "));
  assert.equal(stateOf(at(218)).width, 218, "the page is told the terminal's columns, to fit its letters to them");
  assert.equal(stateOf(at(218)).widthSaid, "218 columns, as wide as your terminal");
});

test("the page draws each end the footer can have, by its own side", () => {
  const page = pageWith({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  const shape = (char) => page.run(`FooterCells.SHAPES[${JSON.stringify(char)}]`);
  assert.deepEqual([...EDGES].map(shape), ["thin-left", "thin-right", "round-right", "round-left", "slant-up", "slant-up mirror",
    "arrow-right", "arrow-left", "flame", "pixel", "wave", "honeycomb", "slant-down", "slant-down mirror"]);
  // A fading end's shades are cells of the block's color too, not the browser's font.
  assert.deepEqual(["░", "▒", "▓"].map((char) => page.run(`FooterCells.SHADES[${JSON.stringify(char)}]`)), [0.25, 0.5, 0.75]);
});

/** A run as Pi sends it: its characters with their columns. */
const runOf = (text, style = {}) => ({ text, ...style, w: visibleWidth(text), clusters: clustersOf(text) });

/**
 * The page's scripts in a browser whose letters are 13px on lines of 17.55px, as the README's: at 1.25 screen pixels a
 * CSS pixel, a "0" is 9.75 pixels wide and a line 21.94 high, neither whole.
 */
function drawing(runs, { dpr = 1.25, alpha, ground = "#000000", rect, computed } = {}) {
  const browser = fakeBrowser({ dpr });
  const { context } = loadPage({ document: { addEventListener() {}, documentElement: { addEventListener() {} } }, window: { addEventListener() {} }, EventSource: class { addEventListener() {} }, crypto: globalThis.crypto }, browser);
  const box = browser.element("pre");
  box.computed = { fontSize: "13px", lineHeight: "17.55px", ...computed };
  if (rect) box.rect = rect;
  context.box = box;
  context.runs = runs;
  context.fade = alpha ? { alpha, ground } : {};
  vm.runInContext("FooterCells.paint(box, runs, fade)", context);
  browser.flush();
  const canvas = box.children[0];
  return { box, canvas, calls: canvas.calls.slice(canvas.calls.findLastIndex((call) => call.op === "reset") + 1), browser, context };
}

test("the page's fills are whole pixels of the screen, edge to edge: no seam between two colors", () => {
  for (const dpr of [1, 1.25, 1.5, 2]) {
    const { calls } = drawing([runOf(" ab ", { bg: "#111111" }), runOf("c", { bg: "#222222" }), runOf("中文", { bg: "#333333" }), runOf(" d ", { bg: "#444444" })], { dpr });
    const fills = calls.filter((call) => call.op === "fillRect" && /^#[1-4]{6}$/.test(call.fillStyle)).map((call) => call.args);
    assert.equal(fills.length, 4);
    for (const fill of fills) assert.ok(fill.every(Number.isInteger), `${dpr}: ${fill}`);
    for (let at = 1; at < fills.length; at += 1) {
      assert.equal(fills[at - 1][0] + fills[at - 1][2], fills[at][0], `${dpr}: each fill starts where the one before it ends`);
      assert.deepEqual([fills[at][1], fills[at][3]], [fills[0][1], fills[0][3]], `${dpr}: as high as the line, all of them`);
    }
  }
});

test("each end and join of the page has its flat side on its cell's edge, its fill's height; a wide one reaches past it as the font has it", () => {
  const names = drawing([]).context;
  for (const char of EDGES) {
    // After a run of three columns, so the shape's cell starts at the fourth.
    const { calls } = drawing([runOf("abc", { bg: "#111111" }), runOf(char, { fg: "#111111", bg: "#222222" })]);
    const cell = 10;
    const line = 22;
    const left = cell + 3 * cell;
    const right = left + cell;
    const [top, bottom] = [cell, cell + line];
    const path = calls.slice(calls.findIndex((call) => call.op === "beginPath"));
    const name = vm.runInContext(`FooterCells.SHAPES[${JSON.stringify(char)}]`, names);
    const ellipse = path.find((call) => call.op === "ellipse");
    if (ellipse) {
      // Half a circle: its middle on the cell's edge toward the module, as high as the line.
      assert.equal(ellipse.args[0], name.endsWith("left") ? right : left, name);
      assert.equal(ellipse.args[1], top + line / 2, name);
      continue;
    }
    if (["flame", "pixel", "wave", "honeycomb"].includes(name)) {
      // The Nerd Font's own shapes two cells wide, as a terminal draws them: they reach past the cell into the next
      // column, drawn once, over whatever fill is there.
      const shapes = [];
      calls.forEach((call, at) => { if (call.op === "fill") shapes.push(at); });
      assert.equal(shapes.length, 1, `${name}: drawn once`);
      assert.ok(!calls.some((call) => call.op === "clip"), `${name}: not cut`);
      const points = calls.slice(0, shapes[0]).filter((call) => call.op === "moveTo" || call.op === "lineTo").map((call) => call.args);
      assert.ok(points.every(([x, y]) => Number.isInteger(x) && Number.isInteger(y) && y >= top && y <= bottom), `${name}: whole pixels, the line's height`);
      const xs = points.map(([x]) => x);
      const far = Math.max(...xs);
      assert.ok(Math.min(...xs) >= left - 1 && far > right && far <= right + cell + 1, `${name}: from its cell, at most a cell past it: ${Math.min(...xs)}..${far}`);
      // The flat side toward the block whose color it is: on the cell's left edge. Pixel is squares: it has none,
      // and they start on that edge.
      if (name === "pixel") assert.equal(Math.min(...xs), left, name);
      else for (const y of [top, bottom]) assert.ok(points.some(([x, at]) => at === y && x <= left), `${name}: its flat side reaches ${y}`);
      continue;
    }
    const points = path.filter((call) => call.op === "moveTo" || call.op === "lineTo").map((call) => call.args);
    assert.ok(points.length >= 3, name);
    for (const [x, y] of points) {
      assert.ok(Number.isInteger(x) && Number.isInteger(y), `${name}: ${x},${y}`);
      assert.ok(x >= left && x <= right && y >= top && y <= bottom, `${name} stays in its cell: ${x},${y}`);
    }
    // The side toward the fill it comes from: both its corners on the cell's edge.
    const edge = name === "arrow-left" || name.endsWith("mirror") ? right : left;
    for (const corner of [[edge, top], [edge, bottom]]) assert.ok(points.some(([x, y]) => x === corner[0] && y === corner[1]), `${name}: a corner at ${corner}`);
  }
});

test("the page draws each character in the cells Pi counted for it, from where its run starts", () => {
  const { calls } = drawing([runOf("ab", { bg: "#111111" }), runOf("中x👨‍👩‍👧é", { fg: "#eeeeee" })]);
  const texts = calls.filter((call) => call.op === "fillText").map((call) => [call.args[0], call.args[1]]);
  // A margin of one cell, then ten pixels a column.
  assert.deepEqual(texts, [["a", 10], ["b", 20], ["中", 30], ["x", 50], ["👨‍👩‍👧", 60], ["é", 80]]);
});

test("a faded module is drawn in its colors mixed with the ground, at the strengths multiplied: each pixel one color, as in a terminal", () => {
  const runs = [runOf("a", { bg: "#111111" }), runOf("bc", { id: "x", fg: "#ffffff", bg: "#888888" }), runOf("\ue0b0", { id: "x", fg: "#888888" }), runOf("d", { bg: "#333333" })];
  const page = canvasPage();
  page.run("S = { ...S, sampled: ['x'] }; dragging = { id: 'x' };");
  page.context.runs = runs;
  const fade = page.run("fadeOf(runs)");
  assert.deepEqual([...fade.alpha], [1, 0.125, 0.125, 1], "drawn from the sample and dragged: a half of a quarter");
  assert.equal(fade.ground, page.run("groundNow()"), "on the screen's ground");
  // 0x88 at an eighth over 0x00 is 0x11; 0xff is 0x20.
  const { calls } = drawing(runs, { alpha: [...fade.alpha], ground: "#000000" });
  assert.ok(!calls.some((call) => call.op === "drawImage"), "no layer laid over the canvas");
  assert.ok(calls.every((call) => call.globalAlpha === undefined || call.globalAlpha === 1), "nothing drawn see-through");
  assert.ok(calls.some((call) => call.op === "fillRect" && call.fillStyle === "#111111" && call.args[0] === 10 + 1 * 10), "x's fill, mixed");
  assert.ok(calls.some((call) => call.op === "fill" && call.fillStyle === "#111111"), "x's arrow, mixed");
  assert.deepEqual(calls.filter((call) => call.op === "fillText").map((call) => [call.args[0], call.fillStyle]), [["a", "#c0caf5"], ["b", "#202020"], ["c", "#202020"], ["d", "#c0caf5"]]);
  assert.ok(!calls.some((call) => call.fillStyle === "#888888" || call.fillStyle === "#ffffff"), "none of x at full strength");
  assert.throws(() => drawing(runs, { alpha: [...fade.alpha], ground: "" }), /ground/, "a faded run with nothing to mix with is not drawn");
});

test("a canvas is placed a cell up and to the left of its drawing by its position alone, never moved by a transform", () => {
  // A browser paints a canvas laid out so on whole pixels of the screen, wherever its box falls; a transform takes it
  // off them. At 1.25 a cell is 10 pixels: 8 CSS pixels.
  const { canvas, box } = drawing([runOf("ab", { bg: "#111111" })], { dpr: 1.25, computed: { paddingLeft: "6px", paddingTop: "2px" } });
  assert.deepEqual([canvas.style.left, canvas.style.top, canvas.style.transform], ["-2px", "-6px", undefined]);
  // Its boxes for the pointer are its cells' size: a line of 22 pixels, 17.6 CSS pixels, not the font's 1.5 lines.
  assert.deepEqual([box.style.values["--cell"], box.style.values["--row-height"]], ["8px", "17.6px"]);
});

/** The page with its rows drawn in a fake browser, the screen 14px letters at `--scale`. */
function canvasPage({ dpr = 1, input = inputs({ ...DEFAULTS, ...LOOKS.pill }) } = {}) {
  const browser = fakeBrowser({ dpr });
  const elements = new Map();
  const all = (node) => [node, ...(node.children ?? []).flatMap(all)];
  const byClass = (name) => [...elements.values()].flatMap(all).filter((node) => (node.className || "").split(" ").includes(name));
  const document = {
    addEventListener() {}, body: { style: {}, append() {} }, querySelector: () => null,
    documentElement: { addEventListener() {}, classList: { contains: () => false, toggle() {} }, style: { setProperty() {} } },
    querySelectorAll: (selector) => (selector === ".row" ? byClass("row") : []),
    getElementById: (id) => { if (!elements.has(id)) elements.set(id, browser.element(id)); return elements.get(id); },
  };
  const state = { ...stateOf(input), frame: frameNow(input) };
  const { context } = loadPage({ document, window: { addEventListener() {}, innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state, setTimeout: () => 0, clearTimeout: () => {},
    // Every drawing here is in the screen: its letters are the screen's, at its scale.
    getComputedStyle: () => ({ ...browser.globals.getComputedStyle({}), fontSize: `${14 * scale()}px`, lineHeight: `${21 * scale()}px` }) }, browser);
  const screen = document.getElementById("screen");
  const scale = () => Number(screen.style.values["--scale"] ?? 1);
  const run = (code) => vm.runInContext(code, context);
  run("S = state; W = S.words;");
  return { run, browser, screen, byClass, context, state };
}

test("columns that fit the room exactly keep the screen's letters as large as they are", () => {
  // At 1.25 screen pixels a CSS pixel, a "0" of 8.4 is 10.5 pixels, a cell of 11: 8.8 CSS pixels, and 100 columns
  // exactly 880, which 8.8 a hair over in a computer's numbers, times 100, is more than.
  const page = canvasPage({ dpr: 1.25 });
  page.run("S.width = 100");
  page.screen.clientWidth = 880 + page.run("SIDES");
  page.run("fitScreen()");
  assert.equal(page.screen.style.values["--scale"], "1");
  assert.equal(page.screen.style.values["--cell"], "8.8px");
});

test("the screen's letters are made as large as fit the terminal's columns in whole pixels, a pixel too wide a column at first", () => {
  const page = canvasPage();
  const columns = page.state.width;
  // A "0" is 8.4 pixels at 14px, a cell 8. The room for 7.9 a column: a font made smaller in proportion, 13.825px, has
  // a "0" of 8.295, still a cell of 8, a pixel too wide in every column.
  page.screen.clientWidth = columns * 7.9 + 54;
  page.run("fitScreen()");
  const cell = parseFloat(page.screen.style.values["--cell"]);
  assert.equal(cell, 7);
  assert.ok(columns * cell <= columns * 7.9);
  assert.equal(page.screen.style.values["--columns"], String(columns));
  assert.ok(Number(page.screen.style.values["--scale"]) >= 10 / 14);
});

test("the screen is fitted again once the whole page is drawn: what it holds may bring a scroll bar, and the screen is narrower", () => {
  const page = pageDom({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  const screen = page.element("screen");
  const values = {};
  screen.style = { setProperty: (key, value) => { values[key] = value; } };
  page.set("getComputedStyle", () => ({ fontSize: `${14 * Number(values["--scale"] ?? 1)}px`, lineHeight: `${21 * Number(values["--scale"] ?? 1)}px`, fontFamily: "Mono", color: "#ffffff", paddingLeft: "0px", paddingTop: "0px", borderLeftWidth: "0px", borderTopWidth: "0px" }));
  const columns = page.run("S.width");
  // Room for a cell of 8 until the library is drawn, then for 7.9 a column.
  Object.defineProperty(screen, "clientWidth", { get: () => (page.element("tray-chips")?.children.length ? columns * 7.9 : columns * 8.5) + 54, configurable: true });
  // As the page first comes: the library not drawn yet.
  const chips = page.element("tray-chips");
  chips.children = [];
  chips.dataset = {};
  page.run("render();");
  assert.ok(chips.children.length > 0);
  assert.equal(values["--cell"], "7px");
});

test("the screen's drawings are drawn again when its letters change size in the same cells", () => {
  const page = canvasPage();
  page.screen.clientWidth = 2000;
  page.run("fitScreen(); drawRows();");
  page.browser.flush();
  const canvas = page.byClass("line")[0].children[0];
  const fonts = () => [...new Set(canvas.calls.slice(canvas.calls.findLastIndex((call) => call.op === "reset")).filter((call) => call.op === "fillText").map((call) => /[\d.]+px/.exec(call.font)[0]))];
  assert.deepEqual(fonts(), ["14px"]);
  // The page's letters 14.1px: a "0" of 8.46, still a cell of 8, and lines still 21 high.
  const style = page.context.getComputedStyle;
  page.context.getComputedStyle = (node) => ({ ...style(node), fontSize: "14.1px", lineHeight: "21.15px" });
  page.run("fitScreen()");
  page.browser.flush();
  assert.deepEqual(fonts(), ["14.1px"]);
});

test("the page's drawings are drawn again when their cells change, their runs the same: another screen, the font come, the window", async () => {
  const page = canvasPage();
  page.screen.clientWidth = 2000;
  page.run("fitScreen(); drawRows();");
  page.browser.flush();
  const line = page.byClass("line")[0];
  const canvas = line.children[0];
  const drawn = () => canvas.calls.filter((call) => call.op === "reset").length;
  const width = () => canvas.width;
  const first = width();
  const before = drawn();
  page.browser.resolution(2);
  page.browser.flush();
  assert.ok(drawn() > before, "another resolution");
  // A "0" of 8.4 is 16.8 pixels at 2 a CSS pixel: a cell of 17, not twice 8.
  assert.equal(width() / first, 17 / 8);
  const after = drawn();
  page.browser.fontsLoaded();
  await settled();
  page.browser.flush();
  assert.ok(drawn() > after, "the fonts came");
  const narrower = drawn();
  const wide = width();
  page.screen.clientWidth = 700;
  page.run("fitScreen()");
  page.browser.flush();
  assert.ok(drawn() > narrower, "the window narrower: a smaller cell");
  assert.ok(width() < wide);
});

test("a drag draws the rows that hold the module again, fainter, and as they were when it ends", () => {
  const page = canvasPage();
  page.screen.clientWidth = 2000;
  page.run("S = { ...S, sampled: [] }; fitScreen(); drawRows();");
  page.browser.flush();
  const id = page.state.frame.rows.flat().find((run) => run.id)?.id;
  const row = page.byClass("row").find((one) => page.state.frame.rows[Number(one.dataset.row)].some((run) => run.id === id));
  const canvas = row.querySelector(".line").children[0];
  const last = () => canvas.calls.slice(canvas.calls.findLastIndex((call) => call.op === "reset") + 1);
  const fills = () => new Set(last().filter((call) => call.op === "fillRect" || call.op === "fill").map((call) => call.fillStyle));
  const full = fills();
  const node = page.byClass("mod").find((one) => one.dataset.id === id);
  page.context.node = node;
  page.context.id = id;
  page.run("beginDrag(node, id)");
  page.browser.flush();
  const ground = page.run("groundNow()");
  const faded = [...fills()].filter((color) => !full.has(color));
  const { bg } = page.state.frame.rows.flat().find((run) => run.id === id && run.bg);
  assert.ok(faded.includes(page.run(`FooterCells.mix(${JSON.stringify(bg)}, ${JSON.stringify(ground)}, 0.25)`)), "its fill at a quarter, mixed with the ground");
  page.run("endDrag(false)");
  page.browser.flush();
  assert.deepEqual(fills(), full, "drawn again in full");
});

test("where two modules meet, the frame says whose colors the joint's letters and fill are, on both sides of a row, and the page fades each with its module", () => {
  for (const join of ["arrow", "round", "slant", "wave", "honeycomb"]) {
    const input = inputs({ ...DEFAULTS, join, fill: "solid", rows: [{ left: ["cwd", "git.branch", "git.status"], right: ["model", "thinking", "cost"] }] });
    const [row] = frameNow(input).rows;
    const fillOf = (id) => row.find((run) => run.id === id && run.bg && !run.edge)?.bg;
    const joints = row.filter((run) => run.joint);
    assert.ok(joints.length >= 4, `${join}: two on each side at least`);
    for (const run of joints) {
      assert.equal(run.fg, fillOf(run.joint.ink), `${join}: its letters are ${run.joint.ink}'s fill`);
      assert.equal(run.bg, fillOf(run.joint.ground), `${join}: its fill is ${run.joint.ground}'s`);
    }
    assert.ok(row.filter((run) => !run.id && run.bg).every((run) => run.joint), `${join}: nothing between modules with a fill is without its modules`);
    const page = canvasPage({ input });
    page.context.runs = row;
    const { ink } = joints[0].joint;
    page.context.ink = ink;
    page.run("S = { ...S, sampled: [ink] }");
    const { alpha } = page.run("fadeOf(runs)");
    assert.deepEqual({ ...alpha[row.indexOf(joints[0])] }, { fg: 0.5, bg: 1 }, `${join}: each color as faded as the module it is of`);
  }
});

test("a joint's two colors are each mixed at their own strength", () => {
  const { calls } = drawing([runOf("\ue0b0", { fg: "#888888", bg: "#444444" })], { alpha: [{ fg: 0.5, bg: 1 }], ground: "#000000" });
  assert.ok(calls.some((call) => call.op === "fillRect" && call.fillStyle === "#444444"), "its fill as it is");
  assert.ok(calls.some((call) => call.op === "fill" && call.fillStyle === "#444444" ), "its shape at half: 0x88 over black");
});

test("a row is drawn again when the ground it stands on changes, though its runs do not: its faded colors are mixed with it", () => {
  const page = canvasPage();
  page.screen.clientWidth = 2000;
  const id = page.state.frame.rows.flat().find((run) => run.id)?.id;
  page.context.id = id;
  page.run("S = { ...S, sampled: [id] }; fitScreen(); drawRows();");
  page.browser.flush();
  const row = page.byClass("row").find((one) => page.state.frame.rows[Number(one.dataset.row)].some((run) => run.id === id));
  const canvas = row.querySelector(".line").children[0];
  const drawn = canvas.calls.length;
  page.run("drawRows()");
  page.browser.flush();
  assert.equal(canvas.calls.length, drawn, "nothing changed: not drawn again");
  // A color set looked at: the frame stands on its ground.
  page.run("S = { ...S, frame: { ...S.frame, surround: { ...(S.frame.surround || S.surround), ground: '#ffffff' } } }; drawFrame();");
  page.browser.flush();
  assert.ok(canvas.calls.length > drawn, "drawn again on the new ground");
  const { bg } = page.state.frame.rows.flat().find((run) => run.id === id && run.bg);
  assert.ok(canvas.calls.some((call) => call.fillStyle === page.run(`FooterCells.mix(${JSON.stringify(bg)}, '#ffffff', 0.5)`)), "mixed with the new ground");
});

test("a round join keeps its curve over the next module's fill, drawn after every fill, also where the module is faded", () => {
  // At 1.25 a cell is 10 pixels and a line 22: a round end, half a circle 11 wide, reaches a pixel into the next cell.
  const runs = [runOf(" a ", { bg: "#aa0000", id: "a" }), runOf("\ue0b4", { fg: "#aa0000", bg: "#0000bb", id: "a" }), runOf(" b ", { bg: "#0000bb", id: "b" })];
  for (const alpha of [undefined, [0.5, 0.5, 1]]) {
    const red = alpha ? "#550000" : "#aa0000";
    const { calls } = drawing(runs, { alpha, ground: "#000000" });
    const next = calls.findIndex((call) => call.op === "fillRect" && call.fillStyle === "#0000bb" && call.args[0] === 10 + 4 * 10);
    const ends = calls.flatMap((call, at) => (call.op === "fill" && call.fillStyle === red ? [at] : []));
    assert.equal(ends.length, 1, `${alpha}: drawn once`);
    assert.ok(ends[0] > next, `${alpha}: over the next cell's fill`);
    assert.ok(!calls.some((call) => call.op === "clip" || call.op === "drawImage"), `${alpha}: not cut, not laid on a layer`);
  }
});

test("a shape that reaches into the next cells is drawn once, over their fill and under their letters, also where faded", () => {
  // A block that starts with a honeycomb: it reaches almost a cell into the block's own first letter, as no room is set.
  const runs = [runOf("\ue0cc", { fg: "#aa0000", id: "a" }), runOf("ab", { fg: "#ffffff", bg: "#aa0000", id: "a" })];
  for (const alpha of [undefined, [0.5, 0.5]]) {
    const red = alpha ? "#550000" : "#aa0000";
    const { calls } = drawing(runs, { alpha, ground: "#000000" });
    const shapes = calls.flatMap((call, at) => (call.op === "fill" && call.fillStyle === red ? [at] : []));
    assert.equal(shapes.length, 1, `${alpha}: drawn once`);
    const fill = calls.findIndex((call) => call.op === "fillRect" && call.fillStyle === red);
    const letter = calls.findIndex((call) => call.op === "fillText" && call.args[0] === "a");
    assert.ok(fill < shapes[0] && shapes[0] < letter, `${alpha}: over the fill, under the letter, as a terminal draws it`);
  }
});

test("a shade on a fill is dots of its color, as a terminal draws it, on one grid across the cells; a fading end's is a whole cell", () => {
  const ink = (calls) => calls.filter((call) => call.op === "fillRect" && call.fillStyle === "#ffffff");
  // At 2 screen pixels a CSS pixel, a cell 16 pixels wide and a line 35 high, from (16, 16): dots 2 pixels square.
  const { calls } = drawing([runOf("░▒", { fg: "#ffffff", bg: "#111111" })], { dpr: 2 });
  assert.deepEqual(calls.filter((call) => call.op === "fillText"), [], "not the browser's font");
  const dots = ink(calls);
  assert.ok(dots.every((call) => call.globalAlpha === 1), "dots of the color itself");
  const lit = new Set(dots.map(({ args: [x, y] }) => `${x / 2} ${y / 2}`));
  const at = (x, y) => lit.has(`${x} ${y}`);
  // ░, from column 8 of the grid: one dot in four. ▒, from column 16: two, the other way round from ░'s.
  assert.deepEqual([at(8, 8), at(9, 8), at(8, 9), at(9, 9)], [true, false, false, false]);
  assert.deepEqual([at(16, 8), at(17, 8), at(16, 9), at(17, 9)], [true, false, false, true]);
  assert.ok(dots.every(({ args: [x, y, width, height] }) => x % 2 === 0 && y % 2 === 0 && width === 2 && x >= 16 && x + width <= 48 && y + height <= 16 + 35), "on the grid and in the cells");
  assert.deepEqual(dots.filter(({ args: [, y] }) => y === 50).map(({ args }) => args[3]), [1, 1, 1, 1], "a dot the line's edge cuts is cut there");
  // At 3, cells 23 pixels wide begin and end inside a dot of 3: each pixel of the two is lit as one grid has it.
  const painted = new Set();
  for (const { args: [x, y, width, height] } of ink(drawing([runOf("▓▓", { fg: "#ffffff", bg: "#111111" })], { dpr: 3 }).calls)) {
    for (let across = x; across < x + width; across += 1) for (let down = y; down < y + height; down += 1) painted.add(`${across} ${down}`);
  }
  const wanted = new Set();
  for (let across = 23; across < 69; across += 1) for (let down = 23; down < 23 + 53; down += 1) if (Math.floor(down / 3) % 2 || Math.floor(across / 3) % 2) wanted.add(`${across} ${down}`);
  assert.deepEqual([...painted].sort(), [...wanted].sort());
  // On the background a shade is a fading end: the whole cell, its share opaque.
  const fade = ink(drawing([runOf("░", { fg: "#ffffff" })], { dpr: 2 }).calls);
  assert.deepEqual(fade.map((call) => [call.args, call.globalAlpha]), [[[16, 16, 16, 35], 0.25]]);
});

test("the page's list of values shows the bar's empty cells, which are only track in the footer", () => {
  const at = (percent) => stateOf(inputs(DEFAULTS, { ...SAMPLE, statuses: [], context: { percent, tokens: 1, window: 200_000 } })).modules.find((one) => one.id === "context.bar").values.find((value) => value.name === "bar").now;
  assert.equal(at(0), "░".repeat(10));
  assert.equal(at(23), "██▎" + "░".repeat(7));
});

test("the page draws each block of the context bar as a shape, filled as far as the block is", () => {
  const page = pageWith({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  const { full, eighths } = words.modules.contextBar;
  assert.deepEqual([...eighths, full].map((char) => page.run(`FooterCells.BLOCKS[${JSON.stringify(char)}]`)), [1, 2, 3, 4, 5, 6, 7, 8]);
  const { calls } = drawing([runOf(`${full}${eighths[2]}`, { fg: "#aaaaaa" })]);
  assert.deepEqual(calls.filter((call) => call.op === "fillRect").map((call) => call.args), [[10, 10, 10, 22], [20, 10, 4, 22]], "a whole cell, then 3/8 of one in whole pixels");
});

test("the page may choose a tone of a color and a new color set; a tone with another name is not taken", () => {
  for (const color of ["blue-deep", "gray-light"]) for (const given of [{ type: "color", id: "cwd", color, block: null }, { type: "text", id: "cwd", color }]) {
    const action = readAction(given);
    assert.deepEqual(action, given);
    const document = {};
    changeFor(action, DEFAULTS).change(document);
    assert.equal(JSON.stringify(document).includes(`"${color}"`), true, JSON.stringify(document));
  }
  for (const palette of ["neon", "ember", "graphite", "phosphor", "dracula", "solarized", "kanagawa"]) assert.deepEqual(readAction({ type: "palette", palette }), { type: "palette", palette });
  for (const color of ["blue-dark", "accent-deep"]) assert.equal(readAction({ type: "color", id: "cwd", color, block: null }), undefined, color);
});

/** A JSON change sent from the page itself, as the page sends it. */
const post = async (url, path, body) => {
  const answer = await call(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: new URL(url).origin }, body: JSON.stringify(body) });
  return { status: answer.status, body: answer.data ? JSON.parse(answer.data) : undefined };
};
/** The state the page `page` is sent first. */
const firstState = async (url, page) => JSON.parse((await call(`${url}events?page=${page}`, { firstEvent: true })).data.split("\n\n")[0].split("data: ")[1]);

test("the page takes back its last change: the file is as it was before it, once, and not when it changed since", async () => {
  const host = pi();
  try {
    await host.run("web");
    const url = host.opened[0];
    const page = "u".repeat(20);
    const act = async (action) => (await post(url, "act", { page, action })).body;
    assert.equal((await firstState(url, page)).canUndo, false);
    assert.deepEqual(await act({ type: "undo" }), { ok: false, why: words.web.refused.nothingToUndo });
    assert.deepEqual(await act({ type: "join", join: "dot" }), { ok: true, changed: true, undo: 1 });
    assert.equal((await firstState(url, page)).canUndo, true);
    assert.equal((await firstState(url, "v".repeat(20))).canUndo, false, "another page has nothing of its own to take back");
    assert.deepEqual(await act({ type: "undo" }), { ok: true, changed: true });
    assert.deepEqual(host.saved(), {}, "as before the change: no file, the defaults");
    assert.equal((await firstState(url, page)).join, DEFAULT_JOIN);
    assert.deepEqual(await act({ type: "undo" }), { ok: false, why: words.web.refused.nothingToUndo }, "once");
    // A change made since in the terminal is not taken back from the page, nor the page's before it.
    assert.deepEqual(await act({ type: "palette", palette: "nord" }), { ok: true, changed: true, undo: 2 });
    await host.run("preset minimal");
    assert.equal(host.saved().use, "minimal");
    assert.equal((await firstState(url, page)).canUndo, false);
    assert.deepEqual(await act({ type: "undo" }), { ok: false, why: words.web.refused.changedSince });
    assert.equal(host.saved().use, "minimal");
    assert.equal(host.saved().presets.balanced.palette, "nord");
    // And a change in the file by hand.
    assert.deepEqual(await act({ type: "padding", padding: 2 }), { ok: true, changed: true, undo: 3 });
    host.write(JSON.stringify({ use: "minimal", presets: { minimal: { padding: 0 } } }));
    assert.deepEqual(await act({ type: "undo" }), { ok: false, why: words.web.refused.changedSince });
    assert.deepEqual(host.saved(), { use: "minimal", presets: { minimal: { padding: 0 } } });
  } finally { host.end(); }
});

test("a page sees a change before it is made: its own footer is drawn with it, not another page's, until it asks no more", async () => {
  const server = await startWebServer({
    state: () => ({}),
    frame: (preview) => ({ preview: preview ?? null }),
    variants: () => ({}),
    act: () => ({ ok: true }),
    preview: (action) => (action?.type === "palette" ? { ok: true } : { ok: false, why: "not this" }),
  }, { lonelyMs: 10_000, frameMs: 20 });
  const open = (id) => {
    const page = { data: "" };
    page.request = request(`${server.url}events?page=${id}`, (res) => { res.setEncoding("utf8"); res.on("data", (chunk) => { page.data += chunk; }); });
    page.request.on("error", () => {});
    page.request.end();
    page.last = () => [...page.data.matchAll(/event: frame\ndata: (.*)/g)].at(-1)?.[1];
    return page;
  };
  const [a, b] = ["a".repeat(20), "b".repeat(20)];
  const pageA = open(a);
  const pageB = open(b);
  try {
    await until(() => pageA.last() && pageB.last(), "a frame for each page");
    const nord = { type: "palette", palette: "nord" };
    const origin = `http://${new URL(server.url).host}`;
    const raw = (body, headers) => call(`${server.url}preview`, { method: "POST", headers, body: JSON.stringify(body) });
    assert.equal((await raw({ page: a, action: nord }, { "Content-Type": "application/json", Origin: "http://evil.example" })).status, 403, "another site");
    assert.equal((await raw({ page: a, action: nord }, { "Content-Type": "text/plain", Origin: origin })).status, 403, "a form");
    for (const wrong of [{ action: nord, seq: 1 }, { page: a, action: nord }, { page: a, action: nord, seq: 0 }, { page: a, action: nord, seq: 1.5 }, {}, null]) assert.equal((await post(server.url, "preview", wrong)).status, 400, JSON.stringify(wrong));
    assert.equal((await post(server.url, "preview", { page: "c".repeat(20), action: nord, seq: 1 })).status, 404, "no such page open");
    assert.deepEqual((await post(server.url, "preview", { page: a, action: nord, seq: 1 })).body, { ok: true });
    // Each page's frame of a change carries the number of its own look.
    await until(() => pageA.last() === JSON.stringify({ seq: 1, preview: nord }), `page a with the change: ${pageA.last()}`);
    assert.equal(pageB.last(), '{"preview":null}', "page b as saved");
    assert.deepEqual((await post(server.url, "preview", { page: b, action: nord, seq: 7 })).body, { ok: true });
    await until(() => pageB.last() === JSON.stringify({ seq: 7, preview: nord }), `page b with its own number: ${pageB.last()}`);
    assert.equal(pageA.last(), JSON.stringify({ seq: 1, preview: nord }), "page a keeps its own");
    // One that cannot be is said, and what the page looked at before ends with it.
    assert.deepEqual((await post(server.url, "preview", { page: a, action: { type: "eval" }, seq: 2 })).body, { ok: false, why: "not this" });
    await until(() => pageA.last() === '{"preview":null}', "as saved after a refused look");
    assert.deepEqual((await post(server.url, "preview", { page: a, action: nord, seq: 3 })).body, { ok: true });
    await until(() => pageA.last() === JSON.stringify({ seq: 3, preview: nord }), "the change again");
    assert.deepEqual((await post(server.url, "preview", { page: a, action: null, seq: 4 })).body, { ok: true });
    await until(() => pageA.last() === '{"preview":null}', "as saved again");
    // An older look that comes late changes nothing.
    assert.deepEqual((await post(server.url, "preview", { page: a, action: nord, seq: 3 })).body, { ok: true });
    await stays(() => pageA.last() === '{"preview":null}', "the late look is dropped", 60);
  } finally { pageA.request.destroy(); pageB.request.destroy(); server.close(); }
});

test("Pi draws a page's footer with a color set the page asks to see, in that set's own surroundings; nothing is saved", async () => {
  const host = pi();
  try {
    await host.run("web");
    const url = host.opened[0];
    const id = "p".repeat(20);
    assert.deepEqual((await post(url, "act", { page: id, action: { type: "fill", fill: "soft" } })).body, { ok: true, changed: true, undo: 1 });
    const saved = readFileSync(host.file, "utf8");
    const page = { data: "" };
    page.request = request(`${url}events?page=${id}`, (res) => { res.setEncoding("utf8"); res.on("data", (chunk) => { page.data += chunk; }); });
    page.request.on("error", () => {});
    page.request.end();
    const frame = () => { const last = [...page.data.matchAll(/event: frame\ndata: (.*)/g)].at(-1)?.[1]; return last && JSON.parse(last); };
    const fills = (one) => one.rows.flat().filter((run) => run.bg).map((run) => run.bg).join();
    try {
      await until(() => frame(), "a frame");
      const before = frame();
      assert.ok(before.surround?.ground, "the frame says what it stands on");
      assert.deepEqual((await post(url, "preview", { page: id, action: { type: "palette", palette: "gruvbox" }, seq: 1 })).body, { ok: true });
      await until(() => fills(frame()) !== fills(before), "drawn in gruvbox");
      assert.notEqual(frame().surround.ground, before.surround.ground, "on gruvbox's background");
      assert.equal(readFileSync(host.file, "utf8"), saved, "nothing saved");
      // Changed meanwhile, the footer looked at is drawn from the settings as they are now.
      assert.deepEqual((await post(url, "act", { page: id, action: { type: "fill", fill: null } })).body, { ok: true, changed: true, undo: 2 });
      await until(() => fills(frame()) === "" && frame().surround.ground !== before.surround.ground, "plain, still on gruvbox's background");
      const refused = await post(url, "preview", { page: id, action: { type: "takeOut", id: "*" }, seq: 2 });
      assert.deepEqual(refused.body, { ok: false, why: words.web.refused.othersStay });
    } finally { page.request.destroy(); }
  } finally { host.end(); }
});

test("Ends: a look at one draws the footer with it and saves nothing; a click saves it, Undo takes it back", async () => {
  const host = pi();
  try {
    await host.run("web");
    const url = host.opened[0];
    const id = "e".repeat(20);
    // Blocks first: ends are only on blocks.
    assert.deepEqual((await post(url, "act", { page: id, action: { type: "join", join: "flat" } })).body, { ok: true, changed: true, undo: 1 });
    const saved = readFileSync(host.file, "utf8");
    const page = { data: "" };
    page.request = request(`${url}events?page=${id}`, (res) => { res.setEncoding("utf8"); res.on("data", (chunk) => { page.data += chunk; }); });
    page.request.on("error", () => {});
    page.request.end();
    const frame = () => { const last = [...page.data.matchAll(/event: frame\ndata: (.*)/g)].at(-1)?.[1]; return last && JSON.parse(last); };
    const fades = (one) => one.rows.flat().some((run) => run.text.includes("▓▒░"));
    try {
      await until(() => frame(), "a frame");
      assert.equal(fades(frame()), false);
      assert.deepEqual((await post(url, "preview", { page: id, action: { type: "ends", side: "inner", end: "fade" }, seq: 1 })).body, { ok: true });
      await until(() => fades(frame()), "drawn with fading ends");
      assert.equal(readFileSync(host.file, "utf8"), saved, "nothing saved");
      assert.deepEqual((await post(url, "act", { page: id, action: { type: "ends", side: "inner", end: "fade" } })).body, { ok: true, changed: true, undo: 2 });
      assert.equal(JSON.parse(readFileSync(host.file, "utf8")).presets.balanced.ends.inner, "fade");
      assert.deepEqual((await post(url, "act", { page: id, action: { type: "undo" } })).body.ok, true);
      assert.equal(readFileSync(host.file, "utf8"), saved, "undone");
    } finally { page.request.destroy(); }
  } finally { host.end(); }
});

test("the page shows Ends only while the footer has blocks: a tile each, saved with a click", async () => {
  const pageOf = (settings) => pageDom({ ...stateOf(inputs(settings)), frame: frameNow(inputs(settings)) });
  const tilesOf = (page, side) => page.element(`ends-${side}`).children;
  // No blocks anywhere: nothing to choose.
  const bare = pageOf(DEFAULTS);
  assert.equal(bare.element("ends-outer-field").hidden, true);
  assert.equal(tilesOf(bare, "inner").length, 0);
  // A module's own block is enough, and a join of blocks.
  assert.equal(pageOf({ ...DEFAULTS, styles: { cwd: { block: "soft" } } }).element("ends-inner-field").hidden, false);
  const page = pageOf({ ...DEFAULTS, ...LOOKS.pill, ends: { outer: "fade", inner: "flat" } });
  for (const side of END_SIDES) {
    assert.equal(page.element(`ends-${side}-field`).hidden, false);
    assert.equal(page.element(`ends-${side}-label`).textContent, words.web.endsOf[side]);
  }
  // The one in use is checked.
  for (const [side, used] of [["outer", "fade"], ["inner", "flat"]]) {
    assert.deepEqual(tilesOf(page, side).map((tile) => tile.children[1].textContent), ENDS.map((end) => words.web.endNames[end]));
    assert.deepEqual(tilesOf(page, side).map((tile) => tile.attributes["aria-checked"]), ENDS.map((end) => String(end === used)), side);
  }
  await page.find("ends-inner", words.web.endNames.arrow, "tile").onclick();
  assert.deepEqual(page.sent().at(-1), { type: "ends", side: "inner", end: "arrow" });
});

test("the page is sent each color set, join and end drawn in one sample row as the footer draws it", () => {
  const settings = { ...DEFAULTS, fill: "soft" };
  const state = stateOf(inputs(settings));
  assert.deepEqual(Object.keys(state.samples.palettes), [...PALETTE_NAMES]);
  assert.deepEqual(Object.keys(state.samples.joins), [...JOINS]);
  const marked = (runs) => [...new Set(runs.filter((run) => run.id).map((run) => run.id))];
  const bg = (runs) => runs.filter((run) => run.bg).map((run) => run.bg).join();
  for (const runs of Object.values(state.samples.palettes)) assert.deepEqual(marked(runs), [...SAMPLE_IDS]);
  for (const runs of Object.values(state.samples.joins)) assert.equal(marked(runs).length, 2, "a join's sample: two modules");
  // The one in use is the footer's own row of those modules.
  // Other extensions' texts go where the footer puts them with no place for them: not part of the sample.
  const own = frameNow({ ...inputs({ ...settings, rows: [{ left: [...SAMPLE_IDS], right: [] }] }), width: 200 }).rows[0].filter((run) => SAMPLE_IDS.includes(run.id));
  assert.deepEqual(state.samples.palettes.studio.filter((run) => run.id), own);
  assert.notEqual(bg(state.samples.palettes.nord), bg(state.samples.palettes.studio));
  assert.ok(state.samples.joins.arrow.some((run) => run.text.includes("\ue0b0")), "arrows");
  const noFill = stateOf(inputs(DEFAULTS)).samples;
  assert.equal(bg(noFill.joins.space), "", "no fill set: none where modules are separate");
  assert.notEqual(bg(noFill.joins.flat), "", "and blocks where they are connected");
  assert.deepEqual(Object.keys(state.samples.fills), ["default", ...FILLS]);
  assert.equal(bg(state.samples.fills.text), "");
  assert.notEqual(bg(state.samples.fills.soft), bg(state.samples.fills.solid));
  // Each end, drawn with the join in use: two blocks apart, each with its own ends.
  assert.deepEqual(Object.keys(state.samples.ends), [...END_SIDES]);
  for (const side of END_SIDES) assert.deepEqual(Object.keys(state.samples.ends[side]), [...ENDS]);
  for (const runs of END_SIDES.flatMap((side) => Object.values(state.samples.ends[side]))) assert.equal(marked(runs).length, 2, "an end's sample: two modules");
  // What is not text, without the padding: the ends.
  const edgeText = (runs) => runs.filter((run) => run.edge).map((run) => run.text).join("").replaceAll(" ", "");
  assert.equal(edgeText(state.samples.ends.outer.flat), "\ue0b4\ue0b4", "flat at the outer end only: the inner one as it is");
  assert.equal(edgeText(state.samples.ends.inner.fade), "\ue0b6▓▒░\ue0b6▓▒░", "fade at the inner end of each block only");
  // Drawn once while nothing they show changed.
  const { samples } = stateOf(inputs(settings));
  assert.equal(stateOf(inputs(settings)).samples, samples);
  // Only a module's own block in the footer: the samples take it, so the ends differ.
  const ownBlock = stateOf(inputs({ ...DEFAULTS, styles: { cwd: { block: "soft" } } })).samples.ends;
  for (const side of END_SIDES) assert.equal(new Set(Object.values(ownBlock[side]).map((runs) => runs.map((run) => run.text).join(""))).size, ENDS.length, "each end drawn apart");
});

test("the page is sent the group of every module it can place, and the moods and kind of every color set", () => {
  const state = stateOf({ ...inputs({ ...DEFAULTS, custom: { mine: { text: "hello" } } }), segments: [{ id: "ext.item", text: "x", tone: "muted", priority: 5 }] });
  const group = Object.fromEntries(state.modules.map((one) => [one.id, one.group]));
  for (const [id, one] of Object.entries(group)) assert.ok(state.choices.groups.includes(one), `${id}: ${one}`);
  for (const one of state.choices.groups) assert.equal(typeof state.words.groups[one], "string", one);
  assert.deepEqual([group.cwd, group["git.state"], group.messages, group.thinking, group.compactions], ["system", "git", "session", "model", "context"]);
  assert.deepEqual([group["status.caveman"], group["ext.item"], group["*"], group["custom.mine"]], ["extensions", "extensions", "extensions", "custom"]);
  assert.deepEqual(Object.keys(state.palettes), [...PALETTE_NAMES]);
  for (const [name, one] of Object.entries(state.palettes)) {
    assert.ok(one.moods.length && one.moods.every((mood) => state.choices.moods.includes(mood)), name);
    assert.equal(typeof state.words.sources[one.source], "string", name);
  }
  for (const one of state.choices.moods) assert.equal(typeof state.words.moods[one], "string", one);
  assert.deepEqual(state.palettes.pi.moods, state.choices.moods, "Pi's theme in every mood");
  assert.deepEqual([state.palettes.studio.source, state.palettes.nord.source, state.palettes.pi.source], ["own", "scheme", "theme"]);
  // Each on its own background, as the footer is drawn for it.
  assert.equal(state.palettes.gruvbox.ground, frameNow({ ...inputs({ ...DEFAULTS, palette: "gruvbox" }) }).surround.ground);
  assert.notEqual(state.palettes.gruvbox.ground, state.palettes.nord.ground);
});

test("the page sets the footer's fill and one module's block, each drawn as a choice, and clears them", () => {
  const apply = (action, settings = DEFAULTS) => {
    const read = readAction(action);
    assert.ok(read, JSON.stringify(action));
    const document = {};
    changeFor(read, settings).change(document);
    return document.presets?.balanced;
  };
  assert.equal(apply({ type: "fill", fill: "soft" }).fill, "soft");
  assert.equal(apply({ type: "fill", fill: null }, { ...DEFAULTS, fill: "soft" }), undefined, "the fill taken out, and the entry left empty with it");
  assert.deepEqual(apply({ type: "block", id: "cwd", block: "solid" }).styles, { cwd: { block: "solid" } });
  assert.deepEqual(apply({ type: "block", id: "cwd", block: null }, { ...DEFAULTS, styles: { cwd: { block: "solid" } } }), undefined, "the last look taken back leaves nothing");
  for (const wrong of [{ type: "fill", fill: "neon" }, { type: "fill" }, { type: "block", id: "cwd", block: "outline" }, { type: "block", block: "soft" }]) assert.equal(readAction(wrong), undefined, JSON.stringify(wrong));
  // A color comes with the fill it was picked under, which goes into use with it.
  const styled = (style) => ({ ...DEFAULTS, styles: { cwd: style } });
  assert.deepEqual(apply({ type: "color", id: "cwd", color: "red", block: "solid" }, styled({ block: "soft", bold: true })).styles, { cwd: { block: "solid", bold: true, color: "red" } });
  assert.deepEqual(apply({ type: "color", id: "cwd", color: "red", block: null }, styled({ block: "soft" })).styles, { cwd: { color: "red" } }, "under the footer's fill: none of its own");
  assert.deepEqual(apply({ type: "color", id: "cwd", color: null, block: "soft" }, styled({ block: "soft", color: "red" })).styles, { cwd: { block: "soft" } });
  for (const wrong of [{ block: "text" }, { block: "outline" }, {}]) assert.equal(readAction({ type: "color", id: "cwd", color: "red", ...wrong }), undefined, `no color without a block: ${JSON.stringify(wrong)}`);
  const variants = variantsNow(inputs({ ...DEFAULTS, ...LOOKS.pill }), "cwd");
  assert.deepEqual(Object.keys(variants.blocks), ["default", ...FILLS]);
  const bg = (runs) => runs.filter((run) => run.id === "cwd" && run.bg).map((run) => run.bg).join();
  assert.equal(bg(variants.blocks.text), "");
  assert.notEqual(bg(variants.blocks.soft), bg(variants.blocks.solid));
  // Each choice is drawn as it is, whatever block the module has now.
  const own = variantsNow(inputs({ ...DEFAULTS, ...LOOKS.pill, styles: { cwd: { block: "solid" } } }), "cwd");
  assert.equal(bg(own.blocks.text), "");
  assert.equal(bg(own.blocks.soft), bg(variants.blocks.soft));
  assert.equal(bg(own.blocks.default), bg(variants.blocks.default), "default: the footer's, not the module's own");
  const state = stateOf(inputs({ ...DEFAULTS, fill: "soft" }));
  assert.equal(state.fill, "soft");
  assert.deepEqual(state.choices.fills, [...FILLS]);
  assert.deepEqual(state.choices.tones, [...COLOR_TONES]);
});

/**
 * The page's script with just enough of a document to build its parts: each element keeps what is put in it and the
 * listeners it is given; `fetch` is recorded and answered by `answer`.
 */
function pageDom(state, answer = () => ({ ok: true, status: 200, json: async () => ({ ok: true }) })) {
  const make = (tag) => ({
    tag, children: [], listeners: {}, dataset: {}, attributes: {}, className: "", textContent: "", hidden: false,
    style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, contains: () => false,
    append(...more) { this.children.push(...more); }, prepend(...more) { this.children.unshift(...more); }, replaceChildren(...more) { this.children = [...more]; }, remove() {},
    get childNodes() { return this.children; }, get firstChild() { return this.children[0]; },
    replaceChild(next, old) { const at = this.children.indexOf(old); if (at >= 0) this.children[at] = next; },
    // A node inside by its class or one attribute, as a row's line or the chosen theme is found.
    querySelector(selector) {
      const attribute = selector.match(/^\[([\w-]+)="(.*)"\]$/);
      const fits = (node) => (attribute ? node.attributes && node.attributes[attribute[1]] === attribute[2] : selector.startsWith(".") && (node.className || "").split(" ").includes(selector.slice(1)));
      const inside = (node) => { for (const child of node.children ?? []) { if (fits(child)) return child; const found = inside(child); if (found) return found; } return undefined; };
      return inside(this);
    },
    // Each node inside it with a class, as a row's modules are found.
    querySelectorAll(selector) {
      const inside = (node) => (node.children ?? []).flatMap((child) => [...(selector === `.${(child.className || "").split(" ")[0]}` ? [child] : []), ...inside(child)]);
      return inside(this);
    },
    addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); },
    setAttribute(key, value) { this.attributes[key] = value; }, toggleAttribute() {}, setPointerCapture() {}, focus() {}, scrollIntoView() {}, getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
    offsetWidth: 0, offsetHeight: 0, offsetTop: 0, parentElement: { getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) },
  });
  const elements = new Map();
  const fetched = [];
  // The page's own listeners on the document, the window and its connection, to send it what a browser would: to each
  // listener of the event, in the order they were added.
  const handlers = new Map();
  const listeners = new Map();
  const on = (where) => (name, handler) => {
    const key = `${where} ${name}`;
    if (!listeners.has(key)) {
      listeners.set(key, []);
      handlers.set(key, (event) => { let result; for (const one of [...listeners.get(key)]) result = one(event); return result; });
    }
    listeners.get(key).push(handler);
  };
  const off = (where) => (name, handler) => { const list = listeners.get(`${where} ${name}`); if (list?.includes(handler)) list.splice(list.indexOf(handler), 1); };
  const { context, browser } = loadPage({
    document: { addEventListener: on("document"), querySelectorAll: () => [], elementFromPoint: () => null, body: { style: {}, append() {} }, createElement: make, createTextNode: (text) => ({ text }), activeElement: undefined, documentElement: { ...make("html"), addEventListener: on("html") },
      getElementById: (id) => { if (!elements.has(id)) elements.set(id, make(id)); return elements.get(id); } },
    window: { addEventListener: on("window"), removeEventListener: off("window"), innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener(name, handler) { on("events")(name, handler); } close() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state,
    ResizeObserver: class { observe() {} },
    fetch: async (url, options) => { const body = options?.body && JSON.parse(options.body); fetched.push({ url, body }); return answer(url, body); }, setTimeout: () => 0, clearTimeout: () => {},
  });
  vm.runInContext("S = state; W = S.words; render();", context);
  const all = (node) => [node, ...(node.children ?? []).flatMap(all)];
  // Where the pointer is on the screen: each move a place of its own.
  let x = 0;
  return {
    run: (code) => vm.runInContext(code, context),
    /** A name the page's script can read, as a browser's own (`getComputedStyle`) or a node to hand it. */
    set: (name, value) => { context[name] = value; },
    element: (id) => elements.get(id),
    /** The node under `id` whose own text is `text`, and the one built around it (a button around its label). */
    find: (id, text, kind) => { for (const node of all(elements.get(id))) for (const child of node.children ?? []) if (child.textContent === text && (!kind || node.className.split(" ").includes(kind))) return node; return undefined; },
    fetched,
    /** The browser draws: the page's waiting frame callbacks run. */
    flush: () => browser.flush(),
    sent: () => fetched.filter((one) => one.url === "act").map((one) => one.body.action),
    looked: () => fetched.filter((one) => one.url === "preview").map((one) => one.body.action),
    all,
    /**
     * The pointer moved onto `node`, or the focus: everything a browser tells the page of either, to the document's
     * listeners and to the node's own.
     */
    over: (node) => {
      const event = (type) => ({ type, target: { closest: () => node, matches: () => false }, screenX: ++x, screenY: 0, clientX: x, clientY: 0 });
      for (const type of ["pointerover", "pointerenter", "pointermove", "mouseover", "mouseenter", "mousemove", "focus", "focusin"]) {
        handlers.get(`document ${type}`)?.(event(type));
        for (const listener of node.listeners[type] ?? []) listener(event(type));
        node[`on${type}`]?.(event(type));
      }
    },
    /** What the page's connection to Pi sends it: an event and its data. */
    dispatch: (name, data) => handlers.get(`events ${name}`)?.({ data: typeof data === "string" ? data : JSON.stringify(data) }),
    handlers,
  };
}

test("the footer, its title and its buttons stay under the bar while the page scrolls, placed by what is measured, only in a window it leaves room in", () => {
  const page = pageDom({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  const box = (top, height) => () => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0 });
  page.element("bar").getBoundingClientRect = box(0, 67);
  // Its title (40), the footer (164) and its buttons (36), a gap between each (14), with the stage's own room above and
  // under them (14 each).
  page.element("stage").getBoundingClientRect = box(89, 296);
  page.set("getComputedStyle", () => ({ paddingBottom: "14px" }));
  page.run("held = new Set(); values = {}; document.documentElement.classList = { toggle: (name, on) => (on ? held.add(name) : held.delete(name)), contains: (name) => held.has(name) }; document.documentElement.style = { setProperty: (key, value) => { values[key] = value; } };");
  page.run("placeHeld()");
  // From the top of the window to the foot of the buttons: the side panel goes below that.
  assert.deepEqual(JSON.parse(page.run("JSON.stringify(values)")), { "--bar": "67px", "--held": "349px" });
  assert.equal(page.run("held.has('held')"), true);
  // A window it would mostly fill: the footer scrolls away as before.
  page.run("window.innerHeight = 560; placeHeld()");
  assert.equal(page.run("held.has('held')"), false);
  // A bar that wraps on a narrow window is measured, not assumed.
  page.element("bar").getBoundingClientRect = box(0, 121);
  page.run("window.innerHeight = 900; placeHeld()");
  assert.equal(page.run("values['--held']"), "403px");
});

test("a drag from Not shown brings back the footer a short window let scroll away; a drag from the footer, or a held footer, leaves the page still", () => {
  const page = pageDom({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  const screen = page.element("screen");
  let brought = 0;
  screen.scrollIntoView = () => { brought += 1; };
  const inFooter = page.run("document.createElement('span')");
  screen.contains = (node) => node === inFooter;
  page.run("held = new Set(); document.documentElement.classList = { toggle() {}, contains: (name) => held.has(name) };");
  const drag = (node) => { page.run("(node) => beginDrag(node, 'speed')")(node); page.run("endDrag(false)"); };
  drag(page.run("document.createElement('span')"));
  assert.equal(brought, 1, "from Not shown, the footer scrolled away");
  drag(inFooter);
  assert.equal(brought, 1, "from the footer: in view already");
  page.run("held.add('held')");
  drag(page.run("document.createElement('span')"));
  assert.equal(brought, 1, "held: in view already");
});

test("the page restores and undoes at once, without asking first; a notice after a change offers Undo", async () => {
  let number = 0;
  const page = pageDom({ ...stateOf(inputs()), frame: frameNow(inputs()) }, () => ({ ok: true, status: 200, json: async () => ({ ok: true, changed: true, undo: (number += 1) }) }));
  await page.element("restore").onclick();
  assert.deepEqual(page.sent(), [{ type: "restore" }], "no question first");
  assert.equal(page.element("toast-text").textContent, words.web.restored);
  assert.equal(page.element("toast-undo").hidden, false);
  await page.element("toast-undo").onclick();
  assert.deepEqual(page.sent().at(-1), { type: "undo", of: 1 }, "the notice's Undo names the change it is about");
  // The bar's Undo: nothing to undo is said, not sent.
  page.element("undo").onclick();
  assert.equal(page.sent().length, 2);
  assert.equal(page.element("toast-text").textContent, words.web.refused.nothingToUndo);
  page.run("S = { ...S, canUndo: true }; render();");
  await page.element("undo").onclick();
  assert.deepEqual(page.sent().at(-1), { type: "undo" });
  // A row removed says so, with Undo.
  page.element("toast-undo").hidden = true;
  const remove = [...page.element("above").children, ...page.element("below").children].map((row) => row.children[1]).find(Boolean);
  await remove.onclick();
  assert.deepEqual(page.sent().at(-1), { type: "removeRow", row: 0, aimed: page.run("S.rowKeys[0]") }, "with the row it was aimed at");
  assert.equal(page.element("toast-text").textContent, words.web.rowRemoved);
  assert.equal(page.element("toast-undo").hidden, false);
});

test("the page offers the joins as tiles drawn in each, in two groups, separate and connected", () => {
  const wave = { ...DEFAULTS, join: "wave" };
  const page = pageDom({ ...stateOf(inputs(wave)), frame: frameNow(inputs(wave)) });
  const tilesOf = (from, group) => from.element(`joins-${group}`).children;
  const nameOf = (tile) => tile.children[1].textContent;
  for (const [group, joins] of [["separate", SEPARATE_JOINS], ["connected", CONNECTED_JOINS]]) {
    assert.equal(page.element(`${group}-label`).textContent, words.web.joinGroups[group]);
    assert.deepEqual(tilesOf(page, group).map(nameOf), joins.map((join) => words.web.joinNames[join]));
  }
  const tiles = [...tilesOf(page, "separate"), ...tilesOf(page, "connected")];
  assert.ok(tiles.every((tile) => tile.children[0].children.length), "each drawn by Pi");
  assert.deepEqual(tiles.filter((one) => one.attributes["aria-checked"] === "true").map(nameOf), [words.web.joinNames.wave]);
  const plain = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  assert.deepEqual([...tilesOf(plain, "separate"), ...tilesOf(plain, "connected")].filter((one) => one.attributes["aria-checked"] === "true").map(nameOf), [words.web.joinNames.space], "no join set: the default");
});

const partsOf = (page, name) => page.all(page.element("fills")).filter((one) => (one.className || "").split(" ").includes(name));
/** A slider of the page, 200 pixels long, and what a person does with it. */
function sliderOf(page, at) {
  const track = partsOf(page, "slider-track")[at];
  track.children[0].getBoundingClientRect = () => ({ left: 0, width: 200 });
  const tell = (type, more) => track.listeners[type][0]({ button: 0, pointerId: 1, preventDefault() {}, ...more });
  return { track, down: (x) => tell("pointerdown", { clientX: x }), move: (x) => tell("pointermove", { clientX: x }), up: () => tell("pointerup"), cancel: () => tell("pointercancel"), key: (key) => tell("keydown", { key }), blur: () => tell("blur"), value: () => Number(track.attributes["aria-valuenow"]) };
}
/** The page with the drawer of the soft fill, the blocks in one gray, and its parts. `answer`: what Pi says to each request. */
function drawerPage(over = {}, answer) {
  const gray = (one) => ({ ...DEFAULTS, fill: "soft", ...one, fillColor: { color: "gray", ...one.fillColor } });
  const settings = gray(over);
  const stated = (one) => ({ ...stateOf(inputs(one)), frame: frameNow(inputs(one)) });
  const page = pageDom(stated(settings), answer);
  const all = (name) => partsOf(page, name);
  const slider = (at) => sliderOf(page, at);
  const give = (one) => { page.set("given", gray(one)); page.set("state2", stated(gray(one))); page.run("S = state2; W = S.words; render();"); };
  return { page, all, slider, give, toggle: all("drawer-toggle")[0], drawer: all("drawer")[0], picks: () => all("swatch-pick").slice(0, FILL_COLORS.length) };
}
const BLUE = { fillColor: { color: "blue" } };
const set = (one, fill = "soft") => ({ type: "fillColor", fill, set: one });

test("a button on the tile of a fill that is a block opens a drawer after it and closes it; folded, nothing in it is in reach; it stays open and the same while the page is drawn anew", () => {
  const { page, all, toggle, drawer, give } = drawerPage();
  const isOpen = () => [toggle.attributes["aria-expanded"], drawer.inert, drawer.className.includes(" open"), toggle.attributes["aria-label"]];
  assert.deepEqual(isOpen(), ["false", true, false, words.web.fillColor.open]);
  const grid = page.element("fills").children;
  const at = grid.indexOf(all("tile-cell")[0]);
  assert.ok(at >= 0 && grid.indexOf(drawer) === at + 1, "after its tile, in the same grid");
  toggle.onclick();
  assert.deepEqual(isOpen(), ["true", false, true, words.web.fillColor.close]);
  assert.deepEqual(page.sent(), [], "nothing to save in opening it");
  give({ fillColor: { color: "red" } });
  assert.equal(all("drawer")[0], drawer);
  assert.deepEqual(isOpen(), ["true", false, true, words.web.fillColor.close]);
  assert.equal(all("tile-cell")[0].children.length, 2, "one tile and one button in the cell");
  toggle.onclick();
  assert.equal(isOpen()[0], "false");
});

test("a drawer that would open out of sight brings its tile up first; one that fits leaves the page where it is, and so does closing it", () => {
  const { page, all, toggle } = drawerPage();
  const [cell, card] = [all("tile-cell")[0], all("drawer-card")[0]];
  const asked = [];
  cell.scrollIntoView = (how) => asked.push(how.block);
  page.set("innerHeight", 900);
  cell.parentElement = { computed: { overflowY: "auto" }, getBoundingClientRect: () => ({ bottom: 800 }) };
  for (const [bottom, times] of [[790, 0], [850, 1], [950, 2]]) {
    card.getBoundingClientRect = () => ({ bottom });
    toggle.onclick();
    assert.equal(asked.length, times, `the drawer's foot at ${bottom}`);
    toggle.onclick();
    assert.equal(asked.length, times, "closed");
  }
  assert.deepEqual(asked, ["start", "start"]);
});

test("the soft and the solid fill have a drawer each, for one color; one is open at a time, and a pick in one puts its fill in use", async () => {
  const { page, all, give } = drawerPage(BLUE);
  const [soft, solid] = all("drawer-toggle");
  assert.equal(all("drawer-toggle").length, 2);
  const open = () => [soft, solid].map((one) => one.attributes["aria-expanded"] === "true");
  const press = (one) => { one.onclick(); for (const listener of one.listeners.click ?? []) listener(); };
  press(soft);
  assert.deepEqual(open(), [true, false]);
  press(solid);
  assert.deepEqual(open(), [false, true]);
  press(solid);
  assert.deepEqual(open(), [false, false]);
  const [inSoft, inSolid] = [0, FILL_COLORS.length].map((from) => all("swatch-pick").slice(from, from + FILL_COLORS.length).find((one) => one.attributes["aria-label"] === words.menu.colorChoice.red));
  assert.notEqual(inSoft.style.background, inSolid.style.background, "each as it is in its fill");
  await inSolid.onclick();
  assert.deepEqual(page.sent().at(-1), set({ color: "red" }, "solid"));
  give({ fill: "text" });
  assert.equal(soft.hidden, false, "no block now: the color can be chosen with the fill");
});

test("the drawer's colors are saved with a click, with its fill when another is in use", async () => {
  const { page, picks, give } = drawerPage(BLUE);
  const pick = (name) => picks().find((one) => one.attributes["aria-label"] === words.menu.colorChoice[name]);
  assert.deepEqual(picks().map((one) => one.attributes["aria-label"]), [words.web.fillColor.own, ...Object.values(words.menu.colorChoice)]);
  assert.equal(new Set(picks().map((one) => one.style.background)).size, 10, "each in its own color");
  assert.equal(pick("blue").attributes["aria-checked"], "true");
  await pick("red").onclick();
  assert.deepEqual(page.sent().at(-1), set({ color: "red" }));
  give({ ...BLUE, fill: "solid" });
  assert.equal(pick("blue").attributes["aria-checked"], "true");
  await pick("blue").onclick();
  assert.deepEqual(page.sent().at(-1), set({ color: "blue" }), "its fill is not in use: the color can be chosen");
});

test("a slider dragged shows each value, one look each time the browser draws, and saves once when let go; nothing the pointer passes, nor Escape, ends the look", async () => {
  const { page, slider, picks } = drawerPage(BLUE);
  const { down, move, up, value } = slider(1);
  down(100);
  for (const x of [120, 140, 160]) move(x);
  assert.deepEqual(page.looked(), [], "not before the browser draws");
  page.flush();
  assert.deepEqual(page.looked(), [set({ lightness: 60 })], "the newest only");
  page.over(picks()[0]);
  page.handlers.get("window blur")?.();
  page.run("closeThemes()");
  page.handlers.get("document keydown")({ key: "Escape" });
  assert.equal(page.looked().length, 1);
  move(190);
  page.flush();
  assert.deepEqual(page.looked(), [set({ lightness: 60 }), set({ lightness: 90 })]);
  assert.deepEqual(page.sent(), []);
  await up();
  await tick();
  assert.deepEqual(page.sent(), [set({ lightness: 90 })]);
  assert.equal(page.looked().at(-1), null, "the look ends with the save");
  assert.equal(value(), 90, "it stays until Pi's state says so");
});

test("while a slider moves, the frames of its looks are shown as they come, and no saved one between them", () => {
  const { page, slider } = drawerPage(BLUE);
  const { down, move } = slider(1);
  const frame = (seq, name) => page.dispatch("frame", { ...frameNow(inputs()), ...(seq ? { seq } : {}), name });
  const shown = () => page.run("S.frame.name");
  down(150); page.flush(); move(160); page.flush(); move(170); page.flush();
  const seq = page.run("looking.seq");
  frame(seq - 1, "one before");
  assert.equal(shown(), "one before", "of this slider still, though not the newest");
  frame(undefined, "saved");
  move(180); page.flush();
  frame(undefined, "saved");
  assert.equal(shown(), "one before");
  frame(seq - 3, "older");
  assert.equal(shown(), "one before", "of a look before the slider");
});

test("a slider goes back when its change is not saved, when the drag is taken away, or when it is brought back to where it was", async () => {
  let ok = false;
  const { page, slider } = drawerPage({ fillColor: { color: "blue", lightness: 20 } }, (url) => ({ ok: true, status: 200, json: async () => (url === "act" ? { ok, why: "no" } : { ok: true }) }));
  const { down, move, up, cancel, value } = slider(1);
  assert.equal(value(), 20);
  down(180); page.flush();
  await up();
  assert.equal(value(), 20, "not saved");
  down(180); page.flush();
  cancel();
  assert.deepEqual([value(), page.looked().at(-1)], [20, null], "taken away");
  down(180); move(120); page.flush();
  await up();
  assert.equal(value(), 20);
  assert.equal(page.sent().length, 1, "back where it was: nothing to save");
  ok = true;
  down(102);
  assert.equal(value(), 0, "near 0 it lands on 0");
  await up();
  assert.deepEqual(page.sent().at(-1), set({ lightness: 0 }));
});

test("a slider moved again before the answer to its last value keeps its look, and is measured from that value", async () => {
  const answers = [];
  const { page, slider, give } = drawerPage(BLUE, (url) => (url === "act" ? new Promise((done) => { answers.push(() => done({ ok: true, status: 200, json: async () => ({ ok: true, changed: true }) })); }) : { ok: true, status: 200, json: async () => ({ ok: true }) }));
  const { down, move, up, value } = slider(1);
  down(150); page.flush();
  const first = up();
  await tick();
  down(170); page.flush();
  answers.shift()();
  await first;
  await tick();
  give({ fillColor: { color: "blue", lightness: 50 } });
  assert.deepEqual([value(), page.looked().at(-1)], [70, set({ lightness: 70 })], "the second drag goes on");
  move(100);
  const second = up();
  await tick();
  await tick();
  assert.deepEqual(page.sent().at(-1), set({ lightness: 0 }), "back at the first value, which is no longer the saved one");
  answers.shift()();
  await second;
  assert.equal(value(), 0);
});

test("a state that comes before the answer to a slider's save: one from before the save is passed over, a later change made elsewhere is shown", async () => {
  for (const [came, shown] of [[0, 50], [-30, -30]]) {
    let answer;
    const { slider, give } = drawerPage(BLUE, (url) => (url === "act" ? new Promise((done) => { answer = () => done({ ok: true, status: 200, json: async () => ({ ok: true, changed: true }) }); }) : { ok: true, status: 200, json: async () => ({ ok: true }) }));
    const { down, up, value } = slider(1);
    down(150);
    const saving = up();
    await tick();
    give({ fillColor: { color: "blue", lightness: came } });
    assert.equal(value(), 50, "not before the answer");
    answer();
    await saving;
    assert.equal(value(), shown);
  }
});

test("the keys move a slider, and the value is saved once, when the focus leaves at the latest", async () => {
  const { page, slider } = drawerPage(BLUE);
  const { key, blur, value, track } = slider(1);
  for (const one of ["ArrowRight", "ArrowUp", "PageUp"]) key(one);
  assert.equal(value(), 12);
  assert.equal(track.attributes["aria-valuetext"], "+12");
  key("Home");
  assert.equal(track.attributes["aria-valuetext"], "−100");
  key("End"); key("ArrowRight"); key("a");
  assert.equal(value(), 100, "no further than its end");
  assert.deepEqual(page.sent(), []);
  await blur();
  assert.deepEqual(page.sent(), [set({ lightness: 100 })]);
});

test("gray has no saturation slider, and blocks each in its own color have no slider at all; the button that takes a color back to 0 is off while both are at 0", async () => {
  const { page, all, give } = drawerPage();
  const folded = () => all("slider").slice(0, 2).map((one) => one.className.includes(" open"));
  assert.deepEqual(folded(), [false, true]);
  const restore = all("drawer-card")[0].children.find((one) => one.textContent === words.web.fillColor.restore);
  give({ fillColor: { color: "own" } });
  assert.deepEqual([folded(), restore.hidden], [[false, false], true]);
  give(BLUE);
  assert.equal(restore.hidden, false);
  assert.deepEqual(folded(), [true, true]);
  assert.deepEqual([restore.attributes["aria-disabled"], restore.onclick], ["true", null]);
  give({ fillColor: { color: "blue", lightness: 20 } });
  assert.equal(restore.attributes["aria-disabled"], "false");
  await restore.onclick();
  assert.deepEqual(page.sent().at(-1), set({ saturation: 0, lightness: 0 }));
});

test("the colors of the drawer are the ones the footer draws: at rest for a pick, moved for the one in use; a module's own color or effect does not change them", () => {
  const from = (over) => stateOf(inputs({ ...DEFAULTS, fill: "soft", ...over })).samples.fillColors.soft;
  const fillOf = (over) => frameNow(inputs({ ...DEFAULTS, fill: "soft", rows: [{ left: ["git.branch"], right: [] }], ...over })).rows[0].find((run) => run.id && run.bg).bg;
  for (const color of ["red", "gray"]) assert.equal(from(BLUE).colors[color].fill, fillOf({ fillColor: { color } }));
  const moved = { fillColor: { color: "blue", saturation: 30, lightness: -40 } };
  assert.equal(from(moved).colors.blue.fill, fillOf(moved));
  assert.notEqual(from(moved).colors.blue.fill, from(BLUE).colors.blue.fill);
  assert.deepEqual(from({ ...BLUE, styles: { "git.branch": { color: "red", effect: "breath" }, cost: { color: "red" } } }).colors, from(BLUE).colors);
  assert.deepEqual(from({ ...BLUE, join: "round" }).colors, from(BLUE).colors, "whatever join is in use");
  const { lightness } = from(moved).sliders;
  assert.deepEqual([lightness.least, lightness.most, lightness.value, lightness.colors.length], [-100, 100, -40, 9]);
  assert.equal(lightness.colors[4], fillOf({ fillColor: { color: "blue", saturation: 30 } }), "the middle of the bar is 0");
  // Each its own: two blocks' colors, whatever is in use.
  const [row] = frameNow(inputs({ ...DEFAULTS, fill: "soft", rows: [{ left: ["git.branch", "cost"], right: [] }] })).rows;
  const two = ["git.branch", "cost"].map((id) => row.find((run) => run.id === id && run.bg).bg);
  assert.notEqual(two[0], two[1]);
  const { own } = from(BLUE).colors;
  assert.deepEqual([own.fill, own.half], two);
  assert.deepEqual(from({}).colors.own, own);
});

// The first rounded box with a gradient made the browser stop as the drawer opened, up to half a second.
test("the drawer is drawn in solid colors only: two halves where each block has its own, a slider in bands from its first color to its last", () => {
  const { page, all, picks } = drawerPage(BLUE);
  const { colors, sliders } = page.run("S.samples.fillColors.soft");
  const painted = page.all(all("drawer-card")[0]).map((one) => one.style?.background).filter(Boolean);
  assert.ok(painted.length > 400);
  assert.deepEqual(painted.filter((one) => /gradient|url/.test(one)), []);
  const halves = picks().map((pick) => pick.children[0]);
  assert.deepEqual(halves.map((half) => half.hidden), [false, ...Array(halves.length - 1).fill(true)]);
  assert.deepEqual([picks()[0].style.background, halves[0].style.background], [colors.own.fill, colors.own.half]);
  const bands = all("bands")[1].children.map((band) => band.style.background);
  const given = sliders.lightness.colors;
  assert.deepEqual([bands[0], bands[100], bands[200]], [`color-mix(in srgb, ${given[0]}, ${given[1]} 0%)`, `color-mix(in srgb, ${given[4]}, ${given[5]} 0%)`, `color-mix(in srgb, ${given[7]}, ${given[8]} 100%)`]);
  const rules = readFileSync(join(import.meta.dirname, "../web/page/page.css"), "utf8").split("\n").filter((line) => /^\.(drawer|swatch|slider|fold|chevron|bands|inspector|cell|picker|sv|hue)/.test(line));
  assert.ok(rules.length > 20);
  // A shadow's third length is how far it is blurred.
  assert.deepEqual(rules.filter((line) => /gradient|blur|(?:shadow: |, )0 \d+(?:px)? [1-9]/.test(line)), []);
});

test("the picker of any color is drawn in solid colors only: white to the hue across, nothing to black down, every hue along its bar", () => {
  const page = pageDom({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  const box = page.run("picker('#0000ff', false, () => {})");
  const named = (name) => page.all(box).find((one) => one.className === name);
  const colorsOf = (node) => node.children.map((band) => band.style.background);
  const ends = (node) => [colorsOf(node)[0], colorsOf(node).at(-1)];
  const [across, down] = named("sv").children;
  assert.deepEqual(ends(across), ["color-mix(in srgb, #fff, hsl(240, 100%, 50%) 0%)", "color-mix(in srgb, #fff, hsl(240, 100%, 50%) 100%)"]);
  assert.deepEqual(ends(down), ["color-mix(in srgb, transparent, #000 0%)", "color-mix(in srgb, transparent, #000 100%)"]);
  // The square is 106 pixels high inside: a thinner band is drawn a pixel high, dark twice where it lies over the next.
  assert.ok(down.children.length <= 88);
  assert.equal(colorsOf(named("hue").children[0])[100], "color-mix(in srgb, #0ff, #00f 0%)", "the middle of the hues");
  assert.deepEqual(page.all(box).map((one) => one.style?.background).filter((one) => /gradient|url/.test(one ?? "")), []);
});

// The footer followed the pointer, and jumped with every choice it passed on the way to another.
test("the pointer over a choice, or the focus on it, changes nothing on the page; a click saves the choice", async () => {
  const settings = { ...DEFAULTS, ...LOOKS.pill, fill: "soft", fillColor: { color: "blue", saturation: 0, lightness: 20 } };
  const page = pageDom({ ...stateOf(inputs(settings)), frame: frameNow(inputs(settings)) });
  const nord = page.find("palettes", "nord", "tile");
  assert.ok(nord.children[0].children.length, "drawn by Pi");
  assert.equal(nord.children[0].style.background, page.run("S.palettes.nord.ground"), "on nord's own background");
  assert.equal(nord.children.at(-1).textContent, words.web.sources.scheme);
  page.run("openThemes()");
  const swatch = (name) => partsOf(page, "swatch-pick").find((one) => one.attributes["aria-label"] === words.menu.colorChoice[name]);
  const choices = [
    [preset(page, "minimal"), { type: "use", name: "minimal" }],
    [page.find("fills", words.web.fillNames.solid, "tile"), { type: "fill", fill: "solid" }],
    [swatch("red"), set({ color: "red" })],
    [partsOf(page, "drawer-card")[0].children.at(-1), set({ saturation: 0, lightness: 0 })],
    [page.find("joins-connected", words.web.joinNames.flat, "tile"), { type: "join", join: "flat" }],
    [page.find("ends-inner", words.web.endNames.arrow, "tile"), { type: "ends", side: "inner", end: "arrow" }],
    [nord, { type: "palette", palette: "nord" }],
    [page.all(page.element("theme-list")).find((one) => one.dataset.theme === "night"), { type: "pageTheme", theme: "night" }],
  ];
  const shown = () => page.run("JSON.stringify([S.frame, painted])");
  const before = shown();
  for (const [choice, action] of choices) {
    page.over(choice);
    await tick();
    assert.deepEqual([page.fetched.length, shown() === before], [0, true], JSON.stringify(action));
  }
  for (const [choice, action] of choices) {
    await choice.onclick();
    assert.deepEqual(page.sent().at(-1), action);
  }
  assert.deepEqual(page.looked(), [], "saved, not looked at first");
});

test("the color sets are sorted by mood, the page's own choice", () => {
  const page = pageDom({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  page.element("moods").children.find((one) => one.textContent === words.web.moods.monochrome).onclick();
  assert.deepEqual(page.element("palettes").children.map((one) => one.children[1].textContent), ["graphite", "phosphor", words.menu.piTheme]);
  assert.deepEqual(page.fetched, []);
});

test("the module library holds every module by its group, those in a row faded, and its search finds them by name, words or group", () => {
  const input = inputs();
  const page = pageDom({ ...stateOf(input), frame: frameNow(input) });
  const groups = () => page.element("tray-chips").children.filter((one) => one.className === "group");
  const named = () => groups().map((one) => one.children[0].textContent);
  const state = stateOf(input);
  const order = state.choices.groups.map((one) => words.web.groups[one]);
  assert.deepEqual(named(), order.filter((one) => named().includes(one)), "in the groups' order");
  for (const group of groups()) {
    const id = Object.keys(words.web.groups).find((one) => words.web.groups[one] === group.children[0].textContent);
    for (const chip of group.children[1].children) assert.equal(state.modules.find((one) => one.id === chip.dataset.id).group, id, chip.dataset.id);
  }
  const chips = () => groups().flatMap((one) => one.children[1].children);
  assert.deepEqual(chips().map((chip) => chip.dataset.id).sort(), state.modules.map((one) => one.id).sort(), "every module");
  const placed = new Set(stateOf(input).rows.flatMap((row) => [...row.left, ...row.right]));
  for (const chip of chips()) if (placed.has(chip.dataset.id)) assert.match(chip.className, /\bused\b/, chip.dataset.id);
  assert.ok(chips().some((chip) => !chip.className.includes("used")), "and some not in a row");
  const count = page.element("tray-count").textContent;
  assert.equal(count, `${chips().filter((chip) => chip.className.includes("used")).length}/${chips().length}`, "in a row, of all");
  page.run("query = 'cost'; drawTray();");
  const found = groups().flatMap((one) => one.children[1].children.map((chip) => chip.dataset.id));
  const said = (id) => { const one = state.modules.find((module) => module.id === id); return `${id} ${one.help} ${words.web.groups[one.group]}`.toLowerCase(); };
  assert.ok(found.length && found.every((id) => said(id).includes("cost")), found.join());
  assert.ok(found.includes("context.bar"), "by its group: Context and cost");
  assert.equal(page.element("tray-count").textContent, count, "the count is of all of them");
  page.run("query = 'no such module'; drawTray();");
  assert.deepEqual(page.element("tray-chips").children.map((one) => one.textContent), [words.web.noMatch]);
});

// The page's own colors around the footer's: chips and samples stand on the ground of any color set.
test("the page's text reads on everything it stands on, in every page theme, with every color set, light and dark", () => {
  const page = pageWith({ words: words.web, pageThemes: PAGE_THEMES, autoThemes: AUTO_THEMES });
  const css = readFileSync(join(import.meta.dirname, "../web/page/page.css"), "utf8");
  const candy = (name) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(css)[1];
  const reads = (text, ground, what, least = 4.5) => assert.ok(page.run(`contrast("${text}", "${ground}")`) >= least, `${what}: ${text} on ${ground}`);
  for (const name of ["mint", "coral", "violet", "yellow", "sky"]) reads(candy("ink"), candy(name), name);
  for (const kind of ["dark", "light"]) {
    const theme = loadThemeFromPath(join(THEMES, `${kind}.json`), "truecolor");
    for (const [pageTheme, palette] of [...PAGE_THEME_CHOICES.map((one) => [one, "studio"]), ...PALETTE_NAMES.map((one) => ["auto", one])]) {
      const surround = surroundOf(theme, { ...DEFAULTS, palette });
      const colors = page.run(`paletteOf(${JSON.stringify(surround)}, themeOf(${JSON.stringify(pageTheme)}, ${JSON.stringify(surround)}))`);
      const what = `${kind} ${palette} in page theme ${pageTheme}`;
      for (const on of ["chrome", "chrome-top", "card", "hover", "field"]) {
        for (const text of ["text", "muted", "accent-ink", "danger-ink"]) reads(colors[text], colors[on], `${what}: ${text} on ${on}`);
        reads(colors.accent, colors[on], `${what}: a frame on ${on}`, 3);
      }
      for (const text of ["pi-text", "pi-muted"]) reads(colors[text], colors.ground, `${what}: ${text}`);
      reads(colors["pi-accent"], colors.ground, `${what}: a mark on the screen`, 3);
      for (const fill of ["accent", "danger"]) reads(colors[`on-${fill}`], colors[fill], `${what}: on ${fill}`);
    }
  }
});

// A scroll bar that changes with the pointer is drawn again on the first hover, and the browser made the page wait for it.
test("the page's scroll bars keep their color: no rule changes it on hover; the screen's own is in Pi's colors", () => {
  const css = readFileSync(join(import.meta.dirname, "../web/page/page.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /scrollbar-color/.test(body)).map(([, selector, body]) => ({ selector: selector.trim(), body }));
  assert.deepEqual(rules.map((rule) => rule.selector), ["*", ".screen-scroll"]);
  // The footer scrolls sideways on Pi's ground: a page color there can be light on dark Pi.
  assert.match(rules[1].body, /scrollbar-color: color-mix\(in srgb, var\(--pi-muted\)/);
  // Nor the older way some browsers color a scroll bar.
  const hovered = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map(([, selector]) => selector.trim()).filter((selector) => /scrollbar/.test(selector) && /:hover/.test(selector));
  assert.deepEqual(hovered, []);
});

// Effects were a card of their own under the library; they are a page of the side panel, beside Style.
test("the side panel shows Style or Effects, chosen at its top; a module's choices take its place, and Back goes to Style", () => {
  const page = pageDom({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  const tabs = () => page.element("side-tabs").children;
  const shown = () => ["panel", "settings", "inspector"].filter((id) => !page.element(id).hidden);
  assert.deepEqual(tabs().map((one) => one.textContent), [words.web.style, words.web.effects]);
  assert.deepEqual(shown(), ["panel"], "Style first");
  tabs()[1].onclick();
  assert.deepEqual(shown(), ["settings"]);
  assert.equal(tabs()[1].attributes["aria-checked"], "true");
  assert.ok(page.element("switches").children.length, "the effects are there");
  page.run("openInspector('cwd')");
  assert.deepEqual(shown(), ["inspector"]);
  assert.equal(page.element("side-tabs").hidden, true, "no tabs over a module's choices");
  page.run("closeInspector()");
  assert.deepEqual(shown(), ["panel"], "back to Style, as the button says");
  assert.equal(page.element("side-tabs").hidden, false);
});

// A drag finds where it began from the node pressed: a module faded in the library, let go on the library again, was
// taken out of the footer; and a drag begun with Effects shown put Style back.
test("a drag from the library, let go on it again, changes nothing; one from a row is taken out; the side panel's page stays", async () => {
  const page = pageDom({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  page.element("side-tabs").children[1].onclick();
  const used = page.all(page.element("tray-chips")).find((node) => (node.className || "").split(" ").includes("used"));
  assert.ok(used, "a faded module");
  used.closest = (selector) => (selector === ".tray" ? page.run("$('tray')") : null);
  page.set("pressed", used);
  page.run("beginDrag(pressed, pressed.dataset.id); dragging.target = { tray: true }; endDrag(true);");
  await tick();
  assert.deepEqual(page.sent(), [], "from the library back onto it");
  assert.equal(page.element("settings").hidden, false, "Effects still shown");
  const inRow = page.run("document.createElement('span')");
  inRow.closest = () => null;
  page.set("pressed", inRow);
  page.run(`beginDrag(pressed, ${JSON.stringify(used.dataset.id)}); dragging.target = { tray: true }; endDrag(true);`);
  await tick();
  assert.deepEqual(page.sent(), [{ type: "takeOut", id: used.dataset.id }], "from a row onto the library");
});

// A scroll area with rounded corners cuts what it holds to their curve: the browser made the page wait the first time it
// cut something new there.
test("the side panel scrolls in a square area inside its rounded frame", () => {
  const css = readFileSync(join(import.meta.dirname, "../web/page/page.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const html = readFileSync(join(import.meta.dirname, "../web/page/index.html"), "utf8");
  assert.match(html, /<aside class="side card">(<div id="side-tabs"[^>]*><\/div>)?<div id="side" class="side-scroll">/);
  const bodies = (selector) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, one]) => one.split(",").map((part) => part.trim()).includes(selector)).map(([, , body]) => body).join(";");
  assert.doesNotMatch(bodies(".side"), /overflow/, "the frame does not scroll");
  assert.match(bodies(".side-scroll"), /overflow: auto/);
  assert.doesNotMatch(bodies(".side-scroll"), /radius/);
  assert.match(bodies(".side-scroll"), /margin: 6px/, "inside the frame's rounded corners");
});

test("the theme card is a dialog named by its title, with its themes a group of the same name", () => {
  const html = readFileSync(join(import.meta.dirname, "../web/page/index.html"), "utf8");
  assert.match(html, /id="theme"[^>]*aria-haspopup="dialog"[^>]*aria-controls="themes"/);
  assert.match(html, /id="themes"[^>]*role="dialog"[^>]*aria-labelledby="themes-title"/);
  assert.match(html, /id="theme-list"[^>]*role="radiogroup"[^>]*aria-labelledby="themes-title"/);
});

// A page theme can be light on a dark Pi: what stands on the screen's ground is drawn in the `pi-` colors, measured there.
test("on the screen's ground, the page draws only in the colors measured on it", () => {
  const css = readFileSync(join(import.meta.dirname, "../web/page/page.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selectors: selector.split(",").map((one) => one.trim()), body }));
  const onGround = rules.filter((rule) => /background: var\(--ground\)/.test(rule.body)).flatMap((rule) => rule.selectors);
  assert.ok(onGround.includes(".screen") && onGround.includes(".chip") && onGround.includes(".cell"), onGround.join());
  for (const rule of rules) for (const selector of rule.selectors) {
    if (!onGround.some((base) => selector === base || selector.startsWith(`${base} `) || selector.startsWith(`${base}.`) || selector.startsWith(`${base}:`) || selector.startsWith(`${base}[`))) continue;
    const page = rule.body.match(/(?:^|;)\s*color: var\(--(text|muted|accent|accent-ink)\)/);
    assert.equal(page, null, `${selector} draws in the page's --${page?.[1]} on the screen's ground`);
    // An outline and an outer shadow are drawn outside the box, on the page; an inset shadow inside it, on the ground.
    // Each shadow of a list on its own, the word `inset` before or after its color.
    const shadows = (rule.body.match(/box-shadow:([^;]*)/)?.[1] ?? "").split(/,(?![^(]*\))/);
    const inset = shadows.find((one) => /\binset\b/.test(one) && /var\(--(text|muted|accent|accent-ink)\)/.test(one));
    assert.equal(inset, undefined, `${selector} draws an inset shadow in the page's colors on the screen's ground: ${inset}`);
  }
});

// The reading took a pill's end and an arrow for letters (1.4:1 and 1.2:1
// for text that reads at 9:1); a thin end (`frame`) are not letters either.
test("the side panel's contrast is the module's letters', not its ends or arrows", async () => {
  for (const look of [{}, LOOKS.pill, ARROW, { ...LOOKS.pill, fill: "text" }]) {
    const input = inputs({ ...DEFAULTS, ...look });
    const variants = variantsNow(input, "cwd");
    const page = pageDom({ ...stateOf(input), frame: frameNow(input) }, (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith("variants") ? variants : { ok: true }) }));
    await page.run("openInspector('cwd')");
    const shown = page.all(page.element("inspector")).find((one) => one.className === "contrast").textContent;
    const runs = frameNow(input).rows.flat().filter((run) => run.id === "cwd");
    if (look.join === "round" && look.fill !== "text") assert.ok(runs.some((run) => run.edge && run.text.trim()), `${JSON.stringify(look)}: its ends are marked`);
    const letters = runs.filter((run) => !run.edge && run.text.includes("pi-lot-pack"));
    assert.equal(letters.length, 1, JSON.stringify(look));
    const ground = page.run("(S.frame.surround || S.surround).ground");
    const expected = page.run(`contrast(${JSON.stringify(letters[0].fg)}, ${JSON.stringify(letters[0].bg ?? ground)})`);
    assert.equal(shown, `${expected.toFixed(1)}:1`, JSON.stringify(look));
    assert.ok(expected >= 4.5, `${JSON.stringify(look)}: ${shown}`);
  }
});

test("the side panel's contrast of the context bar is its percent's, not its cells', which are a shape", async () => {
  for (const look of [{}, LOOKS.pill, ARROW, { fill: "solid" }]) for (const theme of ["dark", "light"]) {
    const input = { ...inputs({ ...DEFAULTS, ...look, rows: [{ left: ["context.bar"], right: [] }] }, { ...SAMPLE, statuses: [], context: { percent: 23, tokens: 1, window: 200_000 } }), theme: loadThemeFromPath(join(THEMES, `${theme}.json`), "truecolor") };
    const variants = variantsNow(input, "context.bar");
    const page = pageDom({ ...stateOf(input), frame: frameNow(input) }, (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith("variants") ? variants : { ok: true }) }));
    await page.run("openInspector('context.bar')");
    const shown = page.all(page.element("inspector")).find((one) => one.className === "contrast").textContent;
    const runs = frameNow(input).rows.flat().filter((run) => run.id === "context.bar");
    const name = `${theme} ${JSON.stringify(look)}`;
    assert.ok(runs.filter((run) => /[█▉▊▋▌▍▎▏░]/.test(run.text)).every((run) => run.edge), `${name}: the cells are marked`);
    const percent = runs.find((run) => !run.edge && run.text.includes("23%"));
    const ground = page.run("(S.frame.surround || S.surround).ground");
    const expected = page.run(`contrast(${JSON.stringify(percent.fg)}, ${JSON.stringify(percent.bg ?? ground)})`);
    assert.equal(shown, `${expected.toFixed(1)}:1`, name);
    assert.ok(expected >= 4.5, `${name}: ${shown}`);
  }
});

test("a module's choices are in the side panel in place of Style: its fill, each text color with its tones, how well it reads", async () => {
  const input = inputs();
  const variants = variantsNow(input, "cwd");
  const page = pageDom({ ...stateOf(input), frame: frameNow(input) }, (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith("variants") ? variants : { ok: true }) }));
  await page.run("openInspector('cwd')");
  assert.equal(page.element("panel").hidden, true);
  assert.equal(page.element("inspector").hidden, false);
  assert.equal(page.all(page.element("inspector")).find((one) => one.tag === "h3").textContent, "cwd");
  const labels = page.all(page.element("inspector")).filter((one) => one.className === "field").map((one) => one.children[0].textContent);
  assert.deepEqual(labels.slice(0, 3), [words.web.fill, words.web.textColor, words.web.contrast]);
  await page.find("inspector", words.web.fillNames.soft, "tile").onclick();
  assert.deepEqual(page.sent().at(-1), { type: "block", id: "cwd", block: "soft" });
  const deepBlue = `${words.web.toneNames.deep} ${words.menu.colorChoice.blue}`;
  const cell = page.find("inspector", deepBlue, "cell");
  assert.ok(cell.children[0].children.length, "drawn by Pi");
  await cell.onclick();
  assert.deepEqual(page.sent().at(-1), { type: "text", id: "cwd", color: "blue-deep" });
  assert.match(page.all(page.element("inspector")).find((one) => one.className === "contrast").textContent, /^\d+\.\d:1$/);
  // A change of the module from Pi keeps its choices in view.
  page.run("S = { ...S, styles: { ...S.styles, cwd: { bold: true } } }; render();");
  assert.equal(page.element("inspector").hidden, false);
  // No tabs: Back to Style, or the same module chosen again, brings Style back; another module's
  // choices take the place of the last one's.
  const back = page.all(page.element("inspector")).find((one) => one.textContent === words.web.backToStyle);
  back.onclick();
  assert.equal(page.element("panel").hidden, false);
  assert.equal(page.element("inspector").hidden, true);
  await page.run("openInspector('cwd')");
  assert.equal(page.element("inspector").hidden, false);
  await page.run("openInspector('cwd')");
  assert.equal(page.element("panel").hidden, false, "chosen again: Style");
  await page.run("openInspector('cwd')");
  page.element("side").scrollTop = 500;
  await page.run("openInspector('model')");
  assert.equal(page.element("inspector").hidden, false);
  assert.equal(page.element("side").scrollTop, 0, "from its top");
  page.element("side").scrollTop = 300;
  page.run("S = { ...S, styles: { ...S.styles, model: { bold: true } } }; render();");
  assert.equal(page.element("side").scrollTop, 300, "a change from Pi keeps where it is");
  assert.equal(page.all(page.element("inspector")).find((one) => one.tag === "h3").textContent, "model");
  page.run("closeInspector();");
  assert.equal(page.element("panel").hidden, false);
  assert.equal(page.element("inspector").hidden, true);
});

/** The page with the choices of cwd open, and the parts of its fill. `give`: other settings, as Pi sends them. */
async function moduleFillPage(settings = {}) {
  const inputOf = (more) => inputs({ ...DEFAULTS, ...more });
  let input = inputOf(settings);
  const page = pageDom({ ...stateOf(input), frame: frameNow(input) }, (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith("variants") ? variantsNow(input, decodeURIComponent(String(url).split("id=")[1])) : { ok: true }) }));
  await page.run("openInspector('cwd')");
  const all = (name) => page.all(page.element("inspector")).filter((one) => (one.className || "").split(" ").includes(name));
  const nameOf = (tile) => tile.children[1].textContent;
  return {
    page, all, nameOf,
    give: async (more) => { input = inputOf(more); page.dispatch("state", stateOf(input)); await tick(); },
    tile: (name) => all("tile").find((one) => nameOf(one) === name),
    /** The swatches under one fill, by name; `at`: which drawer, in the order of the fills that have one. */
    swatch: (at, label) => page.all(all("drawer-card")[at]).find((one) => one.className === "swatch-pick" && one.attributes["aria-label"] === label),
    press: (button) => { button.onclick(); for (const listener of button.listeners.click ?? []) listener(); },
  };
}

test("a module's fill is chosen as the footer's is, over it: a tile each, the footer's own first, its color in the drawer of each that is a block", async () => {
  const { page, all, nameOf, tile, swatch, give, press } = await moduleFillPage({ fill: "soft", styles: { cwd: { color: "red-deep" } } });
  const { sameAsFooter, fillNames } = words.web;
  assert.deepEqual(all("tile").map(nameOf), [sameAsFooter, fillNames.text, fillNames.soft, fillNames.solid]);
  const chosen = () => all("tile").filter((one) => one.attributes["aria-checked"] === "true").map(nameOf);
  assert.deepEqual(chosen(), [sameAsFooter], "a color of its own is no fill of its own");
  assert.ok(all("tile").every((one) => one.children[0].children.length), "each drawn by Pi");
  await tile(sameAsFooter).onclick();
  assert.deepEqual(page.sent().at(-1), { type: "block", id: "cwd", block: null });
  await tile(fillNames.solid).onclick();
  assert.deepEqual(page.sent().at(-1), { type: "block", id: "cwd", block: "solid" });
  // The footer's fill, Soft and Solid: a drawer each, one open at a time.
  const toggles = all("drawer-toggle");
  assert.deepEqual(toggles.map((one) => one.hidden), [false, false, false]);
  const open = () => toggles.map((one) => one.attributes["aria-expanded"] === "true");
  press(toggles[0]);
  assert.deepEqual(open(), [true, false, false]);
  press(toggles[2]);
  assert.deepEqual(open(), [false, false, true]);
  // The nine, light and deep too, and Pi's theme's; the one in use under each fill.
  const { toneNames } = words.web;
  const { colorChoice } = words.menu;
  const deepRed = `${toneNames.deep} ${colorChoice.red}`;
  for (const at of [0, 1, 2]) {
    const named = (tone) => Object.values(colorChoice).map((color) => (tone ? `${toneNames[tone]} ${color}` : color));
    assert.deepEqual(page.all(all("drawer-card")[at]).filter((one) => one.className === "swatch-pick").map((one) => one.attributes["aria-label"]),
      [sameAsFooter, ...named(), ...named("light"), ...named("deep"), "accent", "success", "warning", "error", "muted", "dim", "text"], "each tone in a line under its color");
    assert.equal(swatch(at, deepRed).attributes["aria-checked"], "true");
    assert.equal(swatch(at, colorChoice.red).attributes["aria-checked"], "false");
  }
  assert.notEqual(swatch(1, deepRed).style.background, swatch(2, deepRed).style.background, "each as it is in its fill");
  // A pick puts the fill it is under in use with it.
  await swatch(2, `${toneNames.light} ${colorChoice.blue}`).onclick();
  assert.deepEqual(page.sent().at(-1), { type: "color", id: "cwd", color: "blue-light", block: "solid" });
  await swatch(0, "accent").onclick();
  assert.deepEqual(page.sent().at(-1), { type: "color", id: "cwd", color: "accent", block: null });
  await swatch(1, sameAsFooter).onclick();
  assert.deepEqual(page.sent().at(-1), { type: "color", id: "cwd", color: null, block: "soft" });
  // The footer's own fill is text: under it there is no block to color, and its drawer closes.
  press(toggles[0]);
  await give({ fill: "text", styles: { cwd: { block: "solid" } } });
  assert.deepEqual(chosen(), [fillNames.solid]);
  assert.deepEqual(toggles.map((one) => one.hidden), [true, false, false]);
  assert.deepEqual(open(), [false, false, false]);
  // No fill set, and joins that connect: these give blocks.
  await give({ join: "flat" });
  assert.deepEqual(toggles.map((one) => one.hidden), [false, false, false]);
  assert.deepEqual([0, 1, 2].map((at) => swatch(at, sameAsFooter).attributes["aria-checked"]), ["true", "true", "true"], "no color of its own");
  const asked = page.fetched.length;
  for (const one of [tile(fillNames.solid), swatch(2, colorChoice.red), all("cell")[1]]) { page.over(one); await tick(); }
  assert.equal(page.fetched.length, asked, "the pointer over a choice, or the focus on it, asks Pi for nothing");
});

test("a module's drawer stays open and the same while its choices are drawn anew, so that the button pressed keeps the focus; another module's choices begin with none open", async () => {
  const { page, all, swatch, give, press } = await moduleFillPage({ fill: "soft" });
  const { colorChoice } = words.menu;
  const [toggle] = all("drawer-toggle");
  press(toggle);
  const [drawer, blue] = [all("drawer")[0], swatch(0, colorChoice.blue)];
  // Taken off the page and put back, a node loses the focus and its drawing begins again: nothing it stands in is built anew.
  const inspector = page.element("inspector");
  const standing = [...inspector.children];
  await give({ fill: "soft", styles: { cwd: { color: "blue" } } });
  assert.deepEqual(inspector.children.map((one, at) => one === standing[at]), standing.map(() => true));
  assert.equal(all("drawer")[0], drawer);
  assert.equal(swatch(0, colorChoice.blue), blue);
  assert.equal(blue.attributes["aria-checked"], "true");
  assert.equal(toggle.attributes["aria-expanded"], "true");
  await page.run("openInspector('model')");
  assert.deepEqual(all("drawer-toggle").map((one) => one.attributes["aria-expanded"]), ["false", "false", "false"]);
});

test("a color typed in a module's drawer is saved with its fill; it stands in the picker, and no swatch is chosen", async () => {
  const { page, all, give } = await moduleFillPage({ fill: "soft" });
  const hexes = () => page.all(all("drawer-card")[2]).filter((one) => one.className === "hex");
  const [typed] = hexes();
  typed.value = "#336699";
  await typed.listeners.keydown[0]({ key: "Enter" });
  assert.deepEqual(page.sent().at(-1), { type: "color", id: "cwd", color: "#336699", block: "solid" });
  await give({ fill: "soft", styles: { cwd: { block: "solid", color: "#336699" } } });
  assert.deepEqual(hexes().map((one) => one.value), ["#336699"]);
  assert.equal(all("swatch-pick").filter((one) => one.attributes["aria-checked"] === "true").length, 0);
  // Changed in another window since: the saved one, not the one typed here.
  await give({ fill: "soft", styles: { cwd: { block: "solid", color: "#cc3366" } } });
  assert.deepEqual(hexes().map((one) => one.value), ["#cc3366"]);
});

test("a module that has nothing to draw still shows its colors, as they are on a module that has", () => {
  const input = inputs({ ...DEFAULTS, fill: "solid", custom: { mine: { cmd: "echo hi" } } });
  const mine = variantsNow(input, "custom.mine");
  assert.ok(!mine.blocks.solid.some((run) => run.id === "custom.mine"), "nothing to draw");
  assert.deepEqual(mine.fillColors.solid.red, variantsNow(input, "time").fillColors.solid.red);
  assert.deepEqual(mine.fillColors.default.default, variantsNow(input, "session").fillColors.default.default, "gray, as a module with no color of its own is");
});

test("a module's colors are seen whatever its format and effect leave of it: one value alone, one that is empty now, a bar with no letters, a rainbow", () => {
  const snapshot = { ...SAMPLE, statuses: [], git: { staged: 1, modified: 0, untracked: 0, conflicts: 0, ahead: 0, behind: 0 } };
  const drawnIn = (id, style, sampleData = false) => variantsNow(inputs({ ...DEFAULTS, sampleData, fill: "solid", ...(style ? { styles: { [id]: style } } : {}) }, snapshot), id);
  const fills = ({ fillColors }) => { const { default: _default, ...picked } = fillColors.solid; return Object.values(picked).map((one) => one.fill); };
  const letters = ({ blocks }, id) => blocks.solid.find((run) => run.id === id && !run.edge && run.bg && run.text.trim());
  let [written, empty] = [0, 0];
  for (const { id, values } of stateOf(inputs(DEFAULTS, snapshot)).modules) {
    if (!values) continue;
    const plain = drawnIn(id);
    assert.equal(new Set(fills(plain).slice(0, 9)).size, 9, id);
    for (const { name } of values) {
      const style = { format: `{${name}}` };
      const drawn = drawnIn(id, style);
      const shown = letters(drawn, id);
      assert.deepEqual(fills(drawn), fills(plain), `${id} {${name}}`);
      // With no color picked, the one the footer draws. With no letters to read it from, the usual format's.
      if (shown) written += 1; else { empty += 1; assert.deepEqual(drawn.fillColors, plain.fillColors, `${id} {${name}}`); }
      if (shown && id !== "thinking") assert.equal(drawn.fillColors.solid.default.fill, shown.bg, `${id} {${name}}`);
    }
    for (const effect of ["rainbow", "flow"]) assert.deepEqual(drawnIn(id, { effect }).fillColors, plain.fillColors, `${id} ${effect}`);
  }
  assert.ok(written > 20 && empty > 3, `${written} written, ${empty} empty`);
});

test("a swatch of a module's color has the color of its letters, not of a bar's cells or an end", () => {
  const { solid } = variantsNow(inputs({ ...DEFAULTS, fill: "solid" }, { ...SAMPLE, statuses: [] }), "context.bar").fillColors;
  const drawn = frameNow(inputs({ ...DEFAULTS, fill: "solid", rows: [{ left: ["context.bar"], right: [] }], styles: { "context.bar": { color: "blue" } } }, { ...SAMPLE, statuses: [] })).rows.flat();
  const percent = drawn.find((run) => run.id === "context.bar" && run.text.includes("%"));
  assert.ok(percent.bg && percent.fg !== drawn.find((run) => run.id === "context.bar" && run.edge && run.bg && run.text.trim()).fg, "the cells are in another color");
  assert.deepEqual(solid.blue, { fill: percent.bg, ink: percent.fg });
});

// Pages in memory, each talking to the real server's handler, so
// that two pages, a late answer and a closed Pi are what the server does. Only listening on a port is replaced.
async function reviewSession(t) {
  let server;
  t.mock.method(Server.prototype, "listen", function (_port, _host, ready) { server = this; ready(); });
  t.mock.method(Server.prototype, "address", () => ({ port: 32123 }));
  const host = pi();
  t.after(host.end);
  await host.run("web");
  const address = new URL(host.opened[0]);
  function send(path, body, consume = () => {}) {
    const req = Object.assign(new EventEmitter(), {
      method: body === undefined ? "GET" : "POST", url: address.pathname + path, setEncoding() {},
      headers: { host: address.host, origin: address.origin, "content-type": "application/json" },
    });
    let status;
    let data;
    const res = {
      writeHead(code) { status = code; },
      write(chunk) { const [name, value] = chunk.trimEnd().split("\n"); consume(name.slice(7), value.slice(6)); },
      end(value) { data = value; },
    };
    server.emit("request", req, res);
    if (body !== undefined) { req.emit("data", JSON.stringify(body)); req.emit("end"); }
    return { ok: status === 200 || status === 204, status, json: async () => data && JSON.parse(data) };
  }
  /**
   * A page; `holdNextAct()` keeps the answer to its next change until `release()`: done in Pi, not yet told the page.
   * `holdEvents()` keeps what Pi sends on the page's events until `releaseEvents()`, as a browser may read them after
   * an answer that came on another way.
   */
  function tab() {
    const input = inputs();
    let holding = false;
    const held = [];
    let events;
    const page = pageDom({ ...stateOf(input), frame: frameNow(input) }, (path, body) => {
      const answer = send(path, body);
      if (holding && path === "act") { holding = false; return new Promise((resolve) => held.push(() => resolve(answer))); }
      return answer;
    });
    send(`events?page=${page.run("PAGE")}`, undefined, (event, data) => (events ? events.push([event, data]) : page.dispatch(event, data)));
    page.holdNextAct = () => { holding = true; };
    page.release = () => held.shift()();
    page.holdEvents = () => { events = []; };
    page.releaseEvents = (count = Infinity) => {
      const late = events.splice(0, count);
      if (!events.length) events = undefined;
      for (const [event, data] of late) page.dispatch(event, data);
    };
    return page;
  }
  return { host, tab, send, close: () => host.end() };
}
const preset = (page, name) => page.element("presets").children.find((one) => one.textContent === words.menu.presets[name].label);
const removes = (page) => [...page.element("above").children, ...page.element("below").children].filter((row) => row.children.some((one) => one.className === "row-remove")).length;

test("an Undo takes back only its own page's change: another page's change made since stays", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  const b = session.tab();
  assert.notEqual(a.run("PAGE"), b.run("PAGE"));
  await a.run("act({ type: 'join', join: 'dot' })");
  await b.run("act({ type: 'palette', palette: 'nord' })");
  const before = session.host.saved();
  assert.equal(before.presets.balanced.palette, "nord");
  assert.equal(a.run("S.canUndo"), false, "the file is no longer as page a left it");
  assert.equal(b.run("S.canUndo"), true);
  await a.element("undo").onclick();
  assert.deepEqual(session.host.saved(), before);
  assert.deepEqual(await session.send("act", { page: a.run("PAGE"), action: { type: "undo" } }).json(), { ok: false, why: words.web.refused.changedSince });
  assert.deepEqual(session.host.saved(), before);
});

test("a notice's Undo goes with the next change, and a late notice cannot take back the change after it", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  await a.run("act({ type: 'padding', padding: 2 })");
  await a.element("restore").onclick();
  assert.equal(a.element("toast-undo").hidden, false);
  await a.run("act({ type: 'palette', palette: 'nord' })");
  assert.equal(a.element("toast").hidden, true, "the notice of Restore went with the next change");
  assert.deepEqual(session.host.saved(), { presets: { balanced: { palette: "nord" } } });
  // The next change done in Pi, its answer not yet here: the notice is still there to press.
  await a.element("restore").onclick();
  const undoRestore = a.element("toast-undo").onclick;
  a.holdNextAct();
  const pending = a.run("act({ type: 'palette', palette: 'gruvbox' })");
  await tick();
  assert.equal(a.element("toast").hidden, false);
  await undoRestore();
  assert.deepEqual(session.host.saved(), { presets: { balanced: { palette: "gruvbox" } } }, "the notice was about Restore, not gruvbox");
  a.release();
  await pending;
  // The bar's Undo takes back the page's last change, gruvbox.
  await a.element("undo").onclick();
  assert.deepEqual(session.host.saved(), {});
});

test("Restore over settings that do not read offers no Undo: what was there cannot be put back", async (t) => {
  const session = await reviewSession(t);
  session.host.write('{"presets":{"balanced":{"padding":999}}}');
  const a = session.tab();
  await a.element("restore").onclick();
  assert.deepEqual(session.host.saved(), {});
  assert.equal(a.element("toast-text").textContent, words.web.restored);
  assert.equal(a.element("toast-undo").hidden, true);
  assert.equal(a.run("S.canUndo"), false);
});

test("a save that changes nothing keeps the change before it to undo: Restore twice, a chosen cell again (sent, unchanged)", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  await a.run("act({ type: 'padding', padding: 2 })");
  await a.element("restore").onclick();
  await a.element("restore").onclick();
  await a.element("undo").onclick();
  assert.deepEqual(session.host.saved(), { presets: { balanced: { padding: 2 } } });
  // A cell already chosen is sent as any click: Pi answers that nothing changed, and the Undo before it stays.
  await a.run("act({ type: 'padding', padding: 1 })");
  await a.run("openInspector('cwd')");
  await tick();
  const sent = a.sent().length;
  const file = session.host.text();
  await a.find("inspector", words.web.sameAsFooter, "tile").onclick();
  await until(() => a.sent().length === sent + 1, "the click sent");
  await settled();
  assert.equal(session.host.text(), file, "the file as it was");
  await a.element("undo").onclick();
  assert.deepEqual(session.host.saved(), { presets: { balanced: { padding: 2 } } }, "the Undo of the change before it");
});

/** A page of a session whose blocks are all in one blue, with its slider for lightness; `cwd()`: the block of cwd as drawn. */
async function slidingPage(t) {
  const session = await reviewSession(t);
  session.host.write(JSON.stringify({ use: "balanced", presets: { balanced: { fill: "soft", fillColor: { color: "blue" } } } }));
  const a = session.tab();
  const slider = sliderOf(a, 1);
  const slide = async (x) => { slider.down(x); a.flush(); await tick(); };
  return { session, a, ...slider, slide, cwd: (page = a) => page.run("(S.frame.rows.flat().find((run) => run.id === 'cwd' && run.bg) || {}).bg") };
}

test("a click changes the footer once: the one before it until Pi's frame of the choice saved, and no other between", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  const ground = () => a.run("S.frame.surround.ground");
  const before = ground();
  const nord = a.run("S.palettes.nord.ground");
  assert.notEqual(before, nord);
  a.holdEvents();
  await a.find("palettes", "nord", "tile").onclick();
  assert.equal(session.host.saved().presets.balanced.palette, "nord");
  assert.equal(ground(), before);
  a.releaseEvents();
  assert.equal(ground(), nord);
  assert.deepEqual(a.looked(), []);
});

test("moved by the keyboard, a slider keeps its value for a moment before it is saved: meanwhile a click on a module opens it, and a row can go", async (t) => {
  const { session, a, track, key } = await slidingPage(t);
  a.run("document.querySelectorAll = (selector) => (selector === '.row' ? [...$('above').children, ...$('below').children] : [])");
  const rows = [...a.element("above").children, ...a.element("below").children];
  key("ArrowRight");
  a.flush();
  await tick();
  assert.notEqual(a.run("S.frame.seq"), undefined, "the slider's value is drawn, not saved yet");
  assert.equal(session.host.saved().presets.balanced.fillColor.lightness, undefined);
  assert.equal(removes(a), 2);
  assert.ok([...a.element("above").children, ...a.element("below").children].every((row, at) => row === rows[at]), "the same rows: nothing under the pointer is taken away");
  const node = rows.flatMap((row) => a.all(row)).find((one) => one.dataset?.id === "cwd" && one.listeners?.pointerdown);
  assert.ok(node, "the module takes a press");
  node.listeners.pointerdown[0]({ button: 0, pointerId: 7, clientX: 0, clientY: 0, preventDefault() {} });
  a.handlers.get("window pointerup")({ pointerId: 7, type: "pointerup" });
  assert.equal(a.run("open && open.id"), "cwd");
  // Its panel takes the slider's place, and with it the focus: the value is saved.
  await track.listeners.blur[0]();
  assert.equal(session.host.saved().presets.balanced.fillColor.lightness, 1);
  assert.equal(a.run("open && open.id"), "cwd", "still open");
});

test("a module dropped into a row while a slider's value waits to be saved is moved, and the value is saved too", async (t) => {
  const { session, a, track, key } = await slidingPage(t);
  key("ArrowRight");
  a.flush();
  await tick();
  assert.notEqual(a.run("S.frame.seq"), undefined, "the slider's value is drawn, not saved yet");
  a.run("dragging = { id: 'cwd', ghost: { remove() {} }, target: { row: 1, side: 'left', index: 0 }, drawn: drawnNow() }; endDrag(true);");
  await tick();
  assert.equal(session.host.saved().presets.balanced.rows?.[1].left[0], "cwd", "moved to the second row");
  await track.listeners.blur[0]();
  const { rows, fillColor } = session.host.saved().presets.balanced;
  assert.equal(fillColor.lightness, 1);
  assert.equal(rows[1].left[0], "cwd", "still there");
});

test("a slider's look ends when Pi goes, and the footer as saved is drawn", async (t) => {
  const { session, slide, cwd } = await slidingPage(t);
  const saved = cwd();
  await slide(160);
  assert.notEqual(cwd(), saved);
  session.close();
  assert.equal(cwd(), saved);
});

test("a slider's look that Pi cannot draw ends, and why is said", async (t) => {
  const { session, a, slide } = await slidingPage(t);
  session.host.write("{");
  await slide(160);
  assert.equal(a.element("toast").hidden, false);
  assert.equal(a.run("looking"), undefined);
});

test("a slider let go stays drawn at its value until Pi's frame of it saved comes, never at the one before; not saved, it goes back", async (t) => {
  const { session, a, slide, up, cwd } = await slidingPage(t);
  const before = cwd();
  await slide(160);
  const looked = cwd();
  assert.notEqual(looked, before);
  // The answer first, Pi's frames after it, as a browser may read them.
  a.holdEvents();
  await up();
  assert.equal(session.host.saved().presets.balanced.fillColor.lightness, 60);
  assert.equal(a.run("looking"), undefined, "the look ended");
  assert.equal(cwd(), looked, "not the footer before it moved");
  a.releaseEvents();
  assert.equal(cwd(), looked, "saved");
  assert.equal(a.run("S.frame.seq"), undefined, "Pi's frame of the saved settings");
  await slide(40);
  assert.notEqual(cwd(), looked);
  session.host.write("{");
  await up();
  assert.equal(a.run("looking"), undefined);
  assert.equal(cwd(), looked, "as saved");
});

test("a look's frames are its own: an older one that comes late is not drawn", async (t) => {
  const { a, slide, cancel } = await slidingPage(t);
  await slide(160);
  const looked = a.run("JSON.stringify(S.frame)");
  cancel();
  const saved = a.run("JSON.stringify(S.frame)");
  assert.notEqual(saved, looked);
  a.dispatch("frame", looked);
  assert.equal(a.run("JSON.stringify(S.frame)"), saved);
});

test("while a slider moves, another page's change is what the page shows of the saved settings, and draws when the look ends", async (t) => {
  const { session, a, slide } = await slidingPage(t);
  const b = session.tab();
  await slide(160);
  // cwd itself, not a count: another module may come and go with the time the footer is drawn at.
  assert.equal(a.run("notDrawnWhy('cwd')"), undefined, "cwd drawn before");
  await b.run("act({ type: 'takeOut', id: 'cwd' })");
  assert.equal(a.run("notDrawnWhy('cwd')"), "notPlaced", "cwd taken out, in Not shown of the page looking");
  assert.ok(a.all(a.element("tray-chips")).some((one) => one.dataset?.id === "cwd"), "its chip in Not shown");
  assert.equal(a.run("looking && looking.shown"), true, "still looking");
  session.close();
  assert.equal(a.run("S.frame.rows.flat().some((run) => run.id === 'cwd')"), false, "the footer as saved now");
});

test("a page's Undo stays its own when another page changes the settings away and back", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  const b = session.tab();
  await a.run("act({ type: 'palette', palette: 'nord' })");
  await b.run("act({ type: 'palette', palette: 'gruvbox' })");
  await b.run("act({ type: 'palette', palette: 'nord' })");
  assert.equal(a.run("S.canUndo"), false, "page b changed the settings since, though back to the same text");
  await a.element("undo").onclick();
  assert.deepEqual(session.host.saved(), { presets: { balanced: { palette: "nord" } } });
  // The notice's Undo likewise.
  await a.run("act({ type: 'padding', padding: 2 })");
  await a.element("restore").onclick();
  const notice = a.element("toast-undo").onclick;
  await b.run("act({ type: 'palette', palette: 'nord' })");
  await b.element("restore").onclick();
  await notice();
  assert.deepEqual(session.host.saved(), {}, "page b's Restore stays");
});

test("the page theme is the page's own: outside every preset, kept by Restore defaults, and the default (Peach) writes nothing", () => {
  const apply = (document, action, settings = DEFAULTS) => { const read = readAction(action); assert.ok(read, JSON.stringify(action)); changeFor(read, settings).change(document); return document; };
  const document = apply({ presets: { balanced: {} } }, { type: "pageTheme", theme: "grape" });
  assert.equal(document.pageTheme, "grape", "at the top of the file, not in the preset in use");
  assert.deepEqual(document.presets, { balanced: {} });
  const read = parseSettings(JSON.stringify(document), words);
  assert.ok(read.ok && read.settings.pageTheme === "grape" && read.unknown.length === 0);
  apply(document, { type: "restore" }, read.settings);
  assert.equal(document.pageTheme, "grape", "Restore defaults is the footer's");
  apply(document, { type: "use", name: "minimal" }, read.settings);
  assert.equal(parseSettings(JSON.stringify(document), words).settings.pageTheme, "grape", "and so is another preset");
  assert.equal(DEFAULTS.pageTheme, "peach");
  assert.equal(parseSettings("{}", words).settings.pageTheme, "peach", "a file without it: Peach");
  apply(document, { type: "pageTheme", theme: "auto" });
  assert.equal(document.pageTheme, "auto", "Auto is not the default, so it is written");
  apply(document, { type: "pageTheme", theme: "peach" });
  assert.ok(!("pageTheme" in document), "Peach is the default: the file says nothing");
  assert.equal(readAction({ type: "pageTheme", theme: "neon" }), undefined);
  assert.equal(parseSettings(JSON.stringify({ pageTheme: "neon" }), words).ok, false);
  // The footer is drawn the same in every page theme.
  assert.deepEqual(frameNow(inputs({ ...DEFAULTS, pageTheme: "ember" })), frameNow(inputs()));
  // Every theme has a name, and Auto is the light and the dark one as Pi's theme is.
  for (const name of PAGE_THEME_CHOICES) assert.equal(typeof words.web.pageThemeNames[name], "string", name);
  assert.equal(PAGE_THEMES[AUTO_THEMES.light].dark, false);
  assert.equal(PAGE_THEMES[AUTO_THEMES.dark].dark, true);
  const state = stateOf(inputs({ ...DEFAULTS, pageTheme: "mint" }));
  assert.equal(state.pageTheme, "mint");
  assert.deepEqual(state.choices.pageThemes, PAGE_THEME_CHOICES);
});

// Pi sends a frame many times a second while Pi works: the page changes only what the frame changes.
test("a frame of the footer keeps the border's cells and colors them, and leaves the library and the page's colors as they are", () => {
  const settings = { ...DEFAULTS, effects: { ...DEFAULTS.effects, border: true } };
  const at = (ms) => frameNow({ ...inputs(settings), at: ms });
  const page = pageDom({ ...stateOf(inputs(settings)), frame: at(0) });
  page.dispatch("frame", at(0));
  const top = page.element("input-top");
  const cells = top.children;
  assert.equal(cells.length, 120, "a cell per column");
  const colored = top.style.backgroundImage;
  const chips = page.element("tray-chips");
  let chipsDrawn = 0;
  // Each time the library is gone through: it reads its key before deciding to build anything.
  let chipsRead = 0;
  const kept = chips.dataset;
  Object.defineProperty(chips, "dataset", { get: () => { chipsRead += 1; return kept; } });
  const replace = chips.replaceChildren;
  chips.replaceChildren = (...more) => { chipsDrawn += 1; replace.apply(chips, more); };
  const title = page.element("tray-title");
  let titled = 0;
  let titleText = title.textContent;
  Object.defineProperty(title, "textContent", { get: () => titleText, set: (text) => { titled += 1; titleText = text; } });
  // The page's colors only: the size of a column is set there too, by the window's width.
  page.run("var paints = 0; document.documentElement.style.setProperty = (name) => { if (name !== '--cell') paints += 1; };");
  page.dispatch("frame", at(4000));
  assert.equal(top.children, cells, "the same cells");
  assert.notEqual(top.style.backgroundImage, colored, "in the frame's colors");
  assert.equal(chipsDrawn + titled + chipsRead, 0, "the same modules drawn: the library as it was, not even gone through");
  assert.equal(page.run("paints"), 0);
  // A frame that draws one module fewer: the library goes through what it holds, and the module, in a row still, stays
  // faded there.
  const frame = at(4000);
  const gone = frame.rows.flat().find((run) => run.id).id;
  page.dispatch("frame", { ...frame, rows: frame.rows.map((row) => row.filter((run) => run.id !== gone)) });
  assert.ok(chipsRead > 0, "gone through");
  assert.equal(chipsDrawn, 0, "not built again");
  assert.match(page.all(chips).find((node) => node.dataset.id === gone).className, /\bused\b/, gone);
  // The page's colors are written when what they are made from changes, and only then.
  page.run("render()");
  assert.equal(page.run("paints"), 0, "a state that changes nothing");
  page.run("var before = S; S = { ...S, pageTheme: 'night' }; render();");
  assert.ok(page.run("paints") > 0, "another theme");
  page.run("paints = 0; S = before; render();");
  assert.ok(page.run("paints") > 0, "and back");
  // A state that changes nothing writes no text: a text written anew is laid out and drawn again.
  const labels = ["title", "restore", "undo", "layout-title", "tray-title", "tray-count", "fill-label", "effects-label"].map((id) => page.element(id));
  let written = 0;
  for (const node of labels) { let text = node.textContent; Object.defineProperty(node, "textContent", { get: () => text, set: (next) => { written += 1; text = next; } }); }
  page.run("render()");
  assert.equal(written, 0);
  // The theme card draws in solid colors, as the rest of the page does.
  page.run("openThemes()");
  const minis = page.all(page.element("theme-list")).filter((node) => node.className === "theme-mini");
  assert.equal(minis.length, PAGE_THEME_CHOICES.length + 1, "one per theme, two for Auto");
  for (const mini of minis) assert.doesNotMatch(mini.style.background, /gradient/);
});

// The card closes on the click; the page stays in the theme clicked, not the one saved before it, until Pi says it is saved.
// A drag holds the rows as they were, and the library with them: a module could be faded there and missing from the
// rows, or the other way round.
test("frames that come during a drag change neither the rows nor the library; when it ends, both follow the last one", () => {
  const settings = { ...DEFAULTS, effects: { ...DEFAULTS.effects, border: true } };
  const frame = frameNow(inputs(settings));
  const state = stateOf(inputs(settings));
  const page = pageDom({ ...state, frame });
  page.run("document.querySelectorAll = (selector) => (selector === '.row' ? [...$('above').children, ...$('below').children] : [])");
  page.dispatch("frame", frame);
  const chips = page.element("tray-chips");
  const gone = frame.rows.flat().find((run) => run.id).id;
  const without = { ...frame, rows: frame.rows.map((row) => row.filter((run) => run.id !== gone)) };
  const chipOf = (id) => page.all(chips).find((node) => node.dataset && node.dataset.id === id);
  const faded = () => chipOf(gone).className.includes("used");
  const inRows = () => [...page.all(page.element("above")), ...page.all(page.element("below"))].some((node) => node.dataset && node.dataset.id === gone && (node.className || "").includes("mod"));
  assert.ok(faded() && inRows(), `${gone}: in a row, faded in the library`);
  const built = chips.dataset.key;
  page.run("dragging = { id: 'x', ghost: { remove() {} } }");
  page.dispatch("frame", without);
  // A state while it lasts (from the terminal, another window) holds them too.
  page.dispatch("state", { ...state, canUndo: !state.canUndo });
  assert.ok(inRows() && chips.dataset.key === built, "not yet");
  page.run("endDrag(false)");
  assert.ok(!inRows(), "the drag ended without a drop: the rows as the last frame draws them");
  assert.ok(faded(), "in a row still, with no room: faded in the library");
  // Gone and back during a drag: at its end, in a row again.
  page.run("dragging = { id: 'x', ghost: { remove() {} } }");
  page.dispatch("frame", frame);
  page.dispatch("state", { ...state });
  page.dispatch("frame", without);
  page.dispatch("frame", frame);
  page.run("endDrag(false)");
  assert.ok(faded() && inRows(), "back where it was");
  // A state that changes what the library holds, the footer drawn the same: followed at the end too.
  const other = page.all(chips).find((node) => node.dataset && node.dataset.id && node.dataset.id !== gone).dataset.id;
  page.run("dragging = { id: 'x', ghost: { remove() {} } }");
  page.dispatch("state", { ...state, modules: state.modules.filter((one) => one.id !== other) });
  assert.ok(page.all(chips).some((node) => node.dataset && node.dataset.id === other), "not yet");
  page.run("endDrag(false)");
  assert.ok(!page.all(chips).some((node) => node.dataset && node.dataset.id === other), other);
});

// A module the session has nothing for is drawn from the sample, outlined: the outline follows when that changes, even
// when its text stays the same.
test("a row is drawn again when which of its modules are sample changes, its text the same", () => {
  const frame = frameNow(inputs(DEFAULTS));
  const state = stateOf(inputs(DEFAULTS));
  const id = frame.rows.flat().find((run) => run.id).id;
  const page = pageDom({ ...state, frame });
  page.run("document.querySelectorAll = (selector) => (selector === '.row' ? [...$('above').children, ...$('below').children] : [])");
  page.dispatch("frame", { ...frame, sampled: [id] });
  const marked = () => page.all(page.element("below")).concat(page.all(page.element("above"))).filter((node) => node.dataset && node.dataset.id === id).map((node) => node.className);
  assert.ok(marked().some((name) => name.includes("sample")), marked().join());
  // The frame itself says it: no new state is needed, which comes less often.
  page.dispatch("frame", { ...frame, sampled: [] });
  assert.ok(marked().length && !marked().some((name) => name.includes("sample")), marked().join());
});

test("the tip of a status with nothing to show says so, and never that there is no room for it", () => {
  const noteOn = (input, id) => {
    const page = pageDom({ ...stateOf(input), frame: frameNow(input) });
    const chip = { dataset: { id }, getBoundingClientRect: () => ({ left: 0, top: 300, width: 100, height: 30, right: 100, bottom: 330 }), closest: (selector) => (selector === ".segmented" ? null : chip) };
    page.set("getComputedStyle", () => ({ boxShadow: "none" }));
    page.set("target", chip);
    page.run("document.elementFromPoint = () => target; tipKey = keyOf(target); showTip()");
    return page.all(page.element("tip")).filter((node) => node.className === "tip-note").map((node) => node.textContent);
  };
  assert.deepEqual(noteOn(quiet(), "status.todo"), [words.web.sampleNote], "in no row");
  assert.deepEqual(noteOn(quiet(placing("status.todo")), "status.todo"), [words.web.sampleNote]);
  assert.deepEqual(noteOn(quiet({ ...placing("status.todo"), sampleData: false }), "status.todo"), [words.web.sampleOffNote]);
  assert.deepEqual(noteOn(quiet(placing("status.gone")), "status.gone"), [words.web.emptyNote]);
  const long = { snapshot: { ...SAMPLE, statuses: [{ key: "first", text: "first ".repeat(20) }, { key: "todo", text: "todo 3/7 ".repeat(20) }] }, width: 80 };
  assert.deepEqual(noteOn(quiet(placing("status.first", "status.todo"), long), "status.todo"), [words.web.noRoomNote]);
});

test("a look's own sample goes with it: the footer as saved is faded as its own frame says", () => {
  const input = quiet(placing("status.todo"));
  const frame = frameNow(input);
  const page = pageDom({ ...stateOf(input), frame });
  page.dispatch("frame", frame);
  page.run("S.frame = { ...S.frame, sampled: [] }; S.sampled = []; showSaved()");
  assert.equal(page.run("S.sampled.includes('status.todo')"), true);
});

test("a tip for a button in a group stands over that button, clear of the group's outline; it goes when anything scrolls", () => {
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const group = { getBoundingClientRect: () => box(0, 300, 1000, 40) };
  const button = { dataset: { tip: "Minimal" }, getBoundingClientRect: () => box(500, 304, 100, 32), closest: (selector) => (selector === ".segmented" ? group : button) };
  page.run("$('tip')");
  const tip = page.element("tip");
  tip.offsetWidth = 200;
  tip.offsetHeight = 40;
  page.set("getComputedStyle", () => ({ boxShadow: "none" }));
  page.set("target", button);
  page.run("document.elementFromPoint = () => target; tipKey = 'tip:Minimal'; showTip()");
  assert.equal(tip.hidden, false);
  assert.equal(tip.style.left, "450px", "centered on the button, not on the group");
  assert.equal(tip.style.top, "250px", "above the group's outline");
  page.handlers.get("document scroll")();
  assert.equal(tip.hidden, true);
});

// Measured in Chrome before: at 700 px the card stood 46 px past the window's left edge, and in a short window past its
// bottom, with nothing to scroll.
test("the theme card stays inside the window: moved right and narrowed when narrow, scrolling when short", () => {
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  page.run("$('themes')");
  const card = page.element("themes");
  // The same style through every round: what one window size set is taken back at the next opening.
  card.style = { setProperty() {} };
  const place = (width, height, pick) => {
    page.run(`window.innerWidth = ${width}; window.innerHeight = ${height}`);
    card.parentElement = { getBoundingClientRect: () => ({ left: pick.right - 140, right: pick.right, top: pick.top, bottom: pick.top + 40, width: 140, height: 40 }) };
    card.offsetWidth = 492;
    card.offsetHeight = 391;
    card.offsetTop = 54;
    page.run("closeThemes(); openThemes()");
    // What it sets: a value of its own, not one taken back.
    return Object.fromEntries(Object.entries(card.style).filter(([, value]) => typeof value === "string" && value));
  };
  assert.deepEqual(Object.keys(place(1440, 900, { right: 1174, top: 9 })), [], "room enough: as drawn");
  const narrow = place(700, 900, { right: 446, top: 66 });
  assert.equal(narrow.right, "-58px", "its left edge 12 px inside the window");
  assert.equal(narrow.width, undefined);
  const narrower = place(400, 900, { right: 250, top: 66 });
  assert.equal(narrower.width, "376px");
  assert.equal(narrower.right, "-138px");
  const short = place(1440, 420, { right: 1174, top: 9 });
  assert.equal(short.maxHeight, `${420 - 9 - 54 - 12}px`);
  assert.equal(short.overflowY, "auto");
  assert.deepEqual(Object.keys(place(1440, 900, { right: 1174, top: 9 })), [], "wide and tall again: as drawn");
});

test("in a card that scrolls, the theme in use is scrolled into view when it gets the focus", () => {
  const page = pageDom({ ...stateOf(inputs({ ...DEFAULTS, pageTheme: "ember" })), frame: frameNow(inputs(DEFAULTS)) });
  page.run("$('themes')");
  const card = page.element("themes");
  card.offsetWidth = 492;
  card.offsetHeight = 391;
  card.offsetTop = 54;
  page.run("window.innerHeight = 300");
  const ember = page.all(page.element("theme-list")).find((node) => node.dataset.theme === "ember");
  let seen = 0;
  ember.scrollIntoView = () => { seen += 1; };
  page.run("openThemes()");
  assert.equal(seen, 1);
  page.run("closeThemes(); window.innerHeight = 900; openThemes()");
  assert.equal(seen, 1, "a card that does not scroll is not scrolled");
});

test("a drag whose release the page was not told of (outside the window) ends at the next move, dropping nothing", () => {
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  page.run("var ended = []; beginDrag = () => { dragging = {}; }; dragTo = () => {}; endDrag = (dropped) => { dragging = undefined; ended.push(dropped); }; openInspector = () => { ended.push('opened'); };");
  const node = page.run("var node = document.createElement('span'); wireDrag(node, 'cwd'); node");
  node.listeners.pointerdown[0]({ button: 0, pointerId: 1, clientX: 0, clientY: 0, preventDefault() {} });
  page.handlers.get("window pointermove")({ pointerId: 1, clientX: 40, clientY: 0, buttons: 1 });
  // Another pointer (a mouse beside the finger) does nothing to it.
  page.handlers.get("window pointermove")({ pointerId: 2, clientX: 50, clientY: 0, buttons: 0 });
  page.handlers.get("window pointerup")({ pointerId: 2, type: "pointerup" });
  assert.equal(page.run("ended.join()"), "");
  page.handlers.get("window pointermove")({ pointerId: 1, clientX: 60, clientY: 0, buttons: 0 });
  assert.equal(page.run("ended.join()"), "false");
  page.run("ended = []");
  node.listeners.pointerdown[0]({ button: 0, clientX: 0, clientY: 0, preventDefault() {} });
  page.handlers.get("window pointermove")({ clientX: 1, clientY: 0, buttons: 0 });
  assert.equal(page.run("ended.join()"), "", "not moved yet: no drag, and no click either");
  // A press the browser takes back before it moved is no click either.
  node.listeners.pointerdown[0]({ button: 0, clientX: 0, clientY: 0, preventDefault() {} });
  page.handlers.get("window pointercancel")({ type: "pointercancel" });
  assert.equal(page.run("ended.join()"), "");
});

test("a state that changes the rows ends a drag, dropping nothing: it was aimed at the rows drawn when it began", () => {
  const settings = { ...DEFAULTS, rows: [...DEFAULTS.rows, { left: ["cwd"], right: [] }] };
  const state = stateOf(inputs(settings));
  const page = pageDom({ ...state, frame: frameNow(inputs(settings)) });
  page.run("var stopped = 0; dragging = { id: 'cwd', ghost: { remove() {} }, stop: () => { stopped += 1; } }");
  page.dispatch("state", { ...state, canUndo: !state.canUndo });
  assert.equal(page.run("dragging === undefined"), false, "a state with the same rows: the drag goes on");
  page.dispatch("state", stateOf(inputs(DEFAULTS)));
  assert.equal(page.run("dragging"), undefined);
  assert.equal(page.run("stopped"), 1, "the pointer's moves are no longer the drag's");
  assert.deepEqual(page.sent(), [], "nothing dropped");
});

// The first paint comes before Pi's state: in the default theme's colors, or the page goes from dark to light as it opens.
test("before Pi's state comes, the page is drawn in Peach, the default theme", () => {
  const css = readFileSync(join(import.meta.dirname, "../web/page/page.css"), "utf8");
  const html = readFileSync(join(import.meta.dirname, "../web/page/index.html"), "utf8");
  assert.match(html, /<html lang="en" data-light>/);
  const first = Object.fromEntries([...css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {"))).matchAll(/--([\w-]+): ([^;]+);/g)].map(([, key, value]) => [key, value]));
  const page = pageWith(stateOf(inputs(DEFAULTS)));
  page.run(`theme = ${JSON.stringify(PAGE_THEMES.peach)}`);
  const peach = JSON.parse(page.run("JSON.stringify(paletteOf(S.surround, theme))"));
  // Pi's colors (the screen's ground and what stands on it) are Pi's until its state comes.
  for (const key of ["ground", "pi-accent", "pi-text", "pi-muted", "border"]) delete peach[key];
  for (const [key, value] of Object.entries(peach)) assert.equal(first[key], value, `--${key}`);
});

// The card stays open after a click, as every choice on the page.
test("a theme clicked is saved and the card stays open; Pi's state marks it and colors the page, the tiles kept", async () => {
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  page.run("openThemes()");
  const tile = (name) => page.all(page.element("theme-list")).find((node) => node.dataset.theme === name);
  const night = tile("night");
  const colors = page.run("painted");
  night.onclick();
  await until(() => page.sent().length === 1, "the save sent");
  assert.deepEqual(page.sent(), [{ type: "pageTheme", theme: "night" }]);
  assert.equal(page.element("themes").hidden, false, "the card stays open");
  assert.deepEqual([page.run("painted"), night.attributes["aria-checked"]], [colors, "false"], "in use only when Pi says so");
  page.dispatch("state", stateOf(inputs({ ...DEFAULTS, pageTheme: "night" })));
  assert.notEqual(page.run("painted"), colors, "in its colors");
  assert.equal(tile("night"), night, "the same tiles: the one with the focus keeps it");
  assert.equal(night.attributes["aria-checked"], "true");
  assert.equal(tile("peach").attributes["aria-checked"], "false");
  // A click on the theme in use is sent too: what the page shows as in use may be on its way out. So is one on the
  // preset or the padding in use.
  night.onclick();
  await until(() => page.sent().length === 2, "sent again");
  preset(page, "balanced").onclick();
  await until(() => page.sent().length === 3, "the preset in use");
  page.element("paddings").children.find((one) => one.attributes["aria-checked"] === "true").onclick();
  await until(() => page.sent().length === 4, "the padding in use");
  assert.deepEqual(page.sent().slice(2).map((one) => one.type), ["use", "padding"]);
});

// Two changes sent at once could be saved in another order than they were made: one after another, for every change.
test("the page's changes go to Pi one after another: each waits for the one before it to be answered, even a failed one", async () => {
  const answers = [];
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) }, (url) => (url === "act" ? new Promise((done) => answers.push(done)) : { ok: true, status: 200, json: async () => ({ ok: true }) }));
  const first = page.run("act({ type: 'use', name: 'minimal' })");
  const second = page.run("act({ type: 'padding', padding: 2 })");
  await until(() => answers.length === 1, "the first sent");
  assert.deepEqual(page.sent().map((one) => one.type), ["use"], "the second waits");
  answers[0]({ ok: true, status: 200, json: async () => ({ ok: false, why: "no" }) });
  assert.equal(await first, false, "the first's caller gets its own answer");
  await until(() => answers.length === 2, "the second sent after the first failed");
  assert.deepEqual(page.sent().map((one) => one.type), ["use", "padding"]);
  answers[1]({ ok: true, status: 200, json: async () => ({ ok: true, changed: true }) });
  assert.equal(await second, true);
});

test("Saved shows for a change, not for a choice already in use, whose answer says nothing changed", async () => {
  let changed = false;
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) }, () => ({ ok: true, status: 200, json: async () => ({ ok: true, changed }) }));
  page.run("$('saved')");
  const saved = page.element("saved");
  const flashed = [];
  saved.classList.add = (name) => flashed.push(name);
  await page.run("act({ type: 'padding', padding: 1 })");
  assert.deepEqual(flashed, []);
  changed = true;
  await page.run("act({ type: 'padding', padding: 2 })");
  assert.deepEqual(flashed, ["on"]);
});

// A choice already in use, or inherited from the preset, leaves the file as it is: no key written for it, and the Undo
// of the change before it stays. A file that does not read is still written, so a choice can put it right.
test("a choice already in use writes nothing, in a file or none, and keeps the Undo before it", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  const same = [{ type: "use", name: "balanced" }, { type: "join", join: DEFAULT_JOIN }, { type: "ends", side: "outer", end: DEFAULT_END }, { type: "palette", palette: DEFAULTS.palette }, { type: "padding", padding: DEFAULTS.padding }, { type: "fill", fill: DEFAULTS.fill ?? null }, { type: "pageTheme", theme: "peach" },
    ...Object.entries(DEFAULTS.effects).map(([name, on]) => ({ type: "switch", name, on })), { type: "color", id: "cwd", color: null, block: null }, { type: "effect", id: "cwd", effect: null }, { type: "restoreModule", id: "cwd" }];
  for (const action of same) {
    assert.equal(session.host.text(), undefined, "no file yet");
    assert.equal(JSON.stringify(await a.run(`sendChange(${JSON.stringify(action)})`)), "true", JSON.stringify(action));
    assert.equal(session.host.text(), undefined, `${JSON.stringify(action)}: still no file`);
  }
  await a.run("act({ type: 'padding', padding: 2 })");
  const file = session.host.text();
  for (const action of [...same.filter((one) => one.type !== "padding"), { type: "padding", padding: 2 }]) {
    const answer = session.send("act", { page: a.run("PAGE"), action });
    assert.deepEqual(await answer.json(), { ok: true, changed: false }, JSON.stringify(action));
    assert.equal(session.host.text(), file, `${JSON.stringify(action)}: the file as it was`);
  }
  await a.element("undo").onclick();
  assert.deepEqual(session.host.saved(), {}, "the Undo of the padding change");
  // A file that says a preset no one has: a click on Balanced puts it right.
  session.host.write('{"use":"foo"}');
  const fixed = session.send("act", { page: a.run("PAGE"), action: { type: "use", name: "balanced" } });
  assert.equal((await fixed.json()).ok, true);
  assert.deepEqual(session.host.saved(), { use: "balanced" });
});

test("one press at a time: a new press, from any pointer, ends the one before it without dropping it", () => {
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  page.run("var opened = []; var ended = []; beginDrag = () => { dragging = {}; }; dragTo = () => {}; endDrag = (dropped) => { if (dragging && dragging.stop) dragging.stop(); dragging = undefined; ended.push(dropped); }; openInspector = (id) => { opened.push(id); };");
  const first = page.run("var first = document.createElement('span'); wireDrag(first, 'cwd'); first");
  const second = page.run("var second = document.createElement('span'); wireDrag(second, 'model'); second");
  const press = (node, pointerId) => node.listeners.pointerdown[0]({ button: 0, pointerId, clientX: 0, clientY: 0, preventDefault() {} });
  press(first, 1);
  page.handlers.get("window pointerup")({ pointerId: 2, type: "pointerup" });
  assert.equal(page.run("opened.join()"), "", "another pointer's release is not this press's");
  page.handlers.get("window pointerup")({ pointerId: 1, type: "pointerup" });
  assert.equal(page.run("opened.join()"), "cwd", "the press is a click");
  assert.equal(page.run("pressing"), undefined, "and lets go of the pointer");
  // A press whose release the page never heard of (let go in another app), then a finger: the finger's press is its own.
  press(first, 1);
  press(second, 2);
  assert.equal(page.run("pressing.pointerId"), 2);
  page.handlers.get("window pointerup")({ pointerId: 1, type: "pointerup" });
  assert.equal(page.run("opened.join()"), "cwd", "the old press is over: its release opens nothing");
  page.handlers.get("window pointerup")({ pointerId: 2, type: "pointerup" });
  assert.equal(page.run("opened.join()"), "cwd,model");
  // A release the page was never told of: the same pointer pressing again takes over, a drag in progress ends.
  press(first, 1);
  page.handlers.get("window pointermove")({ pointerId: 1, clientX: 40, clientY: 0, buttons: 1 });
  assert.equal(page.run("dragging !== undefined"), true);
  press(second, 3);
  assert.equal(page.run("ended.join()"), "false", "the old drag ends, dropping nothing");
  page.handlers.get("window pointerup")({ pointerId: 3, type: "pointerup" });
  assert.equal(page.run("opened.join()"), "cwd,model,model", "the new press is its own click");
});

// The class, not each group: a radio group with its own "already chosen" test would drop the last click of two made
// before the first is answered.
test("every choice on the page is sent when clicked, the one in use too, in the side panel and in each module's page", async () => {
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) }, (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith("variants") ? null : { ok: true, changed: false }) }));
  const inUse = (root) => page.all(root).filter((one) => one.attributes.role === "radio" && one.attributes["aria-checked"] === "true" && typeof one.onclick === "function");
  const clickAll = async (root, where) => {
    const radios = inUse(root);
    for (const radio of radios) {
      const sent = page.sent().length;
      await radio.onclick();
      await until(() => page.sent().length === sent + 1, `${where}: ${radio.textContent} sent`);
    }
    return radios.length;
  };
  page.run("openThemes()");
  // Moods only filter the list: nothing to send.
  page.element("moods").children.forEach((one) => { one.onclick = undefined; });
  let clicked = await clickAll(page.element("panel"), "panel") + await clickAll(page.element("themes"), "themes");
  for (const id of page.run("S.modules.map((one) => one.id)")) {
    await page.run(`openInspector(${JSON.stringify(id)})`);
    clicked += await clickAll(page.element("inspector"), id);
  }
  const levels = page.run("S.modules.filter((one) => one.options && one.options.includes('levels')).length");
  const states = page.run("S.modules.filter((one) => one.stateEffects && one.stateEffects.length).length");
  assert.ok(levels > 0 && states > 0, "the thinking levels and the state effects are among them");
  assert.ok(clicked > 20, `${clicked} choices in use clicked`);
});

test("Restore takes out a value pinned by an earlier change, the same as the preset's: the file changes, with Undo", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  const preset = DEFAULTS.padding;
  await a.run(`act({ type: 'padding', padding: ${preset === 2 ? 1 : 2} })`);
  await a.run(`act({ type: 'padding', padding: ${preset} })`);
  assert.equal(session.host.saved().presets.balanced.padding, preset, "pinned");
  await a.element("restore").onclick();
  assert.deepEqual(session.host.saved(), {}, "taken out");
  assert.equal(a.element("toast-undo").hidden, false);
  // Restore again: nothing changes, and the notice of the first, with its Undo, stays.
  await a.element("restore").onclick();
  assert.equal(a.element("toast-undo").hidden, false, "the first Restore's Undo is still offered");
  await a.element("toast-undo").onclick();
  await until(() => session.host.saved().presets !== undefined, "undone");
  assert.equal(session.host.saved().presets.balanced.padding, preset, "the pinned value back");
});

test("a row is aimed at as drawn: a state that changed the rows, before its footer comes, does not move the aim", async () => {
  const three = { ...DEFAULTS, rows: [{ left: ["cwd"], right: [] }, { left: ["model"], right: [] }, { left: ["context"], right: ["*"] }] };
  const page = pageDom({ ...stateOf(inputs(three)), frame: frameNow(inputs(three)) });
  page.dispatch("frame", frameNow(inputs(three)));
  const two = { ...three, rows: [three.rows[1], three.rows[2]] };
  page.dispatch("state", stateOf(inputs(two)));
  // Still the three rows drawn: the second one's × is about `model`.
  const remove = page.all(page.element("below")).concat(page.all(page.element("above"))).filter((one) => one.className === "row-remove")[1];
  remove.onclick();
  await until(() => page.sent().length === 1, "sent");
  assert.equal(page.sent().at(-1).aimed, rowKey(three.rows[1]));
  // A drag that starts now keeps the rows drawn when it started, for what the pointer is over and what is sent,
  // whatever footer comes while it lasts.
  page.run("beginDrag(document.createElement('span'), 'speed')");
  page.dispatch("frame", frameNow(inputs(two)));
  assert.equal(page.run("dragging.drawn.keys[1]"), rowKey(three.rows[1]), "the drag's rows: those it started over");
  assert.equal(page.run("drawnNow().keys[0]"), rowKey(two.rows[0]), "the page's: the footer drawn from the new state");
  // Over the third row drawn, which the saved rows no longer have: aimed as drawn.
  const third = page.all(page.element("below")).concat(page.all(page.element("above"))).find((one) => one.dataset && one.dataset.row === "2");
  page.run("(row) => aimAtRow(row, 0)")(third);
  assert.deepEqual(JSON.parse(JSON.stringify(page.run("dragging.target"))), { row: 2, side: "right", index: 1 }, "after `*`, the drawn row's one item on the right (no sizes here: the pointer is past the middle)");
  page.run("clearTarget()");
  page.run("dragging.target = { row: 1, side: 'left', index: 0 }; endDrag(true);");
  await until(() => page.sent().length === 2, "the drop sent");
  assert.equal(page.sent().at(-1).aimed, rowKey(three.rows[1]), "aimed at model's row, as drawn: Pi refuses it, as that row is gone");
});

test("a row is aimed at as drawn while a slider moves too: rows changed elsewhere do not move the aim before they are drawn", async () => {
  const three = { ...DEFAULTS, rows: [{ left: ["cwd"], right: [] }, { left: ["model"], right: [] }, { left: ["context"], right: ["*"] }] };
  const two = { ...three, rows: [three.rows[1], three.rows[2]] };
  const page = pageDom({ ...stateOf(inputs(three)), frame: frameNow(inputs(three)) });
  page.dispatch("frame", frameNow(inputs(three)));
  page.run("setLook({ action: { type: 'fillColor', fill: 'soft', set: { saturation: 5 } } })");
  const seq = page.run("looking.seq");
  page.dispatch("frame", { seq, ...frameNow(inputs(three)) });
  const aimed = async (at, count) => {
    page.all(page.element("below")).concat(page.all(page.element("above"))).filter((one) => one.className === "row-remove")[at].onclick();
    await until(() => page.sent().length === count, "sent");
    return page.sent().at(-1).aimed;
  };
  // Another window takes the first row out. The page gets the saved footer, but still shows the slider's, of three rows.
  page.dispatch("state", stateOf(inputs(two)));
  page.dispatch("frame", frameNow(inputs(two)));
  assert.equal(await aimed(1, 1), rowKey(three.rows[1]), "model's row, as drawn: Pi refuses it");
  page.dispatch("frame", { seq, ...frameNow(inputs(two)) });
  assert.equal(await aimed(1, 2), rowKey(two.rows[1]), "drawn anew: context's row");
});

test("what follows the footer is called so in each of a module's effect choices; its text color, which does not, is not", () => {
  const open = (id) => {
    const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
    page.run(`open = { id: ${JSON.stringify(id)}, drafts: {} }; drawInspector();`);
    const field = (title) => page.all(page.element("inspector")).find((one) => one.className === "field" && page.all(one).some((part) => part.textContent === title));
    return (title) => page.all(field(title)).filter((one) => one.attributes?.role === "radio").map((one) => one.textContent || page.all(one).at(-1).textContent);
  };
  const { sameAsFooter, effect, stateEffects, textColor, levels, on, off } = words.web;
  const { asDefault } = words.menu;
  const context = open("context");
  assert.equal(context(effect)[0], sameAsFooter);
  assert.deepEqual(context(stateEffects), [sameAsFooter, on, off]);
  assert.equal(context(textColor)[0], asDefault, "a readable color, not one of the footer's");
  const levelChoices = open("thinking")(levels);
  assert.equal(levelChoices[0], sameAsFooter);
  assert.ok(!levelChoices.includes(asDefault));
});

test("a thinking level with no effect of its own follows the footer's effects", () => {
  const drawn = (level, effects) => {
    const settings = { ...DEFAULTS, rows: [{ left: ["thinking"], right: [] }], effects: { ...DEFAULTS.effects, ...effects } };
    const at = (frame) => frameNow({ ...inputs(settings, { ...SAMPLE, thinking: level, busy: true }), at: frame * 80 }).rows.flat().filter((run) => run.id === "thinking").map((run) => run.fg).join();
    const [first, later] = [at(0), at(40)];
    return new Set(first.split(",")).size < 3 ? "plain" : first === later ? "rainbow" : "flowing";
  };
  assert.equal(drawn("high", { rainbow: true, flow: true }), "flowing");
  assert.equal(drawn("high", { rainbow: true, flow: false }), "rainbow");
  assert.equal(drawn("high", { rainbow: false, flow: true }), "plain");
  assert.equal(drawn("medium", { rainbow: true, flow: true }), "plain");
});

// What a change that writes nothing is depends on what it is for: a choice, the settings in use as they are; a change
// that takes back earlier ones, the file as it is, as a value it takes out or puts back can be the preset's own.
test("a choice is the same when the settings are; Restore only when the file is: a pinned value or Custom's start", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  // Peach written by hand, a change, then Peach clicked: the settings are as they were, so the change's Undo stays.
  session.host.write('{"pageTheme":"peach"}');
  await a.run(`act({ type: 'padding', padding: ${DEFAULTS.padding === 2 ? 1 : 2} })`);
  const file = session.host.text();
  const answer = session.send("act", { page: a.run("PAGE"), action: { type: "pageTheme", theme: "peach" } });
  assert.deepEqual(await answer.json(), { ok: true, changed: false });
  assert.equal(session.host.text(), file);
  await a.element("undo").onclick();
  assert.deepEqual(session.host.saved(), { pageTheme: "peach" }, "the padding change taken back");
  // Custom started from Balanced with its padding pinned, changed since: Restore puts the pin back, a change of its own.
  const start = { padding: DEFAULTS.padding };
  session.host.write(JSON.stringify({ use: "custom", presets: { custom: { from: "balanced", start } } }));
  await a.element("restore").onclick();
  assert.deepEqual(session.host.saved().presets.custom, { from: "balanced", ...start, start });
  assert.equal(a.element("toast-undo").hidden, false, "with Undo");
});

test("a module and a chip are dragged by a finger too, and a swipe that starts on one still scrolls the page", () => {
  // The browser may pan from them (a swipe scrolls); no text is selected and no menu opens on a long press.
  const css = readFileSync(join(import.meta.dirname, "../web/page/page.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const selector of [".mod", ".chip"]) {
    const bodies = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, one]) => one.split(",").map((part) => part.trim()).includes(selector)).map(([, , body]) => body).join(";");
    assert.match(bodies, /touch-action:\s*manipulation/, selector);
    assert.doesNotMatch(bodies, /touch-action:\s*none/, selector);
    assert.match(bodies, /(^|;)\s*user-select:\s*none/, selector);
    assert.match(bodies, /-webkit-touch-callout:\s*none/, selector);
  }
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  page.run("var opened = []; var ended = []; var begun = []; beginDrag = (node, id) => { dragging = {}; begun.push(id); }; dragTo = () => {}; endDrag = (dropped) => { if (dragging && dragging.stop) dragging.stop(); dragging = undefined; ended.push(dropped); }; openInspector = (id) => { opened.push(id); };");
  // The hold, as the page's own timer: run when the test says the finger held long enough.
  let held = [];
  page.set("setTimeout", (run, ms) => { held.push({ run, ms }); return held.length; });
  page.set("clearTimeout", (handle) => { if (held[handle - 1]) held[handle - 1].run = undefined; });
  const hold = () => { const last = held.at(-1); assert.equal(last.ms, page.run("HOLD_MS")); last.run?.(); };
  const node = page.run("var mod = document.createElement('span'); wireDrag(mod, 'cwd'); mod");
  const press = (pointerType, x = 0) => node.listeners.pointerdown[0]({ button: 0, pointerId: 1, pointerType, clientX: x, clientY: 0, preventDefault() {} });
  const moveTo = (x) => page.handlers.get("window pointermove")({ pointerId: 1, clientX: x, clientY: 0, buttons: 1 });
  const release = (type = "pointerup") => page.handlers.get("window pointerup")({ pointerId: 1, type });
  const touchMove = () => { let prevented = false; node.listeners.touchmove[0]({ cancelable: true, preventDefault() { prevented = true; } }); return prevented; };
  // A swipe: the finger moves before it has held. No drag, no click, and the page's scroll is not stopped.
  press("touch");
  moveTo(30);
  assert.equal(touchMove(), false, "the page scrolls");
  hold();
  release("pointercancel");
  assert.deepEqual([page.run("begun.length"), page.run("opened.length"), page.run("pressing")], [0, 0, undefined], "no drag, no click, the press let go");
  // A tap: let go before the hold, where it pressed.
  held = [];
  press("touch");
  release();
  hold();
  assert.equal(page.run("opened.join()"), "cwd");
  assert.equal(page.run("begun.length"), 0, "the hold ended with the press");
  // Held: the drag begins where the finger is, and the page no longer scrolls with it. Moved and let go, it drops.
  press("touch");
  assert.equal(page.run("begun.length"), 0, "not before the hold");
  hold();
  assert.equal(page.run("begun.join()"), "cwd");
  assert.equal(touchMove(), true, "the drag, not the page, takes the finger's moves");
  moveTo(40);
  release();
  assert.equal(page.run("ended.join()"), "true");
  // Held and let go where it pressed: nothing dropped, and no click.
  press("touch");
  hold();
  moveTo(2);
  release();
  assert.deepEqual([page.run("ended.join()"), page.run("opened.join()")], ["true,false", "cwd"]);
  // A mouse drags at once, with no hold.
  held = [];
  press("mouse");
  moveTo(10);
  assert.deepEqual([held.length, page.run("begun.length")], [0, 3]);
  release();
  assert.equal(page.run("ended.join()"), "true,false,true");
});

/** Three status texts side by side in one color, their text in a dark color of the user's own, on a light terminal. */
const STATUS_IDS = ["status.one", "status.two", "status.three"];
const PICKED = { color: "green", text: "#1e252a" };
const statusInputs = (over = {}) => ({
  ...inputs({ ...DEFAULTS, join: "flame", palette: "tokyo-night", rows: [{ left: ["cwd"], right: STATUS_IDS }], styles: Object.fromEntries(STATUS_IDS.map((id) => [id, PICKED])), ...over },
    { ...SAMPLE, statuses: STATUS_IDS.map((id) => ({ key: id.slice("status.".length), text: `${id} on` })) }),
  theme: loadThemeFromPath(join(THEMES, "light.json"), "truecolor"),
});

test("a picked text color is hard to read only where it is, on the block as drawn: in a solid fill and the default one, never with text only", () => {
  const hard = (over) => unreadableNow(statusInputs(over)).sort();
  assert.deepEqual(hard({ fill: "soft" }), []);
  assert.deepEqual(hard({ fill: "solid" }), [...STATUS_IDS].sort());
  assert.deepEqual(hard({}), [...STATUS_IDS].sort(), "the default fill gives connected modules a full block on a light terminal");
  // White on white has no block to be read on, and is not judged; a block of the module's own is.
  const white = Object.fromEntries(STATUS_IDS.map((id) => [id, { text: "#ffffff" }]));
  assert.deepEqual(hard({ fill: "text", styles: white }), []);
  assert.deepEqual(hard({ join: "space", styles: white }), [], "the default fill with separate modules has no blocks");
  assert.deepEqual(hard({ fill: "text", styles: { ...white, "status.one": { text: "#ffffff", block: "soft" } } }), ["status.one"]);
  assert.deepEqual(hard({ fill: "soft", styles: white }), [...STATUS_IDS].sort());
  // A rainbow has its own colors, and the color the footer picks reads.
  assert.deepEqual(hard({ fill: "solid", styles: Object.fromEntries(STATUS_IDS.map((id) => [id, { color: "green" }])) }), []);
  assert.deepEqual(hard({ fill: "solid", hide: STATUS_IDS }), [], "not drawn, not judged");
  // A Pi theme can give its colors as numbers of the 256.
  const base = statusInputs({ fill: "solid", styles: { "status.one": { color: "#ffffff", text: "text" } } });
  const numbered = Object.create(base.theme, { colors: { value: { ...base.theme.colors, text: indexedColor(231) } } });
  assert.deepEqual(unreadableNow({ ...base, theme: numbered }), ["status.one"]);
});

test("a change asks about the text colors it made hard to read, not about those that were, unless the color is new", () => {
  const ids = (before, after) => newlyUnreadable(statusInputs(before), statusInputs(after)).map((one) => one.id).sort();
  assert.deepEqual(ids({ fill: "soft" }, { fill: "solid" }), [...STATUS_IDS].sort());
  assert.deepEqual(newlyUnreadable(statusInputs({ fill: "soft" }), statusInputs({ fill: "solid" }))[0], { id: "status.one", color: PICKED.text });
  assert.deepEqual(ids({ fill: "solid" }, { fill: "solid", padding: 2 }), []);
  const styles = { ...statusInputs().settings.styles, "status.two": { ...PICKED, text: "#000000" } };
  assert.deepEqual(ids({ fill: "solid" }, { fill: "solid", styles }), ["status.two"]);
});

test("adjusting takes only the picked text colors out, and in every fill the text then reads", () => {
  const given = statusInputs({ fill: "solid", styles: { "status.one": PICKED, "status.two": { text: "#1e252a" }, cwd: { text: "red" } } });
  const modules = ["status.one", "status.two"].map((id) => ({ id, color: "#1e252a" }));
  const action = readAction({ type: "readableText", modules: [...modules, { id: "cwd", color: "blue" }] });
  const { change } = changeFor(action, given.settings);
  const document = { presets: { [given.settings.use]: {} } };
  change(document);
  assert.deepEqual(document.presets[given.settings.use].styles, { "status.one": { color: "green" }, cwd: { text: "red" } }, "a color set since the question stays");
  for (const wrong of [undefined, "status.one", [], [1], [{ id: "status.one" }], [{ id: "", color: "red" }], [{ id: "status.one", color: "no color" }]]) assert.equal(readAction({ type: "readableText", modules: wrong }), undefined, JSON.stringify(wrong));
  // The text is then read off the drawing: `unreadable` judges picked colors only.
  for (const theme of ["dark", "light"]) for (const fill of [undefined, "soft", "solid"]) for (const fillColor of [undefined, { color: "gray" }]) for (const palette of ["tokyo-night", "studio", "graphite"]) {
    const base = statusInputs({ fill, fillColor, palette, sampleData: false });
    const input = { ...base, theme: loadThemeFromPath(join(THEMES, `${theme}.json`), "truecolor"), snapshot: { ...base.snapshot, busy: false } };
    const all = changeFor(readAction({ type: "readableText", modules: STATUS_IDS.map((id) => ({ id, color: PICKED.text })) }), input.settings);
    const saved = { presets: { [input.settings.use]: {} } };
    all.change(saved);
    const runs = frameNow({ ...input, settings: { ...input.settings, styles: saved.presets[input.settings.use].styles } }).rows.flat().filter((run) => STATUS_IDS.includes(run.id) && !run.edge && !run.joint && run.text.trim());
    assert.equal(new Set(runs.map((run) => run.id)).size, 3);
    for (const run of runs) assert.ok(contrast(colorToRgb(parseColor(run.fg)), colorToRgb(parseColor(run.bg))) >= READABLE, `${theme} ${fill} ${JSON.stringify(fillColor)} ${palette} ${run.id}: ${run.fg} on ${run.bg}`);
  }
});

test("Pi's answer names the text colors a change made hard to read; another preset, and adjusting, name none", async () => {
  const host = pi();
  try {
    host.write(JSON.stringify({ use: "balanced", presets: { balanced: { join: "flat", fill: "soft", styles: { "status.caveman": { color: "#ffffff", text: "#ffffff", block: "text" } } } } }));
    await host.run("web");
    const url = host.opened[0];
    const page = "r".repeat(20);
    const act = async (action) => (await post(url, "act", { page, action })).body;
    const found = [{ id: "status.caveman", color: "#ffffff" }];
    assert.deepEqual((await firstState(url, page)).unreadable, []);
    assert.deepEqual(await act({ type: "block", id: "status.caveman", block: "solid" }), { ok: true, changed: true, undo: 1, unreadable: found });
    assert.deepEqual((await firstState(url, page)).unreadable, ["status.caveman"]);
    assert.deepEqual(await act({ type: "padding", padding: 2 }), { ok: true, changed: true, undo: 2 }, "it was hard to read before");
    assert.deepEqual(await act({ type: "use", name: "minimal" }), { ok: true, changed: true, undo: 3 });
    assert.deepEqual(await act({ type: "use", name: "balanced" }), { ok: true, changed: true, undo: 4 });
    assert.deepEqual(await act({ type: "readableText", modules: [{ id: "status.caveman", color: "red" }] }), { ok: true, changed: false }, "not the color it has now");
    await act({ type: "block", id: "status.caveman", block: "text" });
    assert.deepEqual(await act({ type: "readableText", modules: found }), { ok: true, changed: false }, "made readable since the question: the color stays");
    await act({ type: "block", id: "status.caveman", block: "solid" });
    assert.deepEqual(await act({ type: "readableText", modules: found }), { ok: true, changed: true, undo: 7 });
    assert.deepEqual(host.saved().presets.balanced.styles, { "status.caveman": { color: "#ffffff", block: "solid" } });
    assert.deepEqual((await firstState(url, page)).unreadable, []);
  } finally { host.end(); }
});

/** The page with Pi's answers given by the test, and its question a dialog as a browser's is. */
function askingPage(state, answers) {
  const page = pageDom(state, (url) => ({ ok: true, status: 200, json: async () => {
    if (url === "act") return answers.shift() ?? { ok: true, changed: true, undo: 9 };
    if (url === "preview") return { ok: true };
    throw new Error("the choices show by name");
  } }));
  page.run("$('unreadable')");
  const box = page.element("unreadable");
  Object.assign(box, { open: false, shown: 0, showModal() { assert.equal(this.open, false); this.open = true; this.shown += 1; }, close() { this.open = false; } });
  return { page, box };
}

test("the page asks about text that is hard to read: adjust it, or keep the color, which is then not asked about again", async () => {
  const input = statusInputs({ fill: "soft" });
  const [one, two] = [{ id: "status.one", color: "#1e252a" }, { id: "status.two", color: "#1e252a" }];
  const hard = (...unreadable) => ({ ok: true, changed: true, undo: 1, unreadable });
  const { page, box } = askingPage({ ...stateOf(input), frame: frameNow(input) }, [hard(one), hard(one), hard(one, two), undefined, hard(two)]);
  const solid = () => page.run("act({ type: 'fill', fill: 'solid' })");
  const listed = () => page.element("unreadable-modules").children.map((item) => item.textContent);
  await solid();
  assert.equal(box.open, true);
  assert.equal(page.element("unreadable-text").textContent, words.web.unreadable.one);
  assert.deepEqual(listed(), ["status.one"]);
  page.element("unreadable-keep").onclick();
  assert.equal(box.open, false);
  assert.deepEqual(page.sent().map((action) => action.type), ["fill"], "kept: nothing more is sent");
  await solid();
  assert.equal(box.shown, 1, "the kept color is not asked about again");
  await solid();
  assert.deepEqual([box.shown, listed()], [2, ["status.two"]]);
  page.element("unreadable-adjust").onclick();
  await page.run("acting");
  assert.equal(box.open, false);
  assert.deepEqual(page.sent().at(-1), { type: "readableText", modules: [two] });
  assert.equal(page.element("toast-text").textContent, words.web.unreadable.adjusted);
  await solid();
  assert.equal(box.shown, 3, "adjusted, then picked again: asked about again");
});

test("answers that come while the question is open are asked about together; Escape leaves the module's choices behind it", async () => {
  const input = statusInputs({ fill: "soft" });
  const of = (id) => ({ ok: true, changed: true, unreadable: [{ id, color: "#1e252a" }] });
  const { page, box } = askingPage({ ...stateOf(input), frame: frameNow(input) }, [of("status.one"), of("status.two")]);
  await page.run("openInspector('status.one')");
  await page.run("Promise.all([act({ type: 'rowGap', on: true }), act({ type: 'fill', fill: 'solid' })])");
  assert.equal(box.shown, 1);
  assert.deepEqual(page.element("unreadable-modules").children.map((item) => item.textContent), ["status.one", "status.two"]);
  assert.equal(page.element("unreadable-text").textContent, words.web.unreadable.many);
  page.handlers.get("document keydown")({ key: "Escape" });
  assert.equal(page.run("open.id"), "status.one");
});

test("a module's choices offer to adjust its text color while it is hard to read, and only then", async () => {
  for (const [fill, offered] of [["solid", true], ["soft", false], ["text", false]]) {
    const input = statusInputs({ fill });
    const { page } = askingPage({ ...stateOf(input), frame: frameNow(input) }, []);
    await page.run("openInspector('status.two')");
    const button = page.all(page.element("inspector")).find((one) => one.textContent === words.web.unreadable.adjust);
    assert.equal(Boolean(button), offered, fill);
    if (!button) continue;
    await button.onclick();
    assert.deepEqual(page.sent(), [{ type: "readableText", modules: [{ id: "status.two", color: PICKED.text }] }]);
  }
});

test("the open question follows the settings: text that reads again goes from it, and with none left it closes", async () => {
  const state = (over) => { const input = statusInputs(over); return { ...stateOf(input), frame: frameNow(input) }; };
  const hard = (...ids) => ({ ok: true, changed: true, undo: 1, unreadable: ids.map((id) => ({ id, color: PICKED.text })) });
  const { page, box } = askingPage(state({ fill: "soft" }), [hard("status.one", "status.two"), hard("status.one"), hard("status.one"), hard("status.one")]);
  const solid = () => page.run("act({ type: 'fill', fill: 'solid' })");
  const listed = () => page.element("unreadable-modules").children.map((item) => item.textContent);
  await solid();
  page.dispatch("state", state({ fill: "soft" }));
  assert.equal(box.open, true, "a state from before the change takes nothing off");
  page.dispatch("state", state({ fill: "solid" }));
  assert.deepEqual(listed(), ["status.one", "status.two"]);
  // Another window gives one of them another color, which is not the one asked about.
  page.dispatch("state", state({ fill: "solid", styles: { "status.one": PICKED, "status.two": { ...PICKED, text: "#000000" } } }));
  assert.deepEqual([box.open, listed(), page.element("unreadable-text").textContent], [true, ["status.one"], words.web.unreadable.one]);
  page.dispatch("state", state({ fill: "soft" }));
  assert.equal(box.open, false);
  assert.deepEqual(page.sent().map((action) => action.type), ["fill"], "nothing is adjusted by itself");
  await solid();
  assert.equal(box.open, true, "closed by a change, it was not answered: asked again");
  // Escape: the browser closes it and says so a little later; the color is kept, and a state between opens nothing.
  page.dispatch("state", state({ fill: "solid" }));
  box.close();
  page.dispatch("state", state({ fill: "soft" }));
  assert.equal(box.open, false);
  box.onclose();
  await solid();
  assert.deepEqual([box.open, box.shown], [false, 2]);
});
