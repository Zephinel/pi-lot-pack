import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { contrast, distance, toOklch } from "../contrast.ts";
import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import { COLORS, PALETTE_NAMES, RULES, SCHEMES } from "../palettes.ts";
import { DEFAULT_FILL_COLOR, FILL_COLORS, fillColorOf, SLIDERS, slidersFor, tuned } from "../fill-color.ts";
import { previewLines, SAMPLE } from "../preview.ts";
import { DEFAULTS, parseSettings } from "../settings.ts";
import { FILLS, JOINS } from "../skins.ts";
import { createFooterView } from "../view.ts";
import { changeFor, readAction } from "../web/actions.ts";
import { runsOf } from "../web/render.ts";
import { inBalanced, settingsText } from "./settings-text.mjs";

const PI = join(import.meta.dirname, "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme");
const { loadThemeFromPath } = await import(join(PI, "theme.js"));
const THEMES = Object.fromEntries(["dark", "light"].map((kind) => [kind, loadThemeFromPath(join(PI, `${kind}.json`), "truecolor")]));
const rgb = (hex) => ({ r: Number.parseInt(hex.slice(1, 3), 16), g: Number.parseInt(hex.slice(3, 5), 16), b: Number.parseInt(hex.slice(5, 7), 16) });

const ROWS = [{ left: ["git.branch", "cost"], right: [] }];
/** A row as drawn, as runs of one color each. `view`: one view for several looks, as the footer has. */
function drawn(over, { kind = "dark", view } = {}) {
  const settings = { ...DEFAULTS, rows: ROWS, glyphs: "nerd", join: "flat", ...over };
  const one = view ?? createFooterView(THEMES[kind], {
    rows: () => compose(SAMPLE, one.settings, words, []), fallback: () => "F",
    look: () => ({ palette: one.settings.palette, effects: one.settings.effects, fillColor: one.settings.fillColor, busy: false, plain: false, rowGap: true }),
  });
  one.settings = settings;
  const line = one.render(80)[0];
  assert.equal(one.drawn().error, undefined);
  return { runs: runsOf(line), view: one };
}
/** The first block's fill: the one after it, touching it, is another shade of it. */
const fillOf = (runs) => runs.find((run) => run.bg).bg;

test("one color for every block: every color in every color set is drawn as chosen, its letters readable wherever the sliders stand", () => {
  for (const kind of ["dark", "light"]) for (const palette of PALETTE_NAMES) for (const fill of [undefined, "soft", "solid"]) for (const color of COLORS) {
    const name = `${kind} ${palette} ${fill} ${color}`;
    const { runs, view } = drawn({ palette, fill, fillColor: { color } }, { kind });
    const rest = rgb(fillOf(runs));
    for (const [saturation, lightness] of [[0, 0], [100, 0], [-100, 0], [0, 100], [0, -100], [100, 100], [-100, -100]]) {
      const now = drawn({ palette, fill, fillColor: { color, saturation, lightness } }, { kind, view }).runs;
      const got = rgb(fillOf(now));
      assert.deepEqual(got, tuned(rest, fillColorOf({ color, saturation, lightness })), `${name} ${saturation} ${lightness}: from the color at rest`);
      assert.ok(now.every((run) => !run.bold), `${name} ${saturation} ${lightness}: not bold for its color`);
      for (const run of now) if (run.bg && run.text.trim()) assert.ok(contrast(rgb(run.fg), rgb(run.bg)) >= 4.5, `${name} ${saturation} ${lightness}: ${run.text}`);
    }
  }
});

test("no slider is without effect: each side that is open ends at a color seen to differ, at every place of the other", () => {
  let closed = 0;
  for (const kind of ["dark", "light"]) for (const palette of PALETTE_NAMES) for (const fill of [undefined, "solid"]) for (const color of COLORS) {
    const rest = rgb(fillOf(drawn({ palette, fill, fillColor: { color } }, { kind }).runs));
    for (const other of [-100, -50, 0, 50, 100]) for (const slider of SLIDERS) {
      const one = fillColorOf({ color, [slider === "saturation" ? "lightness" : "saturation"]: other });
      const { least, most } = slidersFor(rest, one)[slider];
      const at = (value) => tuned(rest, { ...one, [slider]: value });
      for (const end of [-100, 100]) {
        const open = end < 0 ? least === end : most === end;
        const far = distance(at(end), at(0));
        if (open) assert.ok(far >= 0.01, `${kind} ${palette} ${fill} ${color}: ${slider} to ${end} with the other at ${other}: ${far}`);
        else { closed += 1; assert.equal(slider, "saturation"); assert.deepEqual(at(end), at(0), "a closed side is drawn as 0"); }
      }
    }
  }
  assert.ok(closed > 0, "some sides are closed");
});

test("the sliders: lightness goes toward black or white and keeps the hue, saturation changes only how strong the color is", () => {
  const rest = { r: 60, g: 90, b: 160 };
  const own = toOklch(rest);
  const at = (over) => toOklch(tuned(rest, fillColorOf({ color: "blue", ...over })));
  assert.deepEqual(tuned(rest, fillColorOf({ color: "blue" })), rest, "at 0 the color itself");
  assert.ok(Math.abs(at({ lightness: 100 }).l - (own.l + (1 - own.l) * 0.6)) < 0.01);
  assert.ok(Math.abs(at({ lightness: -100 }).l - own.l * 0.4) < 0.01);
  const steps = [-100, -50, 0, 50, 100].map((saturation) => at({ saturation }));
  for (let one = 1; one < steps.length; one += 1) assert.ok(steps[one].c > steps[one - 1].c + 0.01, "each step stronger");
  assert.ok(steps[0].c < 0.01, "at its least a gray");
  for (const step of steps) assert.ok(Math.abs(step.l - own.l) < 0.02, "as light as it was");
  for (const step of steps.slice(1)) assert.ok(Math.abs(step.h - own.h) < 4, "in its hue");
  // Gray has no saturation, and a value the file gives it draws nothing.
  const gray = fillColorOf({ color: "gray", saturation: 80 });
  assert.deepEqual(slidersFor(rest, gray).saturation, { least: 0, most: 0, value: 0 });
  assert.deepEqual(tuned(rest, gray), rest);
});

test("the gray blocks share is the gray a gray module's block has", () => {
  for (const kind of ["dark", "light"]) for (const palette of PALETTE_NAMES) {
    const gray = fillOf(drawn({ palette, rows: [{ left: ["cost"], right: [] }], styles: { cost: { color: "gray" } } }, { kind }).runs);
    assert.equal(fillOf(drawn({ palette, fillColor: { color: "gray" } }, { kind }).runs), gray, `${kind} ${palette}`);
  }
  assert.ok(Object.keys(RULES).length + Object.keys(SCHEMES).length >= PALETTE_NAMES.length);
});

test("the color of the fill in the settings: each key its own, the defaults not kept, a wrong one told", () => {
  const read = (fillColor) => parseSettings(settingsText({ fillColor }), words);
  assert.deepEqual(read({ color: "blue", saturation: -40, lightness: 100 }).settings.fillColor, { color: "blue", saturation: -40, lightness: 100 });
  assert.deepEqual(read({ color: "gray", lightness: 0 }).settings.fillColor, { color: "gray" });
  for (const none of [{}, { ...DEFAULT_FILL_COLOR }, { saturation: 20, lightness: 40 }]) assert.equal(read(none).settings.fillColor, undefined, "each its own: no color to move");
  const why = inBalanced(words.settings.fillColor(FILL_COLORS, SLIDERS, 100));
  for (const wrong of [null, [], "blue", { color: "beige" }, { color: "#112233" }, { divider: "line" }, { lightness: 101 }, { saturation: 1.5 }, { saturation: "5" }, { contrast: 5 }, { toString: 1 }]) assert.deepEqual(read(wrong), { ok: false, why }, JSON.stringify(wrong));
});

test("the page sets the color of the fill: the fill it was picked under with it in one change, another color with its sliders at 0", () => {
  const apply = (set, now = {}, fill = "soft") => {
    const document = { presets: { balanced: { ...now } } };
    changeFor(readAction({ type: "fillColor", fill, set }), parseSettings(JSON.stringify(document), words).settings).change(document);
    return document.presets.balanced;
  };
  assert.deepEqual(apply({ color: "blue" }, { join: "round" }), { join: "round", fill: "soft", fillColor: { color: "blue" } });
  assert.deepEqual(apply({ color: "blue" }, { fill: "soft" }, "solid"), { fill: "solid", fillColor: { color: "blue" } });
  assert.deepEqual(apply({ color: "red" }, { fillColor: { color: "blue", saturation: 20, lightness: 5 } }), { fill: "soft", fillColor: { color: "red" } });
  assert.deepEqual(apply({ color: "blue" }, { fillColor: { color: "blue", saturation: 20 } }), { fill: "soft", fillColor: { color: "blue", saturation: 20 } }, "the same color is not another one");
  assert.deepEqual(apply({ lightness: -30 }, { fillColor: { color: "blue", saturation: 20 } }), { fill: "soft", fillColor: { color: "blue", saturation: 20, lightness: -30 } });
  assert.deepEqual(apply({ saturation: 0, lightness: 0 }, { fillColor: { color: "blue", saturation: 20 } }), { fill: "soft", fillColor: { color: "blue" } }, "the sliders back to 0");
  assert.deepEqual(apply({ color: "own" }, { fillColor: { color: "blue", lightness: 5 } }), { fill: "soft" }, "the default is not written");
  assert.deepEqual(apply({ lightness: 30 }), { fill: "soft" }, "nothing to move while each has its own color");
  for (const wrong of [undefined, null, {}, [], { color: "beige" }, { color: "blue", mine: 1 }, { lightness: 200 }, { divider: "line" }]) assert.equal(readAction({ type: "fillColor", fill: "soft", set: wrong }), undefined, JSON.stringify(wrong));
  for (const wrong of [undefined, null, "text", "default"]) assert.equal(readAction({ type: "fillColor", fill: wrong, set: { color: "blue" } }), undefined, String(wrong));
});

test("every fill, and none, can be chosen in every preset and in Custom, and only what differs from the preset's own is written", () => {
  const read = (document) => { const one = parseSettings(JSON.stringify(document), words); assert.equal(one.ok, true, JSON.stringify(one)); return one.settings; };
  for (const start of [{ use: "minimal" }, { use: "balanced" }, { use: "detailed" }, { use: "dashboard" }, { use: "custom", presets: { custom: {} } }, { use: "custom", presets: { custom: { from: "detailed" } } }]) {
    const own = read(start).fill;
    for (const fill of [undefined, ...FILLS]) {
      const document = structuredClone(start);
      changeFor(readAction({ type: "fill", fill: fill ?? null }), read(start)).change(document);
      assert.equal(read(document).fill, fill, `${JSON.stringify(start)}: ${fill}`);
      assert.equal(document.presets?.[start.use]?.fill, fill === own ? undefined : fill ?? "default", `${JSON.stringify(start)}: ${fill} written`);
    }
  }
});

test("the preview in the terminal has the color too", () => {
  const at = (fillColor) => previewLines(THEMES.dark, { ...DEFAULTS, fill: "soft", fillColor }, words, 100, { statuses: [], segments: [] }).join("\n");
  assert.notEqual(at({ color: "blue" }), at({ color: "red" }));
});

test("the one color is on every block whatever the join, the fill's, a connected join's or a module's own; none is drawn where there is no block", () => {
  const fills = (over) => [...new Set(drawn(over).runs.filter((run) => run.bg).map((run) => run.bg))];
  const gray = { color: "gray" };
  const [soft] = fills({ join: "space", fill: "soft", fillColor: gray });
  for (const join of JOINS) assert.ok(fills({ join, fill: "soft", fillColor: gray }).includes(soft), join);
  assert.equal(fills({ join: "flat", fillColor: gray }).length, 2, "touching: its two shades");
  assert.deepEqual(fills({ join: "space", fillColor: gray }), []);
  assert.deepEqual(fills({ join: "space", fillColor: gray, styles: { cost: { block: "soft" } } }), [soft]);
});

test("a module in a color of its own keeps that color among blocks in one color", () => {
  const fills = (styles) => [...new Set(drawn({ join: "space", fill: "soft", fillColor: { color: "gray" }, styles }).runs.filter((run) => run.bg).map((run) => run.bg))];
  assert.equal(fills({}).length, 1);
  const [own, gray] = fills({ "git.branch": { color: "red" } });
  assert.equal(gray, fills({})[0]);
  assert.notEqual(own, gray);
});

test("a shade is only for two blocks that touch: what stands apart from the shared color is as chosen", () => {
  const colors = (join, ids, styles) => {
    const runs = drawn({ join, rows: [{ left: ids, right: [] }], fill: "soft", fillColor: { color: "blue" }, styles }).runs;
    const TEXTS = { cwd: "pi-lot-pack", "git.branch": "main", cost: "1.84" };
    return ids.map((id) => {
      const found = runs.find((run) => run.text.includes(TEXTS[id]));
      assert.ok(found, `${join}: ${id} is drawn`);
      return found.bg;
    });
  };
  for (const join of JOINS) {
    const [before, text, after] = colors(join, ["cwd", "git.branch", "cost"], { "git.branch": { block: "text" } });
    assert.ok(before && !text, `${join}: the middle one has no block`);
    assert.equal(after, before, `${join}: a text stands between them`);
  }
  for (const styles of [{ cost: { color: "blue" } }, { "git.branch": { color: "blue" } }]) {
    const [first, second] = colors("space", ["git.branch", "cost"], styles);
    assert.equal(second, first, "a color of its own, with a space between, is not changed");
    const touching = colors("flat", ["git.branch", "cost"], styles);
    assert.notEqual(touching[1], touching[0], "where they touch, the edge between them is seen");
  }
});
