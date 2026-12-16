// The settings page in the browser: the footer drawn by the terminal's view and read back into runs, the changes
// the page asks for, the server's guards, and the whole way from /super-footer web to a saved change.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { request, Server } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { settled, stays, tick, until } from "../../../test/support/time.mjs";
import vm from "node:vm";

import { initTheme } from "@earendil-works/pi-coding-agent";
import { parseColor, visibleWidth } from "@earendil-works/pi-tui";

import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import superFooter from "../index.ts";
import { SAMPLE } from "../preview.ts";
import { DEFAULTS, parseSettings } from "../settings.ts";
import { COLOR_TONES, PALETTE_NAMES } from "../palettes.ts";
import { BLOCK_JOINS, EDGES, ENDS, FILLS, JOINS } from "../skins.ts";
import { changeFor, readAction, rowKey, SKINS } from "../web/actions.ts";
import { EMPTY, PRESETS } from "../presets.ts";
import { markItem, runsOf, SAMPLE_IDS, surroundOf } from "../web/render.ts";
import { startWebServer } from "../web/server.ts";
import { AUTO_THEMES, PAGE_THEME_CHOICES, PAGE_THEMES } from "../web/themes.ts";
import { frameNow, stateOf, variantsNow } from "../web/state.ts";
import { temporarySync } from "../../../test/support/temporary.mjs";
import { LOOKS } from "./looks.mjs";

/** Blocks joined at arrows, solid: how the arrows were first drawn. */
const ARROW = { ...LOOKS.arrow, fill: "solid" };

const THEMES = join(import.meta.dirname, "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme");
const { loadThemeFromPath } = await import(join(THEMES, "theme.js"));
const THEME = loadThemeFromPath(join(THEMES, "dark.json"), "256color");
const inputs = (settings = DEFAULTS, snapshot = { ...SAMPLE, statuses: [{ key: "caveman", text: "caveman level: FULL" }] }) =>
  ({ theme: THEME, settings: { ...settings, glyphs: "nerd" }, words, snapshot, segments: [], width: 120, at: 0, problem: undefined });

test("a drawn line reads back as runs: true color, bold, and the module each belongs to", () => {
  const line = `a\x1b[1m\x1b[38;2;255;136;0;48;2;0;0;0m${markItem("cwd", "b\x1b[22mc")}\x1b[0m d\x1b[38;5;3me`;
  assert.deepEqual(runsOf(line), [
    { text: "a", w: 1 },
    { text: "b", fg: "#ff8800", bg: "#000000", bold: true, id: "cwd", w: 1 },
    { text: "c", fg: "#ff8800", bg: "#000000", id: "cwd", w: 1 },
    { text: " d", w: 2 },
    { text: "e", w: 1 },
  ]);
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
  const document = apply({ presets: { balanced: { skin: "plain" } } }, { type: "sampleData", on: false });
  assert.equal(document.sampleData, false, "at the top of the file");
  assert.deepEqual(document.presets, { balanced: { skin: "plain" } });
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
  assert.deepEqual(Object.keys(variants.colors), colors);
  assert.deepEqual(Object.keys(variants.texts), colors);
  assert.deepEqual(Object.keys(variants.effects), ["default", "none", "rainbow", "flow", "shimmer", "breath"]);
  // The color is the pill's: in the plain look, with no pill, it is not drawn; with pills it is.
  assert.deepEqual(variants.colors.red, variants.colors.default);
  const capsule = variantsNow(inputs({ ...DEFAULTS, ...LOOKS.pill }), "cwd");
  const fill = (runs) => runs.find((run) => run.bg)?.bg;
  assert.ok(fill(capsule.colors.red) && fill(capsule.colors.red) !== fill(capsule.colors.blue));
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
  assert.deepEqual(apply({ type: "color", id: "cwd", color: "#3a0ca3" }).presets.balanced.styles, { cwd: { color: "#3a0ca3" } });
  assert.deepEqual(apply({ type: "removeRow", row: 1, aimed: aim(rows[1]) }).presets.balanced.rows, [{ left: ["cwd", "model"], right: ["*"] }]);
  assert.equal(apply({ type: "takeOut", id: "*" }), "othersStay");
  assert.deepEqual(apply({ type: "show", id: "status.permissions", shown: false }).presets.balanced.hide, ["model", "status.permissions"]);
  // A row with modules goes too: they go out of the rows, and `*` to where the footer puts it.
  assert.deepEqual(apply({ type: "removeRow", row: 0, aimed: aim(rows[0]) }).presets.balanced.rows, [{ left: [], right: ["*"] }]);
  assert.equal(changeFor(readAction({ type: "removeRow", row: 0, aimed: aim(rows[0]) }), { ...settings, rows: [settings.rows[0]] }).refused, "lastRow");
  assert.equal(apply({ type: "use", name: "custom" }).use, "custom");
  // Nothing else is taken: an unknown step, a color that is not one, a value of the wrong kind.
  for (const wrong of [{ type: "eval" }, { type: "color", id: "cwd", color: "url(x)" }, { type: "skin", skin: "neon" }, { type: "move", id: "cwd", row: "0", side: "left", index: 0, aimed: "0123456789abcdef" }, { type: "move", id: "cwd", row: 0, side: "left", index: 0 },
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
function pi(statuses = new Map([["caveman", "caveman level: FULL"]])) {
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
    events: { on: () => () => {}, emit: () => {} },
    registerCommand: (name, command) => commands.set(name, command),
    exec: async (command, args) => { if (["open", "xdg-open", "cmd"].includes(command)) { opened.push(args.at(-1)); return { stdout: "", code: 0, killed: false, truncated: false }; } return { stdout: "", code: 1, killed: false, truncated: false }; },
    getSettings: () => ({ packages: [] }),
    getThinkingLevel: () => "off",
  }, { agentDir: () => agentDir, nerdFound: () => false, remote: () => false });
  for (const handler of handlers.get("session_start") ?? []) handler({ reason: "startup" }, ctx);
  record.footer.render(100);
  const file = join(agentDir, "pi-lot-pack", "super-footer.json");
  return {
    ctx, notices, opened, record, file,
    run: (args) => commands.get("super-footer").handler(args, ctx),
    write: (text) => { mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true }); writeFileSync(file, text); },
    saved: () => JSON.parse(readFileSync(file, "utf8")),
    /** The file's text as it is, or undefined when there is none. */
    text: () => (existsSync(file) ? readFileSync(file, "utf8") : undefined),
    end: () => { for (const handler of handlers.get("session_shutdown") ?? []) handler({}, ctx); rmSync(agentDir, { recursive: true, force: true }); },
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
  rmSync(agentDir, { recursive: true, force: true });
});

test("a color the user chose wins over the colors of states in a pill, and is not drawn with no pill; Restore this module brings the states back", () => {
  const snapshot = { ...SAMPLE, statuses: [], git: { staged: 1, modified: 2, untracked: 0, conflicts: 0, ahead: 1, behind: 0 } };
  const text = (runs) => runs.filter((run) => run.id === "git.status" && /[0-9]/.test(run.text));
  for (const [skin, way] of Object.entries({ ...LOOKS, arrow: ARROW })) {
    const variants = variantsNow(inputs({ ...DEFAULTS, ...way }, snapshot), "git.status");
    const look = (runs) => JSON.stringify(text(runs).map((run) => [run.fg, run.bg]));
    assert.ok(text(variants.colors.red).length, skin);
    if (skin === "plain" || skin === "bracket") { assert.equal(look(variants.colors.red), look(variants.colors.default), `${skin}: no pill, no color`); continue; }
    assert.notEqual(look(variants.colors.red), look(variants.colors.blue), `${skin}: red and blue differ`);
    assert.notEqual(look(variants.colors.red), look(variants.colors.default), `${skin}: red is not the states' colors`);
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
  const context = vm.createContext({
    document: { addEventListener() {}, querySelectorAll: () => [], body: { style: {} }, documentElement: { addEventListener() {} } },
    window: { addEventListener() {} }, EventSource: class { addEventListener() {} }, crypto: globalThis.crypto, state, sent,
  });
  vm.runInContext(readFileSync(join(import.meta.dirname, "../web/page/page.js"), "utf8"), context);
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

test("the page: a status with no room at `*` is in Not shown; dropped there from `*` it is hidden", () => {
  const input = inputs(DEFAULTS, { ...SAMPLE, statuses: [{ key: "permissions", text: "permissions: sandbox is on" }, { key: "todo", text: "todo 3/7 ".repeat(20) }] });
  const page = pageWith({ ...stateOf({ ...input, width: 80 }), frame: frameNow({ ...input, width: 80 }) });
  assert.equal(page.run("drawnIds().has('status.todo')"), false, "no room for it at 80 columns");
  assert.equal(page.run("notDrawnWhy('status.todo')"), "noRoom");
  const wide = pageWith({ ...stateOf(input), frame: frameNow({ ...input, snapshot: { ...input.snapshot, statuses: [{ key: "todo", text: "todo 3/7" }] } }) });
  assert.equal(wide.run("notDrawnWhy('status.todo')"), undefined, "drawn at `*`");
  wide.run("dragging = { id: 'status.todo', ghost: { remove() {} }, target: { tray: true } }; endDrag(true);");
  assert.deepEqual(JSON.parse(JSON.stringify(wide.sent)), [{ type: "show", id: "status.todo", shown: false }]);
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
  let builds = 0;
  const context = vm.createContext({
    document: { addEventListener() {}, querySelectorAll: () => [], body: { style: {} }, createElement: () => { const one = node(); made.push(one); return one; }, activeElement: undefined, documentElement: { addEventListener() {} },
      getElementById: (id) => { if (!elements.has(id)) { const made = node(); made.hidden = true; if (id === "inspector") made.replaceChildren = () => { builds += 1; }; elements.set(id, made); } return elements.get(id); } },
    window: { addEventListener() {}, innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state, sent,
  });
  vm.runInContext(readFileSync(join(import.meta.dirname, "../web/page/page.js"), "utf8"), context);
  vm.runInContext("S = state; W = S.words; act = (body) => sent.push(body); open = { id: 'cwd', anchor: { left: 0, right: 0, top: 0, bottom: 0 }, drafts: {} };", context);
  vm.runInContext("drawInspector()", context);
  assert.equal(builds, 1);
  // Another module's text changed: Pi sends the state again, and the page draws it.
  vm.runInContext("S = { ...S, chips: { ...S.chips, git: [] } }; drawInspector(); drawInspector();", context);
  assert.equal(builds, 1, "nothing of cwd changed");
  vm.runInContext("S = { ...S, styles: { ...S.styles, cwd: { color: 'red' } } }; drawInspector();", context);
  assert.equal(builds, 2, "cwd's own color changed");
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
  const builds = { inspector: 0, skins: 0, presets: 0, "tray-chips": 0, above: 0 };
  /** What the inspector holds now: its children since it was last built. */
  let shown = [];
  const context = vm.createContext({
    document: { addEventListener() {}, querySelectorAll: () => [], body: { style: {} }, createElement: () => { const one = node(); made.push(one); return one; }, createTextNode: () => node(), activeElement: undefined, documentElement: { addEventListener() {} },
      getElementById: (id) => {
        if (!elements.has(id)) {
          const one = node();
          one.hidden = true;
          if (id in builds) one.replaceChildren = () => { builds[id] += 1; if (id === "inspector") shown = []; };
          if (id === "inspector") one.append = (...children) => { shown.push(...children); };
          elements.set(id, one);
        }
        return elements.get(id);
      } },
    window: { addEventListener() {}, innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state, sent,
  });
  vm.runInContext(readFileSync(join(import.meta.dirname, "../web/page/page.js"), "utf8"), context);
  vm.runInContext("S = state; W = S.words; act = (body) => sent.push(body); open = { id: 'cwd', anchor: { left: 0, right: 0, top: 0, bottom: 0 }, drafts: {} };", context);
  const drawAll = () => vm.runInContext("drawInspector(); drawPanel(); drawPresets(); drawTray(); drawRows();", context);
  const restoreShown = () => shown.find((one) => one.textContent === words.web.restoreModule);
  const send = (next) => { context.next = next; vm.runInContext("S = { ...next, frame: S.frame }; W = S.words;", context); drawAll(); };
  drawAll();
  const before = { ...builds };
  const pressed = restoreShown();
  assert.ok(pressed, "the inspector shows Restore");
  // Only the terminal's width changed.
  send(stateOf({ ...input, terminal: 119 }));
  assert.deepEqual(builds, before, "nothing built again for the width");
  assert.equal(restoreShown(), pressed, "the same button under the pointer");
  // A placed module's text changed: Not shown holds other modules.
  const placed = settings.rows[0].left[0];
  const chips = { ...state.chips, [placed]: [{ text: "other", fg: "#ffffff" }] };
  send({ ...stateOf({ ...input, terminal: 119 }), chips });
  assert.equal(builds["tray-chips"], before["tray-chips"], "Not shown not built again for a placed module");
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
  const document_ = { use: "custom", customStarted: true, presets: { custom: { skin: "plain", join: { plain: "apart" }, styles: { cwd: { format: "{path} saved", color: "#abd418", text: "#bb1122" } } } } };
  assert.equal(parseSettings(JSON.stringify(document_), words).settings.styles.cwd?.format, "{path} saved", "the file holds the style");
  changeFor(readAction(sent.at(-1)), parseSettings(JSON.stringify(document_), words).settings).change(document_);
  const restored = parseSettings(JSON.stringify(document_), words);
  assert.ok(restored.ok);
  send(stateOf(inputs({ ...restored.settings, ...LOOKS.pill })));
  assert.equal(field().value, "", "the module's own text");
  assert.deepEqual(made.filter((one) => one.className === "hex").slice(-2).map((one) => one.value), ["#7aa2f7", "#7aa2f7"], "both pickers at their start");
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
  const context = vm.createContext({
    document: { addEventListener() {}, querySelectorAll: () => [], body: { style: {} }, createElement: () => node(), createTextNode: () => node(), activeElement: undefined, documentElement: { addEventListener() {} },
      getElementById: (id) => { if (!elements.has(id)) elements.set(id, node()); return elements.get(id); } },
    window: { addEventListener() {}, innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state,
    fetch: async () => answer(), setTimeout: () => 0, clearTimeout: () => {},
  });
  vm.runInContext(readFileSync(join(import.meta.dirname, "../web/page/page.js"), "utf8"), context);
  vm.runInContext("S = state; W = S.words;", context);
  const said = async (reply) => { answer = reply; const ok = await vm.runInContext("act({ type: 'skin', skin: 'plain' })", context); return { ok, text: elements.get("toast-text").textContent }; };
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
  const shape = (char) => page.run(`SHAPES[${JSON.stringify(char)}]`);
  assert.deepEqual([...EDGES].map(shape), ["thin-left", "thin-right", "round-right", "round-left", "slant-up", "slant-up mirror", "slant-down", "slant-down mirror",
    "flame", "flame mirror", "pixel", "pixel mirror", "wave", "wave mirror", "honeycomb", "arrow-right", "arrow-left"]);
  // A fading end's shades are cells of the block's color too, not the browser's font.
  assert.deepEqual(["░", "▒", "▓"].map((char) => page.run(`SHADES[${JSON.stringify(char)}]`)), [0.25, 0.5, 0.75]);
  // On a block (the context bar's empty cells) a shade stays a character; on the background it is a cell.
  page.run("document.createElement = () => { const one = { style: { setProperty() {} }, children: [] }; one.append = (...more) => one.children.push(...more); return one; }; document.createTextNode = (text) => ({ text });");
  const classes = (run) => page.run(`runSpan(${JSON.stringify(run)}).children.map((one) => one.className ?? "")`);
  assert.ok(classes({ text: "░▒▓", fg: "#ffffff" }).includes("glyph shade"));
  assert.ok(!classes({ text: "░", fg: "#ffffff", bg: "#000000" }).includes("glyph shade"));
});

test("the page's list of values shows the bar's empty cells, which are only track in the footer", () => {
  const at = (percent) => stateOf(inputs(DEFAULTS, { ...SAMPLE, statuses: [], context: { percent, tokens: 1, window: 200_000 } })).modules.find((one) => one.id === "context.bar").values.find((value) => value.name === "bar").now;
  assert.equal(at(0), "░".repeat(10));
  assert.equal(at(23), "██▎" + "░".repeat(7));
});

test("the page draws each block of the context bar as a shape, filled as far as the block is", () => {
  const page = pageWith({ ...stateOf(inputs()), frame: frameNow(inputs()) });
  const { full, eighths } = words.modules.contextBar;
  assert.deepEqual([...eighths, full].map((char) => page.run(`BLOCKS[${JSON.stringify(char)}]`)), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("the page may choose a tone of a color and a new color set; a tone with another name is not taken", () => {
  for (const color of ["blue-deep", "gray-light"]) for (const type of ["color", "text"]) {
    const action = readAction({ type, id: "cwd", color });
    assert.deepEqual(action, { type, id: "cwd", color });
    const document = {};
    changeFor(action, DEFAULTS).change(document);
    assert.equal(JSON.stringify(document).includes(`"${color}"`), true, JSON.stringify(document));
  }
  for (const palette of ["neon", "ember", "graphite", "phosphor", "dracula", "solarized", "kanagawa"]) assert.deepEqual(readAction({ type: "palette", palette }), { type: "palette", palette });
  for (const color of ["blue-dark", "accent-deep"]) assert.equal(readAction({ type: "color", id: "cwd", color }), undefined, color);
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
    assert.deepEqual(await act({ type: "skin", skin: "bracket" }), { ok: true, changed: true, undo: 1 });
    assert.equal((await firstState(url, page)).canUndo, true);
    assert.equal((await firstState(url, "v".repeat(20))).canUndo, false, "another page has nothing of its own to take back");
    assert.deepEqual(await act({ type: "undo" }), { ok: true, changed: true });
    assert.deepEqual(host.saved(), {}, "as before the change: no file, the defaults");
    assert.equal((await firstState(url, page)).skin, DEFAULTS.skin);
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
    assert.deepEqual((await post(url, "act", { page: id, action: { type: "join", skin: "plain", join: "apart" } })).body, { ok: true, changed: true, undo: 1 });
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
      assert.deepEqual((await post(url, "act", { page: id, action: { type: "join", skin: "plain", join: "space-2" } })).body, { ok: true, changed: true, undo: 2 });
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
    assert.deepEqual((await post(url, "act", { page: id, action: { type: "join", skin: "plain", join: "merged" } })).body, { ok: true, changed: true, undo: 1 });
    const saved = readFileSync(host.file, "utf8");
    const page = { data: "" };
    page.request = request(`${url}events?page=${id}`, (res) => { res.setEncoding("utf8"); res.on("data", (chunk) => { page.data += chunk; }); });
    page.request.on("error", () => {});
    page.request.end();
    const frame = () => { const last = [...page.data.matchAll(/event: frame\ndata: (.*)/g)].at(-1)?.[1]; return last && JSON.parse(last); };
    const fades = (one) => one.rows.flat().some((run) => run.text.includes("░▒▓"));
    try {
      await until(() => frame(), "a frame");
      assert.equal(fades(frame()), false);
      assert.deepEqual((await post(url, "preview", { page: id, action: { type: "ends", ends: "fade" }, seq: 1 })).body, { ok: true });
      await until(() => fades(frame()), "drawn with fading ends");
      assert.equal(readFileSync(host.file, "utf8"), saved, "nothing saved");
      assert.deepEqual((await post(url, "act", { page: id, action: { type: "ends", ends: "fade" } })).body, { ok: true, changed: true, undo: 2 });
      assert.equal(JSON.parse(readFileSync(host.file, "utf8")).presets.balanced.ends, "fade");
      assert.deepEqual((await post(url, "act", { page: id, action: { type: "undo" } })).body.ok, true);
      assert.equal(readFileSync(host.file, "utf8"), saved, "undone");
    } finally { page.request.destroy(); }
  } finally { host.end(); }
});

test("the page shows Ends only while the footer has blocks: a tile each, looked at under the pointer, saved with a click", () => {
  const node = () => new Proxy(function () {}, {
    get: (target, key) => (key in target ? target[key] : key === Symbol.toPrimitive ? () => 0 : (target[key] = node())),
    set: (target, key, value) => { target[key] = value; return true; },
    apply: () => node(),
  });
  const pageOf = (settings) => {
    const input = inputs(settings);
    const state = { ...stateOf(input), frame: frameNow(input) };
    const sent = [];
    const elements = new Map();
    const made = [];
    const context = vm.createContext({
      document: { addEventListener() {}, querySelectorAll: () => [], body: { style: {} }, createElement: () => { const one = node(); made.push(one); return one; }, createTextNode: () => node(), activeElement: undefined, documentElement: { addEventListener() {} },
        getElementById: (name) => { if (!elements.has(name)) elements.set(name, node()); return elements.get(name); } },
      window: { addEventListener() {}, innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state, sent,
    });
    vm.runInContext(readFileSync(join(import.meta.dirname, "../web/page/page.js"), "utf8"), context);
    vm.runInContext("S = state; W = S.words; act = async (body) => { sent.push(body); }; drawPanel();", context);
    return { run: (code) => vm.runInContext(code, context), elements, made, sent };
  };
  const key = (ends) => JSON.stringify({ type: "ends", ends });
  // No blocks anywhere: nothing to choose.
  const bare = pageOf(DEFAULTS);
  assert.equal(bare.elements.get("ends-field").hidden, true);
  assert.equal(bare.run(`lookables.has(${JSON.stringify(key("fade"))})`), false);
  // A module's own block is enough, and a join of blocks.
  assert.equal(pageOf({ ...DEFAULTS, styles: { cwd: { block: "soft" } } }).elements.get("ends-field").hidden, false);
  const page = pageOf({ ...DEFAULTS, ...LOOKS.pill, ends: "wave" });
  assert.equal(page.elements.get("ends-field").hidden, false);
  assert.equal(page.elements.get("ends-label").textContent, words.web.ends);
  // Each choice but the one in use can be looked at; the one in use is checked.
  for (const ends of ENDS) assert.equal(page.run(`lookables.has(${JSON.stringify(key(ends))})`), ends !== "wave", ends);
  const tiles = page.made.filter((one) => one.className === "tile" && one.dataset.look !== undefined && String(one.dataset.look).includes('"ends"'));
  assert.equal(tiles.length, ENDS.length - 1);
  tiles.find((one) => one.dataset.look === key("flame")).onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(page.sent.at(-1))), { type: "ends", ends: "flame" });
});

test("the page is sent each color set and look drawn in one sample row as the footer draws it", () => {
  const settings = { ...DEFAULTS, ...LOOKS.pill };
  const state = stateOf(inputs(settings));
  assert.deepEqual(Object.keys(state.samples.palettes), [...PALETTE_NAMES]);
  assert.deepEqual(Object.keys(state.samples.skins), [...SKINS]);
  assert.deepEqual(Object.keys(state.samples.joins), [...JOINS.plain], "the joins of the look in use");
  const marked = (runs) => [...new Set(runs.filter((run) => run.id).map((run) => run.id))];
  const bg = (runs) => runs.filter((run) => run.bg).map((run) => run.bg).join();
  for (const group of [state.samples.palettes, state.samples.skins]) for (const runs of Object.values(group)) assert.deepEqual(marked(runs), [...SAMPLE_IDS]);
  for (const runs of Object.values(state.samples.joins)) assert.equal(marked(runs).length, 2, "a join's sample: two modules");
  // The one in use is the footer's own row of those modules.
  // Other extensions' texts go where the footer puts them with no place for them: not part of the sample.
  const own = frameNow({ ...inputs({ ...settings, rows: [{ left: [...SAMPLE_IDS], right: [] }] }), width: 200 }).rows[0].filter((run) => SAMPLE_IDS.includes(run.id));
  assert.deepEqual(state.samples.palettes.studio.filter((run) => run.id), own);
  assert.deepEqual(state.samples.skins.plain.filter((run) => run.id), own);
  assert.notEqual(bg(state.samples.palettes.nord), bg(state.samples.palettes.studio));
  assert.ok(state.samples.joins.arrow.some((run) => run.text.includes("\ue0b0")), "arrows");
  assert.equal(bg(state.samples.joins["space-2"]), "", "no blocks between texts");
  assert.notEqual(bg(state.samples.joins.merged), "", "blocks in a join of blocks");
  // Each end, drawn with the join in use: two blocks apart, each with its own ends.
  assert.deepEqual(Object.keys(state.samples.ends), [...ENDS]);
  for (const runs of Object.values(state.samples.ends)) assert.equal(marked(runs).length, 2, "an end's sample: two modules");
  // What is not text, without the padding: the ends.
  const edgeText = (runs) => runs.filter((run) => run.edge).map((run) => run.text).join("").replaceAll(" ", "");
  assert.equal(edgeText(state.samples.ends.flat), "", "flat: no ends");
  assert.equal(edgeText(state.samples.ends.fade), "░▒▓▓▒░░▒▓▓▒░", "fade: both ends of each block");
  // Drawn once while nothing they show changed.
  assert.equal(stateOf(inputs(settings)).samples, state.samples);
  // Only a module's own block in the footer: the samples take it, so the ends differ.
  const ownBlock = stateOf(inputs({ ...DEFAULTS, styles: { cwd: { block: "soft" } } })).samples.ends;
  assert.equal(new Set(Object.values(ownBlock).map((runs) => runs.map((run) => run.text).join(""))).size, ENDS.length, "each end drawn apart");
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
    style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {} },
    append(...more) { this.children.push(...more); }, replaceChildren(...more) { this.children = [...more]; }, remove() {},
    get childNodes() { return this.children; },
    replaceChild(next, old) { const at = this.children.indexOf(old); if (at >= 0) this.children[at] = next; },
    // A node inside by its class or one attribute, as a row's line or the chosen theme is found.
    querySelector(selector) {
      const attribute = selector.match(/^\[([\w-]+)="(.*)"\]$/);
      const fits = (node) => (attribute ? node.attributes && node.attributes[attribute[1]] === attribute[2] : selector.startsWith(".") && (node.className || "").split(" ").includes(selector.slice(1)));
      const inside = (node) => { for (const child of node.children ?? []) { if (fits(child)) return child; const found = inside(child); if (found) return found; } return undefined; };
      return inside(this);
    },
    querySelectorAll: () => [], addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); },
    setAttribute(key, value) { this.attributes[key] = value; }, toggleAttribute() {}, focus() {}, scrollIntoView() {}, getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
    offsetWidth: 0, offsetHeight: 0, offsetTop: 0, parentElement: { getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) },
  });
  const elements = new Map();
  const fetched = [];
  // The page's own listeners on the document, the window and its connection, to send it what a browser would.
  const handlers = new Map();
  const on = (where) => (name, handler) => handlers.set(`${where} ${name}`, handler);
  const context = vm.createContext({
    document: { addEventListener: on("document"), querySelectorAll: () => [], body: { style: {}, append() {} }, createElement: make, createTextNode: (text) => ({ text }), activeElement: undefined, documentElement: { ...make("html"), addEventListener: on("html") },
      getElementById: (id) => { if (!elements.has(id)) elements.set(id, make(id)); return elements.get(id); } },
    window: { addEventListener: on("window"), removeEventListener() {}, innerWidth: 1200, innerHeight: 900 }, EventSource: class { addEventListener(name, handler) { on("events")(name, handler); } close() {} }, CSS: { escape: (text) => text }, crypto: globalThis.crypto, state,
    fetch: async (url, options) => { const body = options?.body && JSON.parse(options.body); fetched.push({ url, body }); return answer(url, body); }, setTimeout: () => 0, clearTimeout: () => {},
  });
  vm.runInContext(readFileSync(join(import.meta.dirname, "../web/page/page.js"), "utf8"), context);
  vm.runInContext("S = state; W = S.words; render();", context);
  const all = (node) => [node, ...(node.children ?? []).flatMap(all)];
  return {
    run: (code) => vm.runInContext(code, context),
    /** A name the page's script can read, as a browser's own (`getComputedStyle`) or a node to hand it. */
    set: (name, value) => { context[name] = value; },
    element: (id) => elements.get(id),
    /** The node under `id` whose own text is `text`, and the one built around it (a button around its label). */
    find: (id, text, kind) => { for (const node of all(elements.get(id))) for (const child of node.children ?? []) if (child.textContent === text && (!kind || node.className.split(" ").includes(kind))) return node; return undefined; },
    fetched,
    sent: () => fetched.filter((one) => one.url === "act").map((one) => one.body.action),
    looked: () => fetched.filter((one) => one.url === "preview").map((one) => one.body.action),
    all,
    /** The pointer onto `node`, as a browser tells the page: on what it is over, which may be inside a choice. */
    over: (node) => handlers.get("document pointerover")({ target: { closest: () => node } }),
    /** The pointer onto the page where no choice is. */
    overNothing: () => handlers.get("document pointerover")({ target: { closest: () => null } }),
    /** The pointer into the gap between the choices of a list (`kind`, e.g. `.tiles`) that holds `choices`: on the list itself. */
    overGap: (kind, choices) => handlers.get("document pointerover")({ target: { closest: () => null, matches: (selector) => selector.split(", ").includes(kind), querySelectorAll: () => choices.filter((one) => one.dataset.look) } }),
    /** What the page's connection to Pi sends it: an event and its data. */
    dispatch: (name, data) => handlers.get(`events ${name}`)?.({ data: typeof data === "string" ? data : JSON.stringify(data) }),
    handlers,
  };
}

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

test("the page offers the joins of the look in use as tiles drawn in each, those of blocks apart, and shows one while the pointer is on it", async () => {
  const wave = { ...DEFAULTS, join: { plain: "wave" } };
  const page = pageDom({ ...stateOf(inputs(wave)), frame: frameNow(inputs(wave)) });
  const groups = page.element("joins").children;
  const nameOf = (tile) => tile.children[1].textContent;
  const named = (joins) => joins.map((join) => words.web.joinNames[join]);
  assert.deepEqual(groups.map((group) => group.children.map(nameOf)), [named(JOINS.plain.filter((join) => !BLOCK_JOINS.includes(join))), named(BLOCK_JOINS)]);
  const tiles = groups.flatMap((group) => group.children);
  assert.ok(tiles.every((tile) => tile.children[0].children.length), "each drawn by Pi");
  assert.deepEqual(tiles.filter((one) => one.attributes["aria-checked"] === "true").map(nameOf), [words.web.joinNames.wave]);
  page.over(tiles.find((one) => nameOf(one) === words.web.joinNames.round));
  assert.deepEqual(page.looked().at(-1), { type: "join", skin: "plain", join: "round" });
  const plain = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  assert.deepEqual(plain.element("joins").children.flatMap((group) => group.children).filter((one) => one.attributes["aria-checked"] === "true").map(nameOf), [words.web.joinNames["space-2"]], "a look with no join set: its default");
  const bracket = { ...DEFAULTS, skin: "bracket" };
  assert.deepEqual(pageDom({ ...stateOf(inputs(bracket)), frame: frameNow(inputs(bracket)) }).element("joins").children.map((group) => group.children.map(nameOf)), [named(JOINS.bracket)]);
});

test("the page shows a look, a fill, a color set or a preset while the pointer is on it, and saves it with a click", async () => {
  const page = pageDom({ ...stateOf(inputs({ ...DEFAULTS, ...LOOKS.pill })), frame: frameNow(inputs({ ...DEFAULTS, ...LOOKS.pill })) });
  const nord = page.find("palettes", "nord", "tile");
  assert.ok(nord, "a card for nord");
  assert.ok(nord.children[0].children.length, "drawn by Pi");
  assert.equal(nord.children[0].style.background, page.run("S.palettes.nord.ground"), "on nord's own background");
  assert.equal(page.find("palettes", "nord", "tile").children.at(-1).textContent, words.web.sources.scheme);
  page.over(nord);
  assert.deepEqual(page.fetched.at(-1).body, { page: page.run("PAGE"), action: { type: "palette", palette: "nord" }, seq: 1 });
  await tick();
  page.over(nord);
  assert.equal(page.looked().length, 1, "the pointer on within the same card: nothing new");
  const palettes = page.element("palettes").children;
  page.overGap(".palettes", palettes);
  assert.equal(page.looked().length, 1, "in the gap between two choices the look stays: the footer does not flash back");
  page.overGap(".tiles", page.element("skins").children);
  assert.deepEqual(page.looked().at(-1), null, "the gap of another list ends it");
  page.over(nord);
  page.overGap(".palettes", palettes.filter((one) => one !== nord));
  assert.deepEqual(page.looked().at(-1), null, "a list without the choice looked at ends it");
  page.over(nord);
  page.overNothing();
  assert.deepEqual(page.fetched.at(-1).body, { page: page.run("PAGE"), action: null, seq: 6 });
  page.over(nord);
  await nord.onclick();
  assert.deepEqual(page.sent(), [{ type: "palette", palette: "nord" }]);
  assert.deepEqual(page.looked().at(-1), null, "saved, then the footer as saved");
  // The one in use is not looked at again.
  assert.equal(page.find("palettes", "studio", "tile").dataset.look, undefined);
  page.over(page.find("skins", "bracket", "tile"));
  assert.deepEqual(page.looked().at(-1), { type: "skin", skin: "bracket" });
  const soft = page.element("fills").children.find((one) => one.textContent === words.web.fillNames.soft);
  page.over(soft);
  assert.deepEqual(page.looked().at(-1), { type: "fill", fill: "soft" });
  const minimal = page.element("presets").children.find((one) => one.textContent === words.menu.presets.minimal.label);
  page.over(minimal);
  assert.deepEqual(page.looked().at(-1), { type: "use", name: "minimal" });
  // Sorted by mood, the page's own choice.
  page.element("moods").children.find((one) => one.textContent === words.web.moods.monochrome).onclick();
  const names = page.element("palettes").children.map((one) => one.children[1].textContent);
  assert.deepEqual(names, ["graphite", "phosphor", words.menu.piTheme]);
});

test("Not shown holds each module by its group, and its search finds them by name, words or group", () => {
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
  const count = Number(page.element("tray-count").textContent);
  assert.equal(count, groups().reduce((sum, one) => sum + one.children[1].children.length, 0));
  page.run("query = 'cost'; drawTray();");
  const found = groups().flatMap((one) => one.children[1].children.map((chip) => chip.dataset.id));
  const said = (id) => { const one = state.modules.find((module) => module.id === id); return `${id} ${one.help} ${words.web.groups[one.group]}`.toLowerCase(); };
  assert.ok(found.length && found.every((id) => said(id).includes("cost")), found.join());
  assert.ok(found.includes("context.bar"), "by its group: Context and cost");
  assert.equal(page.element("tray-count").textContent, String(count), "the count is of all of them");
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

// A scroll area with rounded corners cuts what it holds to their curve: the browser made the page wait the first time it
// cut something new there.
test("the side panel scrolls in a square area inside its rounded frame", () => {
  const css = readFileSync(join(import.meta.dirname, "../web/page/page.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const html = readFileSync(join(import.meta.dirname, "../web/page/index.html"), "utf8");
  assert.match(html, /<aside class="side card"><div id="side" class="side-scroll">/);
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
// for text that reads at 9:1); a bracket and a thin end (`frame`) are not letters either.
test("the side panel's contrast is the module's letters', not its ends, arrows or brackets", async () => {
  for (const look of [{ skin: "plain" }, LOOKS.pill, ARROW, { skin: "bracket" }, { ...LOOKS.pill, fill: "text" }]) {
    const input = inputs({ ...DEFAULTS, ...look });
    const variants = variantsNow(input, "cwd");
    const page = pageDom({ ...stateOf(input), frame: frameNow(input) }, (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith("variants") ? variants : { ok: true }) }));
    await page.run("openInspector('cwd')");
    const shown = page.all(page.element("inspector")).find((one) => one.className === "contrast").textContent;
    const runs = frameNow(input).rows.flat().filter((run) => run.id === "cwd");
    if (look.skin !== "plain") assert.ok(runs.some((run) => run.edge && run.text.trim()), `${JSON.stringify(look)}: its ends are marked`);
    const letters = runs.filter((run) => !run.edge && run.text.includes("pi-lot-pack"));
    assert.equal(letters.length, 1, JSON.stringify(look));
    const ground = page.run("(S.frame.surround || S.surround).ground");
    const expected = page.run(`contrast(${JSON.stringify(letters[0].fg)}, ${JSON.stringify(letters[0].bg ?? ground)})`);
    assert.equal(shown, `${expected.toFixed(1)}:1`, JSON.stringify(look));
    assert.ok(expected >= 4.5, `${JSON.stringify(look)}: ${shown}`);
  }
});

test("the side panel's contrast of the context bar is its percent's, not its cells', which are a shape", async () => {
  for (const look of [{ skin: "plain" }, LOOKS.pill, ARROW, { skin: "plain", fill: "solid" }]) for (const theme of ["dark", "light"]) {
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

test("a module's choices are in the side panel in place of Style: its block, each color with its tones, how well it reads", async () => {
  const input = inputs();
  const variants = variantsNow(input, "cwd");
  const page = pageDom({ ...stateOf(input), frame: frameNow(input) }, (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith("variants") ? variants : { ok: true }) }));
  await page.run("openInspector('cwd')");
  assert.equal(page.element("panel").hidden, true);
  assert.equal(page.element("inspector").hidden, false);
  assert.equal(page.all(page.element("inspector")).find((one) => one.tag === "h3").textContent, "cwd");
  const labels = () => page.element("inspector").children.filter((one) => one.className === "field").map((one) => one.children[0].textContent);
  assert.ok(labels().includes(words.web.block) && labels().includes(words.web.textColor) && labels().includes(words.web.contrast));
  assert.ok(!labels().includes(words.web.color), "no block in plain with no fill: nothing to color");
  await page.find("inspector", words.web.fillNames.soft, "cell").onclick();
  assert.deepEqual(page.sent().at(-1), { type: "block", id: "cwd", block: "soft" });
  const deepBlue = `${words.web.toneNames.deep} ${words.menu.colorChoice.blue}`;
  const cell = page.find("inspector", deepBlue, "cell");
  assert.ok(cell.children[0].children.length, "drawn by Pi");
  await cell.onclick();
  assert.deepEqual(page.sent().at(-1), { type: "text", id: "cwd", color: "blue-deep" });
  assert.match(page.all(page.element("inspector")).find((one) => one.className === "contrast").textContent, /^\d+\.\d:1$/);
  // With a fill, the module has a block to color.
  page.run("S = { ...S, fill: 'soft' }; drawInspector();");
  assert.ok(labels().includes(words.web.color));
  // A change of the module from Pi keeps its choices in view.
  page.run("S = { ...S, styles: { ...S.styles, cwd: { bold: true } } }; render();");
  assert.equal(page.element("inspector").hidden, false);
  // No tabs: Back to Style, or the same module chosen again, brings Style back; another module's
  // choices take the place of the last one's.
  const back = page.element("inspector").children.find((one) => one.textContent === words.web.backToStyle);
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
  /** A page; `holdNextAct()` keeps the answer to its next change until `release()`: done in Pi, not yet told the page. */
  function tab() {
    const input = inputs();
    let holding = false;
    const held = [];
    const page = pageDom({ ...stateOf(input), frame: frameNow(input) }, (path, body) => {
      const answer = send(path, body);
      if (holding && path === "act") { holding = false; return new Promise((resolve) => held.push(() => resolve(answer))); }
      return answer;
    });
    send(`events?page=${page.run("PAGE")}`, undefined, (event, data) => page.dispatch(event, data));
    page.holdNextAct = () => { holding = true; };
    page.release = () => held.shift()();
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
  await a.run("act({ type: 'skin', skin: 'bracket' })");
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
  await a.find("inspector", words.menu.asFooter, "cell").onclick();
  await until(() => a.sent().length === sent + 1, "the click sent");
  await settled();
  assert.equal(session.host.text(), file, "the file as it was");
  await a.element("undo").onclick();
  assert.deepEqual(session.host.saved(), { presets: { balanced: { padding: 2 } } }, "the Undo of the change before it");
});

test("a preset looked at is drawn in its own rows, only to see; Not shown stays as saved", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  // A module the look places and the saved settings do not: Not shown is about the saved ones, not a count, which a
  // module coming and going with the time the footer is drawn at would change.
  assert.equal(a.run("notDrawnWhy('context.bar')"), "notPlaced");
  assert.deepEqual([a.element("above").children.length, a.element("below").children.length, removes(a)], [0, 2, 2]);
  a.over(preset(a, "detailed"));
  await tick();
  assert.equal(a.run("S.frame.rows.length"), 3);
  assert.deepEqual([a.element("above").children.length, a.element("below").children.length], [1, 2]);
  assert.equal(removes(a), 0, "no row of a look can be removed");
  assert.equal(a.run("notDrawnWhy('context.bar')"), "notPlaced", "Not shown is about the saved settings");
  a.overNothing();
  assert.deepEqual([a.element("above").children.length, a.element("below").children.length, removes(a)], [0, 2, 2]);
  // A color set looked at keeps the rows, and still they are only to see.
  a.over(a.find("palettes", "nord", "tile"));
  await tick();
  assert.equal(removes(a), 0);
  a.overNothing();
  assert.equal(removes(a), 2);
});

test("a look ends when Pi goes, and the footer as saved is drawn", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  const ground = a.run("S.frame.surround.ground");
  a.over(a.find("palettes", "nord", "tile"));
  await tick();
  assert.notEqual(a.run("S.frame.surround.ground"), ground);
  session.close();
  assert.equal(a.run("S.frame.surround.ground"), ground);
});

test("a look Pi cannot draw ends, and why is said", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  session.host.write("{");
  a.over(a.find("palettes", "nord", "tile"));
  await tick();
  assert.equal(a.element("toast").hidden, false);
  assert.equal(a.run("looking"), undefined);
});

test("a click's late answer leaves the look the pointer moved on to", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  const nord = a.find("palettes", "nord", "tile");
  const gruvbox = a.find("palettes", "gruvbox", "tile");
  a.over(nord);
  a.holdNextAct();
  const clicked = nord.onclick();
  a.over(gruvbox);
  await tick();
  const ground = a.run("S.frame.surround.ground");
  a.release();
  await clicked;
  await tick();
  assert.equal(session.host.saved().presets.balanced.palette, "nord");
  assert.equal(a.run("looking && looking.key"), JSON.stringify({ type: "palette", palette: "gruvbox" }));
  assert.equal(a.run("S.frame.surround.ground"), ground, "still drawn in gruvbox");
});

test("a look's frames are its own: an older one that comes late is not drawn", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  a.over(a.find("palettes", "nord", "tile"));
  await tick();
  const looked = a.run("JSON.stringify(S.frame)");
  a.overNothing();
  const saved = a.run("JSON.stringify(S.frame)");
  a.dispatch("frame", looked);
  assert.equal(a.run("JSON.stringify(S.frame)"), saved);
});

test("while a page looks, another page's change is what it shows of the saved settings, and draws when the look ends", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  const b = session.tab();
  a.over(a.find("palettes", "nord", "tile"));
  await tick();
  // cwd itself, not a count: another module may come and go with the time the footer is drawn at.
  assert.equal(a.run("notDrawnWhy('cwd')"), undefined, "cwd drawn before");
  await b.run("act({ type: 'takeOut', id: 'cwd' })");
  assert.equal(a.run("notDrawnWhy('cwd')"), "notPlaced", "cwd taken out, in Not shown of the page looking");
  assert.ok(a.all(a.element("tray-chips")).some((one) => one.dataset?.id === "cwd"), "its chip in Not shown");
  assert.equal(a.run("looking && looking.shown"), true, "still looking");
  session.close();
  assert.equal(a.run("S.frame.rows.flat().some((run) => run.id === 'cwd')"), false, "the footer as saved now");
});

test("a look ends when its choice is no longer there: the side panel gives way, or the list shows other sets; drawn again, it stays", async (t) => {
  const session = await reviewSession(t);
  const a = session.tab();
  a.over(a.find("palettes", "nord", "tile"));
  await tick();
  // Drawn again with the same choices: the look stays, nothing is sent.
  const looks = a.looked().length;
  a.run("$('panel').dataset.key = ''; drawPanel();");
  assert.equal(a.looked().length, looks);
  assert.ok(a.run("looking"));
  // Only sets of another mood shown: nord is not there.
  a.element("moods").children.find((one) => one.textContent === words.web.moods.monochrome).onclick();
  assert.equal(a.run("looking"), undefined);
  assert.deepEqual(a.looked().at(-1), null);
  // The side panel goes for a module's choices, by the keyboard with the pointer still.
  a.element("moods").children.find((one) => one.textContent === words.web.allMoods).onclick();
  a.over(a.find("palettes", "nord", "tile"));
  await tick();
  await a.run("openInspector('cwd')");
  assert.equal(a.run("looking"), undefined);
  assert.deepEqual(a.looked().at(-1), null);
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
  const document = apply({ presets: { balanced: { skin: "plain" } } }, { type: "pageTheme", theme: "grape" });
  assert.equal(document.pageTheme, "grape", "at the top of the file, not in the preset in use");
  assert.deepEqual(document.presets, { balanced: { skin: "plain" } });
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
test("a frame of the footer keeps the border's cells and colors them, and leaves Not shown and the page's colors as they are", () => {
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
  // Each time Not shown is gone through: it reads its key before deciding to build anything.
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
  assert.equal(chipsDrawn + titled + chipsRead, 0, "the same modules drawn: Not shown as it was, not even gone through");
  assert.equal(page.run("paints"), 0);
  // A frame that draws one module fewer puts it in Not shown.
  const frame = at(4000);
  const gone = frame.rows.flat().find((run) => run.id).id;
  page.dispatch("frame", { ...frame, rows: frame.rows.map((row) => row.filter((run) => run.id !== gone)) });
  assert.equal(chipsDrawn, 1);
  assert.ok(page.all(chips).some((node) => node.dataset.id === gone), gone);
  // The page's colors are written when what they are made from changes, and only then.
  page.run("lookAtTheme(S.pageTheme); lookAtTheme(undefined); render();");
  assert.equal(page.run("paints"), 0, "the theme in use looked at, and a state that changes nothing");
  page.run("lookAtTheme('night')");
  assert.ok(page.run("paints") > 0, "another theme");
  page.run("paints = 0; lookAtTheme(undefined)");
  assert.ok(page.run("paints") > 0, "and back");
  // A state that changes nothing writes no text: a text written anew is laid out and drawn again.
  const labels = ["title", "restore", "undo", "layout-title", "tray-title", "tray-count", "look-label", "effects-label"].map((id) => page.element(id));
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
// A drag holds the rows as they were: Not shown waits with them, or a module could be in both.
test("frames that come during a drag change neither the rows nor Not shown; when it ends, both follow the last one", () => {
  const settings = { ...DEFAULTS, effects: { ...DEFAULTS.effects, border: true } };
  const frame = frameNow(inputs(settings));
  const state = stateOf(inputs(settings));
  const page = pageDom({ ...state, frame });
  page.run("document.querySelectorAll = (selector) => (selector === '.row' ? [...$('above').children, ...$('below').children] : [])");
  page.dispatch("frame", frame);
  const chips = page.element("tray-chips");
  const gone = frame.rows.flat().find((run) => run.id).id;
  const without = { ...frame, rows: frame.rows.map((row) => row.filter((run) => run.id !== gone)) };
  const inTray = () => page.all(chips).some((node) => node.dataset && node.dataset.id === gone);
  const inRows = () => [...page.all(page.element("above")), ...page.all(page.element("below"))].some((node) => node.dataset && node.dataset.id === gone && (node.className || "").includes("mod"));
  page.run("dragging = { id: 'x', ghost: { remove() {} } }");
  page.dispatch("frame", without);
  // A state while it lasts (from the terminal, another window) holds them too.
  page.dispatch("state", { ...state, canUndo: !state.canUndo });
  assert.ok(!inTray() && inRows(), "not yet");
  page.run("endDrag(false)");
  assert.ok(inTray() && !inRows(), "the drag ended without a drop: it is in Not shown, not in a row");
  // Gone and back during a drag: at its end, in a row again, and not in Not shown.
  page.run("dragging = { id: 'x', ghost: { remove() {} } }");
  page.dispatch("frame", frame);
  page.dispatch("state", { ...state });
  page.dispatch("frame", without);
  page.dispatch("frame", frame);
  page.run("endDrag(false)");
  assert.ok(!inTray() && inRows(), "back where it was");
  // A state that changes what Not shown holds, the footer drawn the same: followed at the end too.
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
  const page = pageDom({ ...state, sampled: [id], frame });
  page.run("document.querySelectorAll = (selector) => (selector === '.row' ? [...$('above').children, ...$('below').children] : [])");
  page.dispatch("frame", frame);
  const marked = () => page.all(page.element("below")).concat(page.all(page.element("above"))).filter((node) => node.dataset && node.dataset.id === id).map((node) => node.className);
  assert.ok(marked().some((name) => name.includes("sample")), marked().join());
  page.dispatch("state", { ...state, sampled: [] });
  page.dispatch("frame", frame);
  assert.ok(marked().length && !marked().some((name) => name.includes("sample")), marked().join());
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

// The card stays open after a click, as every choice on the page: the pointer is still on the theme, so the page stays in
// its colors until Pi's state says it is in use, and nothing on the page has to remember a theme of its own.
test("a theme clicked is saved and the card stays open, in its colors; Pi's state marks it, the tiles kept", async () => {
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  page.run("openThemes()");
  const tile = (name) => page.all(page.element("theme-list")).find((node) => node.dataset.theme === name);
  const night = tile("night");
  page.over(night);
  night.onclick();
  await until(() => page.sent().length === 1, "the save sent");
  assert.deepEqual(page.sent(), [{ type: "pageTheme", theme: "night" }]);
  assert.equal(page.element("themes").hidden, false, "the card stays open");
  assert.equal(page.run("themeLook"), "night", "in the theme under the pointer");
  assert.equal(night.attributes["aria-checked"], "false", "in use only when Pi says so");
  page.dispatch("state", stateOf(inputs({ ...DEFAULTS, pageTheme: "night" })));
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

// The tiles stand apart, so a pointer moved from one theme to the next goes over the card between them: there the page
// kept flashing back to the saved theme, light between two dark ones.
test("between two themes in the card the page keeps the one looked at; off the card the saved one comes back", () => {
  const page = pageDom({ ...stateOf(inputs(DEFAULTS)), frame: frameNow(inputs(DEFAULTS)) });
  page.run("openThemes()");
  const card = page.element("themes");
  const tile = (name) => page.all(page.element("theme-list")).find((node) => node.dataset.theme === name);
  const pointerOn = (inCard) => page.handlers.get("document pointerover")({ target: { closest: (selector) => (inCard && selector === "#themes" ? card : null) } });
  page.over(tile("night"));
  pointerOn(true);
  assert.equal(page.run("themeLook"), "night", "between the tiles");
  page.over(tile("ocean"));
  assert.equal(page.run("themeLook"), "ocean");
  pointerOn(false);
  assert.equal(page.run("themeLook"), undefined, "off the card");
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
  const same = [{ type: "use", name: "balanced" }, { type: "skin", skin: DEFAULTS.skin }, { type: "palette", palette: DEFAULTS.palette }, { type: "padding", padding: DEFAULTS.padding }, { type: "fill", fill: DEFAULTS.fill ?? null }, { type: "pageTheme", theme: "peach" },
    ...Object.entries(DEFAULTS.effects).map(([name, on]) => ({ type: "switch", name, on })), { type: "color", id: "cwd", color: null }, { type: "effect", id: "cwd", effect: null }, { type: "restoreModule", id: "cwd" }];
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
