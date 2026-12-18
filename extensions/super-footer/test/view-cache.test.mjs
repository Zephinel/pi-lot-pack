// The footer's drawing is kept until what it is drawn from changes (view.ts). Whatever a setting changes, a view drawn
// before the change draws what a new view draws after it: nothing the drawing reads may be left out of what is compared
// (the count of hidden items kept its old fill, as its look was a function the key never saw).
import assert from "node:assert/strict";
import test from "node:test";

import { loadThemeFromPath } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";

import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import { DEFAULTS } from "../settings.ts";
import { createFooterView } from "../view.ts";
import { effectsOf } from "./settings-text.mjs";
import { LOOKS } from "./looks.mjs";

const THEME = loadThemeFromPath(new URL("../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/dark.json", import.meta.url).pathname, "truecolor");
// Items of another extension that do not fit are counted (`+n`); each keeps its own block, so that a change of the
// footer's look changes the count only.
const SEGMENTS = [
  { id: "ext.one", text: "a long segment", tone: "muted", priority: 1 },
  { id: "ext.two", text: "another long one", tone: "muted", priority: 1 },
];
const SNAPSHOT = {
  cwd: "/w/app", home: "/w", branch: "main", sessionName: undefined, model: { id: "m1", provider: "p", reasoning: true }, thinking: "xhigh",
  context: undefined, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }, cacheHit: undefined, subscription: false, git: undefined,
  activity: { tools: [] }, busy: false, statuses: [], now: 0, counts: { messages: 0, turns: 0, compactions: 0 }, startedAt: undefined,
  turn: { startedAt: undefined, lastMs: undefined }, speed: undefined, compactAt: undefined, sessionId: "x", version: "1", host: { name: "m", remote: false },
  container: undefined, runtime: undefined, pr: undefined, repo: undefined, custom: new Map(),
};
// Every item of the one row owns its block, so that a change of the footer's look reaches the count `+n` alone: the
// case the key missed. A second footer adds a row, so that the gap between rows shows, and the
// thinking level, which a rainbow shows at xhigh while effects are on, so that effects show.
const COUNTED = {
  ...DEFAULTS, glyphs: "nerd", padding: 1, rowGap: true, effects: effectsOf("full"), rows: [{ left: ["*"], right: [] }],
  styles: { "ext.one": { block: "text" }, "ext.two": { block: "text" } },
};
const TWO_ROWS = { ...COUNTED, rows: [{ left: ["*"], right: [] }, { left: ["thinking", "cwd"], right: [] }] };
// One change of each setting the drawing reads, on the footer that shows it.
const LOOK = [
  ...["text", "soft", "solid"].map((fill) => ({ fill })),
  { join: "line" }, LOOKS.pill, LOOKS.arrow, { ...LOOKS.plain, join: "flat" },
  ...["flat", "arrow", "fade"].map((end) => ({ fill: "soft", ends: { outer: end, inner: end } })),
  { padding: 0 }, { padding: 2 }, { glyphs: "unicode" },
  ...["nord", "gruvbox", "graphite"].map((palette) => ({ palette })),
  { styles: { ...COUNTED.styles, "ext.one": { block: "soft" } } },
  { styles: { ...COUNTED.styles, "ext.one": { block: "text", text: "red" } } },
  { styles: { ...COUNTED.styles, "ext.one": { block: "text", bold: true } } },
];
// The color of the fill shows only where there are blocks.
const ONE = [{ color: "blue" }, { color: "gray", lightness: 60 }, { color: "red", saturation: 100 }].map((fillColor) => ({ fillColor }));
const CASES = [
  ...ONE.map((change) => [{ ...COUNTED, styles: {} }, { join: "flat", ...change }]),
  ...ONE.map((change) => [{ ...TWO_ROWS, fill: "soft", join: "flat" }, change]),
  ...LOOK.map((change) => [COUNTED, change]),
  ...[{ rowGap: false }, { effects: effectsOf("off") }, { rows: [{ left: ["*"], right: [] }] }, ...LOOK].map((change) => [TWO_ROWS, change]),
];

const viewOf = (current) => createFooterView(THEME, {
  rows: () => compose(SNAPSHOT, current(), words, SEGMENTS),
  look: () => ({ palette: current().palette, fillColor: current().fillColor, effects: current().effects, busy: false, plain: false, rowGap: current().rowGap }),
  fallback: () => "ERROR",
});
const FROM = [{}, { fill: "soft" }, LOOKS.pill];
const WIDTHS = [8, 20, 60];

test("a view drawn before any one setting changes draws what a new view draws after it", () => {
  // Each change changes the drawing somewhere: a change no drawing shows tests nothing.
  const drawn = (settings, width) => {
    const lines = viewOf(() => settings).render(width);
    assert.ok(!lines.join("").includes("ERROR"), `${JSON.stringify(settings.rows)} at ${width}: not drawn`);
    return JSON.stringify(lines);
  };
  for (const [base, change] of CASES) {
    assert.ok(FROM.some((from) => WIDTHS.some((width) => drawn({ ...base, ...from }, width) !== drawn({ ...base, ...from, ...change }, width))),
      `change ${JSON.stringify(change)}: the drawing is the same`);
  }
  for (const width of WIDTHS) for (const [base, change] of CASES) for (const from of FROM) {
    let settings = { ...base, ...from };
    const reused = viewOf(() => settings);
    const before = reused.render(width);
    // At the narrow widths the count is drawn before the change, so that it is what the change has to reach.
    if (width < 60) assert.match(before.join(""), /\+\d/, `${width} columns, from ${JSON.stringify(from)}: no +n drawn`);
    settings = { ...settings, ...change };
    const fresh = viewOf(() => settings);
    assert.deepEqual(reused.render(width), fresh.render(width), `${width} columns, ${base === COUNTED ? "one row" : "two rows"}, from ${JSON.stringify(from)}, change ${JSON.stringify(change)}`);
  }
});
