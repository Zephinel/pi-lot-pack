// Fill, and a module's own block: which parts an item gets in each look. The colors are in colors.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";

import { loadThemeFromPath } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { visibleWidth } from "@earendil-works/pi-tui";

import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import { layoutRow } from "../layout.ts";
import { PALETTE_NAMES } from "../palettes.ts";
import { DEFAULTS, parseSettings } from "../settings.ts";
import { paletteSwatches } from "../web/render.ts";
import { LOOKS } from "./looks.mjs";
import { effectsOf, inBalanced, settingsText } from "./settings-text.mjs";

const snapshot = {
  cwd: "/w/app", home: "/w", branch: "main", sessionName: undefined, model: { id: "m1", provider: "p", reasoning: true }, thinking: "xhigh",
  context: undefined, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }, cacheHit: undefined, subscription: false, git: undefined,
  activity: { tools: [] }, busy: false, statuses: [], now: 0, counts: { messages: 0, turns: 0, compactions: 0 }, startedAt: undefined,
  turn: { startedAt: undefined, lastMs: undefined }, speed: undefined, compactAt: undefined, sessionId: "x", version: "1", host: { name: "m", remote: false },
  container: undefined, runtime: undefined, pr: undefined, repo: undefined, custom: new Map(),
};
const rowsOf = (over) => compose(snapshot, { ...DEFAULTS, rows: [{ left: ["cwd", "git.branch", "model"], right: ["thinking"] }], glyphs: "nerd", ...over }, words, []);
const draw = (over, id = "git.branch") => rowsOf(over).flatMap((row) => [...row.left, ...row.right]).find((item) => item.id === id).forms.full;
const text = (parts) => parts.map((piece) => piece.text).join("");
const filled = (parts) => parts.filter((piece) => !piece.edge).every((piece) => piece.fill) && parts.some((piece) => piece.fill);

test("each look in each fill: what stands around the text, and whether it has a block", () => {
  const cases = [
    ["plain", undefined, "main", false], ["plain", "text", "main", false], ["plain", "soft", "\ue0b6 main \ue0b4", true], ["plain", "solid", "\ue0b6 main \ue0b4", true],
    ["bracket", undefined, "[main]", false], ["bracket", "text", "[main]", false], ["bracket", "soft", "\ue0b6 [main] \ue0b4", true], ["bracket", "solid", "\ue0b6 [main] \ue0b4", true],
    ["pill", undefined, "\ue0b6 main \ue0b4", true], ["pill", "text", "\ue0b7main\ue0b5", false], ["pill", "soft", "\ue0b6 main \ue0b4", true], ["pill", "solid", "\ue0b6 main \ue0b4", true],
    ["arrow", undefined, " main \ue0b0", true], ["arrow", "text", "main", false], ["arrow", "soft", " main \ue0b0", true], ["arrow", "solid", " main \ue0b0", true],
  ];
  for (const [look, fill, wanted, block] of cases) {
    const parts = draw({ ...LOOKS[look], ...(fill ? { fill } : {}) });
    assert.equal(text(parts), wanted, `${look} ${fill}`);
    assert.equal(filled(parts), block, `${look} ${fill}: a block`);
  }
  assert.equal(text(draw({ ...LOOKS.pill, fill: "text", glyphs: "unicode" })), "main", "no Nerd Font: no ends");
  // A block's ends are its own setting, whatever the join and the look; no block, no ends.
  assert.equal(text(draw({ skin: "plain", fill: "soft", ends: "flat" })), " main ");
  assert.equal(text(draw({ skin: "bracket", fill: "solid", ends: "flat" })), " [main] ");
  assert.equal(text(draw({ skin: "plain", ends: "arrow" })), "main", "no block: no ends");
  assert.equal(text(draw({ ...LOOKS.pill, ends: "arrow" })), " main \ue0b0");
  assert.equal(text(draw({ ...LOOKS.pill, fill: "text", ends: "arrow" })), "main", "an outline is round ends only");
  assert.equal(text(draw({ skin: "plain", fill: "soft", ends: "flat", padding: 0 })), "main");
  assert.equal(text(draw({ skin: "plain", fill: "soft", ends: "flat", padding: 2 })), "  main  ");
});

test("soft and solid are drawn the same way in every look and join; a join of blocks gives a block where no fill is set", () => {
  const form = (over) => draw(over).find((piece) => piece.fill)?.form;
  for (const [name, look] of Object.entries(LOOKS)) {
    assert.equal(form({ ...look, fill: "soft" }), "soft", name);
    assert.equal(form({ ...look, fill: "solid" }), "powerline", name);
  }
  for (const name of ["pill", "arrow"]) {
    assert.equal(form(LOOKS[name]), "capsule", `${name}: its own block`);
    assert.equal(form({ ...LOOKS[name], styles: { "git.branch": { block: "text" } } }), undefined, `${name}: a module's text takes its block away`);
  }
});

test("a module's own block wins over the footer's, and only for it", () => {
  const styles = { "git.branch": { block: "solid" }, model: { block: "text" } };
  for (const [name, look] of Object.entries(LOOKS)) {
    assert.equal(draw({ ...look, fill: "soft", styles }).find((piece) => piece.fill).form, "powerline", name);
    assert.equal(filled(draw({ ...look, fill: "soft", styles }, "model")), false, name);
    assert.equal(draw({ ...look, fill: "soft", styles }, "cwd").find((piece) => piece.fill).form, "soft", name);
  }
  assert.equal(filled(draw({ skin: "plain", styles })), true, "a block in a footer without them");
});

test("a module's color is its block's: drawn wherever it has one, never without", () => {
  const styles = { "git.branch": { color: "red" } };
  for (const [name, look] of Object.entries(LOOKS)) assert.equal(draw({ ...look, fill: "soft", styles })[0].role, "red", name);
  for (const [name, look] of Object.entries(LOOKS)) assert.notEqual(draw({ ...look, fill: "text", styles })[0].role, "red", name);
  assert.equal(draw({ skin: "plain", styles: { "git.branch": { color: "red", block: "soft" } } })[0].role, "red");
});

test("a rainbow stands on a deep block where there is one, and has none where there is none", () => {
  for (const [name, look] of Object.entries(LOOKS)) assert.equal(draw({ ...look, fill: "solid" }, "thinking")[0].role, "spectrum", name);
  for (const [name, look] of Object.entries(LOOKS)) assert.notEqual(draw({ ...look, fill: "text" }, "thinking")[0].role, "spectrum", name);
});

test("with the rainbow not drawn, its block is the module's own: the footer's switch, the module's own switches and effect", () => {
  const off = { effects: effectsOf("off") };
  for (const [skin, look] of Object.entries(LOOKS)) {
    const role = (over) => draw({ ...look, fill: "solid", ...over }, "thinking")[0].role;
    const own = role({ ...off, styles: { thinking: { effect: "none" } } });
    assert.notEqual(own, "spectrum");
    assert.equal(role(off), own, `${skin}: the switch is off`);
    assert.equal(role({ ...off, styles: { thinking: { color: "red" } } }), "red", `${skin}: the chosen color is drawn`);
    assert.equal(role({ styles: { thinking: { color: "red" } } }), "spectrum", `${skin}: on, the rainbow has its own`);
    assert.equal(role({ ...off, styles: { thinking: { effect: "rainbow", color: "red" } } }), "spectrum", `${skin}: the module's own effect`);
    assert.equal(role({ ...off, styles: { thinking: { effects: { rainbow: true } } } }), "spectrum", `${skin}: the module's own switch on`);
    assert.equal(role({ styles: { thinking: { effects: { rainbow: false }, color: "red" } } }), "red", `${skin}: the module's own switch off`);
    // Flow without the rainbow is nothing; alone it stands still as the rainbow.
    assert.equal(role({ effects: { ...effectsOf("off"), flow: true } }), own, `${skin}: flow alone`);
    assert.equal(role({ effects: { ...effectsOf("off"), rainbow: true } }), "spectrum", `${skin}: still`);
  }
});

test("between two items: two columns between bare texts, one beside a block, brackets or ends, an arrow between two blocks", () => {
  const plain = (over, width = 200) => layoutRow(rowsOf(over)[0], width, { width: visibleWidth, cut: (one) => one, paint: (piece) => piece.text }).trimEnd();
  // The left side: `~/app`'s text, main and m1, with what each has around it.
  const drawn = (over) => plain({ ...over, rows: [{ left: ["git.branch", "model", "cwd"], right: [] }] });
  const cwd = text(draw({ skin: "plain" }, "cwd")); const model = text(draw({ skin: "plain" }, "model"));
  assert.equal(drawn({ skin: "plain" }), `main  ${model}  ${cwd}`);
  assert.equal(drawn({ skin: "plain", fill: "text" }), `main  ${model}  ${cwd}`);
  assert.equal(drawn({ ...LOOKS.pill, fill: "text", glyphs: "unicode" }), `main  ${model}  ${cwd}`, "with no Nerd Font a pill without a block is as plain");
  assert.equal(drawn({ ...LOOKS.pill, fill: "text" }), `\ue0b7main\ue0b5 \ue0b7${model}\ue0b5 \ue0b7${cwd}\ue0b5`);
  assert.equal(drawn({ skin: "bracket" }), `[main] [${model}] [${cwd}]`);
  // A block at the screen's edge keeps one column clear there.
  for (const fill of ["soft", "solid"]) assert.equal(drawn({ skin: "plain", fill, ends: "flat" }), `  main   ${model}   ${cwd}`, fill);
  // Blocks apart (no joint between them): each has its own two ends.
  assert.equal(drawn({ skin: "plain", fill: "soft" }), `\ue0b6 main \ue0b4 \ue0b6 ${model} \ue0b4 \ue0b6 ${cwd} \ue0b4`);
  assert.equal(drawn({ skin: "plain", fill: "soft", ends: "fade" }), `░▒▓ main ▓▒░ ░▒▓ ${model} ▓▒░ ░▒▓ ${cwd} ▓▒░`);
  assert.equal(drawn(LOOKS.arrow), `  main \ue0b0 ${model} \ue0b0 ${cwd} \ue0b0`);
  assert.equal(drawn({ ...LOOKS.arrow, fill: "text" }), `main  ${model}  ${cwd}`);
  // One footer, items of both kinds: each two that meet.
  const none = { block: "text" };
  assert.equal(drawn({ skin: "plain", fill: "soft", ends: "flat", padding: 0, styles: { "git.branch": none, model: none } }), `main  ${model} ${cwd}`);
  assert.equal(drawn({ skin: "plain", ends: "flat", padding: 0, styles: { "git.branch": { block: "soft" }, model: { block: "soft" } } }), ` main ${model} ${cwd}`);
});

test("a row with items of both kinds is never wider than its width", () => {
  for (const [name, look] of Object.entries(LOOKS)) for (const glyphs of ["unicode", "nerd"]) for (let width = 1; width <= 60; width += 1) {
    const styles = { "git.branch": { block: "text" }, model: { block: "text" }, thinking: { block: "solid" } };
    const line = layoutRow(rowsOf({ ...look, glyphs, fill: "soft", styles })[0], width, { width: visibleWidth, cut: (one, columns) => one.slice(0, columns), paint: (piece) => piece.text });
    assert.ok(visibleWidth(line) <= width, `${name} ${glyphs} ${width}: ${line}`);
  }
});

test("a light or a breath covers the thin ends too (the round ends stood still)", () => {
  const parts = draw({ ...LOOKS.pill, fill: "text", styles: { "git.branch": { effect: "breath" } } });
  assert.deepEqual(parts.map((piece) => piece.effect), ["breath", "breath", "breath"]);
  assert.deepEqual(parts.map((piece) => piece.sweep), [{ at: 0, of: 6 }, { at: 1, of: 6 }, { at: 5, of: 6 }]);
});

test("fill and block are read from the settings; a wrong one makes the file unusable and says which there are", () => {
  for (const fill of ["text", "soft", "solid"]) {
    const parsed = parseSettings(settingsText({ fill, styles: { cwd: { block: fill } } }), words);
    assert.equal(parsed.ok, true, parsed.why);
    assert.equal(parsed.settings.fill, fill);
    assert.equal(parsed.settings.styles.cwd.block, fill);
    assert.deepEqual(parsed.unknown, []);
  }
  assert.equal(parseSettings(settingsText({}), words).settings.fill, undefined, "not set: as the look draws it");
  assert.deepEqual(parseSettings(settingsText({ fill: "faint" }), words), { ok: false, why: inBalanced(words.settings.choice("fill", ["text", "soft", "solid"])) });
  for (const block of ["faint", null, true]) assert.equal(parseSettings(settingsText({ styles: { cwd: { block } } }), words).ok, false, String(block));
  // Another extension's text and the user's own modules are drawn as every module is.
  assert.equal(parseSettings(settingsText({ styles: { "status.caveman": { block: "soft" } } }), words).ok, true);
});

test("the page shows each color set in its colors whatever the fill is, the first drawn with no block too", () => {
  const theme = loadThemeFromPath(new URL("../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/dark.json", import.meta.url).pathname, "truecolor");
  const swatches = (over) => paletteSwatches({ theme, settings: { ...DEFAULTS, ...over }, words, snapshot: { ...snapshot, context: { percent: 38, tokens: 76_000, window: 200_000 }, usage: { ...snapshot.usage, cost: 1.84 } }, sample: undefined, segments: [], width: 120, at: 0 }, PALETTE_NAMES);
  const first = swatches({ fill: "text", styles: { cwd: { block: "text" } } });
  for (const palette of PALETTE_NAMES) assert.equal(first[palette].length, 5, palette);
});

test("+n has the footer's block", () => {
  const more = (over) => compose(snapshot, { ...DEFAULTS, rows: [{ left: ["*"], right: [] }], glyphs: "nerd", ...over }, words, [1, 2, 3].map((n) => ({ id: `ext.${n}`, text: "x", tone: "muted", priority: 1 })))[0].more.left[2];
  for (const [name, look] of Object.entries(LOOKS)) {
    assert.equal(filled(more({ ...look, fill: "soft" })), true, name);
    assert.equal(filled(more({ ...look, fill: "text" })), false, name);
  }
});

test("the thin ends have their text's color, the user's own too", () => {
  for (const color of ["red", "#ff8800", "accent"]) assert.deepEqual(draw({ ...LOOKS.pill, fill: "text", styles: { "git.branch": { text: color } } }).map((piece) => piece.letters), [color, color, color]);
});
