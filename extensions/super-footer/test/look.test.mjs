import assert from "node:assert/strict";
import test from "node:test";

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import { effectNow, inks, oneMoving, still } from "../effects.ts";
import { layoutRow } from "../layout.ts";
import { readMessage } from "../protocol.ts";
import { DEFAULTS, parseSettings } from "../settings.ts";
import { dressForms, linkOf } from "../skins.ts";
import { effectsOf, inBalanced, settingsText } from "./settings-text.mjs";

const moment = (level, motion, frame = 0) => ({ on: effectsOf(level), motion, frame });

test("what an effect becomes: each switch on its own; flow needs the rainbow and stands still as it; a still moment keeps only the rainbow", () => {
  for (const effect of ["rainbow", "flow", "shimmer"]) assert.equal(effectNow(effect, moment("off", true)), undefined);
  assert.deepEqual(["rainbow", "flow", "shimmer"].map((effect) => effectNow(effect, moment("calm", true))), ["rainbow", "rainbow", undefined]);
  assert.deepEqual(["rainbow", "flow", "shimmer"].map((effect) => effectNow(effect, moment("full", false))), ["rainbow", "rainbow", undefined]);
  assert.deepEqual(["rainbow", "flow", "shimmer", "breath"].map((effect) => effectNow(effect, moment("full", true))), ["rainbow", "flow", "shimmer", "breath"]);
  const only = (on) => ({ on: { ...effectsOf("off"), ...on }, motion: true, frame: 0 });
  assert.equal(effectNow("flow", only({ flow: true })), undefined, "no rainbow, nothing to flow");
  assert.equal(effectNow("flow", only({ rainbow: true })), "rainbow", "the rainbow stands still");
  assert.deepEqual(["shimmer", "breath"].map((effect) => effectNow(effect, only({ breath: true }))), [undefined, "breath"]);
});

test("a rainbow spreads its hues over the text; flow and shimmer change from frame to frame, within bounds", () => {
  const rainbow = inks({ text: "thinking", tone: "muted", effect: "rainbow" }, moment("calm", false));
  assert.equal(rainbow.length, 8);
  assert.deepEqual([rainbow[0].hue, rainbow.at(-1).hue], [0, 300]);
  const flowAt = (frame) => inks({ text: "abc", tone: "muted", effect: "flow" }, moment("full", true, frame)).map((ink) => ink.hue);
  assert.notDeepEqual(flowAt(0), flowAt(1));
  const lifts = (frame) => inks({ text: "running bash", tone: "accent", effect: "shimmer" }, moment("full", true, frame)).map((ink) => ink.lift);
  assert.notDeepEqual(lifts(0), lifts(4));
  assert.ok(lifts(3).every((lift) => lift >= 0 && lift <= 0.7));
});

// The rainbow flows all the while Pi works; a light or a breath beside it does not still it.
test("one light or breath at a time: a light before a breath; the rainbow flows beside either", () => {
  assert.equal(oneMoving(["flow", "shimmer", "breath"]), "shimmer");
  assert.equal(oneMoving(["flow", "breath"]), "breath");
  assert.equal(oneMoving(["flow", "rainbow"]), undefined);
  assert.deepEqual(["flow", "shimmer", "breath", "rainbow"].map((effect) => still(effect, "shimmer")), ["flow", "shimmer", undefined, "rainbow"]);
  assert.deepEqual(["flow", "shimmer", "breath", "rainbow"].map((effect) => still(effect, undefined)), ["flow", undefined, undefined, "rainbow"]);
  const snapshot = {
    cwd: "/x", home: "/x", branch: null, sessionName: undefined, model: { id: "m", provider: "p", reasoning: true }, thinking: "high",
    context: undefined, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }, cacheHit: undefined, subscription: false, git: undefined,
    activity: { tools: [["bash", 1]] }, busy: true, statuses: [],
  };
  const rows = compose(snapshot, DEFAULTS, words);
  const effects = rows.flatMap((row) => [...row.left, ...row.right]).flatMap((item) => item.forms.full.map((piece) => piece.effect)).filter(Boolean);
  assert.deepEqual(effects.sort(), ["flow", "shimmer"], "the running tool has its light, and the rainbow flows beside it");
});

// The deeper the thinking, the faster the rainbow flows.
test("the rainbow of a thinking level flows faster the deeper the level: high, xhigh, max; lower levels have none", () => {
  const base = {
    cwd: "/x", home: "/x", branch: null, sessionName: undefined, model: { id: "m", provider: "p", reasoning: true },
    context: undefined, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }, cacheHit: undefined, subscription: false, git: undefined,
    activity: { tools: [] }, busy: true, statuses: [],
  };
  const pieceOf = (thinking) => compose({ ...base, thinking }, { ...DEFAULTS, rows: [{ left: ["thinking"], right: [] }] }, words)[0].left[0].forms.full.find((piece) => piece.text.includes(thinking));
  // How far the colors move in one frame.
  const step = (thinking) => {
    const piece = pieceOf(thinking);
    const hue = (frame) => inks(piece, moment("full", true, frame))[0].hue;
    return hue(1) - hue(0);
  };
  for (const level of ["minimal", "low", "medium"]) assert.equal(pieceOf(level).effect, undefined, level);
  assert.ok(step("high") > 0 && step("high") < step("xhigh") && step("xhigh") < step("max"), `${step("high")} ${step("xhigh")} ${step("max")}`);
  // At rest it is the same still rainbow at every level.
  const rest = (thinking) => inks(pieceOf(thinking), moment("full", false, 7)).map((ink) => ink.hue);
  assert.deepEqual(rest("high").slice(0, 3), inks({ text: "thinking high", tone: "muted", effect: "rainbow" }, moment("full", false)).map((ink) => ink.hue).slice(0, 3));
});

test("the looks wrap each item; pills and arrows use Nerd Font ends only when asked", () => {
  const forms = { full: [{ text: "main", tone: "accent" }] };
  const text = (parts) => parts.map((piece) => piece.text).join("");
  assert.equal(text(dressForms(forms, "plain", "unicode").full), "main");
  assert.equal(text(dressForms(forms, "bracket", "unicode").full), "[main]");
  const flat = dressForms(forms, "plain", "unicode", "left", 1, false, "capsule", "apart").full;
  assert.equal(text(flat), " main ");
  assert.ok(flat.every((piece) => piece.fill === "accent" && !piece.edge));
  const round = dressForms(forms, "plain", "nerd", "left", 1, false, "capsule", "apart").full;
  assert.deepEqual([round[0].edge, round.at(-1).edge, text(round)], [true, true, " main "]);
  // Arrow: the text, then its arrow, the end of the block toward the middle; the right side mirrors.
  const left = dressForms(forms, "plain", "nerd", "left", 1, false, "powerline", "arrow", "arrow").full;
  assert.deepEqual([left.at(-1).edge, left.at(-1).cap, text(left)], [true, "end", " main \ue0b0"]);
  const right = dressForms(forms, "plain", "nerd", "right", 1, false, "powerline", "arrow", "arrow").full;
  assert.deepEqual([right[0].edge, right[0].cap, text(right)], [true, "start", "\ue0b2 main "]);
  // One column between blocks and brackets, two between bare texts (fill.test.mjs); two arrows join at one.
  assert.deepEqual([undefined, "space", "apart", "arrow"].map((join) => linkOf("unicode", join).sign.left), [" ", " ", " ", " "]);
  assert.deepEqual([undefined, "space", "apart", "arrow"].map((join) => linkOf("unicode", join).bare.left), ["  ", "  ", "  ", "  "]);
  assert.deepEqual(linkOf("nerd", "arrow").joint, { kind: "shape", left: "\ue0b0", right: "\ue0b2" });
});

test("looks, color sets, effects and glyphs are read from the settings; a wrong value says which values there are", () => {
  const parsed = parseSettings(settingsText({ skin: "bracket", palette: "nord", effects: "full", glyphs: "nerd" }), words);
  assert.deepEqual([parsed.settings.skin, parsed.settings.palette, parsed.settings.effects, parsed.settings.glyphs], ["bracket", "nord", effectsOf("full"), "nerd"]);
  assert.deepEqual([DEFAULTS.skin, DEFAULTS.palette, DEFAULTS.effects, DEFAULTS.glyphs, DEFAULTS.rowGap, DEFAULTS.padding], ["plain", "studio", { ...effectsOf("calm"), border: true }, "auto", true, 1]);
  // One effect named: the others are the preset's.
  assert.deepEqual(parseSettings(JSON.stringify({ presets: { balanced: { effects: { shimmer: true } } } }), words).settings.effects, { ...DEFAULTS.effects, shimmer: true });
  assert.deepEqual(parseSettings(JSON.stringify({ presets: { balanced: { effects: { glow: true } } } }), words), { ok: false, why: inBalanced(words.settings.effects(["rainbow", "flow", "shimmer", "breath", "border"])) });
  assert.deepEqual([parseSettings(settingsText({ rowGap: false, padding: 2 }), words).settings.rowGap, parseSettings(settingsText({ padding: 0 }), words).settings.padding], [false, 0]);
  assert.deepEqual(parseSettings(settingsText({ padding: 3 }), words), { ok: false, why: inBalanced(words.settings.padding) });
  assert.deepEqual(parseSettings(settingsText({ rowGap: "yes" }), words), { ok: false, why: inBalanced(words.settings.rowGap) });
  assert.deepEqual(parseSettings(settingsText({ skin: "neon" }), words), { ok: false, why: inBalanced(words.settings.choice("skin", ["plain", "bracket"])) });
  assert.equal(parseSettings(JSON.stringify({ presets: { balanced: { effects: true } } }), words).ok, false);
});

test("another extension's item may ask for a rainbow, and nothing that moves", () => {
  assert.equal(readMessage({ v: 1, id: "a.b", text: "x", effect: "rainbow" }).segment.effect, "rainbow");
  for (const effect of ["flow", "shimmer", "pulse", "sparkle"]) assert.equal(readMessage({ v: 1, id: "a.b", text: "x", effect }).segment.effect, undefined);
});

test("in every look, whatever the width, a row fits", () => {
  const tools = { width: visibleWidth, cut: (text, columns) => truncateToWidth(text, columns, "…"), paint: (piece) => piece.text };
  const snapshot = {
    cwd: "/Users/kim/Development/pi-lot-pack", home: "/Users/kim", branch: "feature/long-branch", sessionName: "a name", model: { id: "claude-opus-5-5", provider: "p", reasoning: true }, thinking: "xhigh",
    context: { percent: 81, tokens: 160_000, window: 200_000 }, usage: { input: 9000, output: 800, cacheRead: 5000, cacheWrite: 100, cost: 2.5 }, cacheHit: 80, subscription: false,
    git: { ahead: 1, behind: 0, staged: 1, modified: 2, untracked: 0, conflicts: 0 }, activity: { tools: [["bash", 2]] }, busy: true, statuses: [{ key: "permissions", text: "permissions: sandbox paused" }],
  };
  for (const [skin, join] of [["plain"], ["bracket"], ["plain", "apart"], ["plain", "arrow"], ["plain", "merged"]]) {
    for (const glyphs of ["unicode", "nerd"]) {
      const rows = compose(snapshot, { ...DEFAULTS, skin, glyphs, ...(join ? { join: { plain: join } } : {}), rows: [...DEFAULTS.rows, { left: ["context.bar"], right: [] }] }, words);
      for (let width = 8; width <= 160; width += 3) {
        for (const row of rows) assert.ok(visibleWidth(layoutRow(row, width, tools)) <= width, `${skin} ${join} ${glyphs} ${width}`);
      }
    }
  }
});

test("an effect colors whole characters: a flag or an emoji with a skin tone is never split", () => {
  const pieces = inks({ text: "a🇯🇵👍🏽b", tone: "text", effect: "rainbow" }, moment("calm", false)).map((ink) => ink.text);
  assert.deepEqual(pieces, ["a", "🇯🇵", "👍🏽", "b"]);
});

test("a module may be in one place only", () => {
  assert.deepEqual(parseSettings(settingsText({ rows: [{ left: ["activity"], right: [] }, { left: ["activity"], right: ["*"] }] }), words), { ok: false, why: inBalanced(words.settings.twice("activity")) });
  assert.deepEqual(parseSettings(settingsText({ rows: [{ left: ["todo.progress", "todo.progress"] }] }), words), { ok: false, why: inBalanced(words.settings.twice("todo.progress")) });
});

test("the context bar: filled cells green, then yellow, then red; empty cells dim", async () => {
  const { MODULES } = await import("../modules/index.ts");
  const forms = MODULES.get("context.bar").forms({ context: { percent: 100, tokens: 1, window: 1 }, activity: { tools: [] } }, words);
  assert.deepEqual(forms.full.slice(0, 10).map((piece) => piece.tone), [...Array(6).fill("success"), "warning", "warning", "error", "error"]);
  const low = MODULES.get("context.bar").forms({ context: { percent: 30, tokens: 1, window: 1 }, activity: { tools: [] } }, words);
  assert.deepEqual(low.full.slice(0, 10).map((piece) => piece.tone), [...Array(3).fill("success"), ...Array(7).fill("dim")]);
});

test("the context bar fills in eighths of a cell, on its track", async () => {
  const { MODULES } = await import("../modules/index.ts");
  const bar = (percent) => MODULES.get("context.bar").forms({ context: { percent, tokens: 1, window: 1 }, activity: { tools: [] } }, words).full.slice(0, 10);
  assert.equal(bar(23).map((piece) => piece.text).join(""), "██▎       ");
  assert.equal(bar(0).map((piece) => piece.text).join(""), " ".repeat(10));
  assert.equal(bar(100).map((piece) => piece.text).join(""), "█".repeat(10));
  // Every 1.25% moves it: 23.75% is one eighth more than 22.5%.
  assert.notEqual(bar(22.5).map((piece) => piece.text).join(""), bar(23.75).map((piece) => piece.text).join(""));
  assert.ok(bar(23).every((piece) => piece.track));
});

test("a cut keeps what the look adds: a bracket closes and the cut mark shows", async () => {
  const { layoutRow } = await import("../layout.ts");
  const { dressForms } = await import("../skins.ts");
  const { truncateToWidth, visibleWidth } = await import("@earendil-works/pi-tui");
  const tools = { width: visibleWidth, cut: (text, columns) => truncateToWidth(text, columns, "…"), paint: (piece) => piece.text };
  const forms = dressForms({ full: [{ text: "permissions: ask before edits", tone: "muted" }] }, "bracket", "unicode");
  const line = layoutRow({ left: [{ id: "status.permissions", priority: 1, forms, keep: true }], right: [] }, 17, tools);
  assert.match(line, /^\[.*…\]$/, line);
  assert.equal(visibleWidth(line), 17);
});

test("a pill left with no room for its text is not drawn: no empty pill", async () => {
  const { layoutRow } = await import("../layout.ts");
  const { dressForms } = await import("../skins.ts");
  const { truncateToWidth, visibleWidth } = await import("@earendil-works/pi-tui");
  const tools = { width: visibleWidth, cut: (text, columns) => truncateToWidth(text, columns, "…"), paint: (piece) => (piece.fill ? `<${piece.text}>` : piece.text) };
  const pill = (id, priority, text) => ({ id, priority, keep: true, forms: dressForms({ full: [{ text, tone: "muted" }] }, "plain", "unicode", "left", 1, false, "capsule", "apart") });
  const first = pill("status.permissions", 1, "permissions: ask");
  // 18 columns for the first pill and a separator, then the second has room for its padding, or for one more column.
  for (const width of [22, 23]) {
    const line = layoutRow({ left: [], right: [pill("status.toolsets", 0, "tool set"), first] }, width, tools);
    assert.doesNotMatch(line, /< ><(…)?>/, `${width}: ${line}`);
    assert.match(line, /permissions: ask/, line);
  }
});
