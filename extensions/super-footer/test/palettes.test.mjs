// The color sets and the tones of a color. That their text reads and their blocks are told apart is in colors.test.mjs, for every set.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { colorToRgb, foregroundAnsi, indexedColor, rgbColor } from "@earendil-works/pi-tui";

import { fromOklch } from "../contrast.ts";
import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import { COLORS, isModuleColor, isRule, PALETTE_NAMES, SCHEMES, COLOR_TONES } from "../palettes.ts";
import { parseSettings } from "../settings.ts";
import { settingsText } from "./settings-text.mjs";
import { DEFAULTS } from "../settings.ts";
import { createFooterView, rainbowOn, RULE_GROUND } from "../view.ts";
import { effectsOf } from "./settings-text.mjs";
import { LOOKS } from "./looks.mjs";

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
  now: 0, counts: { messages: 0, turns: 0, compactions: 0 }, startedAt: undefined, turn: { startedAt: undefined, lastMs: undefined },
  speed: { perSecond: 62, now: false }, compactAt: undefined, sessionId: "x", version: "1.5.0", host: { name: "m", remote: false }, container: undefined,
  runtime: undefined, pr: undefined, repo: { operation: undefined, worktree: undefined }, custom: new Map(),
  ...over,
});
// Warnings and errors: red and yellow next to the other colors.
const alarm = snapshot({ context: { percent: 92, tokens: 184_000, window: 200_000 }, git: { ahead: 0, behind: 0, staged: 1, modified: 2, untracked: 0, conflicts: 2 }, repo: { operation: "rebase 2/5", worktree: undefined } });

const oklch = (color) => { const [l, a, b] = oklab(color); return { l, c: Math.hypot(a, b), h: (Math.atan2(b, a) * 180 / Math.PI + 360) % 360 }; };
const BY_ROLE = { path: "cwd", vcs: "git.branch", model: "model", money: "cost", cache: "cache", ok: "context" };
/** One module's letters and block in a set, alone in its row. */
function draw(file, palette, id, over = {}, mode = "truecolor") {
  const theme = loadThemeFromPath(join(THEMES, file), mode);
  const settings = { ...DEFAULTS, rows: [{ left: [id], right: [] }], skin: "plain", fill: "solid", ends: "flat", glyphs: "nerd", palette, effects: effectsOf("off"), ...over };
  const view = createFooterView(theme, { rows: () => compose(snapshot({ statuses: [] }), settings, words, []), fallback: () => "F", look: () => ({ palette, effects: effectsOf("off"), busy: false, plain: false, rowGap: true }) });
  return cells(view.render(80)[0]).find((cell) => cell.ch.trim());
}
const block = (file, palette, id, over, mode) => draw(file, palette, id, over, mode).bg;
const FILES = ["dark.json", "light.json"];
const NEW = ["neon", "ember", "graphite", "phosphor", "dracula", "solarized", "kanagawa"];

test("the new color sets are there, and can be set", () => {
  for (const palette of NEW) {
    assert.ok(PALETTE_NAMES.includes(palette), palette);
    assert.equal(parseSettings(settingsText({ palette }), words).ok, true, palette);
  }
  assert.equal(new Set(PALETTE_NAMES).size, PALETTE_NAMES.length);
  for (const palette of PALETTE_NAMES.filter((name) => !isRule(name))) for (const kind of ["dark", "light"]) {
    assert.equal(Object.keys(SCHEMES[palette][kind]).length, 18, `${palette} ${kind}`);
    for (const [slot, color] of Object.entries(SCHEMES[palette][kind])) assert.match(color, /^#[0-9a-f]{6}$/, `${palette} ${kind} ${slot}`);
  }
});

test("no two color sets look alike: the blocks of a footer are apart on the whole (too few and alike)", () => {
  for (const file of FILES) for (const [at, one] of PALETTE_NAMES.entries()) for (const other of PALETTE_NAMES.slice(at + 1)) {
    if ([one, other].includes("pi")) continue; // Studio with the hues of Pi's theme.
    if (!NEW.includes(one) && !NEW.includes(other)) continue;
    const apart = Object.values(BY_ROLE).map((id) => distance(block(file, one, id), block(file, other, id)));
    const mean = apart.reduce((sum, value) => sum + value, 0) / apart.length;
    assert.ok(mean >= 0.05, `${file}: ${one} and ${other} at ${mean.toFixed(3)}`);
  }
});

test("each new set of the rule is what it is called", () => {
  const all = Object.values(BY_ROLE);
  for (const file of FILES) {
    const of = (palette, id) => oklch(block(file, palette, id));
    const mean = (palette) => all.reduce((sum, id) => sum + of(palette, id).c, 0) / all.length;
    assert.ok(mean("neon") > mean("studio"), `${file}: Neon is stronger than Studio`);
    for (const id of all) {
      const ember = of("ember", id); assert.ok(ember.h >= 15 && ember.h <= 135, `${file} ember ${id}: hue ${ember.h.toFixed(0)}`);
      const phosphor = of("phosphor", id); assert.ok(phosphor.c >= 0.04 && Math.abs(phosphor.h - 150) <= 20, `${file} phosphor ${id}: ${JSON.stringify(phosphor)}`);
      const graphite = of("graphite", id);
      if (id === "model") assert.ok(graphite.c >= 0.08, `${file} graphite's accent: ${graphite.c.toFixed(3)}`);
      else assert.ok(graphite.c <= 0.02, `${file} graphite ${id}: ${graphite.c.toFixed(3)}`);
    }
    // Roles of one hue or none differ in light.
    for (const palette of ["graphite", "phosphor"]) {
      const light = all.map((id) => of(palette, id).l);
      assert.ok(Math.max(...light) - Math.min(...light) >= 0.07, `${file} ${palette}: ${light.map((l) => l.toFixed(2))}`);
    }
    // States and the user's own colors keep their hue in a set of one hue or none.
    for (const palette of ["graphite", "phosphor"]) {
      assert.ok(oklch(block(file, palette, "cwd", { styles: { cwd: { color: "blue" } } })).c >= 0.06, `${file} ${palette}: a chosen blue is blue`);
    }
  }
});

test("a color's tones: deep, its own and light are three, in this order, in every set, full or soft, dark and light", () => {
  assert.deepEqual(COLOR_TONES, ["deep", "light"]);
  for (const color of COLORS) for (const tone of COLOR_TONES) assert.ok(isModuleColor(`${color}-${tone}`), `${color}-${tone}`);
  for (const bad of ["blue-", "blue-dark", "accent-deep", "-deep", "blue-deep-deep", "#ff8800-deep", "toString-deep"]) assert.ok(!isModuleColor(bad), bad);
  const low = [];
  for (const file of FILES) for (const palette of PALETTE_NAMES) for (const fill of ["solid", "soft"]) for (const color of COLORS) {
    const at = (name) => block(file, palette, "cwd", { fill, styles: { cwd: { color: name } } });
    const [deep, own, light] = [at(`${color}-deep`), at(color), at(`${color}-light`)];
    const name = `${file} ${palette} ${fill} ${color}`;
    // Full: lighter in this order. A tint is close to the background, where one may not go further: told apart is all it can be.
    // Gray is close to the background already: one of its tones may be as near to it as it goes, and then as it is.
    if (color === "gray") {
      assert.ok(oklch(deep).l <= oklch(own).l + 0.01 && oklch(own).l <= oklch(light).l + 0.01 && distance(deep, light) >= 0.04, `${name}: ${deep} ${own} ${light}`);
      continue;
    }
    if (fill === "solid" && !(oklch(deep).l < oklch(own).l && oklch(own).l < oklch(light).l)) low.push(`${name}: lightness ${[deep, own, light].map((one) => oklch(one).l.toFixed(2))}`);
    for (const [one, other] of [[deep, own], [own, light], [deep, light]])
      // A tint with hardly any color can only lose what it has.
    if (distance(one, other) < (fill === "solid" ? 0.045 : Math.min(0.02, oklch(own).c * 0.7))) low.push(`${name}: ${one} and ${other} at ${distance(one, other).toFixed(3)}`);
  }
  assert.deepEqual(low.slice(0, 12), [], `${low.length} in all`);
});

test("a tone follows the color set, and its letters read on it; as a text color it is a tone of that color", () => {
  for (const file of FILES) for (const mode of ["truecolor", "256color"]) for (const palette of PALETTE_NAMES) for (const fill of ["solid", "soft"]) for (const color of COLORS) for (const tone of COLOR_TONES) {
    const cell = draw(file, palette, "cwd", { fill, styles: { cwd: { color: `${color}-${tone}` } } }, mode);
    assert.ok(contrast(cell.fg, cell.bg) >= 4.5, `${file} ${mode} ${palette} ${fill} ${color}-${tone}: ${contrast(cell.fg, cell.bg).toFixed(2)}`);
  }
  assert.notDeepEqual(block("dark.json", "studio", "cwd", { styles: { cwd: { color: "blue-deep" } } }), block("dark.json", "nord", "cwd", { styles: { cwd: { color: "blue-deep" } } }));
  for (const file of FILES) {
    const letters = (text) => oklch(draw(file, "studio", "cwd", { fill: "text", styles: { cwd: { text } } }).fg).l;
    assert.ok(letters("blue-deep") < letters("blue") && letters("blue") < letters("blue-light"), `${file}: ${["blue-deep", "blue", "blue-light"].map(letters)}`);
  }
  const parsed = parseSettings(settingsText({ styles: { cwd: { color: "blue-deep", text: "gray-light" } } }), words);
  assert.equal(parsed.ok, true, parsed.why);
  assert.deepEqual(parsed.settings.styles, { cwd: { color: "blue-deep", text: "gray-light" } });
  assert.equal(parseSettings(settingsText({ styles: { cwd: { color: "blue-dark" } } }), words).ok, false);
});

test("solarized is its author's xresources, but for four bright accents", () => {
  const { dark, light } = SCHEMES.solarized;
  assert.deepEqual([dark.background, dark.brightBlack, light.background, light.brightBlack], ["#002b36", "#002b36", "#fdf6e3", "#fdf6e3"]);
});

/** Every block of a footer drawn in full: the module it belongs to and its background. */
function blocksOf(file, palette, over, mode = "truecolor", data = snapshot({ statuses: [] }), effects = effectsOf("off")) {
  const theme = loadThemeFromPath(join(THEMES, file), mode);
  const settings = { ...DEFAULTS, rows: [{ left: ["cwd", "git.branch", "session", "model", "cost", "cache", "context", "speed", "activity"], right: [] }], skin: "plain", glyphs: "unicode", palette, effects, ...over };
  const marks = [];
  const view = createFooterView(theme, { rows: () => compose(data, settings, words, []), fallback: () => "F", look: () => ({ palette, effects, busy: false, plain: false, rowGap: true }), mark: (id, text) => { marks.push(id); return `\u0001${text}\u0002`; } });
  const out = [];
  let at = -1;
  for (const line of view.render(220)) for (const piece of line.split(/(\u0001|\u0002)/)) {
    if (piece === "\u0001") { at += 1; continue; }
    if (piece === "\u0002" || !piece || at < 0) continue;
    const bg = cells(piece).find((cell) => cell.bg && cell.ch.trim())?.bg;
    const letters = cells(piece).filter((cell) => cell.fg && cell.ch.trim()).map((cell) => cell.fg);
    if (bg && !out.some((one) => one.at === at)) out.push({ at, id: marks[at], bg, letters });
  }
  return out;
}

/** Blocks joined at arrows, solid: how the arrows were first drawn. */
const ARROW = { ...LOOKS.arrow, fill: "solid" };
const OVERS = [{ fill: "soft" }, { fill: "solid" }, LOOKS.pill, ARROW];
/** Modules drawn gray: the neutral one, gray and its tones, a gray hex and Pi's muted as the user's colors, and the directory in a scheme. */
const GRAY_ORDER = ["session", "cwd", "git.branch", "model", "cost", "speed", "activity"];
const GRAY_ROW = { rows: [{ left: GRAY_ORDER, right: [] }], styles: { "git.branch": { color: "gray" }, model: { color: "gray-deep" }, cost: { color: "gray-light" }, speed: { color: "#7f7f7f" }, activity: { color: "muted" } } };
const grayIds = (palette) => new Set(["session", "git.branch", "model", "cost", "speed", "activity", ...(isRule(palette) && palette !== "graphite" ? [] : ["cwd"])]);

test("a gray block stays gray in every set: in 256 colors a plain gray, and next to other grays it gains no color", () => {
  for (const palette of PALETTE_NAMES) for (const file of FILES) for (const over of OVERS) {
    const grays = grayIds(palette);
    for (const block of blocksOf(file, palette, { ...over, ...GRAY_ROW }, "256color")) if (grays.has(block.id)) {
      assert.ok(block.bg[0] === block.bg[1] && block.bg[1] === block.bg[2], `${file} ${JSON.stringify(over)} ${palette} ${block.id}: ${block.bg}`);
    }
    // In truecolor a scheme's gray keeps its hue, and a tint of gray told apart from its neighbour changes in light only
    // (a full block's other shade is the scheme's bright gray).
    if (!(over.fill === "soft" || (over.join?.plain === "apart" && file === "dark.json"))) continue;
    const alone = (id) => blocksOf(file, palette, { ...over, ...GRAY_ROW, rows: [{ left: [id], right: [] }] })[0].bg;
    for (const block of blocksOf(file, palette, { ...over, ...GRAY_ROW })) if (grays.has(block.id)) {
      assert.ok(oklch(block.bg).c <= oklch(alone(block.id)).c + 0.012, `${file} ${JSON.stringify(over)} ${palette} ${block.id}: ${block.bg} beside grays, ${alone(block.id)} alone`);
    }
  }
});

test("grays that touch are told apart, by 0.09 at least, and clear of the background, in every set and look, 256 colors too", () => {
  for (const palette of PALETTE_NAMES) for (const file of FILES) for (const mode of ["truecolor", "256color"]) for (const over of [ARROW, LOOKS.pill, { fill: "solid" }, { fill: "soft" }]) {
    const ground = isRule(palette) ? RULE_GROUND[file.replace(".json", "")] : SCHEMES[palette][file.replace(".json", "")].background;
    const back = [1, 3, 5].map((at) => Number.parseInt(ground.slice(at, at + 2), 16));
    for (const order of [GRAY_ORDER, [...GRAY_ORDER].reverse()]) {
      const theme = loadThemeFromPath(join(THEMES, file), mode);
      const settings = { ...DEFAULTS, ...GRAY_ROW, rows: [{ left: order, right: [] }], skin: "plain", glyphs: "nerd", palette, effects: effectsOf("off"), ...over };
      const view = createFooterView(theme, { rows: () => compose(snapshot({ statuses: [] }), settings, words, []), fallback: () => "F", look: () => ({ palette, effects: effectsOf("off"), busy: false, plain: false, rowGap: true }) });
      for (const line of view.render(220)) {
        const along = fills(line);
        along.forEach((color, at) => {
          const name = `${file} ${mode} ${JSON.stringify(over)} ${palette} ${order[0]} first`;
          if (color) assert.ok(distance(color, back) >= 0.12, `${name}: ${color} on the background`);
          if (color && along[at + 1]) assert.ok(distance(color, along[at + 1]) >= 0.09, `${name}: ${color} next to ${along[at + 1]} at ${distance(color, along[at + 1]).toFixed(3)}`);
        });
      }
    }
  }
});

test("a rainbow on a gray block keeps it gray, and its letters their hues", () => {
  const calm = effectsOf("calm");
  const gray = (bg) => bg[0] === bg[1] && bg[1] === bg[2];
  for (const file of FILES) for (const mode of ["truecolor", "256color"]) {
    for (const over of [{ fill: "soft" }, ...(file === "dark.json" ? [LOOKS.pill] : [])]) {
      const row = (left) => ({ ...over, rows: [{ left, right: [] }], styles: { "git.status": { effect: "rainbow" } } });
      const alone = blocksOf(file, "graphite", row(["git.status"]), mode, snapshot({ statuses: [] }), calm).find((one) => one.id === "git.status").bg;
      const block = blocksOf(file, "graphite", row(["cwd", "git.status"]), mode, snapshot({ statuses: [] }), calm).find((one) => one.id === "git.status");
      const beside = block.bg;
      if (mode === "256color") assert.ok(gray(beside), `${file} ${JSON.stringify(over)} graphite: ${beside}`);
      else assert.ok(oklch(beside).c <= oklch(alone).c + 0.012, `${file} ${JSON.stringify(over)} graphite: ${beside} beside a gray, ${alone} alone`);
      // Its letters keep their hues: a step to a middle gray turned them white. In 256 colors the
      // lightest step that is apart is #585858, where only pale pinks and lilacs of the cube read at 4.5:1.
      const hues = block.letters.reduce((sum, color) => sum + oklch(color).c, 0) / block.letters.length;
      assert.ok(hues >= (mode === "256color" ? 0.04 : 0.07), `${file} ${mode} ${JSON.stringify(over)} graphite: rainbow letters at ${hues.toFixed(3)} on ${beside}`);
    }
  }
});

test("a rainbow on a state's tint keeps its hues beside any gray, in every set, 256 colors too", () => {
  const calm = effectsOf("calm");
  const grays = [["session"], ["cwd"], ["activity", "gray"], ["activity", "#7f7f7f"], ["activity", "muted"], ["activity", "dim"], ["activity", "gray-deep"], ["activity", "gray-light"]];
  for (const palette of PALETTE_NAMES) for (const file of FILES) for (const mode of ["truecolor", "256color"]) for (const over of [{ fill: "soft" }, ...(file === "dark.json" ? [LOOKS.pill] : [])]) for (const [id, color] of grays) {
    // A gray tint with a rainbow between a lighter gray and the background has only a middle gray left: known.
    if (palette === "graphite" && color === "gray-light") continue;
    const settings = { ...over, rows: [{ left: [id, "git.status"], right: [] }], styles: { "git.status": { effect: "rainbow" }, ...(color ? { [id]: { color } } : {}) } };
    const block = blocksOf(file, palette, settings, mode, snapshot({ statuses: [] }), calm).find((one) => one.id === "git.status");
    const hues = block.letters.reduce((sum, letter) => sum + oklch(letter).c, 0) / block.letters.length;
    assert.ok(hues >= (mode === "256color" ? 0.04 : 0.07), `${file} ${mode} ${JSON.stringify(over)} ${palette} ${color ?? id} + git.status: letters at ${hues.toFixed(3)} on ${block.bg}`);
  }
});

test("a rainbow's tint beside one like it steps in light before it turns to the opposite hue", () => {
  const calm = effectsOf("calm");
  const hue = (color) => oklch(color).h;
  for (const palette of PALETTE_NAMES) for (const file of FILES) for (const over of [{ fill: "soft" }, ...(file === "dark.json" ? [LOOKS.pill] : [])]) {
    const alone = blocksOf(file, palette, { ...over, rows: [{ left: ["thinking"], right: [] }] }, "truecolor", snapshot({ statuses: [] }), calm)[0].bg;
    const block = blocksOf(file, palette, { ...over, rows: [{ left: ["model", "thinking"], right: [] }] }, "truecolor", snapshot({ statuses: [] }), calm).find((one) => one.id === "thinking");
    const turned = Math.abs(((hue(block.bg) - hue(alone)) % 360 + 540) % 360 - 180);
    assert.ok(turned <= 90, `${file} ${JSON.stringify(over)} ${palette}: ${block.bg} beside the model, ${alone} alone`);
  }
});

/** A rainbow's letters, not its round ends, and its block beside a neighbour, at rest or at a frame of its flow (`at` is the time the view reads). */
function rainbowLetters(file, palette, over, mode, left, frame, name = "abcdefghijklmnopqrstuvwxyzabcdefghij", id = "session", segments = []) {
  const theme = loadThemeFromPath(join(THEMES, file), mode);
  const effects = effectsOf(frame === undefined ? "calm" : "full");
  const settings = { ...DEFAULTS, rows: [{ left, right: [] }], skin: "plain", glyphs: "nerd", palette, effects, ...over };
  const data = snapshot({ statuses: [], sessionName: name });
  const marks = [];
  const view = createFooterView(theme, { rows: () => compose(data, settings, words, segments), fallback: () => "F", look: () => ({ palette, effects, busy: frame !== undefined, plain: false, rowGap: true }), mark: (id, text) => { marks.push(id); return `\u0001${text}\u0002`; } }, undefined, () => (frame ?? 0) * 80);
  view.render(220);
  let at = -1;
  for (const line of view.render(220)) for (const piece of line.split(/(\u0001|\u0002)/)) {
    if (piece === "\u0001") { at += 1; continue; }
    if (piece !== "\u0002" && piece && marks[at] === id) return { bg: cells(piece).find((cell) => cell.bg && cell.ch.trim())?.bg, letters: cells(piece).filter((cell) => cell.fg && cell.ch.trim() && !ARROWS.has(cell.ch)).map((cell) => cell.fg) };
  }
  throw new Error(`no ${id} drawn`);
}

test("on a tint beside any block, each of a rainbow's letters keeps half the color it has alone, at rest and flowing, in every set", () => {
  // 36 letters: the rainbow at rest every 8 degrees; its flow at three frames goes round the rest of the circle.
  const near = [...COLORS, "gray-deep", "gray-light", "muted", "dim", "#7f7f7f"];
  for (const palette of PALETTE_NAMES) for (const file of FILES) for (const over of [{ fill: "soft" }, ...(file === "dark.json" ? [LOOKS.pill] : [])]) for (const frame of [undefined, 0, 25, 50]) {
    const effect = frame === undefined ? "rainbow" : "flow";
    const styles = (more) => ({ ...over, styles: { session: { effect }, ...more } });
    const alone = rainbowLetters(file, palette, styles({}), "truecolor", ["session"], frame);
    for (const color of near) {
      const beside = rainbowLetters(file, palette, styles({ activity: { color } }), "truecolor", ["activity", "session"], frame);
      beside.letters.forEach((letter, at) => {
        const [now, was] = [oklch(letter).c, oklch(alone.letters[at]).c];
        assert.ok(now >= was / 2, `${file} ${JSON.stringify(over)} ${palette} ${effect}@${frame} beside ${color}: letter ${at} at ${now.toFixed(3)} on ${beside.bg}, ${was.toFixed(3)} alone on ${alone.bg}`);
      });
    }
  }
});

test("in 256 colors more chroma and the opposite hue are asked too, and none that keeps leaves the order more chroma, a small step in light, the opposite hue", () => {
  // one-half light: more chroma rounds to #87d787, where cyan letters turn black; the opposite hue keeps every hue.
  const ext = [{ id: "ext.a", text: "abcdefghijklmnopqrstuvwxyzabcde", tone: "success", priority: 5, effect: "rainbow" }];
  const over = { fill: "soft", styles: { activity: { color: "gray" } } };
  const alone = rainbowLetters("light.json", "one-half", over, "256color", ["ext.a"], undefined, undefined, "ext.a", ext);
  const beside = rainbowLetters("light.json", "one-half", over, "256color", ["activity", "ext.a"], undefined, undefined, "ext.a", ext);
  beside.letters.forEach((letter, at) => {
    assert.ok(oklch(letter).c >= oklch(alone.letters[at]).c / 2, `one-half light: letter ${at} ${letter} on ${beside.bg}, ${alone.letters[at]} alone on ${alone.bg}`);
  });
  // studio dark: no shade far enough keeps every hue, so the step in light comes before the opposite hue (#005f00).
  const thinking = (left) => blocksOf("dark.json", "studio", { fill: "soft", rows: [{ left, right: [] }] }, "256color").find((one) => one.id === "thinking").bg;
  const [own, next] = [thinking(["thinking"]), thinking(["model", "thinking"])];
  const turned = Math.abs(((oklch(next).h - oklch(own).h) % 360 + 540) % 360 - 180);
  assert.ok(oklch(next).c < 0.05 || turned <= 90, `studio dark: ${next} beside the model, ${own} alone`);
});

test("a shade that leaves letters with no color at all is not taken where another far enough leaves them one", () => {
  // nord light, 256 colors: on the tint alone ten of the letters are black, so a shade that leaves them black, and more,
  // kept "half of nothing" when judged by the tint alone; the shade taken leaves one.
  const name = "abcdefghijklmnopqrstuvwxyzabcde";
  const gray = (letters) => letters.filter((letter) => oklch(letter).c < 1e-6).length;
  const over = { fill: "soft", styles: { session: { effect: "rainbow" }, activity: { color: "gray" } } };
  const alone = rainbowLetters("light.json", "nord", over, "256color", ["session"], undefined, name);
  const beside = rainbowLetters("light.json", "nord", over, "256color", ["activity", "session"], undefined, name);
  assert.ok(gray(alone.letters) >= 10, `alone on ${alone.bg}: ${gray(alone.letters)} letters without color`);
  assert.ok(gray(beside.letters) <= 1, `beside a gray block on ${beside.bg}: ${gray(beside.letters)} letters without color`);
});

test("a footer's fills follow its color set from one drawing to the next", () => {
  const theme = loadThemeFromPath(join(THEMES, "dark.json"), "truecolor");
  /** A footer whose color set is what `paletteOf` says at each drawing. */
  const footer = (paletteOf) => createFooterView(theme, {
    rows: () => compose(snapshot({ statuses: [] }), { ...DEFAULTS, rows: [{ left: ["cwd", "git.branch", "model"], right: [] }], skin: "plain", fill: "soft", glyphs: "nerd", palette: paletteOf(), effects: effectsOf("off") }, words, []),
    fallback: () => "F", look: () => ({ palette: paletteOf(), effects: effectsOf("off"), busy: false, plain: false, rowGap: true }),
  });
  const draw = (palette) => footer(() => palette);
  let palette = "studio";
  const view = footer(() => palette);
  const grounds = (lines) => fills(lines[0]);
  assert.deepEqual(grounds(view.render(120)), grounds(draw("studio").render(120)));
  palette = "nord";
  assert.deepEqual(grounds(view.render(120)), grounds(draw("nord").render(120)), "nord after studio, as a footer drawn in nord");
  assert.notDeepEqual(grounds(draw("studio").render(120)), grounds(draw("nord").render(120)));
});

test("the letters the layout counts on are the letters drawn, a gray as no color: every set, beside any block, 256 colors too", () => {
  // 31 letters at rest: from 0 to 300 degrees a hue every 10, so each letter is one of the whole hues counted.
  const name = "abcdefghijklmnopqrstuvwxyzabcde";
  const grays = { black: 0, white: 0 };
  const check = (file, palette, styles, mode, left, label, id, segments, hueOf = (at) => at * 10) => {
    const drawn = rainbowLetters(file, palette, styles, mode, left, undefined, name, id, segments);
    const counted = rainbowOn({ r: drawn.bg[0], g: drawn.bg[1], b: drawn.bg[2] }, file === "dark.json" ? 0.82 : 0.48, mode);
    assert.equal(counted.length, 360, "every whole hue, the flow's too");
    drawn.letters.forEach((letter, at) => {
      const hue = hueOf(at);
      assert.ok(Math.abs(oklch(letter).c - counted[hue]) < 1e-6, `${file} ${mode} ${label}: letter ${at} drawn at ${oklch(letter).c.toFixed(4)}, counted ${counted[hue].toFixed(4)} on ${drawn.bg}`);
      // A letter drawn as a gray, white too, has no color, and the layout counts it so.
      if (letter[0] !== letter[1] || letter[1] !== letter[2]) return;
      assert.equal(counted[hue], 0, `${file} ${mode} ${label}: letter ${at} drawn as the gray ${letter}`);
      grays[letter[0] > 127 ? "white" : "black"] += 1;
    });
  };
  for (const palette of PALETTE_NAMES) for (const file of FILES) for (const mode of ["truecolor", "256color"]) for (const over of [{ fill: "soft" }, ...(file === "dark.json" ? [LOOKS.pill] : [])]) for (const color of [undefined, "gray", "muted", "red", "green", "blue", "purple"]) {
    const styles = { ...over, styles: { session: { effect: "rainbow" }, ...(color ? { activity: { color } } : {}) } };
    check(file, palette, styles, mode, color ? ["activity", "session"] : ["session"], `${JSON.stringify(over)} ${palette} beside ${color}`);
  }
  // graphite dark in 256 colors: a rainbow's gray tint beside gray-light, where letters move toward white and some end
  // there. Another extension's text is cut at 30 columns: 26 letters, a hue every 12 degrees.
  const ext = [{ id: "ext.a", text: name.slice(0, 26), tone: "success", priority: 5, effect: "rainbow" }];
  check("dark.json", "graphite", { fill: "soft", styles: { activity: { color: "gray-light" } } }, "256color", ["activity", "ext.a"], "graphite beside gray-light", "ext.a", ext, (at) => at * 12);
  assert.ok(grays.black > 0 && grays.white > 0, `letters drawn as a gray were checked toward black and toward white: ${JSON.stringify(grays)}`);
});

test("a pill's fill is its own in its own block, beside one of the same color in another", () => {
  for (const file of FILES) for (const mode of ["truecolor", "256color"]) {
    const bgOf = (left, styles) => blocksOf(file, "studio", { fill: "solid", rows: [{ left, right: [] }], styles }, mode);
    const styles = { activity: { color: "blue", block: "soft" }, speed: { color: "blue" } };
    const both = bgOf(["activity", "cwd", "speed"], styles);
    assert.deepEqual(both.find((one) => one.id === "activity").bg, bgOf(["activity"], styles)[0].bg, `${file} ${mode}: the soft one`);
    assert.deepEqual(both.find((one) => one.id === "speed").bg, bgOf(["speed"], styles)[0].bg, `${file} ${mode}: the solid one`);
    assert.notDeepEqual(both.find((one) => one.id === "activity").bg, both.find((one) => one.id === "speed").bg, `${file} ${mode}: two blocks`);
  }
});

test("a rainbow's deep block is not gray: beside any gray its letters keep their hues, full looks in 256 colors", () => {
  const calm = effectsOf("calm");
  const grays = [["session"], ["cwd"], ["activity", "gray"], ["activity", "#7f7f7f"], ["activity", "muted"], ["activity", "dim"], ["activity", "gray-deep"], ["activity", "gray-light"]];
  // Taken for a gray, it was written as a plain gray beside the neighbour's, stepped to a middle gray and its letters
  // turned white. True color is not here: a dark deep block beside one like it fades its letters (a known limit).
  for (const palette of PALETTE_NAMES) for (const file of FILES) for (const over of [{ fill: "solid" }, ARROW]) for (const [id, color] of grays) {
    const settings = { ...over, rows: [{ left: [id, "git.status"], right: [] }], styles: { "git.status": { effect: "rainbow" }, ...(color ? { [id]: { color } } : {}) } };
    const block = blocksOf(file, palette, settings, "256color", snapshot({ statuses: [] }), calm).find((one) => one.id === "git.status");
    const hues = block.letters.reduce((sum, letter) => sum + oklch(letter).c, 0) / block.letters.length;
    assert.ok(hues >= 0.04, `${file} ${JSON.stringify(over)} ${palette} ${color ?? id} + git.status: letters at ${hues.toFixed(3)} on ${block.bg}`);
  }
});

test("a colored block keeps its color in 256 colors: it is what pi-tui draws for its color at some lightness, not a gray put in its place", () => {
  const pick = ([r, g, b]) => { const index = Number(/;5;(\d+)m/.exec(foregroundAnsi(rgbColor(r, g, b), "256color"))[1]); const { r: x, g: y, b: z } = colorToRgb(indexedColor(index)); return [x, y, z]; };
  for (const palette of PALETTE_NAMES) for (const file of FILES) for (const over of OVERS) for (const id of ["git.branch", "model", "cost", "cache", "context", "speed", "activity", ...(isRule(palette) ? ["cwd"] : [])]) {
    if (palette === "graphite" && id !== "model") continue;
    const one = { ...over, rows: [{ left: [id], right: [] }] };
    const [full] = blocksOf(file, palette, one);
    const [drawn] = blocksOf(file, palette, one, "256color");
    const { c, h } = oklch(full.bg);
    // Kept clear of the background in light only: the same hue and chroma at some lightness.
    const picks = new Set();
    for (let l = 0.02; l < 0.995; l += 0.005) { const { r, g, b } = fromOklch(l, c, h); picks.add(pick([r, g, b]).join()); }
    assert.ok(picks.has(drawn.bg.join()), `${file} ${JSON.stringify(over)} ${palette} ${id}: ${full.bg} drawn as ${drawn.bg}`);
  }
});

test("graphite stays gray and phosphor one hue in every fill, in rows and in 256 colors", () => {
  for (const file of FILES) for (const mode of ["truecolor", "256color"]) for (const over of [{ fill: "soft" }, { fill: "solid" }, LOOKS.pill, ARROW]) {
    for (const block of blocksOf(file, "graphite", over, mode)) if (block.id !== "model") assert.ok(oklch(block.bg).c <= 0.045, `${file} ${mode} ${JSON.stringify(over)} graphite ${block.id}: ${block.bg}`);
    for (const block of blocksOf(file, "phosphor", over, mode)) if (oklch(block.bg).c > 0.03) // 256 colors have few greens: the nearest of a deep one may be teal.
      assert.ok(Math.abs(oklch(block.bg).h - 150) <= (mode === "256color" ? 50 : 30), `${file} ${mode} ${JSON.stringify(over)} phosphor ${block.id}: ${block.bg}`);
  }
});

test("blocks in tones: clear of the background and told apart where they touch, 256 colors too", () => {
  const styles = (shift) => Object.fromEntries(["cwd", "git.branch", "session", "model", "cost", "cache", "context", "speed", "activity"].map((id, at) => [id, { color: `${COLORS[(at + shift) % COLORS.length]}${["-deep", "", "-light"][at % 3]}` }]));
  const IDS = ["cwd", "git.branch", "session", "model", "cost", "cache", "context", "speed", "activity"];
  // Plain blocks stand a space apart; blocks joined at arrows touch, and a row of one tone takes every
  // shade. Nerd glyphs: `fills` knows a pill's edges by them (no pair was measured).
  const same = COLORS.flatMap((color) => COLOR_TONES.map((tone) => [`${color}-${tone}`, Object.fromEntries(IDS.map((id) => [id, { color: `${color}-${tone}` }]))]));
  for (const file of FILES) for (const mode of ["truecolor", "256color"]) for (const palette of PALETTE_NAMES) for (const fill of ["soft", "solid"]) for (const skin of ["plain", "arrow"]) for (const [shift, chosen] of [[0, styles(0)], [4, styles(4)], ...(skin === "arrow" ? same : [])]) {
    const theme = loadThemeFromPath(join(THEMES, file), mode);
    const settings = { ...DEFAULTS, rows: [{ left: ["cwd", "git.branch", "session", "model", "cost", "cache", "context", "speed", "activity"], right: [] }], ...LOOKS[skin], fill, glyphs: "nerd", palette, effects: effectsOf("off"), styles: chosen };
    const line = createFooterView(theme, { rows: () => compose(snapshot({ statuses: [] }), settings, words, []), fallback: () => "F", look: () => ({ palette, effects: effectsOf("off"), busy: false, plain: false, rowGap: true }) }).render(220)[0];
    const ground = [1, 3, 5].map((at) => Number.parseInt((isRule(palette) ? RULE_GROUND[file.slice(0, -5)] : SCHEMES[palette][file.slice(0, -5)].background).slice(at, at + 2), 16));
    const along = fills(line);
    along.forEach((color, at) => {
      const name = `${file} ${mode} ${palette} ${skin} ${fill} ${shift}`;
      if (!color) return;
      assert.ok(distance(color, ground) >= 0.12, `${name}: ${color} on the background`);
      if (along[at + 1]) assert.ok(distance(color, along[at + 1]) >= 0.09, `${name}: ${color} next to ${along[at + 1]}`);
    });
  }
});

test("a tone as a text color is no lighter than its color when deep, no darker when light, in every set", () => {
  for (const file of FILES) for (const palette of PALETTE_NAMES) for (const color of COLORS) {
    const letters = (text) => oklch(draw(file, palette, "cwd", { fill: "text", styles: { cwd: { text } } }).fg).l;
    const [deep, own, light] = [letters(`${color}-deep`), letters(color), letters(`${color}-light`)];
    assert.ok(deep < own && own < light, `${file} ${palette} ${color}: ${[deep, own, light].map((l) => l.toFixed(3))}`);
  }
});
