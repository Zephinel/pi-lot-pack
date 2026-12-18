import assert from "node:assert/strict";
import test from "node:test";

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { GAP, KEEP, layoutRow } from "../layout.ts";

const tools = { width: visibleWidth, cut: (text, columns) => truncateToWidth(text, columns, "…"), paint: (piece) => piece.text };
/** Color codes, as a real theme adds them: the widths must not count them. */
const colors = { ...tools, paint: (piece) => `\x1b[38;5;${piece.text.length % 200}m${piece.text}\x1b[39m` };

const item = (id, priority, full, short, min, keep) => ({
  id, priority, keep,
  forms: { full: [{ text: full, tone: "text" }], ...(short ? { short: [{ text: short, tone: "text" }] } : {}), ...(min ? { min: [{ text: min, tone: "text" }] } : {}) },
});

/** `+1` to `+n` on either side, as compose gives them. */
const moreUpTo = (n) => { const counts = Array.from({ length: n }, (_, at) => [{ text: `+${at + 1}`, tone: "dim" }]); return { left: counts, right: counts }; };

test("with room, every module shows its full form, the right side flush right", () => {
  const line = layoutRow({ left: [item("a", 50, "~/Development/pi-lot-pack"), item("b", 80, "main")], right: [item("c", 90, "claude-opus-5-5")] }, 80, tools);
  assert.equal(visibleWidth(line), 80);
  assert.match(line, /^~\/Development\/pi-lot-pack {2}main +claude-opus-5-5$/);
});

test("the lowest priority gives way first: short forms, then the shortest, then hidden", () => {
  const row = { left: [item("cwd", 60, "~/Development/pi-lot-pack", "~/D/pi-lot-pack", "pi-lot-pack"), item("session", 10, "footer design")], right: [item("model", 90, "claude-opus-5-5")] };
  assert.equal(layoutRow(row, 40, tools).includes("footer design"), false, "the session, priority 10, goes before the directory is shortened further");
  assert.match(layoutRow(row, 40, tools), /^~\/D\/pi-lot-pack +claude-opus-5-5$/);
  assert.match(layoutRow(row, 30, tools), /^pi-lot-pack +claude-opus-5-5$/);
});

test("the texts of other extensions are cut, never hidden, and keep their room before others shrink", () => {
  const notice = item("*", 0, "permissions: sandbox paused until your next message", undefined, undefined, true);
  const row = { left: [item("context", 100, "context 38% 76k/200k", "context 38%", "38%"), item("cost", 40, "$1.84")], right: [notice] };
  for (const width of [30, 40, 50, 60]) {
    const line = layoutRow(row, width, tools);
    assert.match(line, /permissions/, `width ${width}: ${line}`);
  }
  const narrow = layoutRow(row, 30, tools);
  assert.ok(visibleWidth(narrow.slice(narrow.indexOf("permissions"))) >= Math.min(KEEP, 30 - GAP - 3), narrow);
});

test("texts that are never hidden fill the room one after another: the higher priority first, then in row order; together they keep 24 columns", () => {
  const permissions = { ...item("status.permissions", 1, "permissions: ask before edits", undefined, undefined, true) };
  const toolset = item("status.toolsets", 0, "tool set: read-only", undefined, undefined, true);
  const context = item("context", 90, "context 38% 76k/200k", "context 38%", "38%");
  // The permission text second in the row, still read first and whole.
  const line = layoutRow({ left: [context], right: [toolset, permissions] }, 54, tools);
  assert.match(line, /permissions: ask before edits/, line);
  assert.ok(visibleWidth(line) <= 54, line);
  // Equal priorities: row order.
  const plain = layoutRow({ left: [], right: [item("a", 0, "a".repeat(30), undefined, undefined, true), item("b", 0, "b".repeat(30), undefined, undefined, true)] }, 40, tools);
  assert.match(plain, /a{30}/, plain);
  // Together they keep 24 columns, not 24 each: the footer's own modules stay.
  const crowded = layoutRow({ left: [item("cost", 40, "$1.84"), context], right: [toolset, permissions] }, 60, tools);
  assert.match(crowded, /\$1\.84/, crowded);
  assert.match(crowded, /context 38%/, crowded);
});

/** A small deterministic random source, so a failure can be run again. */
function random(seed) {
  let value = seed;
  return () => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return value / 2_147_483_648;
  };
}

const TEXTS = ["~/Development/pi-lot-pack", "main", "设计 footer", "claude-opus-5-5", "thinking high", "context 38% 76k/200k", "$1.84", "permissions: sandbox on", "工具集 只读", "🌿 feature/very-long-branch-name", ""];

test("whatever the modules and the width, no line is wider than the width and the result is stable", () => {
  const next = random(7);
  const pick = () => TEXTS[Math.floor(next() * TEXTS.length)];
  for (let round = 0; round < 2000; round += 1) {
    const side = () => Array.from({ length: Math.floor(next() * 5) }, (_, index) => {
      const one = item(`m${index}`, Math.floor(next() * 101), pick(), next() < 0.5 ? pick() : undefined, next() < 0.5 ? pick() : undefined, next() < 0.1);
      return !one.keep && next() < 0.3 ? { ...one, maxColumns: 32, counted: true } : one;
    });
    // Several items may be never hidden: `*` and status texts placed by themselves.
    const row = { left: side(), right: side(), more: moreUpTo(9) };
    const width = 1 + Math.floor(next() * 140);
    for (const style of [tools, colors]) {
      const line = layoutRow(row, width, style);
      // The view cuts every line to the width last; here the content itself must not be what overflows when it can fit.
      // From 8 columns on, the row itself fits: the view's last cut is only a guard, never what makes it fit.
      if (width >= 8) assert.ok(visibleWidth(line) <= width, `round ${round}, width ${width}: ${JSON.stringify(line)}`);
      assert.ok(visibleWidth(truncateToWidth(line, width, "")) <= width);
      assert.equal(layoutRow(row, width, style), line, "the same input draws the same line");
    }
  }
});

test("a module with a higher priority is never hidden while a lower one shows", () => {
  const next = random(11);
  for (let round = 0; round < 500; round += 1) {
    const left = Array.from({ length: 4 }, (_, index) => item(`m${index}`, index * 20 + 5, `module-${index}-${"x".repeat(Math.floor(next() * 12))}`));
    const width = 10 + Math.floor(next() * 60);
    const line = layoutRow({ left, right: [] }, width, tools);
    const shown = left.map((module) => line.includes(module.forms.full[0].text));
    for (let low = 0; low < shown.length; low += 1) {
      for (let high = low + 1; high < shown.length; high += 1) assert.ok(!(shown[low] && !shown[high]), `round ${round}: ${line}`);
    }
  }
});

test("once the texts of other extensions have their room, nothing else gives way for the rest of them", () => {
  const notice = item("*", 0, "permissions: sandbox paused until your next message, and more words", undefined, undefined, true);
  const line = layoutRow({ left: [notice], right: [item("model", 90, "claude-opus-5-5")] }, 50, tools);
  assert.match(line, /claude-opus-5-5$/, line);
  assert.equal(visibleWidth(line), 50);
});

test("items of other extensions are drawn at most 32 columns wide, and the hidden ones are counted as +n", () => {
  const more = moreUpTo(9);
  const segment = (id, text, priority = 30) => ({ ...item(id, priority, text), maxColumns: 32, counted: true });
  const long = layoutRow({ left: [], right: [segment("a.b", "x".repeat(60))], more }, 80, tools);
  assert.equal(visibleWidth(long.trimStart()), 32);
  const row = { left: [item("model", 90, "claude-opus-5-5")], right: [segment("a.one", "first item", 30), segment("a.two", "second item", 20), segment("a.three", "third item", 10)], more };
  const hidden = new Set();
  const line = layoutRow(row, 40, tools, hidden);
  assert.match(line, /claude-opus-5-5 +first item {2}\+2$/, line);
  assert.deepEqual([...hidden].sort(), ["a.three", "a.two"]);
  assert.doesNotMatch(layoutRow(row, 120, tools), /\+\d/, "nothing hidden, no count");
});

test("a long item of another extension takes only its 32 columns of room, so others are not hidden for it", () => {
  const segment = { ...item("a.long", 30, "y".repeat(60)), maxColumns: 32, counted: true };
  const line = layoutRow({ left: [item("model", 90, "claude-opus-5-5")], right: [segment] }, 52, tools);
  assert.match(line.replace(/\x1b\[[0-9;]*m/g, ""), /^claude-opus-5-5 +y{31}…$/, line);
});

test("the 24 columns kept are of text: a pill's ends and padding come on top", () => {
  const ends = (text) => [{ text: "(", tone: "text", edge: true }, { text: " ", tone: "text", frame: true }, { text, tone: "text" }, { text: " ", tone: "text", frame: true }, { text: ")", tone: "text", edge: true }];
  const status = { id: "status.permissions", priority: 1, keep: true, forms: { full: ends("permissions: sandbox not running") } };
  const others = Array.from({ length: 8 }, (_, at) => ({ id: `m${at}`, priority: 50, forms: { full: ends("x".repeat(8)) } }));
  for (const width of [80, 100, 120]) {
    const line = layoutRow({ left: others, right: [status] }, width, tools);
    const text = /\( (permissions[^)]*?) \)/.exec(line)?.[1] ?? "";
    assert.ok(visibleWidth(text) >= Math.min(KEEP, "permissions: sandbox not running".length), `${width}: ${line}`);
  }
});

// In real Pi the arrow of `permissions` stood on the terminal's background after `$0.043/h`, whose end
// was square: the caveman text between them had no room and was not drawn, and the arrow still joined it.
test("an arrow joins the block drawn beside it, never one that had no room", async () => {
  const { dressForms, linkOf } = await import("../skins.ts");
  const pill = (id, priority, text, keep) => ({ id, priority, keep, forms: dressForms({ full: [{ text, tone: "muted", role: id }] }, { glyphs: "nerd", side: "right", join: "arrow", ends: { outer: "flat", inner: "arrow" } }, false, "powerline") });
  const row = {
    left: [],
    right: [pill("cost", 40, "$0.043/h"), pill("caveman", 0, "caveman level: FULL", true), pill("permissions", 1, "permissions: approve for me on · 1 answered · sandbox on", true)],
    link: linkOf("nerd", "arrow"),
  };
  // Each arrow says whose it is and which pill it stands on.
  const marked = { ...tools, paint: (piece) => (piece.edge ? `{${piece.role}<${piece.under?.role ?? ""}}` : piece.text) };
  let dropped = 0;
  for (let width = 12; width <= 120; width += 1) {
    const arrows = [...layoutRow(row, width, marked).matchAll(/\{(\w+)<(\w*)\}/g)].map(([, own, under]) => ({ own, under }));
    if (arrows.length && !arrows.some((arrow) => arrow.own === "caveman")) dropped += 1;
    arrows.forEach((arrow, at) => assert.equal(arrow.under, arrows[at - 1]?.own ?? "", `width ${width}: the arrow of ${arrow.own}`));
  }
  assert.ok(dropped > 0, "some width leaves the caveman text no room");
});

test("a pill that touches one like it takes, of the shades far enough, those leaving the most letters a color; of them the first that keeps them; else the first; failing all, the farthest", () => {
  const pill = (id) => ({ id, priority: 50, forms: { full: [{ text: id, tone: "text", fill: "text" }] } });
  const pick = (far, kept, colored = [360, 360, 360, 360]) => {
    let shade = 0;
    const paint = (piece) => { if (piece.text === "b") shade = piece.shade ?? 0; return piece.text; };
    const apart = (a, aShade, b, bShade) => (bShade === 0 ? 0 : far[bShade - 1]);
    layoutRow({ left: [pill("a"), pill("b")], right: [] }, 20, { ...tools, paint, apart, letters: (part, choice) => ({ colored: colored[choice - 1], kept: kept[choice - 1] }) });
    return shade;
  };
  assert.equal(pick([0.1, 0.1, 0.1, 0.1], [true, true, true, true]), 1, "the first, when all keep");
  assert.equal(pick([0.1, 0.1, 0.1, 0.1], [false, true, true, false]), 2, "the first that keeps, before an opposite hue");
  assert.equal(pick([0.05, 0.1, 0.1, 0.1], [true, false, true, true]), 3, "a shade too close is not taken for its letters");
  assert.equal(pick([0.05, 0.1, 0.1, 0.05], [true, false, false, true]), 2, "none far enough keeps: the first far enough");
  assert.equal(pick([0.05, 0.08, 0.07, 0.06], [false, false, true, true]), 2, "none far enough: the farthest");
  assert.equal(pick([0.1, 0.1, 0.1, 0.1], [false, false, false, true], [350, 340, 359, 340]), 3, "a shade that keeps half of what the tint had, but leaves more letters gray, is not taken");
  assert.equal(pick([0.1, 0.1, 0.1, 0.1], [false, true, false, true], [350, 350, 359, 359]), 4, "of those leaving the most a color, the first that keeps them");
  assert.equal(pick([0.05, 0.1, 0.1, 0.1], [true, true, true, true], [360, 340, 350, 350]), 3, "a shade too close is not taken for its colored letters");
  let plain = 0;
  layoutRow({ left: [pill("a"), pill("b")], right: [] }, 20, { ...tools, paint: (piece) => { if (piece.text === "b") plain = piece.shade ?? 0; return piece.text; }, apart: (a, aShade, b, bShade) => (bShade === 0 || bShade === 1 ? 0.05 : 0.1) });
  assert.equal(plain, 2, "without a word on the letters, every shade alike: the first far enough");
});
