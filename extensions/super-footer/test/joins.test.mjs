import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { initTheme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { contrast } from "../contrast.ts";
import { words } from "../copy.ts";
import { layoutRow } from "../layout.ts";
import { previewLines } from "../preview.ts";
import { DEFAULTS, parseSettings } from "../settings.ts";
import { BLOCK_JOINS, DEFAULT_ENDS, DEFAULT_JOINS, dressForms, ENDS, JOINS, linkOf } from "../skins.ts";
import { changeFor, readAction } from "../web/actions.ts";
import { inBalanced, settingsText } from "./settings-text.mjs";

const THEMES = join(import.meta.dirname, "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme");
const { loadThemeFromPath } = await import(join(THEMES, "theme.js"));
try { initTheme("dark"); } catch { /* already */ }
const themeOf = (mode) => loadThemeFromPath(join(THEMES, `${mode}.json`), "truecolor");
const tools = { width: visibleWidth, cut: (text, columns) => truncateToWidth(text, columns, "…"), paint: (piece) => piece.text };

const ROUND_LEFT = "";
const ROUND_RIGHT = "";
const STATUSES = [{ key: "caveman", text: "caveman level: FULL" }, { key: "permissions", text: "permissions: approve for me on · 1 answered · sandbox on" }];

test("each look's joins: spaces or a sign, one that points turned on the right side; a shape needs a Nerd Font, merged and one color do not", () => {
  assert.deepEqual(["space-1", "space-2", "space-3"].map((one) => linkOf("unicode", one).bare.left), [" ", "  ", "   "]);
  assert.deepEqual(linkOf("unicode", "space-3").sign, { left: " ", right: " " }, "a block stays one column from its neighbor");
  assert.deepEqual(linkOf("unicode", "angle"), { bare: { left: " › ", right: " ‹ " }, sign: { left: " › ", right: " ‹ " } });
  assert.deepEqual(linkOf("nerd", "pixel").joint, { kind: "shape", left: "\ue0c4", right: "\ue0c5" }, "the small squares and their mirror");
  assert.deepEqual(linkOf("unicode", "line").sign, { left: " │ ", right: " │ " });
  assert.deepEqual(linkOf("unicode", "touch").sign, { left: "", right: "" });
  assert.equal(linkOf("nerd", "apart").joint, undefined);
  assert.deepEqual(linkOf("nerd", "round").joint, { kind: "shape", left: ROUND_RIGHT, right: ROUND_LEFT });
  assert.deepEqual(linkOf("nerd", "slant-up").joint, { kind: "shape", left: "\ue0bc", right: "\ue0be" });
  assert.deepEqual(linkOf("nerd", "arrow").joint, { kind: "shape", left: "\ue0b0", right: "\ue0b2" });
  for (const shape of ["round", "arrow"]) assert.equal(linkOf("unicode", shape).joint, undefined, `${shape}: no shape without a Nerd Font, apart`);
  assert.deepEqual(linkOf("unicode", "merged").joint, { kind: "shape", left: "", right: "" });
  // How a block ends is not a join: the joins that were ends too are gone.
  for (const gone of ["pill", "fade"]) assert.ok(!JOINS.plain.includes(gone), gone);
  assert.deepEqual(linkOf("unicode", "one-color").joint, { kind: "line", left: "│", right: "│" });
  // No join given: two spaces, as plain's default.
  assert.deepEqual(linkOf("nerd"), linkOf("nerd", DEFAULT_JOINS.plain));
  // A sign that points, between two plain texts, turns on the right side too.
  const text = (id) => ({ id, priority: 50, forms: { full: [{ text: id, tone: "text" }] } });
  assert.equal(layoutRow({ left: [text("a"), text("b")], right: [text("x"), text("y")], link: linkOf("unicode", "angle") }, 20, tools), "a › b          x ‹ y");
});

test("arrow: the blocks of a side join at arrows that point away from the screen's edge; the outer end is flat, the inner end an arrow on the background", () => {
  const row = { left: ["a", "b"].map((id) => pill(id, "left", "arrow", "nerd", "capsule", "arrow")), right: ["x", "y"].map((id) => pill(id, "right", "arrow", "nerd", "capsule", "arrow")), link: linkOf("nerd", "arrow") };
  const line = layoutRow(row, 40, marked);
  assert.match(line, /^  a \{\ue0b0a<b\} b \{\ue0b0b<\}/, "one column clear at the screen's edge, then the first block, flat");
  assert.match(line, /\{\ue0b2x<\} x \{\ue0b2y<x\} y  $/, "on the right side the next block's arrow stands on the one before");
});

// Each pill's role is its id here, so what an end or a joint stands on can be read from the line.
const pill = (id, side, join, glyphs = "nerd", form = "capsule", ends = DEFAULT_ENDS) => ({ id, priority: 50, forms: dressForms({ full: [{ text: id, tone: "muted", role: id }] }, "plain", glyphs, side, 1, false, form, join, ends) });
const marked = { ...tools, paint: (piece) => (piece.edge ? `{${piece.text}${piece.role}<${piece.under?.role ?? ""}}` : piece.text) };

test("two pills that join lose the ends that face each other; the joint is the first pill's shape on the next one's color, mirrored on the right side", () => {
  const row = (join) => ({ left: ["a", "b", "c"].map((id) => pill(id, "left", join)), right: ["x", "y"].map((id) => pill(id, "right", join)), link: linkOf("nerd", join) });
  const line = layoutRow(row("round"), 80, marked);
  assert.match(line, new RegExp(`^\\{${ROUND_LEFT}a<\\} a \\{${ROUND_RIGHT}a<b\\} b \\{${ROUND_RIGHT}b<c\\} c \\{${ROUND_RIGHT}c<\\}`));
  assert.match(line, new RegExp(`\\{${ROUND_LEFT}x<\\} x \\{${ROUND_LEFT}y<x\\} y \\{${ROUND_RIGHT}y<\\}$`), "on the right side the next pill's end stands on the one before");
  const merged = layoutRow(row("merged"), 80, marked);
  assert.match(merged, new RegExp(`^\\{${ROUND_LEFT}a<\\} a  b  c \\{${ROUND_RIGHT}c<\\}`), "merged: the colors meet at a straight edge");
  // Without a Nerd Font a block has no ends, and merged blocks still touch; one column stays clear at the screen's edge.
  const flat = { left: ["a", "b"].map((id) => pill(id, "left", "merged", "unicode")), right: [], link: linkOf("unicode", "merged") };
  assert.equal(layoutRow(flat, 80, marked), "  a  b ");
  // A pill without a block (fill text: an outline) does not join: the two stay apart.
  const outline = { left: [pill("a", "left", "round"), pill("b", "left", "round", "nerd", "none")], right: [], link: linkOf("nerd", "round") };
  assert.match(layoutRow(outline, 80, marked), new RegExp(`^\\{${ROUND_LEFT}a<\\} a \\{${ROUND_RIGHT}a<\\} `));
});

test("a joint between two pills of one color: its shape and the pill it stands on each keep their pill's shade", () => {
  const same = (id, side) => ({ id, priority: 50, forms: dressForms({ full: [{ text: id, tone: "muted", role: "cwd" }] }, "plain", "nerd", side, 1, false, "capsule", "round") });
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
  for (const join of BLOCK_JOINS) {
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
  for (const [skin, choices] of Object.entries(JOINS)) {
    for (const one of choices) {
      for (const glyphs of ["nerd", "unicode"]) {
        const settings = { ...DEFAULTS, skin, glyphs, join: { [skin]: one } };
        let full = 0;
        for (let width = 24; width <= 170; width += 1) {
          // Status texts are never hidden but share the room left, and one given none is not drawn with its joints.
          const lines = previewLines(theme, settings, words, width, { statuses: STATUSES, segments: [] });
          for (const line of lines) assert.ok(visibleWidth(line) <= width, `${skin} ${one} ${glyphs} at ${width}: ${visibleWidth(line)}`);
          // A row with both sides fills the width exactly: the layout counted what was drawn.
          if (visibleWidth(lines[1]) === width) full += 1;
        }
        assert.ok(full > 100, `${skin} ${one} ${glyphs}: rows that fill their width (${full})`);
      }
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
  for (const join of BLOCK_JOINS) {
    // Pills with no short form, so a text's share is all that changes with the width.
    const at = (id, text, keep, priority) => ({ id, priority, keep, forms: dressForms({ full: [{ text, tone: "muted", role: id }] }, "plain", "nerd", "right", 1, false, "capsule", join) });
    const row = { left: [at("a", "abcdefgh", false, 50)], right: [at("s1", "s".repeat(18), true, 0), at("s2", "t".repeat(30), true, 1)], link: linkOf("nerd", join) };
    const mirrored = { left: row.right, right: row.left, link: row.link };
    for (const one of [row, mirrored]) {
      for (let width = 10; width <= 90; width += 1) assert.ok(visibleWidth(layoutRow(one, width, tools)) <= width, `${join} at ${width}: ${visibleWidth(layoutRow(one, width, tools))}`);
    }
  }
});

test("a status text keeps its room when the row fits, the joints beside it counted as drawn", () => {
  for (const join of BLOCK_JOINS) {
    const pill = (id, text, keep, side) => ({ id, priority: 50, keep, forms: dressForms({ full: [{ text, tone: "muted", role: id }] }, "plain", "nerd", side, 1, false, "capsule", join) });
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

test("plain and bracket: a status text with a block between two bare texts, given no room, leaves the row within its width", () => {
  const bare = (id) => ({ id, priority: 50, forms: { full: [{ text: id.repeat(8), tone: "text" }] } });
  const status = (id, text, priority, block) => ({ id, priority, keep: true, forms: block ? dressForms({ full: [{ text, tone: "muted" }] }, "plain", "unicode", "right", 1, false, "soft") : { full: [{ text, tone: "muted" }] } });
  for (const [skin, choices] of [["plain", JOINS.plain], ["bracket", JOINS.bracket]]) {
    for (const join of choices) {
      const row = { left: [status("s1", "x".repeat(30), 1)], right: [bare("c"), status("s2", "y".repeat(18), 0, true), bare("g")], link: linkOf("unicode", join) };
      for (let width = 10; width <= 100; width += 1) assert.ok(visibleWidth(layoutRow(row, width, tools)) <= width, `${skin} ${join} at ${width}: ${visibleWidth(layoutRow(row, width, tools))}`);
    }
  }
});

test("one color: a pill in a color the user chose stays out of the gray, with its own ends; the line between gray pills has only their breath", () => {
  const gray = (id, effect) => ({ id, priority: 50, forms: dressForms({ full: [{ text: id, tone: "muted", role: id, ...(effect ? { effect } : {}) }] }, "plain", "nerd", "left", 1, false, "capsule", "one-color") });
  const own = { id: "b", priority: 50, forms: dressForms({ full: [{ text: "b", tone: "muted", role: "blue" }] }, "plain", "nerd", "left", 1, true, "capsule", "one-color") };
  assert.match(layoutRow({ left: [gray("a"), own, gray("c")], right: [], link: linkOf("nerd", "one-color") }, 80, marked), new RegExp(`^\\{${ROUND_LEFT}neutral<\\} a \\{${ROUND_RIGHT}neutral<\\} \\{${ROUND_LEFT}blue<\\} b \\{${ROUND_RIGHT}blue<\\} \\{${ROUND_LEFT}neutral<\\} c `));
  for (const effect of ["shimmer", "rainbow", "flow", "breath"]) {
    let line;
    const paint = (piece) => { if (piece.text === "│") line = piece.effect; return piece.text; };
    layoutRow({ left: [gray("a", effect), gray("b")], right: [], link: linkOf("nerd", "one-color") }, 80, { ...tools, paint });
    assert.equal(line, effect === "breath" ? "breath" : undefined, effect);
  }
});

test("one color: the pills share one gray, are not shaded apart, and each module's letters keep their own color, readable on it", () => {
  for (const mode of ["dark", "light"]) {
    const theme = themeOf(mode);
    for (const fill of [undefined, "soft", "solid"]) {
      const lines = previewLines(theme, { ...DEFAULTS, skin: "plain", glyphs: "nerd", ...(fill ? { fill } : {}), join: { plain: "one-color" } }, words, 170, { statuses: [], segments: [] });
      const row = cells(lines[1]);
      const blocks = new Set(row.filter((cell) => cell.bg && cell.char.trim() && !"".includes(cell.char)).map((cell) => JSON.stringify(cell.bg)));
      assert.equal(blocks.size, 1, `${mode} ${fill}: one gray, ${[...blocks]}`);
      for (const cell of row) if (cell.bg && cell.fg && cell.char.trim() && cell.char !== "│") assert.ok(contrast(cell.fg, cell.bg) >= 4.5, `${mode} ${fill}: ${cell.char} at ${contrast(cell.fg, cell.bg).toFixed(2)}:1`);
      const inkOf = (text) => { const at = row.map((cell) => cell.char).join("").indexOf(text); return JSON.stringify(row[at].fg); };
      // On a tint the letters have colors; on a full block (solid, or a block join's own on a light terminal) they are black or white.
      if (fill === "soft" || (fill === undefined && mode === "dark")) assert.notEqual(inkOf("main"), inkOf("footer"), `${mode} ${fill}: the branch keeps its own color`);
    }
  }
  // In the layout: pills of one role in one gray take no other shade; apart, the second one does.
  const shades = (join) => {
    const seen = [];
    const paint = (piece) => { if (piece.fill && !piece.edge && !piece.frame && piece.text.trim()) seen.push(piece.shade ?? 0); return piece.text; };
    const same = (side) => ({ id: side, priority: 50, forms: dressForms({ full: [{ text: side, tone: "muted", role: "cwd" }] }, "plain", "nerd", "left", 1, false, "capsule", join) });
    layoutRow({ left: [same("a"), same("b")], right: [], link: linkOf("nerd", join) }, 80, { ...tools, paint });
    return seen;
  };
  assert.deepEqual(shades("one-color"), [0, 0]);
  // After a pill in a color the user chose, as gray as the one gray: the gray pills still take no other shade.
  const seen = [];
  const paint = (piece) => { if (piece.fill && !piece.edge && !piece.frame && piece.text.trim()) seen.push([piece.text.trim(), piece.shade ?? 0]); return piece.text; };
  const gray = (id) => ({ id, priority: 50, forms: dressForms({ full: [{ text: id, tone: "muted", role: "cwd" }] }, "plain", "nerd", "left", 1, false, "capsule", "one-color") });
  const own = { id: "o", priority: 50, forms: dressForms({ full: [{ text: "o", tone: "muted", role: "neutral" }] }, "plain", "nerd", "left", 1, true, "capsule", "one-color") };
  layoutRow({ left: [own, gray("a"), gray("b")], right: [], link: linkOf("nerd", "one-color") }, 80, { ...tools, paint });
  assert.deepEqual(seen.filter(([text]) => text !== "o"), [["a", 0], ["b", 0]]);
  assert.notDeepEqual(shades("apart"), [0, 0]);
});

test("fade ends: merged blocks are one strip that fades at its two outer ends; blocks apart each fade at both of theirs; in any font", () => {
  for (const glyphs of ["nerd", "unicode"]) {
    for (const side of ["left", "right"]) {
      const parts = pill("a", side, "merged", glyphs, "capsule", "fade").forms.full;
      assert.deepEqual([parts[0].text, parts[0].cap, parts.at(-1).text, parts.at(-1).cap], ["░▒▓", "start", "▓▒░", "end"], `${glyphs} ${side}`);
    }
    const row = (join) => ({ left: ["a", "b"].map((id) => pill(id, "left", join, glyphs, "capsule", "fade")), right: ["x", "y"].map((id) => pill(id, "right", join, glyphs, "capsule", "fade")), link: linkOf(glyphs, join) });
    assert.equal(layoutRow(row("merged"), 34, tools), `░▒▓ a  b ▓▒░${" ".repeat(10)}░▒▓ x  y ▓▒░`, glyphs);
    assert.equal(layoutRow(row("apart"), 50, tools), `░▒▓ a ▓▒░ ░▒▓ b ▓▒░${" ".repeat(12)}░▒▓ x ▓▒░ ░▒▓ y ▓▒░`, glyphs);
  }
});

test("any join with any ends: a joint stands only between blocks that touch, the ends only at the outer sides of a strip", () => {
  const row = (join, ends, glyphs = "nerd") => ({ left: ["a", "b"].map((id) => pill(id, "left", join, glyphs, "capsule", ends)), right: ["x", "y"].map((id) => pill(id, "right", join, glyphs, "capsule", ends)), link: linkOf(glyphs, join) });
  // The two sides of a row, without the room between them.
  const sides = (line) => line.trim().split(/ {3,}/);
  // Flat ends: the joint is still the first block's shape in its own color on the next one, mirrored on the right side.
  assert.deepEqual(sides(layoutRow(row("round", "flat"), 60, marked)), ["a {\ue0b4a<b} b", "x {\ue0b6y<x} y"]);
  // Arrow ends on round joints: the outer side toward the middle points there, the side at the screen's edge is flat.
  assert.deepEqual(sides(layoutRow(row("round", "arrow"), 60, marked)), ["a {\ue0b4a<b} b {\ue0b0b<}", "{\ue0b2x<} x {\ue0b6y<x} y"]);
  // Slanted ends on an arrow join: the shape at the end of each strip, its mirror at the start.
  assert.deepEqual(sides(layoutRow(row("arrow", "slant-up"), 60, marked)), ["{\ue0bea<} a {\ue0b0a<b} b {\ue0bcb<}", "{\ue0bex<} x {\ue0b2y<x} y {\ue0bcy<}"]);
  // A text join: blocks apart, each with both ends.
  assert.deepEqual(sides(layoutRow(row("line", "round"), 90, marked)), ["{\ue0b6a<} a {\ue0b4a<} │ {\ue0b6b<} b {\ue0b4b<}", "{\ue0b6x<} x {\ue0b4x<} │ {\ue0b6y<} y {\ue0b4y<}"]);
  // Bracket blocks that touch meet at a straight edge: their facing ends go, as merged ones do.
  const bracket = (id, ends) => ({ id, priority: 50, forms: dressForms({ full: [{ text: id, tone: "muted", role: id }] }, "bracket", "nerd", "left", 1, false, "soft", "touch", ends) });
  assert.equal(layoutRow({ left: [bracket("a", "fade"), bracket("b", "fade")], right: [], link: linkOf("nerd", "touch") }, 40, tools).trim(), "░▒▓ [a]  [b] ▓▒░");
  assert.equal(layoutRow({ left: [{ id: "a", priority: 50, forms: dressForms({ full: [{ text: "a", tone: "muted" }] }, "bracket", "nerd") }, { id: "b", priority: 50, forms: dressForms({ full: [{ text: "b", tone: "muted" }] }, "bracket", "nerd") }], right: [], link: linkOf("nerd", "touch") }, 40, tools).trim(), "[a][b]", "no block: brackets touch");
  // No Nerd Font: a shaped end is flat (a background at the screen's edge keeps its column), fade still fades.
  for (const ends of ENDS.filter((one) => one !== "fade")) assert.deepEqual(sides(layoutRow(row("merged", ends, "unicode"), 40, marked)), ["a  b", "x  y"], ends);
});

test("ends in the settings: one choice for every look, the default not kept, a wrong one told; the page sets it", () => {
  assert.equal(DEFAULTS.ends, undefined);
  assert.equal(parseSettings(settingsText({ ends: "wave" }), words).settings.ends, "wave");
  assert.equal(parseSettings(settingsText({ ends: DEFAULT_ENDS }), words).settings.ends, undefined, "the default is as not set, as the page writes it");
  for (const wrong of ["pill", "Round", 1, null]) assert.deepEqual(parseSettings(settingsText({ ends: wrong }), words), { ok: false, why: inBalanced(words.settings.choice("ends", ENDS)) }, JSON.stringify(wrong));
  // The joins that were ends too are not read.
  for (const gone of ["pill", "fade"]) assert.equal(parseSettings(settingsText({ join: { plain: gone } }), words).ok, false, gone);
  const apply = (action, settings = DEFAULTS) => {
    const document = { presets: { balanced: settings.ends ? { ends: settings.ends } : {} } };
    changeFor(readAction(action), settings).change(document);
    return document.presets?.balanced;
  };
  assert.deepEqual(apply({ type: "ends", ends: "flame" }), { ends: "flame" });
  assert.equal(apply({ type: "ends", ends: DEFAULT_ENDS }, { ...DEFAULTS, ends: "flame" }), undefined, "the default is not written");
  for (const wrong of [{ type: "ends", ends: "pill" }, { type: "ends" }]) assert.equal(readAction(wrong), undefined, JSON.stringify(wrong));
});

test("join in the settings: each look its own choice, kept while another look is in use; a wrong look or choice is told", () => {
  const read = parseSettings(settingsText({ skin: "plain", join: { bracket: "dot", plain: "round" } }), words);
  assert.ok(read.ok);
  assert.deepEqual(read.settings.join, { bracket: "dot", plain: "round" });
  assert.equal(parseSettings(settingsText({ join: {} }), words).settings.join, undefined, "an empty one is as none");
  assert.deepEqual(parseSettings(settingsText({ join: { plain: "space-2", bracket: "slash" } }), words).settings.join, { bracket: "slash" }, "a look's default is as not set, as the page writes it");
  assert.equal(parseSettings(settingsText({ join: { bracket: "space" } }), words).settings.join, undefined);
  const why = inBalanced(words.settings.join(JOINS));
  for (const wrong of [{ bracket: "round" }, { capsule: "round" }, { plain: "Round" }, "dot", ["dot"], null]) {
    assert.deepEqual(parseSettings(settingsText({ join: wrong }), words), { ok: false, why }, JSON.stringify(wrong));
  }
});

test("the page sets a look's join, writes nothing for the look's default, and leaves no empty join", () => {
  const apply = (action, settings = DEFAULTS) => {
    const read = readAction(action);
    assert.ok(read, JSON.stringify(action));
    const document = { presets: { balanced: settings.join ? { join: settings.join } : {} } };
    changeFor(read, settings).change(document);
    return document.presets?.balanced;
  };
  assert.deepEqual(apply({ type: "join", skin: "plain", join: "wave" }).join, { plain: "wave" });
  assert.deepEqual(apply({ type: "join", skin: "bracket", join: "dot" }, { ...DEFAULTS, join: { plain: "wave" } }).join, { plain: "wave", bracket: "dot" }, "another look's join stays");
  assert.deepEqual(apply({ type: "join", skin: "plain", join: "space-2" }, { ...DEFAULTS, join: { plain: "wave", bracket: "dot" } }).join, { bracket: "dot" });
  assert.equal(apply({ type: "join", skin: "plain", join: "space-2" }, { ...DEFAULTS, join: { plain: "wave" } }), undefined, "the join taken out, and the entry left empty with it");
  for (const wrong of [{ type: "join", skin: "capsule", join: "pill" }, { type: "join", skin: "bracket", join: "round" }, { type: "join", skin: "plain" }]) assert.equal(readAction(wrong), undefined, JSON.stringify(wrong));
});

test("a background at the screen's edge keeps one column clear there, on either side; text and a pill's round end do not", () => {
  const theme = themeOf("dark");
  const line = (over) => previewLines(theme, { ...DEFAULTS, glyphs: "nerd", rows: [{ left: ["context.bar", "cwd"], right: ["model"] }], ...over }, words, 120, { statuses: [], segments: [] }).find((one) => one.includes("%"));
  const plain = visibleWidth(line({}));
  const edges = (text) => { const bare = text.replace(/\x1b\[[0-9;]*m/g, ""); return [bare[0], bare.at(-1)]; };
  // The bar's gray track stands at the left edge; the model is bare text at the right one.
  assert.equal(edges(line({}))[0], " ", "the bar's track");
  assert.notEqual(edges(line({}))[1], " ", "bare text");
  assert.deepEqual(edges(line({ fill: "soft", ends: "flat" })), [" ", " "], "blocks at both edges");
  assert.deepEqual(edges(line({ join: { plain: "apart" } })), ["", ""], "round ends stand on the background");
  assert.deepEqual(edges(line({ join: { plain: "merged" }, ends: "fade" })), ["░", "░"], "a fade stands on the background");
  assert.deepEqual(edges(line({ join: { plain: "merged" }, ends: "flat" })), [" ", " "], "flat ends: a background at the edge");
  assert.equal(plain, 120, "the row still fills its width");
});
