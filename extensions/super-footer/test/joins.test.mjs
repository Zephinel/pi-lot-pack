import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { initTheme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { contrast, distance } from "../contrast.ts";
import { words } from "../copy.ts";
import { layoutRow } from "../layout.ts";
import { PALETTE_NAMES } from "../palettes.ts";
import { previewLines } from "../preview.ts";
import { DEFAULTS, parseSettings } from "../settings.ts";
import { CONNECTED_JOINS, DEFAULT_END, DEFAULT_JOIN, dressForms, END_SIDES, ENDS, JOINS, linkOf, SEPARATE_JOINS } from "../skins.ts";
import { changeFor, readAction } from "../web/actions.ts";
import { bothEnds } from "./looks.mjs";
import { inBalanced, settingsText } from "./settings-text.mjs";

const THEMES = join(import.meta.dirname, "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme");
const { loadThemeFromPath } = await import(join(THEMES, "theme.js"));
try { initTheme("dark"); } catch { /* already */ }
const themeOf = (mode) => loadThemeFromPath(join(THEMES, `${mode}.json`), "truecolor");
const tools = { width: visibleWidth, cut: (text, columns) => truncateToWidth(text, columns, "…"), paint: (piece) => piece.text };

const ROUND_LEFT = "";
const ROUND_RIGHT = "";
const STATUSES = [{ key: "caveman", text: "caveman level: FULL" }, { key: "permissions", text: "permissions: approve for me on · 1 answered · sandbox on" }];

test("the joins: a space or a sign, one that points turned on the right side; a shape needs a Nerd Font, flat does not", () => {
  assert.deepEqual(linkOf("nerd", "space"), { bare: { left: "  ", right: "  " }, sign: { left: " ", right: " " } }, "two columns between texts; a block stays one column from its neighbor");
  for (const join of SEPARATE_JOINS) for (const glyphs of ["nerd", "unicode"]) assert.equal(linkOf(glyphs, join).joint, undefined, join);
  assert.deepEqual(linkOf("unicode", "angle"), { bare: { left: " › ", right: " ‹ " }, sign: { left: " › ", right: " ‹ " } });
  // Two columns wide, its mirror would lie in the next block: the right side has the left side's shape too.
  for (const [wide, char] of [["flame", "\ue0c0"], ["pixel", "\ue0c4"], ["wave", "\ue0c8"], ["honeycomb", "\ue0cc"]]) assert.deepEqual(linkOf("nerd", wide).joint, { left: char, right: char }, wide);
  assert.deepEqual(linkOf("unicode", "line").sign, { left: " │ ", right: " │ " });
  assert.deepEqual(linkOf("nerd", "round").joint, { left: ROUND_RIGHT, right: ROUND_LEFT });
  assert.deepEqual(linkOf("nerd", "slant").joint, { left: "\ue0bc", right: "\ue0be" });
  assert.deepEqual(linkOf("nerd", "arrow").joint, { left: "\ue0b0", right: "\ue0b2" });
  for (const shape of ["round", "arrow"]) assert.equal(linkOf("unicode", shape).joint, undefined, `${shape}: no shape without a Nerd Font, apart`);
  assert.deepEqual(linkOf("unicode", "flat").joint, { left: "", right: "" });
  // How a block ends is not a join: the joins that were ends too are gone.
  for (const gone of ["pill", "fade", "apart", "merged", "space-2", "slant-up"]) assert.ok(!JOINS.includes(gone), gone);
  // No join given: the default.
  assert.deepEqual(linkOf("nerd"), linkOf("nerd", DEFAULT_JOIN));
  // A sign that points, between two plain texts, turns on the right side too.
  const text = (id) => ({ id, priority: 50, forms: { full: [{ text: id, tone: "text" }] } });
  assert.equal(layoutRow({ left: [text("a"), text("b")], right: [text("x"), text("y")], link: linkOf("unicode", "angle") }, 20, tools), "a › b          x ‹ y");
});

test("arrow: the blocks of a side join at arrows that point away from the screen's edge; the outer end is flat, the inner end an arrow on the background", () => {
  const row = { left: ["a", "b"].map((id) => pill(id, "left", "arrow", "nerd", "capsule", { outer: "flat", inner: "arrow" })), right: ["x", "y"].map((id) => pill(id, "right", "arrow", "nerd", "capsule", { outer: "flat", inner: "arrow" })), link: linkOf("nerd", "arrow") };
  const line = layoutRow(row, 40, marked);
  assert.match(line, /^  a \{\ue0b0a<b\} b \{\ue0b0b<\}/, "one column clear at the screen's edge, then the first block, flat");
  assert.match(line, /\{\ue0b2x<\} x \{\ue0b2y<x\} y  $/, "on the right side the next block's arrow stands on the one before");
});

test("a shape two columns wide is the first block's on the next one on both sides: none of it is lost in a block's own color", () => {
  for (const [join, char] of [["flame", "\ue0c0"], ["pixel", "\ue0c4"], ["wave", "\ue0c8"], ["honeycomb", "\ue0cc"]]) {
    const row = { left: ["a", "b"].map((id) => pill(id, "left", join, "nerd", "capsule", bothEnds("flat"))), right: ["x", "y"].map((id) => pill(id, "right", join, "nerd", "capsule", bothEnds("flat"))), link: linkOf("nerd", join) };
    const line = layoutRow(row, 40, marked);
    assert.ok(line.includes(`a {${char}a<b} b`), `${join}: left side, the first block's shape on the next one`);
    assert.ok(line.includes(`x {${char}x<y} y`), `${join}: right side too, not the next block's, which would vanish in its own color`);
  }
});

// Each pill's role is its id here, so what an end or a joint stands on can be read from the line.
const pill = (id, side, join, glyphs = "nerd", form = "capsule", ends = bothEnds(DEFAULT_END)) => ({ id, priority: 50, forms: dressForms({ full: [{ text: id, tone: "muted", role: id }] }, { glyphs, side, join, ends }, false, form) });
const marked = { ...tools, paint: (piece) => (piece.edge ? `{${piece.text}${piece.role}<${piece.under?.role ?? ""}}` : piece.text) };

test("two pills that join lose the ends that face each other; the joint is the first pill's shape on the next one's color, a shape with a mirror mirrored on the right side", () => {
  const row = (join) => ({ left: ["a", "b", "c"].map((id) => pill(id, "left", join)), right: ["x", "y"].map((id) => pill(id, "right", join)), link: linkOf("nerd", join) });
  const line = layoutRow(row("round"), 80, marked);
  assert.match(line, new RegExp(`^\\{${ROUND_LEFT}a<\\} a \\{${ROUND_RIGHT}a<b\\} b \\{${ROUND_RIGHT}b<c\\} c \\{${ROUND_RIGHT}c<\\}`));
  assert.match(line, new RegExp(`\\{${ROUND_LEFT}x<\\} x \\{${ROUND_LEFT}y<x\\} y \\{${ROUND_RIGHT}y<\\}$`), "on the right side the next pill's end stands on the one before");
  const straight = layoutRow(row("flat"), 80, marked);
  assert.match(straight, new RegExp(`^\\{${ROUND_LEFT}a<\\} a  b  c \\{${ROUND_RIGHT}c<\\}`), "flat: the colors meet at a straight edge");
  // Without a Nerd Font a block has no ends, and flat ones still touch; one column stays clear at the screen's edge.
  const flat = { left: ["a", "b"].map((id) => pill(id, "left", "flat", "unicode")), right: [], link: linkOf("unicode", "flat") };
  assert.equal(layoutRow(flat, 80, marked), "  a  b ");
  // A pill without a block (fill text: an outline) does not join: the two stay apart.
  const outline = { left: [pill("a", "left", "round"), pill("b", "left", "round", "nerd", "none")], right: [], link: linkOf("nerd", "round") };
  assert.match(layoutRow(outline, 80, marked), new RegExp(`^\\{${ROUND_LEFT}a<\\} a \\{${ROUND_RIGHT}a<\\} `));
});

test("a joint between two pills of one color: its shape and the pill it stands on each keep their pill's shade", () => {
  const same = (id, side) => ({ id, priority: 50, forms: dressForms({ full: [{ text: id, tone: "muted", role: "cwd" }] }, { glyphs: "nerd", side, join: "round" }, false, "capsule") });
  const joints = [];
  const paint = (piece) => { if (piece.edge && piece.under) joints.push([piece.shade ?? 0, piece.under.shade ?? 0]); return piece.text; };
  layoutRow({ left: [same("a", "left"), same("b", "left")], right: [same("x", "right"), same("y", "right")], link: linkOf("nerd", "round") }, 80, { ...tools, paint });
  const [left, right] = joints;
  assert.equal(left[0], 0, "on the left side the shape is the first pill's");
  assert.ok(left[1] > 0, "and stands on the second, shaded apart");
  assert.ok(right[0] > 0, "on the right side the shape is the second pill's, shaded apart");
  assert.equal(right[1], 0, "and stands on the first");
});

test("a row that just fits keeps every pill: the layout counts a joint's columns as drawn, not more", () => {
  for (const join of CONNECTED_JOINS) {
    for (const glyphs of ["nerd", "unicode"]) {
      const row = { left: ["a", "bb", "ccc", "dddd"].map((id) => pill(id, "left", join, glyphs)), right: [], link: linkOf(glyphs, join) };
      const natural = visibleWidth(layoutRow(row, 500, tools));
      const hidden = new Set();
      assert.equal(visibleWidth(layoutRow(row, natural, tools, hidden)), natural, `${join} ${glyphs}`);
      assert.deepEqual([...hidden], [], `${join} ${glyphs}: nothing hidden at ${natural}`);
      layoutRow(row, natural - 1, tools, hidden);
      assert.ok(hidden.size > 0, `${join} ${glyphs}: one column less hides one`);
    }
  }
});

test("whatever the join, the row as drawn fits its width, and the layout counts the columns the joints take and give back", () => {
  const theme = themeOf("dark");
  for (const one of JOINS) {
    for (const glyphs of ["nerd", "unicode"]) {
      const settings = { ...DEFAULTS, glyphs, join: one };
      let full = 0;
      for (let width = 24; width <= 170; width += 1) {
        // Status texts are never hidden but share the room left, and one given none is not drawn with its joints.
        const lines = previewLines(theme, settings, words, width, { statuses: STATUSES, segments: [] });
        for (const line of lines) assert.ok(visibleWidth(line) <= width, `${one} ${glyphs} at ${width}: ${visibleWidth(line)}`);
        // A row with both sides fills the width exactly: the layout counted what was drawn.
        if (visibleWidth(lines[1]) === width) full += 1;
      }
      assert.ok(full > 100, `${one} ${glyphs}: rows that fill their width (${full})`);
    }
  }
});

/** The text cells of a line with their colors, from its SGR codes. */
function cells(line) {
  const out = [];
  let fg;
  let bg;
  for (const [, codes, text] of line.matchAll(/(?:\x1b\[([0-9;]*)m)?([^\x1b]*)/g)) {
    const p = (codes ?? "").split(";").map(Number);
    for (let k = 0; codes !== undefined && k < p.length; k += 1) {
      if (p[k] === 0) { fg = bg = undefined; }
      else if (p[k] === 39) fg = undefined;
      else if (p[k] === 49) bg = undefined;
      else if ((p[k] === 38 || p[k] === 48) && p[k + 1] === 2) { const rgb = { r: p[k + 2], g: p[k + 3], b: p[k + 4] }; if (p[k] === 38) fg = rgb; else bg = rgb; k += 4; }
    }
    for (const char of text) out.push({ char, fg, bg });
  }
  return out;
}

test("status texts that share the room left never make a joined row wider than the terminal", () => {
  for (const join of CONNECTED_JOINS) {
    // Pills with no short form, so a text's share is all that changes with the width.
    const at = (id, text, keep, priority) => ({ id, priority, keep, forms: dressForms({ full: [{ text, tone: "muted", role: id }] }, { glyphs: "nerd", side: "right", join }, false, "capsule") });
    const row = { left: [at("a", "abcdefgh", false, 50)], right: [at("s1", "s".repeat(18), true, 0), at("s2", "t".repeat(30), true, 1)], link: linkOf("nerd", join) };
    const mirrored = { left: row.right, right: row.left, link: row.link };
    for (const one of [row, mirrored]) {
      for (let width = 10; width <= 90; width += 1) assert.ok(visibleWidth(layoutRow(one, width, tools)) <= width, `${join} at ${width}: ${visibleWidth(layoutRow(one, width, tools))}`);
    }
  }
});

test("a status text keeps its room when the row fits, the joints beside it counted as drawn", () => {
  for (const join of CONNECTED_JOINS) {
    const pill = (id, text, keep, side) => ({ id, priority: 50, keep, forms: dressForms({ full: [{ text, tone: "muted", role: id }] }, { glyphs: "nerd", side, join }, false, "capsule") });
    const row = { left: ["aa", "bbb", "cccc", "ddddd", "eeeeee"].map((id) => pill(id, id, false, "left")), right: [pill("s", "sandbox on", true, "right")], link: linkOf("nerd", join) };
    // As wide as the two sides and the gap between them, from the row drawn with room to spare: a space in a block is
    // the block's, not the gap.
    const filled = { ...tools, paint: (piece) => (piece.fill ? piece.text.replaceAll(" ", "_") : piece.text) };
    const natural = 500 - Math.max(...layoutRow(row, 500, filled).match(/ +/g).map((run) => run.length)) + 2;
    assert.ok(natural > 40 && natural < 90, `${join}: ${natural}`);
    for (let width = natural; width <= natural + 14; width += 1) {
      const hidden = new Set();
      const line = layoutRow(row, width, tools, hidden);
      assert.deepEqual([[...hidden], line.includes("sandbox on")], [[], true], `${join} at ${width}`);
    }
  }
});

test("of two status texts with no room, only the one of lower priority goes when that lets the other in", () => {
  const status = (id, text, priority) => ({ id, priority, keep: true, forms: { full: [{ text, tone: "muted" }] } });
  const line = layoutRow({ left: [], right: [status("s1", "permissions: on", 1), status("s2", "caveman: full", 0)], link: linkOf("unicode", "line") }, 4, tools);
  assert.equal(visibleWidth(line), 4);
  assert.ok(line.startsWith("per"), line);
});

test("a status text with a block between two bare texts, given no room, leaves the row within its width", () => {
  const bare = (id) => ({ id, priority: 50, forms: { full: [{ text: id.repeat(8), tone: "text" }] } });
  const status = (id, text, priority, block) => ({ id, priority, keep: true, forms: block ? dressForms({ full: [{ text, tone: "muted" }] }, { glyphs: "unicode", side: "right" }, false, "soft") : { full: [{ text, tone: "muted" }] } });
  for (const join of JOINS) {
    const row = { left: [status("s1", "x".repeat(30), 1)], right: [bare("c"), status("s2", "y".repeat(18), 0, true), bare("g")], link: linkOf("unicode", join) };
    for (let width = 10; width <= 100; width += 1) assert.ok(visibleWidth(layoutRow(row, width, tools)) <= width, `${join} at ${width}: ${visibleWidth(layoutRow(row, width, tools))}`);
  }
});

test("one color for every block: where blocks touch each is told apart from the one before by a shade, where something stands between them all are in the one color", () => {
  const shades = (join, { shared = true, glyphs = "nerd", first } = {}) => {
    const seen = [];
    const paint = (piece) => { if (piece.fill && !piece.edge && !piece.frame && piece.text.trim()) seen.push(piece.shade ?? 0); return piece.text; };
    const block = (id, own = false) => ({ id, priority: 50, forms: dressForms({ full: [{ text: id, tone: "muted", role: "neutral" }] }, { glyphs, side: "left", join, shared }, own, "capsule") });
    layoutRow({ left: [block("a", first === "own"), block("b"), block("c")], right: [], link: linkOf(glyphs, join) }, 80, { ...tools, paint });
    return seen;
  };
  for (const join of CONNECTED_JOINS) assert.deepEqual(shades(join), [0, 1, 0], `${join}: every second one`);
  for (const join of SEPARATE_JOINS) assert.deepEqual(shades(join), [0, 0, 0], join);
  assert.deepEqual(shades("round", { glyphs: "unicode" }), [0, 0, 0], "no Nerd Font: a space between them");
  assert.deepEqual(shades("space", { first: "own" }), [0, 0, 0], "beside a block in a color the user chose too");
  assert.deepEqual(shades("space", { shared: false }), [0, 1, 0], "each in its own color: two alike are told apart as before");
});

test("one color for every block, as drawn: two that touch are told apart in every color set, however far the color is moved; the letters read on both", () => {
  const isEdge = (char) => /[\ue0b0-\ue0d4░▒▓]/.test(char);
  for (const mode of ["dark", "light"]) for (const palette of PALETTE_NAMES) for (const fill of ["soft", "solid"]) {
    for (const fillColor of [{ color: "gray" }, { color: "blue" }, { color: "red", lightness: 100 }, { color: "red", lightness: -100 }, { color: "yellow", saturation: 100 }]) {
      const name = `${mode} ${palette} ${fill} ${JSON.stringify(fillColor)}`;
      const rows = [{ left: ["cwd", "git.branch", "session", "model", "cost"], right: [] }];
      const styles = { session: { color: "success" } };
      const line = previewLines(themeOf(mode), { ...DEFAULTS, rows, glyphs: "nerd", join: "flat", ends: bothEnds("flat"), palette, fill, fillColor, styles }, words, 170, { statuses: [], segments: [] }).find((one) => one.includes("main"));
      const row = cells(line).filter((cell) => cell.bg);
      const blocks = row.filter((cell, at) => JSON.stringify(cell.bg) !== JSON.stringify(row[at - 1]?.bg)).map((cell) => cell.bg);
      assert.equal(blocks.length, 5, `${name}: each block seen`);
      for (let at = 1; at < blocks.length; at += 1) assert.ok(distance(blocks[at - 1], blocks[at]) >= 0.085, `${name}: ${distance(blocks[at - 1], blocks[at]).toFixed(3)}`);
      for (const cell of row) if (cell.fg && cell.char.trim() && !isEdge(cell.char)) assert.ok(contrast(cell.fg, cell.bg) >= 4.5, `${name}: ${cell.char} at ${contrast(cell.fg, cell.bg).toFixed(2)}:1`);
    }
  }
});

test("fade ends: connected blocks are one strip that fades at its two outer ends; separate blocks each fade at both of theirs; in any font", () => {
  for (const glyphs of ["nerd", "unicode"]) {
    for (const side of ["left", "right"]) {
      const parts = pill("a", side, "flat", glyphs, "capsule", bothEnds("fade")).forms.full;
      assert.deepEqual([parts[0].text, parts[0].cap, parts.at(-1).text, parts.at(-1).cap], ["░▒▓", "start", "▓▒░", "end"], `${glyphs} ${side}`);
    }
    const row = (join) => ({ left: ["a", "b"].map((id) => pill(id, "left", join, glyphs, "capsule", bothEnds("fade"))), right: ["x", "y"].map((id) => pill(id, "right", join, glyphs, "capsule", bothEnds("fade"))), link: linkOf(glyphs, join) });
    assert.equal(layoutRow(row("flat"), 34, tools), `░▒▓ a  b ▓▒░${" ".repeat(10)}░▒▓ x  y ▓▒░`, glyphs);
    assert.equal(layoutRow(row("space"), 50, tools), `░▒▓ a ▓▒░ ░▒▓ b ▓▒░${" ".repeat(12)}░▒▓ x ▓▒░ ░▒▓ y ▓▒░`, glyphs);
  }
});

test("any join with any ends: a joint stands only between blocks that touch, the ends only at the outer sides of a strip", () => {
  const row = (join, ends, glyphs = "nerd") => ({ left: ["a", "b"].map((id) => pill(id, "left", join, glyphs, "capsule", ends)), right: ["x", "y"].map((id) => pill(id, "right", join, glyphs, "capsule", ends)), link: linkOf(glyphs, join) });
  // The two sides of a row, without the room between them.
  const sides = (line) => line.trim().split(/ {3,}/);
  // Flat ends: the joint is still the first block's shape in its own color on the next one, mirrored on the right side.
  assert.deepEqual(sides(layoutRow(row("round", bothEnds("flat")), 60, marked)), ["a {\ue0b4a<b} b", "x {\ue0b6y<x} y"]);
  // Each end its own, and the sides of a row mirrored: the outer one at the screen's edge, the inner one toward the middle.
  assert.deepEqual(sides(layoutRow(row("round", { outer: "flat", inner: "arrow" }), 60, marked)), ["a {\ue0b4a<b} b {\ue0b0b<}", "{\ue0b2x<} x {\ue0b6y<x} y"]);
  assert.deepEqual(sides(layoutRow(row("round", { outer: "arrow", inner: "fade" }), 60, marked)), ["{\ue0b2a<} a {\ue0b4a<b} b {▓▒░b<}", "{░▒▓x<} x {\ue0b6y<x} y {\ue0b0y<}"]);
  // Slanted ends on an arrow join: the shape at the end of each strip, its mirror at the start.
  assert.deepEqual(sides(layoutRow(row("arrow", bothEnds("slant-up")), 60, marked)), ["{\ue0bea<} a {\ue0b0a<b} b {\ue0bcb<}", "{\ue0bex<} x {\ue0b2y<x} y {\ue0bcy<}"]);
  // A text join: blocks apart, each with both ends.
  assert.deepEqual(sides(layoutRow(row("line", bothEnds("round")), 90, marked)), ["{\ue0b6a<} a {\ue0b4a<} │ {\ue0b6b<} b {\ue0b4b<}", "{\ue0b6x<} x {\ue0b4x<} │ {\ue0b6y<} y {\ue0b4y<}"]);
  // No Nerd Font: a shaped end is flat (a background at the screen's edge keeps its column), fade still fades.
  for (const ends of ENDS.filter((one) => one !== "fade")) assert.deepEqual(sides(layoutRow(row("flat", bothEnds(ends), "unicode"), 40, marked)), ["a  b", "x  y"], ends);
});

test("ends in the settings: each side its own choice, the default not kept, a wrong one told; the page sets one side", () => {
  const read = (ends) => parseSettings(settingsText({ ends }), words);
  assert.equal(DEFAULTS.ends, undefined);
  assert.deepEqual(read({ outer: "fade", inner: "arrow" }).settings.ends, { outer: "fade", inner: "arrow" });
  assert.deepEqual(read({ inner: "flat" }).settings.ends, { inner: "flat" }, "the other side is the default");
  assert.deepEqual(read({ outer: DEFAULT_END, inner: "flat" }).settings.ends, { inner: "flat" }, "the default is as not set, as the page writes it");
  for (const none of [{}, bothEnds(DEFAULT_END)]) assert.equal(read(none).settings.ends, undefined);
  const why = inBalanced(words.settings.ends(END_SIDES, ENDS));
  assert.equal(words.settings.ends(END_SIDES, ENDS), "ends must give outer and inner one of flat, round, arrow, slant-up, slant-down or fade");
  for (const wrong of [{ left: "round" }, { outer: "Round" }, { inner: "wave" }, 1, null, ["round"]]) assert.deepEqual(read(wrong), { ok: false, why }, JSON.stringify(wrong));
  assert.deepEqual(read("fade").settings.ends, bothEnds("fade"), "one shape for both ends, as files had it once, is read as both");
  const apply = (action, ends) => {
    const document = { presets: { balanced: ends ? { ends } : {} } };
    changeFor(readAction(action), { ...DEFAULTS, ...(ends ? { ends } : {}) }).change(document);
    return document.presets?.balanced;
  };
  assert.deepEqual(apply({ type: "ends", side: "inner", end: "arrow" }), { ends: { inner: "arrow" } });
  assert.deepEqual(apply({ type: "ends", side: "outer", end: "flat" }, { inner: "arrow" }), { ends: { inner: "arrow", outer: "flat" } }, "the other side stays");
  assert.deepEqual(apply({ type: "ends", side: "outer", end: DEFAULT_END }, bothEnds("flat")), { ends: { inner: "flat" } }, "the default is not written");
  assert.equal(apply({ type: "ends", side: "outer", end: DEFAULT_END }, { outer: "flat" }), undefined, "no empty one is left");
  for (const wrong of [{ type: "ends", side: "outer", end: "wave" }, { type: "ends", side: "left", end: "flat" }, { type: "ends", end: "flat" }, { type: "ends" }]) assert.equal(readAction(wrong), undefined, JSON.stringify(wrong));
});

test("join in the settings: one of the joins, the default not kept, a wrong one told; the page sets it", () => {
  const read = (one) => parseSettings(settingsText({ join: one }), words);
  assert.equal(read("round").settings.join, "round");
  assert.equal(read(DEFAULT_JOIN).settings.join, undefined, "the default is as not set, as the page writes it");
  const why = inBalanced(words.settings.choice("join", JOINS));
  for (const wrong of ["touch", "Round", ["dot"], null]) assert.deepEqual(read(wrong), { ok: false, why }, JSON.stringify(wrong));
  assert.equal(read({ plain: "round" }).settings.join, "round", "a join written as files had it once is read as now");
  const apply = (join, now) => {
    const document = { presets: { balanced: now ? { join: now } : {} } };
    changeFor(readAction({ type: "join", join }), { ...DEFAULTS, ...(now ? { join: now } : {}) }).change(document);
    return document.presets?.balanced;
  };
  assert.deepEqual(apply("wave"), { join: "wave" });
  assert.equal(apply(DEFAULT_JOIN, "wave"), undefined, "the join taken out, and the entry left empty with it");
  for (const wrong of [{ type: "join", join: "pill" }, { type: "join" }]) assert.equal(readAction(wrong), undefined, JSON.stringify(wrong));
});

test("a background at the screen's edge keeps one column clear there, on either side; text and a pill's round end do not", () => {
  const theme = themeOf("dark");
  const line = (over) => previewLines(theme, { ...DEFAULTS, glyphs: "nerd", rows: [{ left: ["context.bar", "cwd"], right: ["model"] }], ...over }, words, 120, { statuses: [], segments: [] }).find((one) => one.includes("%"));
  const plain = visibleWidth(line({}));
  const edges = (text) => { const bare = text.replace(/\x1b\[[0-9;]*m/g, ""); return [bare[0], bare.at(-1)]; };
  // The bar's gray track stands at the left edge; the model is bare text at the right one.
  assert.equal(edges(line({}))[0], " ", "the bar's track");
  assert.notEqual(edges(line({}))[1], " ", "bare text");
  assert.deepEqual(edges(line({ fill: "soft", ends: bothEnds("flat") })), [" ", " "], "blocks at both edges");
  assert.deepEqual(edges(line({ fill: "soft" })), ["", ""], "round ends stand on the background");
  assert.deepEqual(edges(line({ join: "flat", ends: bothEnds("fade") })), ["░", "░"], "a fade stands on the background");
  assert.deepEqual(edges(line({ join: "flat", ends: bothEnds("flat") })), [" ", " "], "flat ends: a background at the edge");
  assert.equal(plain, 120, "the row still fills its width");
});

test("every way modules meet can be chosen in every preset and in Custom, and only what differs from the preset's own is written", () => {
  for (const start of [{ use: "minimal" }, { use: "balanced" }, { use: "detailed" }, { use: "dashboard" }, { use: "custom", presets: { custom: {} } }, { use: "custom", presets: { custom: { from: "detailed" } } }]) {
    const joinOf = (document) => { const read = parseSettings(JSON.stringify(document), words); assert.equal(read.ok, true, JSON.stringify(read)); return read.settings; };
    const own = joinOf(start).join ?? DEFAULT_JOIN;
    for (const join of JOINS) {
      const document = structuredClone(start);
      changeFor(readAction({ type: "join", join }), joinOf(start)).change(document);
      assert.equal(joinOf(document).join ?? DEFAULT_JOIN, join, `${JSON.stringify(start)}: ${join}`);
      assert.equal(document.presets?.[start.use]?.join, join === own ? undefined : join, `${JSON.stringify(start)}: ${join} written`);
      changeFor(readAction({ type: "join", join: own }), joinOf(document)).change(document);
      assert.equal(document.presets?.[start.use]?.join, undefined, "back to the preset's own: nothing left");
    }
  }
});
