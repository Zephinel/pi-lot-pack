// The colors as drawn: every palette, in Pi's real dark and light themes, in every look with fills,
// measured on the escape codes the footer writes. What is checked is what the terminal shows, not what a rule intends:
// a rule that was meant to keep two pills apart once did not, and nobody looked.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { colorToRgb, indexedColor } from "@earendil-works/pi-tui";

import { fromOklch, toOklch } from "../contrast.ts";
import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import { COLORS, isRule, PALETTE_NAMES, SCHEMES } from "../palettes.ts";
import { DEFAULTS } from "../settings.ts";
import { createFooterView, RULE_GROUND } from "../view.ts";
import { effectsOf } from "./settings-text.mjs";
import { LOOKS } from "./looks.mjs";

/** Blocks joined at arrows, solid: how the arrows were first drawn. */
const ARROW = { ...LOOKS.arrow, fill: "solid" };
/** The settings of a way to draw, by its name in these tests. */
const AS = (name) => ({ plain: LOOKS.plain, pill: LOOKS.pill, arrow: ARROW })[name];

const { loadThemeFromPath } = await import(join(import.meta.dirname, "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js"));
const THEMES = join(import.meta.dirname, "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme");

const ARROWS = new Set(["", "", "", ""]);
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const oklab = ([r, g, b]) => {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const distance = (a, b) => Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]));

/** The cells of a line: character, foreground and background as drawn (undefined: the terminal's own). */
function cells(line) {
  const out = [];
  let fg;
  let bg;
  let inverse = false;
  for (const found of line.matchAll(/\x1b\[([0-9;]*)m|([^\x1b])/gu)) {
    if (found[2] !== undefined) { out.push({ ch: found[2], fg, bg, ...(inverse ? { inverse } : {}) }); continue; }
    const codes = found[1].split(";").map(Number);
    for (let i = 0; i < codes.length; i += 1) {
      const code = codes[i];
      if (code === 0) { fg = bg = undefined; inverse = false; }
      else if (code === 7) inverse = true;
      else if (code === 27) inverse = false;
      else if (code === 39) fg = undefined;
      else if (code === 49) bg = undefined;
      else if ((code === 38 || code === 48) && codes[i + 1] === 2) { const rgb = codes.slice(i + 2, i + 5); if (code === 38) fg = rgb; else bg = rgb; i += 4; }
      else if ((code === 38 || code === 48) && codes[i + 1] === 5) { const { r, g, b } = colorToRgb(indexedColor(codes[i + 2])); if (code === 38) fg = [r, g, b]; else bg = [r, g, b]; i += 2; }
    }
  }
  return out;
}
const same = (a, b) => a && b && a.every((v, i) => v === b[i]);
/**
 * The fills along a line, one entry per pill in order, null where the terminal's own background separates them. A pill
 * starts at a round start or a backward arrow, after a forward arrow, or after a gap, and has the color it starts with;
 * so two pills of one color stay two entries and the check below sees them run together (counted
 * by color runs, a `+n` that merged went unseen).
 */
const [ARROW_ON, ARROW_BACK, ROUND_START, ROUND_END] = ["\ue0b0", "\ue0b2", "\ue0b6", "\ue0b4"];
function fills(line) {
  const out = [];
  const add = (color, always) => { if (always || !same(out.at(-1), color)) out.push(color); };
  for (const cell of cells(line)) {
    if (cell.ch === ARROW_ON) { add(cell.fg); if (cell.bg) add(cell.bg, true); continue; }
    if (cell.ch === ARROW_BACK) { if (cell.bg) add(cell.bg); add(cell.fg, true); continue; }
    if (cell.ch === ROUND_START) { add(cell.fg, true); continue; }
    if (cell.ch === ROUND_END) { add(cell.fg); continue; }
    if (!cell.bg) { if (out.length && out.at(-1) !== null) out.push(null); continue; }
    // A pill's color is where it starts; inside it an effect may move the fill cell by cell.
    if (!out.length || out.at(-1) === null) add(cell.bg);
  }
  return out;
}

const snapshot = (over = {}) => ({
  cwd: "/Users/kim/Development/pi-lot-pack", home: "/Users/kim", branch: "main", sessionName: "footer design",
  model: { id: "claude-opus-5-5", provider: "anthropic", reasoning: true }, thinking: "xhigh",
  context: { percent: 38, tokens: 76_000, window: 200_000 },
  usage: { input: 1_200_000, output: 48_000, cacheRead: 890_000, cacheWrite: 12_000, cost: 1.84 }, cacheHit: 94, subscription: false,
  git: { ahead: 0, behind: 0, staged: 1, modified: 2, untracked: 0, conflicts: 0 },
  activity: { tools: [["bash", 2]] }, busy: false, statuses: [{ key: "toolsets", text: "tool set: read-only" }, { key: "permissions", text: "permissions: sandbox on" }],
  now: 0, counts: { messages: 0, turns: 0, compactions: 0 }, sessionMs: undefined, turn: { startedAt: undefined, lastMs: undefined },
  speed: { perSecond: 62, now: false }, compactAt: undefined, sessionId: "x", version: "1.5.0", host: { name: "m", remote: false }, container: undefined,
  runtime: undefined, pr: undefined, repo: { operation: undefined, worktree: undefined }, custom: new Map(),
  ...over,
});
// Warnings and errors: red and yellow next to the other colors.
const alarm = snapshot({ context: { percent: 92, tokens: 184_000, window: 200_000 }, git: { ahead: 0, behind: 0, staged: 1, modified: 2, untracked: 0, conflicts: 2 }, repo: { operation: "rebase 2/5", worktree: undefined } });
/** The mark of an empty cell of the context bar where its track is not drawn. */
const TRACK_MARK = words.modules.contextBar.offTrack;
/** The context bar's filled cells: a shape, not text, held to 3:1 as a shape is, below. */
const BAR_BLOCKS = new Set([words.modules.contextBar.full, ...words.modules.contextBar.eighths]);
const SEGMENTS = Array.from({ length: 5 }, (_, at) => ({ id: `ext${at}.item`, text: `extension item number ${at}`, tone: "muted", priority: 5 }));
const ROWS = [
  { left: ["cwd", "git.branch", "git.status", "git.state", "session"], right: ["model", "thinking"] },
  { left: ["context.bar", "context", "cost", "cache", "speed", "activity"], right: ["*"] },
];

/** Colors picked in the browser: one bright, one the background itself, white, middle gray, one deep. */
const PICKED = ["#ff8800", "#1a1b26", "#ffffff", "#7f7f7f", "#3a0ca3"];

function draws() {
  const out = [];
  for (const [themeName, file] of [["dark", "dark.json"], ["light", "light.json"]]) {
    const theme = loadThemeFromPath(join(THEMES, file), "truecolor");
    for (const palette of PALETTE_NAMES) for (const skin of ["pill", "arrow"]) for (const glyphs of ["unicode", "nerd"]) for (const [sample, data] of [["usual", snapshot()], ["alarm", alarm]]) {
      const settings = { ...DEFAULTS, rows: ROWS, ...AS(skin), glyphs, palette };
      const view = createFooterView(theme, { rows: () => compose(data, settings, words, []), fallback: () => "FALLBACK", look: () => ({ palette, effects: effectsOf("calm"), busy: false, plain: false, rowGap: true }) });
      out.push({ name: `${themeName} ${palette} ${skin} ${glyphs} ${sample}`, lines: view.render(140), theme: themeName, palette });
    }
    // A color of the user's own on each module: every color, and one color on a whole row, whose pills touch.
    const ids = ROWS.flatMap((row) => [...row.left, ...row.right]).filter((id) => id !== "*");
    for (const [kind, styles] of [["each", Object.fromEntries(ids.map((id, at) => [id, { color: COLORS[at % COLORS.length] }]))], ...[...COLORS, ...PICKED].map((color) => [`all ${color}`, Object.fromEntries(ids.map((id) => [id, { color }]))])]) {
      for (const palette of PALETTE_NAMES) for (const skin of ["pill", "arrow", "plain"]) {
        const settings = { ...DEFAULTS, rows: ROWS, ...AS(skin), glyphs: "nerd", palette, styles };
        const view = createFooterView(theme, { rows: () => compose(alarm, settings, words, []), fallback: () => "FALLBACK", look: () => ({ palette, effects: effectsOf("calm"), busy: false, plain: false, rowGap: true }) });
        out.push({ name: `${themeName} ${palette} ${skin} colors ${kind}`, lines: view.render(140), theme: themeName, palette });
      }
    }
    // Fill and the module's own block: every look, one fill and fills side by side.
    const LOOKS = ["plain", "pill", "arrow"];
    const blocks = ["text", "soft", "solid"];
    for (const palette of PALETTE_NAMES) for (const skin of LOOKS) for (const [kind, over] of [["soft", { fill: "soft" }], ["solid", { fill: "solid" }], ["text", { fill: "text" }],
      ["mixed", { fill: "soft", styles: Object.fromEntries(ids.map((id, at) => [id, { block: blocks[at % 3] }])) }],
      ["mixed colors", { fill: "solid", styles: Object.fromEntries(ids.map((id, at) => [id, { block: blocks[(at + 1) % 3], color: [...COLORS, ...PICKED][at % 14] }])) }]]) for (const data of [snapshot(), alarm]) {
      const settings = { ...DEFAULTS, rows: ROWS, ...AS(skin), glyphs: "nerd", palette, ...over };
      const view = createFooterView(theme, { rows: () => compose(data, settings, words, []), fallback: () => "FALLBACK", look: () => ({ palette, effects: effectsOf("calm"), busy: false, plain: false, rowGap: true }) });
      out.push({ name: `${themeName} ${palette} ${skin}${skin === "arrow" ? " nerd" : ""} fill ${kind}`, lines: view.render(160), theme: themeName, palette });
    }
    // Other extensions' items that do not fit: `+n` stands next to their pills (it ran into them).
    for (const palette of PALETTE_NAMES) for (const skin of ["pill", "arrow"]) for (const glyphs of ["unicode", "nerd"]) for (const width of [60, 80]) {
      const settings = { ...DEFAULTS, rows: [{ left: ["cwd", "model"], right: ["*"] }], ...AS(skin), glyphs, palette };
      const view = createFooterView(theme, { rows: () => compose(snapshot({ statuses: [{ key: "toolsets", text: "tool set: read-only" }] }), settings, words, SEGMENTS), fallback: () => "FALLBACK", look: () => ({ palette, effects: effectsOf("calm"), busy: false, plain: false, rowGap: true }) });
      out.push({ name: `${themeName} ${palette} ${skin} ${glyphs} crowded at ${width}`, lines: view.render(width), theme: themeName, palette });
    }
  }
  return out;
}
const DRAWN = draws();
/** In 256 colors: the terminal draws the nearest of them, and each check is of what it draws. */
const DRAWN_256 = [["dark", "dark.json"], ["light", "light.json"]].flatMap(([themeName, file]) => {
  const theme = loadThemeFromPath(join(THEMES, file), "256color");
  return PALETTE_NAMES.flatMap((palette) => [["pill"], ["arrow"], ["plain"], ["plain", "soft"], ["pill", "soft"], ["arrow", "soft"], ["plain", "solid"], ["pill", "solid"]].flatMap(([skin, fill]) => ["unicode", "nerd"].flatMap((glyphs) => [["usual", snapshot()], ["alarm", alarm]].map(([sample, data]) => {
    const settings = { ...DEFAULTS, rows: ROWS, ...AS(skin), glyphs, palette, ...(fill ? { fill } : {}) };
    const view = createFooterView(theme, { rows: () => compose(data, settings, words, []), fallback: () => "FALLBACK", look: () => ({ palette, effects: effectsOf("calm"), busy: false, plain: false, rowGap: true }) });
    return { name: `${themeName} 256 colors ${palette} ${skin}${fill ? ` ${fill}` : ""} ${glyphs} ${sample}`, lines: view.render(140), theme: themeName, palette };
  }))));
});

test("every text reads on what it is drawn on, 4.5:1 at least, in every palette, pill and arrow, dark and light, 256 colors too", () => {
  for (const { name, lines } of [...DRAWN, ...DRAWN_256]) {
    for (const cell of lines.flatMap(cells)) {
      // The context bar's mark of an empty cell in a block is its track, not text: it has a test of its own, below.
      if (!cell.ch.trim() || ARROWS.has(cell.ch) || cell.ch === TRACK_MARK || BAR_BLOCKS.has(cell.ch) || !cell.fg || !cell.bg) continue;
      assert.ok(contrast(cell.fg, cell.bg) >= 4.5, `${name}: "${cell.ch}" at ${contrast(cell.fg, cell.bg).toFixed(2)}`);
    }
  }
});

test("a filled cell of the context bar stands out from what it is drawn on, 2:1 at least, and from the background, 256 colors too", () => {
  const rgb = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  let filled = 0;
  for (const { name, lines, theme, palette } of [...DRAWN, ...DRAWN_256]) {
    const ground = rgb(isRule(palette) ? RULE_GROUND[theme] : SCHEMES[palette][theme].background);
    for (const cell of lines.flatMap(cells)) {
      if (!BAR_BLOCKS.has(cell.ch) || !cell.fg || !cell.bg) continue;
      filled += 1;
      assert.ok(contrast(cell.fg, cell.bg) >= 2, `${name}: "${cell.ch}" at ${contrast(cell.fg, cell.bg).toFixed(2)} on its block or track`);
      assert.ok(distance(cell.fg, ground) >= 0.12, `${name}: "${cell.ch}" sinks into the background at ${distance(cell.fg, ground).toFixed(3)}`);
    }
  }
  assert.ok(filled > 0, "the draws have bars");
});

test("an empty cell of the context bar in a block is a mark that is seen and fainter than the letters, 256 colors too", () => {
  let marks = 0;
  for (const { name, lines } of [...DRAWN, ...DRAWN_256]) {
    for (const cell of lines.flatMap(cells)) {
      if (cell.ch !== TRACK_MARK || !cell.fg || !cell.bg) continue;
      marks += 1;
      assert.ok(contrast(cell.fg, cell.bg) >= 1.5 && contrast(cell.fg, cell.bg) < 4.5, `${name}: at ${contrast(cell.fg, cell.bg).toFixed(2)}`);
    }
  }
  assert.ok(marks > 0, "the draws have bars in blocks");
});

test("two pills that touch are told apart, by 0.09 in OKLab at least: no two run into one, 256 colors too", () => {
  for (const { name, lines } of [...DRAWN, ...DRAWN_256]) {
    for (const line of lines) {
      const along = fills(line);
      along.forEach((color, at) => {
        const next = along[at + 1];
        if (color && next) assert.ok(distance(color, next) >= 0.09, `${name}: ${color} next to ${next} at ${distance(color, next).toFixed(3)}`);
      });
    }
  }
});

test("no pill sinks into the background: 0.12 in OKLab from it at least, 256 colors too", () => {
  const rgb = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  for (const { name, lines, theme, palette } of [...DRAWN, ...DRAWN_256]) {
    const ground = rgb(isRule(palette) ? RULE_GROUND[theme] : SCHEMES[palette][theme].background);
    for (const color of lines.flatMap(fills)) {
      if (color) assert.ok(distance(color, ground) >= 0.12, `${name}: ${color} on ${ground} at ${distance(color, ground).toFixed(3)}`);
    }
  }
});

test("an arrow is drawn on the color of the pill it points into, so the two touch", () => {
  for (const { name, lines } of DRAWN.filter((one) => one.name.includes("arrow nerd"))) {
    for (const line of lines) {
      const row = cells(line);
      row.forEach((cell, at) => {
        // Left side: the arrow points on, into the next pill; right side: back, into the one before.
        const into = cell.ch === ARROW_ON ? row[at + 1] : cell.ch === ARROW_BACK ? row[at - 1] : undefined;
        if (!into) return;
        if (into.bg) assert.deepEqual(cell.bg, into.bg, `${name}: the arrow's back and the pill it points into`);
        else assert.equal(cell.bg, undefined, `${name}: an arrow at the end of a side is on the terminal's background`);
        const own = row[at + (cell.ch === ARROW_ON ? -1 : 1)];
        assert.deepEqual(cell.fg, own?.bg, `${name}: an arrow in its pill's color`);
      });
    }
  }
});

test("arrow arrows point away from their side's edge: on the left side on, on the right side back, +n too", () => {
  for (const { name, lines } of DRAWN.filter((one) => one.name.includes("arrow nerd"))) {
    for (const line of lines) {
      const text = cells(line).map((cell) => (!cell.bg && cell.ch === " " ? "_" : cell.ch)).join("");
      // The sides are apart by two columns at least on the terminal's own background; inside a side, arrows join.
      const split = text.search(/_{2,}/);
      if (split < 0) continue;
      const [left, right] = [text.slice(0, split), text.slice(split)];
      assert.ok(!left.includes(ARROW_BACK), `${name}: a back arrow on the left side\n${text}`);
      assert.ok(!right.includes(ARROW_ON), `${name}: an arrow pointing on, on the right side\n${text}`);
    }
  }
});

test("the effects: a light passes over the letters, a breath fades the whole pill, its ends too, a rainbow is in bold letters; 4.5:1 at rest, 3:1 while it moves", () => {
  const hueOf = ([r, g, b]) => { const [, a, bb] = oklab([r, g, b]); return Math.round(((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360); };
  for (const [themeName, file] of [["dark", "dark.json"], ["light", "light.json"]]) {
    const theme = loadThemeFromPath(join(THEMES, file), "truecolor");
    for (const palette of PALETTE_NAMES) for (const skin of ["pill", "arrow"]) {
      const name = `${themeName} ${palette} ${skin}`;
      const draw = (data) => {
        let clock = 0;
        const settings = { ...DEFAULTS, rows: [{ left: ["activity"], right: ["thinking"] }], ...AS(skin), glyphs: "nerd", palette, effects: effectsOf("full") };
        const view = createFooterView(theme, { rows: () => compose(data, settings, words, []), fallback: () => "FALLBACK", look: () => ({ palette, effects: effectsOf("full"), busy: true, plain: false, rowGap: true }) }, undefined, () => clock);
        return Array.from({ length: 40 }, (_, step) => { clock = step * 80; return cells(view.render(120)[0]); });
      };
      const running = draw(snapshot({ busy: true, activity: { tools: [["bash", 1]] } }));
      for (const row of running) for (const cell of row) if (cell.ch.trim() && !ARROWS.has(cell.ch) && cell.fg && cell.bg) assert.ok(contrast(cell.fg, cell.bg) >= 3, `${name}: "${cell.ch}" at ${contrast(cell.fg, cell.bg).toFixed(2)}`);
      // The light: the letters of "running" are not the same in every frame.
      const letters = (row) => JSON.stringify(row.slice(0, 14).filter((cell) => /[a-z]/.test(cell.ch)).map((cell) => cell.fg));
      assert.ok(new Set(running.map(letters)).size > 1, `${name}: the light passes over the letters`);
      // The rainbow on the thinking level: several hues, vivid and bold.
      const row = running[0];
      const at = row.map((cell) => cell.ch).join("").lastIndexOf("xhigh");
      const rainbow = row.slice(at, at + 5);
      assert.ok(new Set(rainbow.map((cell) => Math.round(hueOf(cell.fg) / 30))).size >= 3, `${name}: rainbow letters`);
      // Vivid: a muddy rainbow, darkened to read on a pale pill, was about 0.045; at this lightness sRGB holds a little
      // over 0.09 for blue and violet, so 0.08 tells the two apart.
      for (const cell of rainbow) { const [, a, bb] = oklab(cell.fg); assert.ok(Math.hypot(a, bb) >= 0.08, `${name}: "${cell.ch}" chroma ${Math.hypot(a, bb).toFixed(3)}`); }
      // The breath: the whole pill fades, its first cell (a round end or its padding) too.
      const waiting = draw(snapshot({ busy: true, activity: { tools: [], phase: "waiting" } }));
      // The first cell drawn: a block at the screen's edge has a clear column before it.
      const first = (frame) => { const cell = frame.find((one) => one.bg || one.fg); return JSON.stringify(cell.bg ?? cell.fg); };
      assert.ok(new Set(waiting.map(first)).size > 1, `${name}: the breath reaches the end of the pill`);
    }
  }
  // At rest every text reads at 4.5:1: the drawings above (DRAWN, effects calm, Pi idle) check it.
});

test("a state keeps its color in a dark pill's letters; a full fill stays one color", () => {
  for (const [themeName, file] of [["dark", "dark.json"], ["light", "light.json"]]) {
    const theme = loadThemeFromPath(join(THEMES, file), "truecolor");
    for (const palette of PALETTE_NAMES) for (const skin of ["pill", "arrow"]) {
      const settings = { ...DEFAULTS, rows: [{ left: ["context.bar"], right: [] }], ...AS(skin), glyphs: "nerd", palette };
      const view = createFooterView(theme, { rows: () => compose(snapshot({ context: { percent: 95, tokens: 190_000, window: 200_000 } }), settings, words, []), fallback: () => "FALLBACK", look: () => ({ palette, effects: effectsOf("calm"), busy: false, plain: false, rowGap: true }) });
      const row = cells(view.render(80)[0]);
      const name = `${themeName} ${palette} ${skin}`;
      for (const cell of row) if (cell.ch.trim() && !ARROWS.has(cell.ch) && !BAR_BLOCKS.has(cell.ch) && cell.ch !== TRACK_MARK && cell.fg && cell.bg) assert.ok(contrast(cell.fg, cell.bg) >= 4.5, `${name}: "${cell.ch}" at ${contrast(cell.fg, cell.bg).toFixed(2)}`);
      const filled = row.filter((cell) => cell.ch === "█");
      if (themeName === "dark" && skin === "pill") {
        const colors = new Set(filled.map((cell) => cell.fg.join()));
        assert.ok(colors.size >= 3, `${name}: ${colors.size} colors in the filled cells`);
      } else {
        // No block of another color inside the pill, and no state colors in it: one fill, one letter color, and the bar's
        // filled cells one color too (its letters', moved off the background).
        const start = row.findIndex((cell) => cell.ch === "█");
        const end = row.findIndex((cell, at) => at > start && !cell.bg);
        const inside = row.slice(start, end).filter((cell) => !ARROWS.has(cell.ch) && cell.ch.trim());
        assert.equal(new Set(inside.map((cell) => cell.bg.join())).size, 1, `${name}: fills in the pill`);
        assert.equal(new Set(inside.filter((cell) => !BAR_BLOCKS.has(cell.ch) && cell.ch !== TRACK_MARK).map((cell) => cell.fg.join())).size, 1, `${name}: letter colors in the pill`);
        assert.equal(new Set(inside.filter((cell) => BAR_BLOCKS.has(cell.ch)).map((cell) => cell.fg.join())).size, 1, `${name}: colors of the bar's filled cells`);
      }
    }
  }
});

test("studio is the user's color bench, color for color", () => {
  // From the bench's own conversion for the user's numbers: green at 0.82 in the dark, pink at 0.88 in the
  // light, red for errors at 0.68 and 0.63, the neutral pill at 0.54.
  const hex = ({ r, g, b }) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  assert.deepEqual([[0.82, 0.195, 150], [0.88, 0.19, 340], [0.68, 0.195, 25], [0.54, 0.042, 150], [0.63, 0.19, 25]].map(([l, c, h]) => hex(fromOklch(l, c, h))), ["#4be67c", "#ffc2e9", "#f95b57", "#5e7662", "#e54c4a"]);
});

/** The color a module is drawn in alone: its letters in a dark pill (its fill is a deep tint there), else its fill. */
function drawnColor(theme, themeName, palette, skin, color) {
  const settings = { ...DEFAULTS, rows: [{ left: ["cwd"], right: [] }], ...AS(skin), glyphs: "unicode", palette, styles: color ? { cwd: { color } } : {} };
  const line = createFooterView(theme, { rows: () => compose(snapshot({ statuses: [] }), settings, words, []), fallback: () => "", look: () => ({ palette, effects: effectsOf("calm"), busy: false, plain: false, rowGap: false }) }).render(80)[0];
  const cell = cells(line).find((one) => one.ch === "p" && one.bg);
  return themeName === "dark" && skin === "pill" ? cell.fg : cell.bg;
}
const hueOf = (rgb) => { const [, a, b] = oklab(rgb); return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360; };

test("a module's own color is drawn in its hue, and orange and pink stand between their neighbours in every palette", () => {
  const HUES = { red: 25, orange: 55, yellow: 90, green: 145, cyan: 200, blue: 255, purple: 300, pink: 350 };
  for (const [themeName, file] of [["dark", "dark.json"], ["light", "light.json"]]) {
    const theme = loadThemeFromPath(join(THEMES, file), "truecolor");
    for (const palette of PALETTE_NAMES) for (const skin of ["pill", "arrow"]) {
      const at = Object.fromEntries(COLORS.map((color) => [color, drawnColor(theme, themeName, palette, skin, color)]));
      const name = `${themeName} ${palette} ${skin}`;
      if (isRule(palette)) for (const [color, hue] of Object.entries(HUES)) {
        const off = Math.abs(((hueOf(at[color]) - hue + 540) % 360) - 180);
        assert.ok(off < 35, `${name}: ${color} drawn at hue ${hueOf(at[color]).toFixed(0)}`);
      }
      for (const [middle, [one, two]] of [["orange", ["red", "yellow"]], ["pink", ["red", "purple"]]]) {
        const span = distance(at[one], at[two]);
        for (const side of [one, two]) assert.ok(distance(at[middle], at[side]) >= span * 0.3, `${name}: ${middle} too close to ${side} (${distance(at[middle], at[side]).toFixed(3)} of ${span.toFixed(3)})`);
      }
      assert.ok(distance(at.gray, at.red) > 0.05, `${name}: gray is not a color`);
    }
  }
});

test("a picked color is the pill itself where pills are filled, and the letters in a dark pill", () => {
  for (const [themeName, file] of [["dark", "dark.json"], ["light", "light.json"]]) {
    const theme = loadThemeFromPath(join(THEMES, file), "truecolor");
    for (const palette of PALETTE_NAMES) for (const skin of ["pill", "arrow"]) {
      const drawn = drawnColor(theme, themeName, palette, skin, "#ff8800");
      if (themeName === "dark" && skin === "pill") assert.ok(distance(drawn, [255, 136, 0]) < 0.12, `${themeName} ${palette} ${skin}: letters not the picked color`);
      else assert.deepEqual(drawn, [255, 136, 0], `${themeName} ${palette} ${skin}`);
    }
  }
});

test("a cut pill keeps its color to its last cell, the cut mark too, so an arrow next to it still joins", () => {
  let seen = 0;
  for (const { name, lines } of DRAWN.filter((one) => !one.name.includes("plain"))) {
    for (const cell of lines.flatMap(cells)) {
      if (cell.ch !== "…") continue;
      seen += 1;
      assert.ok(cell.bg, `${name}: a cut mark without its pill's color`);
    }
  }
  assert.ok(seen > 0, "some pills are cut in the samples");
});

test("the user's letter color is drawn as chosen, bold too, a color of Pi's theme as the theme has it", async () => {
  const { colorToRgb } = await import("@earendil-works/pi-tui");
  const theme = loadThemeFromPath(join(THEMES, "dark.json"), "truecolor");
  const draw = (style, skin) => {
    const settings = { ...DEFAULTS, ...AS(skin), rows: [{ left: ["cwd"], right: [] }], styles: { cwd: style } };
    const view = createFooterView(theme, { rows: () => compose({ ...snapshot(), cwd: "/tmp/footer-test", home: undefined, statuses: [] }, settings, words, []), fallback: () => "FALLBACK", look: () => ({ palette: "studio", effects: effectsOf("calm"), busy: false, plain: false, rowGap: false }) });
    return view.render(80)[0];
  };
  const letters = (line) => { const found = cells(line).filter((cell) => /[a-z]/.test(cell.ch)).map((cell) => cell.fg?.join(",")); assert.ok(found.length > 10, line); return found; };
  for (const skin of ["pill", "arrow", "plain"]) {
    // A dark red on a dark pill reads badly: drawn anyway, as the user chose it.
    assert.ok(letters(draw({ text: "#400000" }, skin)).every((fg) => fg === "64,0,0"), skin);
    assert.match(draw({ bold: true }, skin), /\x1b\[(?:[0-9;]*;)?1(?:;[0-9;]*)?m[^\x1b]*footer-test|\x1b\[1m/, `${skin}: bold`);
    const accent = colorToRgb(theme.colors.accent);
    assert.ok(letters(draw({ text: "accent" }, skin)).every((fg) => fg === `${accent.r},${accent.g},${accent.b}`), `${skin}: Pi's accent`);
  }
});

test("a color of Pi's theme as a pill's own color: drawn in every look and palette, two side by side told apart", () => {
  const theme = loadThemeFromPath(join(THEMES, "dark.json"), "truecolor");
  for (const skin of ["pill", "arrow"]) {
    for (const palette of ["studio", "catppuccin"]) {
      const settings = { ...DEFAULTS, ...AS(skin), palette, glyphs: "nerd", rows: [{ left: ["cwd", "model"], right: [] }], styles: { cwd: { color: "accent" }, model: { color: "accent" } } };
      const view = createFooterView(theme, { rows: () => compose({ ...snapshot(), statuses: [] }, settings, words, []), fallback: () => "FALLBACK", onError: (error) => { throw error; }, look: () => ({ palette, effects: effectsOf("calm"), busy: false, plain: false, rowGap: false }) });
      const line = view.render(100)[0];
      assert.doesNotMatch(line, /NaN|FALLBACK/, `${skin} ${palette}`);
      const grounds = [...new Set(cells(line).filter((cell) => cell.bg && /\S/.test(cell.ch) && !ARROWS.has(cell.ch)).map((cell) => cell.bg.join(",")))];
      assert.ok(grounds.length >= 2, `${skin} ${palette}: the two pills are told apart (${grounds})`);
    }
  }
});

test("soft and solid are two fills, told apart, and text has none", () => {
  for (const file of ["dark.json", "light.json"]) {
    const theme = loadThemeFromPath(join(THEMES, file), "truecolor");
    const blockOf = (palette, fill) => {
      const settings = { ...DEFAULTS, rows: [{ left: ["model"], right: [] }], glyphs: "nerd", palette, fill };
      const view = createFooterView(theme, { rows: () => compose(snapshot(), settings, words, []), fallback: () => "F", look: () => ({ palette, effects: effectsOf("off"), busy: false, plain: false, rowGap: true }) });
      return cells(view.render(60)[0]).find((cell) => cell.ch === "o")?.bg;
    };
    for (const palette of PALETTE_NAMES) {
      assert.equal(blockOf(palette, "text"), undefined);
      const [soft, solid] = [blockOf(palette, "soft"), blockOf(palette, "solid")];
      assert.ok(soft && solid && distance(soft, solid) >= 0.09, `${file} ${palette}: soft ${soft} and solid ${solid}`);
    }
  }
});

/** One module's letters and block, as drawn. */
function drawnOf(file, palette, over, { effects = "off", busy = false, at = 0, data = snapshot(), mode = "truecolor" } = {}) {
  const theme = loadThemeFromPath(join(THEMES, file), mode);
  const settings = { ...DEFAULTS, rows: [{ left: ["model"], right: [] }], glyphs: "nerd", palette, effects: effectsOf(effects), ...over };
  const view = createFooterView(theme, { rows: () => compose(data, settings, words, []), fallback: () => "F", look: () => ({ palette, effects: effectsOf(effects), busy, plain: false, rowGap: true }) }, undefined, () => at);
  view.render(60);
  return cells(view.render(60)[0]).filter((cell) => cell.bg && cell.ch.trim());
}
const chroma = (color) => { const [, a, b] = oklab(color); return Math.hypot(a, b); };

test("a soft block keeps the module's hue in its letters, on a light terminal too", () => {
  for (const file of ["dark.json", "light.json"]) for (const palette of ["studio", "pi", "catppuccin", "github", "one-half"]) {
    const [first] = drawnOf(file, palette, { fill: "soft", styles: { model: { color: "blue" } } });
    assert.ok(chroma(first.fg) >= 0.05, `${file} ${palette}: ${first.fg} is gray`);
    assert.ok(chroma(first.fg) > chroma(first.bg), `${file} ${palette}: the letters carry the hue, not the block`);
  }
});

test("a picked color is a tint in a soft block and itself in a solid one, dark and light", () => {
  for (const file of ["dark.json", "light.json"]) for (const color of ["#ff8800", "#3a0ca3"]) {
    const block = (fill) => drawnOf(file, "studio", { fill, styles: { model: { color } } })[0].bg;
    const picked = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
    assert.ok(distance(block("solid"), picked) < 0.03, `${file} ${color}: solid is the color itself, or just clear of the background`);
    assert.ok(distance(block("soft"), picked) > 0.09, `${file} ${color}: soft is a tint of it`);
  }
});

test("a light passing over a soft block makes its letters stand out more, dark and light", () => {
  for (const file of ["dark.json", "light.json"]) {
    const over = { fill: "soft", styles: { model: { effect: "shimmer" } } };
    const frames = Array.from({ length: 40 }, (_, frame) => drawnOf(file, "studio", over, { effects: "full", busy: true, at: frame * 80 })).flat();
    const rest = drawnOf(file, "studio", { fill: "soft" })[0];
    const most = Math.max(...frames.map((cell) => contrast(cell.fg, cell.bg)));
    assert.ok(most > contrast(rest.fg, rest.bg) + 0.3, `${file}: at most ${most.toFixed(2)}, at rest ${contrast(rest.fg, rest.bg).toFixed(2)}`);
    assert.ok(frames.every((cell) => contrast(cell.fg, cell.bg) >= 3), file);
  }
});

const lightness = (color) => oklab(color)[0];
const THINKING = { rows: [{ left: ["thinking"], right: [] }] };
const CONTEXT = { rows: [{ left: ["context"], right: [] }], styles: { context: { effect: "rainbow" } } };

test("the context bar takes the user's letter color as chosen, in a block too, as the rest of the module does", () => {
  const data = { ...snapshot({ context: { percent: 45, tokens: 90_000, window: 200_000 } }), statuses: [] };
  for (const file of ["dark.json", "light.json"]) for (const mode of ["truecolor", "256color"]) for (const over of [{ ...LOOKS.pill }, { ...ARROW }, { fill: "soft" }, { fill: "solid" }]) {
    const drawn = drawnOf(file, "studio", { rows: [{ left: ["context.bar"], right: [] }], styles: { "context.bar": { text: "#ff8800" } }, ...over }, { data, mode });
    const name = `${file} ${mode} ${JSON.stringify(over)}`;
    const digits = drawn.filter((cell) => /\d/.test(cell.ch));
    const filled = drawn.filter((cell) => BAR_BLOCKS.has(cell.ch));
    assert.equal(filled.length, 5, `${name}: the filled cells`);
    for (const cell of filled) assert.equal(String(cell.fg), String(digits[0].fg), `${name}: the bar as the letters`);
  }
});

test("a breath fades the bar in a block toward the background: its fill never jumps to the block's other side", () => {
  const rgb = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const lum = luminance;
  const data = { ...snapshot({ context: { percent: 97, tokens: 194_000, window: 200_000 }, activity: { tools: [], phase: "compacting" }, busy: true }), statuses: [] };
  for (const [file, palette, skin] of [["light.json", "studio", "pill"], ["light.json", "studio", "arrow"], ["dark.json", "github", "arrow"], ["dark.json", "studio", "arrow"]]) {
    const ground = lum(rgb(isRule(palette) ? RULE_GROUND[file.replace(".json", "")] : SCHEMES[palette][file.replace(".json", "")].background));
    const fillAt = (at) => drawnOf(file, palette, { rows: [{ left: ["context.bar"], right: [] }], ...AS(skin), effects: { ...DEFAULTS.effects, breath: true } }, { data, busy: true, at, effects: "full" }).find((cell) => cell.ch === "█").fg;
    const rest = lum(fillAt(0));
    for (let frame = 1; frame <= 30; frame += 1) {
      const now = lum(fillAt(frame * 80));
      assert.ok(now >= Math.min(rest, ground) - 1e-3 && now <= Math.max(rest, ground) + 1e-3, `${file} ${palette} ${skin} frame ${frame}: ${now.toFixed(3)} outside ${rest.toFixed(3)}..${ground.toFixed(3)}`);
    }
  }
});

test("in a full block the bar's filled cells are the block's own color a step away from its letters, so they stay one color with it", () => {
  const data = snapshot({ context: { percent: 47, tokens: 94_000, window: 200_000 } });
  let checked = 0;
  for (const file of ["dark.json", "light.json"]) for (const palette of PALETTE_NAMES) {
    const drawn = drawnOf(file, palette, { rows: [{ left: ["context.bar"], right: [] }], fill: "solid" }, { data });
    const block = drawn.find((cell) => BAR_BLOCKS.has(cell.ch))?.bg;
    const filled = drawn.filter((cell) => BAR_BLOCKS.has(cell.ch));
    const letter = drawn.find((cell) => /[0-9%]/.test(cell.ch));
    if (!block || !letter) continue;
    const [b, f, l] = [block, filled[0].fg, letter.fg].map(([r, g, bl]) => toOklch({ r, g, b: bl }));
    // Always the block's own hue, and never as strong as its letters.
    assert.ok(contrast(filled[0].fg, block) < 4 && (b.c <= 0.03 || Math.abs(((f.h - b.h + 540) % 360) - 180) <= 12), `${file} ${palette}: the block's hue`);
    // Where the block is too near black or white for a step away from its letters, the step is toward them.
    if ((f.l - b.l) * (l.l - b.l) > 0) continue;
    checked += 1;
    const name = `${file} ${palette}`;
    assert.equal(new Set(filled.map((cell) => cell.fg.join())).size, 1, `${name}: one color`);
    assert.ok((f.l - b.l) * (l.l - b.l) < 0, `${name}: on the other side of the block from its letters`);
  }
  assert.ok(checked >= 20, `${checked} color sets drawn with the step`);
});

test("in a full block the bar past the warning or the error line turns the whole block, its cells too, to that state's color, as `context` does", () => {
  // Solid by the setting, and the blocks of a connected join, which are full on a light terminal without it.
  for (const [file, look] of [["dark.json", { fill: "solid" }], ["light.json", { fill: "solid" }], ["light.json", { join: "round" }]]) for (const palette of PALETTE_NAMES) {
    const at = (id, percent, styles = {}) => drawnOf(file, palette, { rows: [{ left: [id], right: [] }], ...look, styles }, { data: snapshot({ context: { percent, tokens: percent * 2000, window: 200_000 } }) }).filter((cell) => cell.bg);
    const block = (id, percent, styles) => at(id, percent, styles).find((cell) => cell.ch === "%").bg.join();
    const name = `${file} ${JSON.stringify(look)} ${palette}`;
    assert.equal(new Set([40, 80, 95].map((percent) => block("context.bar", percent))).size, 3, name);
    // At the same percentages as `context`, and not where a cell begins that ends at a line.
    for (const percent of [71, 80, 85, 90, 91, 95]) assert.equal(block("context.bar", percent), block("context", percent), `${name} ${percent}: as context`);
    for (const percent of [61, 65, 70]) assert.equal(block("context.bar", percent), block("context.bar", 40), `${name} ${percent}: not yet`);
    // Also without the number.
    const bar = at("context.bar", 95, { "context.bar": { format: "{bar}" } });
    assert.ok(bar.length >= 10 && bar.slice(0, 10).every((cell) => cell.bg.join() === block("context", 95)), `${name}: the bar alone`);
  }
});

test("a rainbow on a soft block keeps the module's own tint", () => {
  for (const file of ["dark.json", "light.json"]) for (const id of ["cwd", "git.branch"]) {
    const tint = (styles) => drawnOf(file, "studio", { rows: [{ left: [id, "model"], right: [] }], fill: "soft", styles }, { data: snapshot({}) }).filter((cell) => cell.bg).map((cell) => cell.bg.join());
    assert.deepEqual(tint({ [id]: { effect: "rainbow" } }), tint({}), `${file} ${id}`);
  }
});

test("a light over the bar makes its cells stand out more, never less: in a block, at every frame of the sweep", () => {
  const data = { ...snapshot({ context: { percent: 23, tokens: 46_000, window: 200_000 } }), busy: true, statuses: [] };
  for (const file of ["dark.json", "light.json"]) for (const palette of ["studio", "github"]) for (const over of [{ ...LOOKS.pill }, { ...ARROW }, { fill: "solid" }, { fill: "soft" }, {}]) {
    const name = `${file} ${palette} ${JSON.stringify(over)}`;
    for (let frame = 0; frame < 30; frame += 1) {
      const drawn = drawnOf(file, palette, { rows: [{ left: ["context.bar"], right: [] }], styles: { "context.bar": { effect: "shimmer" } }, ...over }, { data, busy: true, at: frame * 80, effects: "full" });
      for (const cell of drawn) {
        if (BAR_BLOCKS.has(cell.ch)) assert.ok(contrast(cell.fg, cell.bg) >= 2, `${name} frame ${frame}: "${cell.ch}" at ${contrast(cell.fg, cell.bg).toFixed(2)}`);
        if (cell.ch === TRACK_MARK) assert.ok(contrast(cell.fg, cell.bg) >= 1.5, `${name} frame ${frame}: the mark at ${contrast(cell.fg, cell.bg).toFixed(2)}`);
      }
    }
  }
});

test("the context bar with no pill takes the user's letter color, as the rest of the module does, on its track", () => {
  const data = { ...snapshot({ context: { percent: 45, tokens: 90_000, window: 200_000 } }), statuses: [] };
  const BLOCK = /[█▉▊▋▌▍▎▏]/;
  for (const file of ["dark.json", "light.json"]) for (const mode of ["truecolor", "256color"]) for (const over of [{}, { ...LOOKS.pill, fill: "text" }]) {
    const name = `${file} ${mode} ${JSON.stringify(over)}`;
    const bar = (styles) => drawnOf(file, "studio", { rows: [{ left: ["context.bar"], right: [] }], styles, ...over }, { data, mode }).filter((cell) => BLOCK.test(cell.ch));
    const own = bar({ "context.bar": { text: "#ff8800" } });
    assert.equal(own.length, 5, `${name}: the filled cells, on the track`);
    assert.equal(new Set(own.map((cell) => String(cell.fg))).size, 1, `${name}: one letter color`);
    assert.notEqual(String(own[0].fg), String(bar({})[0].fg), `${name}: the user's color, not the state's`);
  }
});

test("in 256 colors the bar's track is one of the terminal's grays, not a tinted color of the cube", () => {
  for (const file of ["dark.json", "light.json"]) for (const palette of PALETTE_NAMES) {
    const theme = loadThemeFromPath(join(THEMES, file), "256color");
    const settings = { ...DEFAULTS, rows: [{ left: ["context.bar"], right: [] }], palette };
    const data = { ...snapshot({ context: { percent: 23, tokens: 1, window: 200_000 } }), statuses: [] };
    const line = createFooterView(theme, { rows: () => compose(data, settings, words, []), fallback: () => "F", look: () => ({ palette, effects: effectsOf("off"), busy: false, plain: false, rowGap: false }) }).render(80)[0];
    const grounds = new Set([...line.matchAll(/48;5;(\d+)/g)].map((found) => Number(found[1])));
    assert.ok(grounds.size === 1 && [...grounds].every((index) => index >= 232 || [16, 59, 102, 145, 188, 231].includes(index)), `${file} ${palette}: ${[...grounds]}`);
  }
});

test("with no color at all (NO_COLOR) the bar's empty cells still show, as the track is not drawn", () => {
  const theme = loadThemeFromPath(join(THEMES, "dark.json"), "truecolor");
  const line = (percent) => {
    const settings = { ...DEFAULTS, rows: [{ left: ["context.bar"], right: [] }] };
    const data = { ...snapshot({ context: { percent, tokens: 1, window: 200_000 } }), statuses: [] };
    return createFooterView(theme, { rows: () => compose(data, settings, words, []), fallback: () => "F", look: () => ({ palette: "studio", effects: effectsOf("off"), busy: false, plain: true, rowGap: false }) }).render(80)[0].trimEnd();
  };
  // The column kept clear at the screen's edge stays, as the layout counts it whatever the colors.
  assert.match(line(23), /^ ██▎░{7} 23%$/);
  assert.match(line(0), /^ ░{10} /);
});

test("a rainbow's block: deep where it is full; on a soft one the tint stays, with letters that read and have their hues", () => {
  for (const file of ["dark.json", "light.json"]) for (const mode of ["truecolor", "256color"]) for (const palette of PALETTE_NAMES) for (const skin of ["plain", "pill", "arrow"]) for (const fill of [undefined, "soft", "solid"]) {
    for (const [what, over, data] of [["thinking", THINKING, snapshot()], ["state", CONTEXT, alarm], ["no state", CONTEXT, snapshot()]]) {
      const drawn = drawnOf(file, palette, { ...over, ...AS(skin), ...(fill ? { fill } : {}) }, { effects: "calm", mode, data: { ...data, statuses: [] } });
      const name = `${file} ${mode} ${palette} ${skin} ${fill} ${what}`;
      const letters = drawn.filter((cell) => /[a-z0-9]/i.test(cell.ch));
      if (!letters.length) { assert.ok(fill === undefined && skin === "plain", name); continue; }
      for (const cell of letters) assert.ok(contrast(cell.fg, cell.bg) >= 4.5, `${name}: "${cell.ch}" at ${contrast(cell.fg, cell.bg).toFixed(2)}`);
      const full = fill === "solid" || (fill === undefined && skin !== "plain" && (skin === "arrow" || file === "light.json"));
      // Full: deep, the same whatever the state, so the letters keep their colors. A light soft block: as pale as the others.
      if (full) for (const cell of letters) assert.ok(lightness(cell.bg) <= (mode === "256color" ? 0.5 : 0.45) && (mode === "256color" || chroma(cell.bg) <= 0.06), `${name}: block ${cell.bg}`);
      if (fill === "soft" && file === "light.json") for (const cell of letters) assert.ok(lightness(cell.bg) >= 0.75, `${name}: block ${cell.bg}`);
      const mean = letters.reduce((sum, cell) => sum + chroma(cell.fg), 0) / letters.length;
      assert.ok(mean >= 0.07, `${name}: letters at a mean chroma of ${mean.toFixed(3)}`);
    }
  }
});

test("a state's color is the block's with a rainbow only where the block is soft", () => {
  for (const file of ["dark.json", "light.json"]) for (const palette of PALETTE_NAMES) {
    const block = (fill, data) => drawnOf(file, palette, { ...CONTEXT, fill }, { effects: "calm", data })[0].bg;
    assert.deepEqual(block("solid", alarm), block("solid", snapshot()), `${file} ${palette}: solid`);
    assert.notDeepEqual(block("soft", alarm), block("soft", snapshot()), `${file} ${palette}: soft`);
  }
});

test("a rainbow on a tint keeps its hues beside any neighbour, a state and another rainbow too, dark and light", () => {
  const neighbours = [undefined, "model", "cwd", "session", "git.branch", "git.status", "cost", "context", "context.bar", "activity", "cache", "speed"];
  for (const [file, look] of [["light.json", { fill: "soft" }], ["dark.json", { fill: "soft" }], ["dark.json", { ...LOOKS.pill, glyphs: "unicode" }]]) for (const mode of ["truecolor", "256color"]) for (const palette of PALETTE_NAMES) for (const self of ["thinking", "context"]) for (const id of neighbours) for (const both of [false, true]) {
    if (id === self || (both && !id)) continue;
    const styles = { ...(self === "context" ? { context: { effect: "rainbow" } } : {}), ...(both ? { [id]: { effect: "rainbow" } } : {}) };
    const data = { ...(self === "context" ? alarm : snapshot()), statuses: [] };
    const drawn = drawnOf(file, palette, { rows: [{ left: id ? [id, self] : [self], right: [] }], styles, ...look }, { effects: "calm", mode, data });
    const name = `${file} ${JSON.stringify(look)} ${mode} ${palette} ${id} + ${self}${both ? ", both" : ""}`;
    const letters = drawn.filter((cell) => String(cell.bg) === String(drawn.at(-1).bg));
    const mean = letters.reduce((sum, cell) => sum + chroma(cell.fg), 0) / letters.length;
    assert.ok(mean >= 0.07, `${name}: a mean chroma of ${mean.toFixed(3)}`);
    for (const cell of letters) assert.ok(contrast(cell.fg, cell.bg) >= 4.5, `${name}: "${cell.ch}"`);
    const before = drawn.filter((cell) => String(cell.bg) !== String(drawn.at(-1).bg)).at(-1);
    if (id && drawn.some((cell) => String(cell.bg) !== String(drawn[0].bg))) assert.ok(distance(before.bg, drawn.at(-1).bg) >= 0.09, `${name}: told apart`);
  }
});

test("a soft block under a rainbow is the one it is without it: the module's tint, a state's, or the color chosen for it, which no state changes", () => {
  for (const file of ["dark.json", "light.json"]) {
    const block = (style, data) => drawnOf(file, "studio", { ...CONTEXT, styles: { context: style }, fill: "soft" }, { effects: "calm", data })[0].bg;
    for (const style of [{}, { color: "blue" }]) for (const data of [snapshot(), alarm]) assert.deepEqual(block({ ...style, effect: "rainbow" }, data), block(style, data), `${file} ${JSON.stringify(style)}`);
    assert.deepEqual(block({ color: "blue", effect: "rainbow" }, alarm), block({ color: "blue", effect: "rainbow" }, snapshot()), file);
    assert.notDeepEqual(block({ effect: "rainbow" }, alarm), block({ effect: "rainbow" }, snapshot()), file);
  }
});

test("a row of tints stays a row of tints: few blocks step to a middle lightness or lose the hue of their letters", () => {
  const rows = [["cwd", "git.branch", "git.status", "model", "thinking", "cost", "cache", "context", "speed"], ["model", "thinking"], ["git.branch", "git.status", "git.lines"], ["context", "context.bar", "cost"], ["session", "cwd", "model"]];
  for (const [file, look] of [["dark.json", { fill: "soft" }], ["dark.json", { ...LOOKS.pill, glyphs: "unicode" }], ["light.json", { fill: "soft" }]]) {
    const theme = loadThemeFromPath(join(THEMES, file), "truecolor");
    const blocksOf = (palette, ids, data) => {
      const settings = { ...DEFAULTS, rows: [{ left: ids, right: [] }], palette, effects: effectsOf("off"), ...look };
      const view = createFooterView(theme, { rows: () => compose(data, settings, words, []), fallback: () => "F", look: () => ({ palette, effects: effectsOf("off"), busy: false, plain: false, rowGap: true }) });
      const blocks = [];
      let last;
      for (const cell of cells(view.render(220)[0])) {
        if (!cell.bg) { last = undefined; continue; }
        if (!last) blocks.push((last = { bg: cell.bg, letters: [] }));
        if (cell.ch.trim()) last.letters.push(chroma(cell.fg));
      }
      return blocks;
    };
    const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
    let count = 0; let far = 0; let faded = 0;
    for (const palette of PALETTE_NAMES) for (const ids of rows) for (const data of [{ ...snapshot(), statuses: [] }, { ...alarm, statuses: [] }]) {
      const alone = ids.map((id) => blocksOf(palette, [id], data)[0]).filter(Boolean);
      blocksOf(palette, ids, data).forEach((block, at) => {
        count += 1;
        if (Math.abs(lightness(block.bg) - lightness(alone[at].bg)) > 0.13) far += 1;
        if (mean(alone[at].letters) > 0.05 && mean(block.letters) < mean(alone[at].letters) / 2) faded += 1;
      });
    }
    // With blocks that stepped far at once: 254 and 158 of 646 in the dark, 260 and 28 in the light.
    assert.ok(count > 600 && far <= count * 0.03 && faded <= count * 0.04, `${file} ${JSON.stringify(look)}: of ${count}, ${far} far from their own tint, ${faded} with faded letters`);
  }
});
