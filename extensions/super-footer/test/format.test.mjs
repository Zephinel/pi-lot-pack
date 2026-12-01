import assert from "node:assert/strict";
import test from "node:test";

import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import { FORMAT_MOST, parseFormat, renderFormat } from "../format.ts";
import { MODULES } from "../modules/index.ts";
import { SAMPLE } from "../preview.ts";
import { DEFAULTS, parseSettings } from "../settings.ts";

const text = (parts) => parts?.map((piece) => piece.text).join("");
const value = (word, tone = "text") => [{ text: word, tone }];

/** A small random source, the same on every run. */
const random = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

test("a format: any text is read or refused with a reason, never throws; what is read draws a value or nothing", () => {
  const next = random(7);
  const pieces = ["{a}", "{b}", "{zz}", "{", "}", "[", "]", "\\", "\\[", "\\{", " ", "+", "x", "{ a }", "{}"];
  for (let round = 0; round < 3000; round++) {
    const template = Array.from({ length: Math.floor(next() * 9) }, () => pieces[Math.floor(next() * pieces.length)]).join("");
    const parsed = parseFormat(template, ["a", "b"]);
    if (!parsed.ok) { assert.ok(["unknown", "unclosed", "stray", "emptyName", "noValue", "tooLong"].includes(parsed.problem.kind), template); continue; }
    for (const values of [{}, { a: value("1") }, { b: value("2") }, { a: value("1"), b: value("2") }]) {
      const drawn = renderFormat(parsed.nodes, values);
      if (drawn === undefined) continue;
      assert.ok(drawn.some((piece) => piece.text === "1" || piece.text === "2"), `${template}: a value is drawn, not only text`);
    }
  }
});

test("a format: a group shows only with a value in it; \\ writes a mark itself; each mistake is named", () => {
  const read = (template) => { const parsed = parseFormat(template, ["branch", "staged", "modified"]); assert.ok(parsed.ok, template); return parsed.nodes; };
  const nodes = read("{branch}[ +{staged}][ ~{modified}]");
  assert.equal(text(renderFormat(nodes, { branch: value("main"), staged: value("1") })), "main +1");
  assert.equal(text(renderFormat(nodes, { branch: value("main") })), "main");
  assert.equal(renderFormat(read("[ +{staged}]"), {}), undefined, "only text left: not drawn");
  assert.equal(text(renderFormat(read("\\[{branch}\\] \\{x\\} \\\\"), { branch: value("main") })), "[main] {x} \\");
  // The user's text takes the color of the value it stands with.
  const drawn = renderFormat(nodes, { branch: value("main", "accent"), staged: value("1", "success") });
  assert.deepEqual(drawn.map((piece) => piece.tone), ["accent", "success", "success"]);
  const problem = (template) => parseFormat(template, ["branch"]).problem;
  assert.deepEqual(problem("{nope}"), { kind: "unknown", name: "nope" });
  assert.deepEqual(problem("{branch"), { kind: "unclosed", mark: "{" });
  assert.deepEqual(problem("[{branch}"), { kind: "unclosed", mark: "[" });
  assert.deepEqual(problem("{branch}]"), { kind: "stray", mark: "]" });
  assert.deepEqual(problem("}"), { kind: "stray", mark: "}" });
  assert.deepEqual(problem("{ }"), { kind: "emptyName" });
  assert.deepEqual(problem("just text"), { kind: "noValue" });
});

test("every module has values for a format, and each can be drawn from the sample without throwing", () => {
  for (const module of MODULES.values()) {
    assert.ok(Object.keys(module.values).length > 0, module.id);
    for (const [name, read] of Object.entries(module.values)) {
      const drawn = read(SAMPLE, words, {});
      assert.ok(drawn === undefined || (Array.isArray(drawn) && drawn.every((piece) => typeof piece.text === "string")), `${module.id}.${name}`);
    }
  }
});

const settingsWith = (styles) => parseSettings(JSON.stringify({ use: "balanced", presets: { balanced: { styles } } }), words);
const why = (styles) => { const read = settingsWith(styles); assert.equal(read.ok, false, JSON.stringify(styles)); return read.why; };

test("a wrong format, line or level refuses the file and says which module and what it has", () => {
  assert.match(why({ "git.status": { format: "{branch}[ +{nope}]" } }), /git\.status uses \{nope\}.*\{branch\}, \{conflicts\}, \{staged\}/);
  assert.match(why({ cwd: { format: "{path" } }), /format of cwd has a \{ without a closing \}/);
  assert.match(why({ "custom.x": { format: "{a}" } }), /custom\.x has no format setting|no module named custom\.x/);
  assert.match(why({ cwd: { warn: 50 } }), /cwd has no warn setting/);
  assert.match(why({ context: { warn: 90, error: 80 } }), /warn and error of context/);
  assert.match(why({ context: { warn: 101 } }), /warn and error of context/);
  assert.match(why({ thinking: { levels: { high: "glow" } } }), /levels of thinking/);
  assert.match(why({ thinking: { levels: { huge: "rainbow" } } }), /levels of thinking/);
  assert.match(why({ cwd: { bold: "yes" } }), /bold as true or false/);
  assert.match(why({ cwd: { text: "beige" } }), /a text color/);
  assert.equal(settingsWith({ "git.status": { format: "{branch}[ +{staged}]", text: "accent", bold: true, color: "#112233" }, context: { warn: 50, error: 80 }, thinking: { levels: { high: "none", low: "shimmer" } } }).ok, true);
});

/** The rows drawn from the sample with these settings: each module's parts by id. */
const drawnWith = (styles, snapshot = SAMPLE, rows = [{ left: Object.keys(styles), right: [] }]) => {
  const read = parseSettings(JSON.stringify({ use: "custom", presets: { custom: { from: "balanced", rows, styles } } }), words);
  assert.ok(read.ok, read.why);
  const items = compose(snapshot, read.settings, words).flatMap((row) => [...row.left, ...row.right]);
  return (id) => items.find((item) => item.id === id);
};

test("a format takes the place of the module's full form; its short forms stay; one with nothing to show hides it", () => {
  const snapshot = { ...SAMPLE, git: { staged: 1, modified: 2, untracked: 0, conflicts: 0, ahead: 0, behind: 0 } };
  const item = drawnWith({ "git.status": { format: "{branch}[ +{staged}][ ?{untracked}]" } }, snapshot)("git.status");
  assert.match(text(item.forms.full), new RegExp(`${SAMPLE.branch} \\+1`));
  assert.doesNotMatch(text(item.forms.full), /\?/, "an empty group is left out");
  assert.ok(item.forms.short, "the short form is the module's own");
  const clean = { ...snapshot, git: { staged: 0, modified: 2, untracked: 0, conflicts: 0, ahead: 0, behind: 0 } };
  assert.equal(drawnWith({ "git.status": { format: "[+{staged}]" } }, clean)("git.status"), undefined, "nothing to show: no pill");
});

test("bold and the user's letter color go on every part of the module", () => {
  const item = drawnWith({ cwd: { text: "#ff0000", bold: true } })("cwd");
  for (const form of Object.values(item.forms)) assert.ok(form.filter((piece) => !piece.frame).every((piece) => piece.letters === "#ff0000" && piece.bold), JSON.stringify(form));
});

test("the warning lines move the color of the number and of the bar's cells", () => {
  const at = (percent, styles) => drawnWith(styles, { ...SAMPLE, context: { percent, tokens: percent * 1000, window: 100_000 } });
  const tones = (item) => item.forms.full.filter((piece) => !piece.frame && piece.text.trim()).map((piece) => piece.tone);
  // By default: green to 60%, then yellow, red from the cell that reaches 90%; the number yellow above 70.
  assert.deepEqual(tones(at(100, { "context.bar": {} })("context.bar")).slice(0, 10), [...Array(6).fill("success"), "warning", "warning", "error", "error"]);
  assert.deepEqual(tones(at(100, { "context.bar": { warn: 30, error: 50 } })("context.bar")).slice(0, 10), [...Array(2).fill("success"), "warning", "warning", ...Array(6).fill("error")]);
  assert.equal(tones(at(60, { context: {} })("context"))[0], "text");
  assert.equal(tones(at(60, { context: { warn: 50 } })("context"))[0], "warning");
  assert.equal(tones(at(60, { context: { warn: 30, error: 55 } })("context"))[0], "error");
});

test("thinking: an effect of the user's for a level, or none; the module's own effect wins over it", () => {
  const think = (thinking, styles) => drawnWith(styles, { ...SAMPLE, thinking, model: { ...SAMPLE.model, reasoning: true } })("thinking").forms.full.filter((piece) => !piece.frame && piece.text.trim());
  assert.ok(think("high", { thinking: {} }).every((piece) => piece.effect === "flow"), "high is a rainbow by default, one that flows while Pi works");
  assert.ok(think("high", { thinking: { levels: { high: "none" } } }).every((piece) => !piece.effect));
  assert.ok(think("low", { thinking: { levels: { low: "shimmer" } } }).every((piece) => piece.effect === "shimmer" && piece.chosen));
  assert.ok(think("low", { thinking: { effect: "breath", levels: { low: "shimmer" } } }).every((piece) => piece.effect === "breath"));
});

test("a format with a value shows even where the module's own form has nothing: the branch on a clean tree", () => {
  const clean = { ...SAMPLE, git: { staged: 0, modified: 0, untracked: 0, conflicts: 0, ahead: 0, behind: 0 } };
  assert.equal(drawnWith({ "git.status": {} }, clean)("git.status"), undefined, "on its own, a clean tree shows nothing");
  assert.equal(text(drawnWith({ "git.status": { format: "{branch}[ +{staged}]" } }, clean)("git.status").forms.full), SAMPLE.branch);
});

test("a format longer than the most is refused with a reason; one as deep as the most can be is read", () => {
  assert.equal(FORMAT_MOST, 500);
  assert.match(why({ cwd: { format: `${"[".repeat(5000)}{path}${"]".repeat(5000)}` } }), /format of cwd is longer than 500 characters/);
  const deepest = `${"[".repeat(247)}{path}${"]".repeat(247)}`;
  assert.equal(deepest.length, FORMAT_MOST);
  assert.ok(text(drawnWith({ cwd: { format: deepest } })("cwd").forms.full));
});
