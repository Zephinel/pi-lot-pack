import assert from "node:assert/strict";
import test from "node:test";

import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import { abbreviate, homeRelative } from "../modules/cwd.ts";
import { isSegmentId, MODULES } from "../modules/index.ts";
import { DEFAULTS, parseSettings } from "../settings.ts";
import { clean } from "../text.ts";
import { statusesOf } from "../state.ts";
import { effectNow, inks } from "../effects.ts";
import { borderColors } from "../editor-line.ts";
import { colorToOklch } from "@earendil-works/pi-tui";
import { checkLines } from "../check.ts";
import { LOOKS } from "./looks.mjs";

const snapshot = (over = {}) => ({
  cwd: "/Users/kim/Development/pi-lot-pack",
  home: "/Users/kim",
  branch: "main",
  sessionName: undefined,
  model: { id: "claude-opus-5-5", provider: "anthropic", reasoning: true },
  thinking: "high",
  context: { percent: 38.2, tokens: 76_400, window: 200_000 },
  usage: { input: 1_200_000, output: 48_000, cacheRead: 890_000, cacheWrite: 12_000, cost: 1.84 },
  cacheHit: 94.2,
  subscription: false,
  git: undefined,
  activity: { tools: [] },
  statuses: [],
  now: Date.parse("2026-11-08T14:32:10"),
  counts: { messages: 0, turns: 0, compactions: 0 },
  startedAt: undefined,
  turn: { startedAt: undefined, lastMs: undefined },
  speed: undefined,
  compactAt: undefined,
  sessionId: "6f391d3f-a03b-435a-a230-fd0716e8b208",
  version: "1.5.0",
  host: { name: "mac-mini", remote: false },
  container: undefined,
  runtime: undefined,
  pr: undefined,
  repo: undefined,
  custom: new Map(),
  ...over,
});
const text = (forms, form = "full") => (forms[form] ?? forms.full).map((piece) => piece.text).join("");
const forms = (id, over) => MODULES.get(id).forms(snapshot(over), words);

test("the directory: home as ~, the middle cut to first letters, the last name alone", () => {
  assert.equal(homeRelative("/Users/kim", "/Users/kim"), "~");
  assert.equal(homeRelative("/Users/kimberly/x", "/Users/kim"), "/Users/kimberly/x", "a longer name is not inside home");
  assert.equal(abbreviate("~/Development/pi-lot-pack"), "~/D/pi-lot-pack");
  assert.equal(abbreviate("/usr/local/lib"), "/u/l/lib");
  const cwd = forms("cwd");
  assert.deepEqual([text(cwd), text(cwd, "short"), text(cwd, "min")], ["~/Development/pi-lot-pack", "~/D/pi-lot-pack", "pi-lot-pack"]);
});

test("the branch: none outside a repository, a warning for a detached HEAD", () => {
  assert.equal(forms("git.branch", { branch: null }), undefined);
  assert.equal(text(forms("git.branch")), "main");
  const detached = forms("git.branch", { branch: "detached" });
  assert.deepEqual([text(detached), detached.full[0].tone], ["detached", "warning"]);
});

test("the model and its thinking level, only for a model that can think", () => {
  assert.equal(text(forms("model")), "claude-opus-5-5");
  assert.deepEqual([text(forms("model", { model: undefined })), forms("model", { model: undefined }).full[0].tone], ["no model", "warning"]);
  assert.deepEqual([text(forms("thinking")), text(forms("thinking"), "short")], ["thinking high", "high"]);
  assert.equal(forms("thinking", { model: { id: "x", provider: "y", reasoning: false } }), undefined);
});

test("the context turns to warning above 70% and error above 90%, and shows ? when unknown", () => {
  const context = forms("context");
  assert.deepEqual([text(context), text(context, "short"), text(context, "min")], ["context 38% 76k/200k", "context 38%", "38%"]);
  assert.equal(forms("context", { context: { percent: 71, tokens: 1, window: 2 } }).full[0].tone, "warning");
  assert.equal(forms("context", { context: { percent: 90.6, tokens: 1, window: 2 } }).full[0].tone, "error");
  for (const percent of [89.6, 90.4]) assert.equal(forms("context", { context: { percent, tokens: 1, window: 2 } }).full[0].tone, "warning", "90% reads the same and looks the same");
  assert.equal(text(forms("context", { context: { percent: null, tokens: null, window: 200_000 } })), "context ? ?/200k");
  assert.equal(forms("context", { context: undefined }), undefined);
});

test("the cost: hidden at zero, marked for a subscription", () => {
  assert.equal(text(forms("cost")), "$1.84");
  assert.equal(text(forms("cost", { usage: { ...snapshot().usage, cost: 0.004 } })), "$0.004");
  assert.equal(forms("cost", { usage: { ...snapshot().usage, cost: 0 } }), undefined);
  assert.equal(text(forms("cost", { subscription: true })), "$1.84 sub");
});

test("the texts of other extensions become one plain line", () => {
  assert.equal(clean("\x1b[31mpermissions:\x1b[39m  sandbox\ton\n"), "permissions: sandbox on");
  assert.equal(clean("a‮b​c\x1b]8;;https://x\x07link\x1b]8;;\x07"), "abclink");
});

test("they go where * is, and to the last row when the settings leave * out", () => {
  const withStatus = snapshot({ statuses: [{ key: "permissions", text: "permissions: sandbox on" }, { key: "toolsets", text: "tool set: read-only" }] });
  const rows = compose(withStatus, DEFAULTS, words);
  assert.equal(rows.length, 2);
  // Each text is an item of its own, at `*` in the order of their keys.
  assert.deepEqual(rows[1].right.map((item) => item.id), ["status.permissions", "status.toolsets"]);
  assert.deepEqual(rows[1].right.map((item) => text(item.forms)), ["permissions: sandbox on", "tool set: read-only"]);
  const without = compose(withStatus, { ...DEFAULTS, rows: [{ left: ["cwd"], right: ["model"] }] }, words);
  assert.deepEqual(without[0].right.map((item) => item.id), ["status.permissions", "status.toolsets", "model"]);
});

test("a status text is a module of its own: placed, hidden, or at * with the others", () => {
  const withStatus = snapshot({ statuses: [{ key: "caveman", text: "caveman level: FULL" }, { key: "permissions", text: "permissions: sandbox on" }, { key: "thinking-steps", text: "thinking: summary" }] });
  const rows = compose(withStatus, { ...DEFAULTS, rows: [{ left: ["cwd", "status.caveman"], right: ["*"] }] }, words);
  assert.deepEqual(rows[0].left.map((item) => item.id), ["cwd", "status.caveman"]);
  assert.equal(text(rows[0].left[1].forms), "caveman level: FULL");
  // At * as placed, a status text takes its own color and effect.
  const styled = compose(withStatus, { ...DEFAULTS, ...LOOKS.pill, rows: [{ left: [], right: ["*"] }], styles: { "status.thinking-steps": { color: "orange", effect: "shimmer" } } }, words);
  const thinking = styled[0].right.find((item) => item.id === "status.thinking-steps");
  assert.ok(thinking.forms.full.filter((piece) => piece.text.trim() && !piece.edge).every((piece) => piece.role === "orange" && piece.effect === "shimmer"), JSON.stringify(thinking.forms.full));
  assert.ok(rows[0].left[1].keep, "placed, it is still cut and never hidden");
  assert.deepEqual(rows[0].right.map((item) => item.id), ["status.permissions", "status.thinking-steps"], "not twice: only the others are at *");
  const hidden = compose(withStatus, { ...DEFAULTS, rows: [{ left: ["status.caveman"], right: ["*"] }], hide: ["status.caveman", "status.thinking-steps"] }, words);
  assert.deepEqual(hidden[0].left, []);
  assert.deepEqual(hidden[0].right.map((item) => item.id), ["status.permissions"], "hidden at * too");
  // Every status text alike, the permission extension's too: hidden when the settings hide it, and given its room by the user's priority.
  const permissions = compose(withStatus, { ...DEFAULTS, rows: [{ left: ["status.permissions"], right: [] }], hide: ["status.permissions"] }, words);
  assert.deepEqual(permissions[0].left, [], "hidden like any status text");
  const ranked = compose(withStatus, { ...DEFAULTS, rows: [{ left: [], right: ["*"] }], priority: { "status.thinking-steps": 5 } }, words);
  assert.deepEqual(ranked[0].right.map((item) => [item.id, item.priority]), [["status.caveman", 0], ["status.permissions", 0], ["status.thinking-steps", 5]]);
  const gone = compose(snapshot(), { ...DEFAULTS, rows: [{ left: ["status.caveman"], right: ["*"] }] }, words);
  assert.deepEqual([gone[0].left, gone[0].right], [[], []], "nothing while its extension says nothing");
});

test("a status text's name is read from the settings, and the protocol cannot send one", () => {
  const parsed = parseSettings(JSON.stringify({ presets: { balanced: { rows: [{ left: ["status.caveman"], right: ["*"] }], hide: ["status.x"] } } }), words);
  assert.ok(parsed.ok, parsed.why);
  assert.deepEqual(parsed.settings.rows[0].left, ["status.caveman"]);
  assert.equal(isSegmentId("status.caveman"), false);
  assert.equal(isSegmentId("todo.progress"), true);
});

test("status keys are cleaned like their texts, and one with nothing left is not there", () => {
  const data = { getExtensionStatuses: () => new Map([["", "empty key"], ["\x1b[31mred\x1b[39m", "a"], ["quiet", "\x1b[0m"], ["b", "b text"]]) };
  assert.deepEqual(statusesOf(data), [{ key: "b", text: "b text" }, { key: "red", text: "a" }]);
});

test("the check says when a status text is hidden, the permission extension's too, and when another footer took its place", () => {
  const input = { file: "f", settings: { exists: true, problem: undefined, kept: false, unknown: [] }, layout: { ...DEFAULTS, hide: ["status.caveman", "status.permissions"] }, drawn: undefined, segments: [], statuses: [{ key: "caveman", text: "c" }, { key: "permissions", text: "p" }], replaced: false, trusted: undefined, untrusted: [], commands: [] };
  const lines = checkLines(input, words);
  assert.ok(lines.includes(words.check.status("status.caveman", "c", words.check.why.hidden)), lines.join("\n"));
  assert.ok(lines.includes(words.check.status("status.permissions", "p", words.check.why.hidden)), lines.join("\n"));
  assert.ok(!lines.includes(words.check.replaced));
  assert.ok(checkLines({ ...input, replaced: true }, words).includes(words.check.replaced));
});

test("a module's own color and effect: the color is its role, an effect is on every part and chosen, none takes the footer's away", () => {
  const settings = { ...DEFAULTS, ...LOOKS.pill, styles: { cwd: { color: "red", effect: "breath" }, thinking: { effect: "none" }, cost: { color: "gray" } } };
  const rows = compose(snapshot({ thinking: "xhigh" }), settings, words);
  const all = rows.flatMap((row) => [...row.left, ...row.right]);
  const byId = (id) => all.find((item) => item.id === id);
  const text = (item) => item.forms.full.filter((piece) => !piece.edge && piece.text.trim());
  assert.ok(text(byId("cwd")).every((piece) => piece.role === "red" && piece.effect === "breath" && piece.chosen), JSON.stringify(byId("cwd").forms.full));
  assert.ok(text(byId("cost")).every((piece) => piece.role === "neutral"), "gray is the neutral pill");
  const plain = compose(snapshot({ thinking: "xhigh" }), { ...DEFAULTS, ...LOOKS.pill }, words).flatMap((row) => [...row.left, ...row.right]);
  assert.ok(plain.find((item) => item.id === "thinking").forms.full.some((piece) => piece.effect === "flow"), "the footer gives a deep thinking level a rainbow, one that flows while Pi works");
  assert.ok(byId("thinking").forms.full.every((piece) => !piece.effect), "none takes it away");
  assert.ok(text(byId("git.branch")).every((piece) => piece.role === "vcs" && !piece.chosen), "a module without a style is as it was");
  // With no `*` in any row, the status texts go to the last row, styled as well.
  const fallback = compose(snapshot({ statuses: [{ key: "caveman", text: "caveman level: FULL" }] }), { ...settings, rows: [{ left: ["cwd"], right: [] }], styles: { "status.caveman": { color: "blue", effect: "shimmer" } } }, words);
  assert.ok(text(fallback[0].right[0]).every((piece) => piece.role === "blue" && piece.effect === "shimmer" && piece.chosen), JSON.stringify(fallback[0].right[0]));
});

test("an effect chosen for a module is not stilled by another moving one, and is drawn with the footer's switches off", () => {
  const settings = { ...DEFAULTS, styles: { cwd: { effect: "breath" } } };
  const rows = compose(snapshot({ activity: { tools: [["bash", 1]] } }), settings, words);
  const cwd = rows[0].left.find((item) => item.id === "cwd");
  assert.ok(cwd.forms.full.some((piece) => piece.effect === "breath"), "a running tool's shimmer does not still it");
  const moment = { on: { rainbow: false, flow: false, shimmer: false, breath: false, border: false }, motion: true, frame: 3 };
  assert.equal(effectNow("breath", moment, true), "breath");
  assert.equal(effectNow("breath", moment), undefined);
  assert.equal(effectNow("breath", { ...moment, motion: false }, true), undefined, "it moves only while moving effects can move");
});

test("a flowing rainbow runs through blue, violet, pink and orange, not the whole hue wheel", () => {
  const part = { text: "flowing rainbow", tone: "text", effect: "flow", chosen: true };
  const hues = (frame) => inks(part, { on: { rainbow: true, flow: true, shimmer: false, breath: false, border: false }, motion: true, frame }).map((ink) => ink.hue);
  const seen = [0, 10, 20, 30, 40, 50, 60, 70].flatMap(hues);
  // Blue (229) round through violet and pink to orange (72): never green or yellow-green, between them.
  assert.ok(seen.every((hue) => hue >= 229 - 0.5 || hue <= 72 + 0.5), JSON.stringify(seen));
  assert.notDeepEqual(hues(0), hues(20), "it flows");
  const round = (list) => list.map((hue) => Math.round(hue * 1000) / 1000);
  assert.deepEqual(round(hues(0)), round(hues(75)), "once round in 75 frames, 6 seconds");
});

// The user saw no green in the moving line (it ran there and back through blue, violet, pink and orange).
test("the moving line runs once round the whole hue wheel, one way, with no seam in it or between frames", () => {
  const width = 120;
  const oklab = (color) => { const { l, c, h } = colorToOklch(color); return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)]; };
  const gap = (a, b) => Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]));
  const frames = Array.from({ length: 75 }, (_, frame) => borderColors(width, frame, true));
  // Every sixth of the wheel is on the line, green among them.
  const hues = frames[0].map((color) => colorToOklch(color).h);
  for (const from of [0, 60, 120, 180, 240, 300]) assert.ok(hues.some((hue) => hue >= from && hue < from + 60), `a hue from ${from}`);
  // Next columns are close everywhere, also across the line's two ends, and from each frame to the next.
  const most = Math.max(...frames.flatMap((line, frame) => line.map((color, at) => Math.max(gap(color, line[(at + 1) % width]), gap(color, frames[(frame + 1) % 75][at])))));
  assert.ok(most < 0.06, `largest step ${most}`);
  assert.deepEqual(borderColors(width, 75, true), frames[0], "once round in 75 frames, 6 seconds");
  assert.notDeepEqual(frames[10], frames[0], "it flows");
  assert.deepEqual(borderColors(width, 40, false), borderColors(width, 0, false), "it stands still when it does not move");
});

test("the footer's effects for one module alone: on, off, or as the footer has them", () => {
  const effectsOf = (id, styles, on, over = {}) => {
    const settings = { ...DEFAULTS, rows: [{ left: [id], right: [] }], effects: { rainbow: true, flow: true, shimmer: true, breath: true, border: false, ...on }, styles };
    const item = compose(snapshot(over), settings, words)[0].left.find((one) => one.id === id);
    return item.forms.full.filter((piece) => piece.effect).map((piece) => [piece.effect, Boolean(piece.chosen)]);
  };
  const running = { activity: { tools: [["bash", 1]] } };
  assert.deepEqual(effectsOf("activity", {}, {}, running), [["shimmer", false]], "as the footer has it");
  assert.deepEqual(effectsOf("activity", { activity: { effects: { shimmer: false } } }, {}, running), [], "off here, on in the footer");
  assert.deepEqual(effectsOf("activity", { activity: { effects: { shimmer: true } } }, { shimmer: false }, running), [["shimmer", true]], "on here, off in the footer");
  assert.deepEqual(effectsOf("activity", { activity: { effects: { breath: false } } }, {}, running), [["shimmer", false]], "another effect's switch leaves it");
  // The rainbow of a high level: flow off here stands it still; rainbow off here takes it away.
  assert.deepEqual(effectsOf("thinking", { thinking: { effects: { flow: false } } }, {}), [["rainbow", true]]);
  assert.deepEqual(effectsOf("thinking", { thinking: { effects: { rainbow: false } } }, {}), []);
  assert.deepEqual(effectsOf("thinking", { thinking: { effects: { flow: true } } }, { flow: false }), [["flow", true]]);
  // A level's own effect is the user's too, and stays.
  assert.deepEqual(effectsOf("thinking", { thinking: { levels: { high: "shimmer" }, effects: { rainbow: false } } }, {}), [["shimmer", true]]);
  // Only the effects a module's states show, each true or false.
  const read = (styles) => parseSettings(JSON.stringify({ presets: { balanced: { styles } } }), words);
  assert.deepEqual(read({ activity: { effects: { shimmer: false, breath: true } } }).settings.styles, { activity: { effects: { shimmer: false, breath: true } } });
  assert.equal(read({ cwd: { effects: { shimmer: true } } }).why.includes(words.settings.noOption("cwd", "effects")), true);
  for (const wrong of [{ activity: { effects: { rainbow: true } } }, { activity: { effects: { shimmer: "on" } } }, { activity: { effects: [] } }]) assert.equal(read(wrong).ok, false, JSON.stringify(wrong));
});

test("styles are read whole: a known module, a known effect and color, nothing else", () => {
  const read = (styles) => parseSettings(JSON.stringify({ presets: { balanced: { styles } } }), words);
  assert.deepEqual(read({ cwd: { color: "red", effect: "none" }, "status.caveman": { effect: "shimmer" } }).settings.styles, { cwd: { color: "red", effect: "none" }, "status.caveman": { effect: "shimmer" } });
  for (const wrong of [{ cwd: { color: "teal" } }, { cwd: { effect: "sparkle" } }, { cwd: { color: "red", size: 2 } }, { cwd: "red" }, { nothing: { color: "red" } }, []]) assert.equal(read(wrong).ok, false, JSON.stringify(wrong));
});

test("hidden modules and changed priorities from the settings are used", () => {
  const rows = compose(snapshot(), { ...DEFAULTS, hide: ["git.branch"], priority: { cost: 99 } }, words);
  assert.deepEqual(rows[0].left.map((item) => item.id), ["cwd"]);
  assert.equal(rows[1].left.find((item) => item.id === "cost").priority, 99);
});

test("git status: changes and commits to push or pull, nothing for a clean tree in step", () => {
  const state = { ahead: 1, behind: 0, staged: 1, modified: 2, untracked: 3, conflicts: 0 };
  const status = forms("git.status", { git: state });
  assert.deepEqual([text(status), text(status, "short"), text(status, "min")], ["+1 ~2 ?3 ⇡1", "●6⇡1", "●"]);
  assert.equal(status.short[0].tone, "warning");
  assert.equal(forms("git.status", { git: { ...state, conflicts: 1 } }).min[0].tone, "error");
  assert.equal(forms("git.status", { git: { ahead: 0, behind: 0, staged: 0, modified: 0, untracked: 0, conflicts: 0 } }), undefined);
  assert.deepEqual(text(forms("git.status", { git: { ahead: 0, behind: 2, staged: 0, modified: 0, untracked: 0, conflicts: 0 } }), "min"), "⇣2");
  assert.equal(forms("git.status", { git: undefined }), undefined);
});

test("activity: the tools running, nothing when none runs", () => {
  assert.equal(forms("activity"), undefined);
  assert.equal(text(forms("activity", { activity: { tools: [["bash", 2], ["read", 1]] } })), "running bash ×2, read");
  assert.equal(text(forms("activity", { activity: { tools: [["bash", 2], ["read", 1]] } }), "short"), "bash ×2");
});

test("tokens and the cache, hidden while there are none", () => {
  assert.equal(text(forms("tokens")), "↑1.2M ↓48k");
  assert.equal(forms("tokens", { usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 } }), undefined);
  assert.deepEqual([text(forms("cache")), text(forms("cache"), "short")], ["R890k W12k hit 94%", "hit 94%"]);
  assert.equal(text(forms("cache", { cacheHit: undefined })), "R890k W12k");
  assert.equal(forms("cache", { usage: { ...snapshot().usage, cacheRead: 0, cacheWrite: 0 } }), undefined);
});

test("items of other extensions: at * after the status texts, or where a row names them; never in two places", () => {
  const segments = [
    { id: "todo.progress", text: "todo 3/7", short: "3/7", tone: "muted", priority: 30 },
    { id: "build.time", text: "build 12s", short: undefined, tone: "text", priority: 30 },
  ];
  const withStatus = snapshot({ statuses: [{ key: "permissions", text: "permissions: sandbox on" }] });
  const rows = compose(withStatus, DEFAULTS, words, segments);
  assert.deepEqual(rows[1].right.map((item) => item.id), ["status.permissions", "todo.progress", "build.time"]);
  assert.ok(rows[1].right.slice(1).every((item) => item.counted && item.maxColumns === 32));
  const placed = compose(withStatus, { ...DEFAULTS, rows: [{ left: ["todo.progress"], right: ["*"] }], priority: { "todo.progress": 90 } }, words, segments);
  assert.deepEqual(placed[0].left.map((item) => [item.id, item.priority]), [["todo.progress", 90]]);
  assert.deepEqual(placed[0].right.map((item) => item.id), ["status.permissions", "build.time"]);
  const noStar = compose(withStatus, { ...DEFAULTS, rows: [{ left: ["cwd"], right: [] }] }, words, segments);
  assert.deepEqual(noStar[0].right.map((item) => item.id), ["status.permissions"], "without *, only the status texts are shown");
  const hidden = compose(withStatus, { ...DEFAULTS, hide: ["build.time"] }, words, segments);
  assert.deepEqual(hidden[1].right.map((item) => item.id), ["status.permissions", "todo.progress"]);
});

test("what Pi and the session give, nothing when there is nothing, one and several read right", () => {
  const now = Date.parse("2026-11-08T14:32:10");
  assert.equal(text(forms("provider")), "anthropic");
  assert.equal(forms("provider", { model: undefined }), undefined);
  assert.equal(forms("subscription"), undefined);
  assert.equal(text(forms("subscription", { subscription: true })), "sub");
  assert.equal(forms("context.left"), undefined, "Pi does not compact by itself");
  assert.deepEqual([text(forms("context.left", { compactAt: 183_616 })), text(forms("context.left", { compactAt: 183_616 }), "short")], ["107k to compaction", "107k left"]);
  assert.equal(text(forms("context.left", { compactAt: 50_000 })), "0 to compaction", "past the mark: none left, never below");
  assert.equal(forms("context.left", { compactAt: 183_616, context: { percent: null, tokens: null, window: 200_000 } }), undefined, "unknown right after a compaction");
  assert.deepEqual([forms("compactions"), text(forms("compactions", { counts: { messages: 0, turns: 0, compactions: 1 } })), text(forms("compactions", { counts: { messages: 0, turns: 0, compactions: 2 } }))], [undefined, "1 compaction", "2 compactions"]);
  assert.deepEqual([forms("messages"), text(forms("messages", { counts: { messages: 1, turns: 1, compactions: 0 } })), text(forms("messages", { counts: { messages: 86, turns: 14, compactions: 0 } }))], [undefined, "1 message", "86 messages"]);
  assert.equal(text(forms("turn", { counts: { messages: 86, turns: 14, compactions: 0 } })), "turn 14");
  assert.equal(forms("turn"), undefined);
  assert.equal(forms("cost.rate", { startedAt: now - 4 * 60_000 }), undefined, "too soon to mean anything");
  assert.equal(text(forms("cost.rate", { startedAt: now - 3_600_000 })), "$1.84/h");
  assert.equal(forms("cost.rate", { startedAt: now - 3_600_000, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 } }), undefined);
  assert.deepEqual([forms("speed"), text(forms("speed", { speed: { perSecond: 61.6, now: false } })), text(forms("speed", { speed: { perSecond: 61.6, now: true } }))], [undefined, "62 tok/s", "~62 tok/s"]);
  assert.equal(forms("elapsed"), undefined);
  assert.deepEqual([text(forms("elapsed", { turn: { startedAt: now - 42_000, lastMs: undefined } })), text(forms("elapsed", { turn: { startedAt: undefined, lastMs: 725_000 } }), "short")], ["this turn 0:42", "12:05"]);
  assert.deepEqual([text(forms("session.time", { startedAt: now - 12 * 60_000 })), text(forms("session.time", { startedAt: now - 86 * 60_000 }))], ["session 12m", "session 1h 26m"]);
  assert.equal(text(forms("time")), "14:32");
  assert.equal(text(forms("session.id")), "6f39…b208");
  assert.equal(text(forms("version")), "pi 1.5.0");
  assert.deepEqual([text(forms("host")), text(forms("host", { host: { name: "mac-mini", remote: true } }))], ["mac-mini", "ssh mac-mini"]);
  assert.deepEqual([forms("container"), text(forms("container", { container: "docker" }))], [undefined, "docker"]);
  assert.deepEqual([forms("runtime"), text(forms("runtime", { runtime: { name: "node", version: "22.11.0" } }))], [undefined, "node 22.11.0"]);
});

test("git lines, the operation going on, a linked worktree and the pull request", () => {
  const state = { ahead: 0, behind: 0, staged: 0, modified: 1, untracked: 0, conflicts: 0 };
  assert.equal(forms("git.lines", { git: state }), undefined, "not asked for, or nothing changed");
  assert.equal(text(forms("git.lines", { git: { ...state, added: 128, removed: 40 } })), "+128 −40");
  assert.equal(forms("git.state", { repo: { operation: undefined, worktree: undefined } }), undefined);
  assert.equal(text(forms("git.state", { repo: { operation: "rebase 2/5", worktree: undefined } })), "rebase 2/5");
  assert.deepEqual([text(forms("git.worktree", { repo: { operation: undefined, worktree: "agent-a55b" } })), text(forms("git.worktree", { repo: { operation: undefined, worktree: "agent-a55b" } }), "short")], ["worktree agent-a55b", "agent-a55b"]);
  assert.equal(forms("pr"), undefined);
  const pr = (over) => forms("pr", { pr: { number: 42, draft: false, checks: undefined, ...over } });
  assert.equal(text(pr()), "#42");
  assert.deepEqual([text(pr({ checks: "passed" })), text(pr({ checks: "passed" }), "short"), text(pr({ checks: "failed" }), "short")], ["#42 checks passed", "#42 ✓", "#42 ✗"]);
  assert.equal(pr({ checks: "failed" }).full.at(-1).tone, "error");
  assert.equal(text(pr({ draft: true, checks: "running" })), "#42 draft checks running");
});

test("custom modules: a text, an output, a command not allowed; never wider than an item of another extension", () => {
  const custom = new Map([["note", { text: "prod", tone: "warning" }], ["k8s", "not allowed"], ["long", { text: "x".repeat(80), tone: "muted" }]]);
  const settings = { ...DEFAULTS, custom: {}, rows: [{ left: ["custom.note", "custom.k8s", "custom.long", "custom.gone"], right: [] }] };
  const [row] = compose(snapshot({ custom }), settings, words);
  const items = Object.fromEntries(row.left.map((item) => [item.id, item]));
  assert.deepEqual(Object.keys(items), ["custom.note", "custom.k8s", "custom.long"], "a name with nothing to show is left out");
  assert.deepEqual([items["custom.note"].forms.full[0].text.trim(), items["custom.note"].forms.full[0].tone], ["prod", "warning"]);
  assert.equal(items["custom.k8s"].forms.full[0].text.trim(), "custom.k8s not allowed");
  assert.equal(items["custom.long"].maxColumns, 32);
});

test("while Pi compacts, the context, its bar and what is left before compaction breathe; at other times they are still", () => {
  const ids = ["context", "context.bar", "context.left"];
  const formsOf = (over) => ids.map((id) => MODULES.get(id).forms(snapshot({ compactAt: 184_000, ...over }), words));
  for (const forms of formsOf({ activity: { tools: [], phase: "compacting" } })) {
    for (const form of Object.values(forms)) assert.ok(form.every((piece) => piece.effect === "breath"), JSON.stringify(form));
  }
  for (const phase of [undefined, "waiting", "writing"]) {
    for (const forms of formsOf({ activity: { tools: [], ...(phase ? { phase } : {}) } })) {
      for (const form of Object.values(forms)) assert.ok(form.every((piece) => piece.effect === undefined), `${phase}: ${JSON.stringify(form)}`);
    }
  }
});

// A module's own flow goes round in 6 seconds (75 frames) at every thinking level, as the
// README says; the flow the thinking level brings keeps the level's pace (12 seconds at high).
test("a module's own flow keeps its own pace; the level's flow keeps the level's", async () => {
  const { SAMPLE } = await import("../preview.ts");
  const hueAt = (settings, level, frame) => {
    const piece = compose({ ...SAMPLE, thinking: level }, settings, words)[0].left[0].forms.full.find((part) => part.effect);
    return inks(piece, { on: settings.effects, motion: true, frame })[0].hue;
  };
  const own = { ...DEFAULTS, skin: "plain", rows: [{ left: ["thinking"], right: [] }], styles: { thinking: { effect: "flow" } } };
  for (const level of ["high", "xhigh", "max"]) assert.equal(hueAt(own, level, 75), hueAt(own, level, 0), `${level}: once round in 75 frames`);
  const byLevel = { ...DEFAULTS, skin: "plain", rows: [{ left: ["thinking"], right: [] }] };
  const levelFlow = compose({ ...SAMPLE, thinking: "high" }, byLevel, words)[0].left[0].forms.full.find((part) => part.effect);
  assert.equal(levelFlow.effect, "flow");
  assert.equal(levelFlow.pace, 0.5, "the level's flow at high: half the speed, 12 seconds");
});

// The names of values and the Nerd Font help say what they are.
test("value names and the Nerd Font help say what they are", () => {
  assert.equal(words.web.valueNames.runtime.name, "Runtime");
  assert.equal(words.web.valueNames.subscription.text, "Subscription mark");
  assert.match(words.menu.nerdFont.help, /terminal/, "a terminal with its own symbols turns it on too");
  assert.ok(words.menu.nerdFont.help.length <= 76, words.menu.nerdFont.help);
});
