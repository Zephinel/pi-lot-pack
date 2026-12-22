// An allow rule that held for a command and did not let it through: the question says so, a refusal no one was asked
// about says so, and the rule list counts it from the log.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { unwrapLayers } from "../../src/permissions/evaluate/commands.ts";
import { evaluate } from "../../src/permissions/evaluate/index.ts";
import { parseShell } from "../../src/permissions/evaluate/shell.ts";
import { ruleCounts } from "../../src/permissions/allowed-counts.ts";
import { createHabits } from "../../extensions/permissions/habits.ts";
import { createGateLog } from "../../extensions/permissions/gate-log.ts";
import { text } from "../../extensions/permissions/copy.ts";
import { fakeEnvironment, rulesFor } from "./support/corpus-fixture.mjs";
import { logText, machine, startPi, trusting } from "./support/fake-pi.mjs";

const LEVELS = ["relaxed", "balanced", "strict"];
/** The fixture's rules and these, each with an id that names it. */
const withRules = (level, added) => {
  const base = rulesFor(level);
  return { ...base, commands: [...base.commands, ...added.map(([words, decision]) => ({ prefix: words.split(" "), decision, id: `${decision}:${words}` }))] };
};
const judged = (command, level, added) => evaluate({ tool: "bash", input: { command } }, withRules(level, added), fakeEnvironment());

test("the rule named held for the command the question is about, and the call is not let through; none beside a reason that is the user's own rule", () => {
  const cases = [
    // A runner's line, and what it runs judged with the rule carried in.
    ["rtk git push --force", [["rtk git push --force", "allow"]], "confirm", ["allow:rtk git push --force"]],
    // A rule for the runner alone holds for its line.
    ["rtk git push --force", [["rtk", "allow"]], "confirm", ["allow:rtk"]],
    // It is not carried into what the runner runs, which no rule covers: that is asked about, and the rule is named.
    ["npx tsc --noEmit", [["npx", "allow"]], "ask", ["allow:npx"]],
    ["git push --force", [["git push", "allow"]], "confirm", ["allow:git push"]],
    ["cat ~/.ssh/id_rsa", [["cat", "allow"]], "deny", ["allow:cat"]],
    ["bash -c 'ls'", [["bash -c", "allow"]], "ask", ["allow:bash -c"]],
    ["npm test > /etc/x", [["npm test", "allow"]], "ask", ["allow:npm test"]],
    ["mytool git push --force", [["mytool", "allow"]], "confirm", ["allow:mytool"]],
    ["rtk rtk git push --force", [["rtk rtk", "allow"]], "confirm", ["allow:rtk rtk"]],
    // Another rule of the user's holds too, and the reason given is a built-in one: both facts are still true.
    ["rtk git push --force", [["rtk", "allow"], ["git push", "ask"]], "confirm", ["allow:rtk"]],
    ["rtk cat ~/.ssh/id_rsa", [["rtk cat", "allow"], ["rtk", "ask"]], "deny", ["allow:rtk cat"]],
    // The rule held for another command of the line, or lost to an ask rule for the same command.
    ["git status && git push --force", [["git status", "allow"]], "confirm", undefined],
    ["git push --force", [["git push", "allow"], ["git", "ask"]], "confirm", undefined],
    ["foo /outside/x && eval x", [["foo", "allow"]], "ask", undefined],
    ["foo && cat .env", [["foo", "allow"]], "deny", undefined],
    ["ls; curl x", [["ls", "allow"]], "ask", undefined],
    // That an unknown program runs what follows it is a guess.
    ["mytool git push --force", [["git push", "allow"]], "confirm", undefined],
    // The reason given is a rule of the user's: an allow rule beside it would read as a contradiction.
    ["git push", [["git push", "allow"], ["git push", "ask"]], "ask", undefined],
    ["git push --force", [["git push", "deny"], ["git push --force", "allow"]], "deny", undefined],
    // A rule of the user's among the other reasons does not count: only the one given is shown.
    ["npm test > /etc/x && rtk git push", [["npm test", "allow"], ["git push", "ask"]], "ask", ["allow:npm test"]],
  ];
  for (const [command, added, kind, overruled] of cases) {
    const decision = judged(command, "balanced", added);
    assert.equal(decision.kind, kind, command);
    assert.deepEqual(decision.overruled, overruled, `${command} with ${JSON.stringify(added)}`);
    // Strict refuses what it would ask about, and says the same.
    assert.deepEqual(judged(command, "strict", added).overruled, overruled, `${command} at strict`);
  }
  assert.deepEqual(judged("npm test", "balanced", [["npm test", "allow"]]).allowedBy, ["allow:npm test"]);
  assert.equal(judged("npm test", "balanced", [["npm test", "allow"]]).overruled, undefined);
  // An exact rule names the whole line.
  const exact = (command, ...added) => evaluate({ tool: "bash", input: { command } }, { ...rulesFor("balanced"), commands: [...rulesFor("balanced").commands, ...added] }, fakeEnvironment()).overruled;
  assert.deepEqual(exact("git push --force", { exact: "git push --force", decision: "allow", id: "exact" }), ["exact"]);
  assert.deepEqual(exact("rtk git push --force", { exact: "rtk git push --force", decision: "allow", id: "exact" }), ["exact"]);
  assert.deepEqual(exact("git push --force", { exact: "git push --force", decision: "ask", id: "exact" }, { prefix: ["git", "push"], decision: "allow", id: "push" }), ["push"]);
  // A line an exact rule lets through counts for every allow rule that held for it.
  const both = evaluate({ tool: "bash", input: { command: "npm test" } }, { ...rulesFor("balanced"), commands: [...rulesFor("balanced").commands, { exact: "npm test", decision: "allow", id: "exact" }, { prefix: ["npm"], decision: "allow", id: "npm" }] }, fakeEnvironment());
  assert.deepEqual([...both.allowedBy].sort(), ["exact", "npm"]);
  // A folder the user blocked refuses as a rule of theirs: nothing is named beside it.
  const blocked = (command, rule) => evaluate({ tool: "bash", input: { command } }, { ...rulesFor("balanced"), directories: [...rulesFor("balanced").directories, { path: "/blocked", access: "blocked" }], commands: [...rulesFor("balanced").commands, rule] }, fakeEnvironment());
  for (const [command, rule] of [["cat /blocked/file", { prefix: ["cat"], decision: "allow", id: "cat" }], ["rtk cat /blocked/file", { prefix: ["rtk"], decision: "allow", id: "rtk" }], ["npx rtk cat /blocked/file", { prefix: ["npx"], decision: "allow", id: "npx" }]]) {
    const decision = blocked(command, rule);
    assert.equal(decision.reason, "user-deny-rule", command);
    assert.equal(decision.overruled, undefined, `${command} with ${JSON.stringify(rule)}`);
  }
  // What an unknown program runs is a guess: an allow rule for it does not count as having let it through.
  const guessed = evaluate({ tool: "bash", input: { command: "killall node" } }, { ...rulesFor("balanced"), commands: [...rulesFor("balanced").commands, { prefix: ["killall"], decision: "allow", id: "killall" }, { prefix: ["node"], decision: "allow", id: "node" }] }, fakeEnvironment());
  assert.deepEqual(guessed.allowedBy, ["killall"]);
});

const corpus = ["decisions", "everyday", "scope-table"].flatMap((name) => readFileSync(new URL(`./corpus/${name}.jsonl`, import.meta.url), "utf8").trim().split("\n").map((line) => JSON.parse(line)))
  .filter((item) => item.tool === "bash").map((item) => item.input.command);
const USER_RULE_REASONS = new Set(["user-ask-rule", "user-deny-rule", "deny-rule-guess"]);
const folderOf = (path) => path.replace(/\/[^/]*$/, "") || "/";

test("over every line of the corpus, with other rules of the user's and blocked folders: a rule named is an allow rule that held for a command of the line, never on a call let through, never beside the user's own rule as the reason", () => {
  for (const command of corpus) {
    const starts = new Map();
    for (const simple of parseShell(command).commands) for (const layer of unwrapLayers(simple)) for (let length = 1; length <= Math.min(3, layer.words.length); length++) {
      const words = layer.words.slice(0, length);
      if (words.every((word) => word && !/[\s$`"'\\]/.test(word))) starts.set(words.join(" "), words);
    }
    const layers = parseShell(command).commands.flatMap((simple) => unwrapLayers(simple).map((layer) => layer.words));
    const held = (id) => id === "exact" || (id.startsWith("allow:") && starts.has(id.slice(6)) && layers.some((layer) => starts.get(id.slice(6)).every((word, index) => layer[index] === word)));
    const check = (decision, said) => {
      for (const id of decision.overruled ?? []) assert.ok(held(id), `${said}: ${id}`);
      if (decision.overruled) {
        assert.notEqual(decision.kind, "allow", said);
        assert.ok(!USER_RULE_REASONS.has(decision.reason), said);
      }
      if (decision.allowedBy) assert.equal(decision.kind, "allow", said);
    };
    for (const [start] of starts) for (const level of LEVELS) {
      const plain = judged(command, level, [[start, "allow"]]);
      check(plain, `${command}: allow ${start}`);
      for (const [other] of starts) for (const decision of ["ask", "deny"]) check(judged(command, level, [[start, "allow"], [other, decision]]), `${command}: allow ${start}, ${decision} ${other}`);
      const exactToo = withRules(level, [[start, "ask"]]);
      exactToo.commands.push({ exact: command, decision: "allow", id: "exact" });
      check(evaluate({ tool: "bash", input: { command } }, exactToo, fakeEnvironment()), `${command}: exact allow, ask ${start}`);
      for (const folder of new Set(plain.facts.paths.map((path) => folderOf(path.resolved)))) {
        if (folder === "/") continue;
        const rules = withRules(level, [[start, "allow"]]);
        rules.directories = [...rules.directories, { path: folder, access: "blocked" }];
        check(evaluate({ tool: "bash", input: { command } }, rules, fakeEnvironment()), `${command}: allow ${start}, ${folder} blocked`);
      }
    }
  }
});

test("the log counts, for each allow rule, the calls it let through and those the user was still asked about", () => {
  const entry = (fields) => ({ time: "t", tool: "bash", summary: "x", decision: "ask", reason: "r", ...fields });
  const counts = ruleCounts([
    entry({ outcome: "allow", by: "rule", decision: "allow", allowedBy: ["a", "a"] }),
    entry({ outcome: "deny", by: "user", overruled: ["a", "b"], summary: "git push --force" }),
    // Not counted: no one was asked, or the field is not a list of ids.
    entry({ outcome: "deny", by: "default", overruled: ["b"] }),
    entry({ outcome: "allow", by: "user", overruled: "b", allowedBy: [3] }),
    entry({ outcome: "allow", by: "user", overruled: ["b"], summary: "rtk git push --force" }),
    entry({ outcome: "allow", by: "user", overruled: ["b"], summary: { x: 1 } }),
    entry({ outcome: "allow", by: "user", decision: "ask", allowedBy: ["b"] }),
    // Written after the others, decided before them: counted, not the last one.
    entry({ time: "s", outcome: "deny", by: "user", overruled: ["b"], summary: "git push -f" }),
  ]);
  assert.deepEqual(Object.fromEntries(counts), { a: { allowed: 1, asked: 1, last: "git push --force", lastTime: "t" }, b: { allowed: 0, asked: 4, last: "rtk git push --force", lastTime: "t" } });
});

test("the log names the overruled rules only for a question the user answered once it was shown", () => {
  const entries = [];
  const records = createGateLog({ rules: { current: () => ({ version: 1 }) }, log: { record: (entry) => { entries.push(entry); return entry; } }, onRecorded: () => {}, onAnswered: () => {} });
  const at = { time: "t", project: "/p" };
  const decision = { kind: "confirm", reason: "dangerous-command", overruled: ["a"], facts: { tool: "bash", paths: [], commands: [], network: false } };
  const event = { toolName: "bash", toolCallId: "c", input: { command: "git push --force" } };
  records.record(at, event, decision, "deny", "user", "deny", undefined, 1200);
  // Stopped or cancelled before it was drawn, answered for another call, or let through again after an approval.
  records.record(at, event, decision, "deny", "user", "deny-stop");
  records.record(at, event, { ...decision, kind: "allow", reason: "user-allow-rule" }, "allow", "user", "approved");
  records.record(at, event, decision, "deny", "default", undefined, undefined, 1200);
  assert.deepEqual(entries.map((entry) => entry.overruled), [["a"], undefined, undefined, undefined]);
});

test("calls recorded after the log was read count at once, and the latest question asked names the last command", async () => {
  const history = [{ time: "t", tool: "bash", outcome: "deny", by: "user", decision: "confirm", reason: "r", summary: "git push --force", overruled: ["a"] }];
  const habits = createHabits({ forCounts: async () => history }, { identify: () => undefined }, async () => {});
  habits.count();
  await habits.counted();
  assert.deepEqual(habits.ruleCount("a"), { allowed: 0, asked: 1, last: "git push --force", lastTime: "t" });
  let ids = 0;
  const entry = (fields) => ({ id: `e${++ids}`, time: "t", tool: "bash", reason: "r", ...fields });
  habits.recorded(entry({ outcome: "allow", decision: "allow", by: "rule", allowedBy: ["a"], summary: "git push" }));
  habits.recorded(entry({ outcome: "deny", decision: "confirm", by: "user", overruled: ["a"], summary: "git push -f" }));
  // Not counted: no one was asked, and a question let through is no allow by the rule.
  habits.recorded(entry({ outcome: "deny", decision: "confirm", by: "default", overruled: ["a"], summary: "git push -ff" }));
  habits.recorded(entry({ outcome: "allow", decision: "confirm", by: "user", allowedBy: ["a"], summary: "git push -fff" }));
  assert.deepEqual(habits.ruleCount("a"), { allowed: 1, asked: 2, last: "git push -f", lastTime: "t" });
  // Written later, decided earlier, or with no text: the last one stays the latest decided.
  habits.recorded(entry({ time: "s", outcome: "deny", decision: "confirm", by: "user", overruled: ["a"], summary: "git push -F" }));
  habits.recorded(entry({ outcome: "deny", decision: "confirm", by: "user", overruled: ["a"], summary: "" }));
  assert.deepEqual(habits.ruleCount("a"), { allowed: 1, asked: 4, last: "git push -f", lastTime: "t" });
  assert.deepEqual(habits.ruleCount("b"), { allowed: 0, asked: 0 });
  // Recorded since the log was read, decided before its last one: the log's stays.
  const early = entry({ time: "s", outcome: "deny", decision: "confirm", by: "user", overruled: ["c"], summary: "git push -c" });
  habits.recorded(early);
  history.push(early, { ...history[0], id: "u", time: "u", overruled: ["c"], summary: "git push -u" });
  habits.count();
  await habits.counted();
  habits.recorded(entry({ time: "s", outcome: "deny", decision: "confirm", by: "user", overruled: ["c"], summary: "git push -s" }));
  assert.deepEqual(habits.ruleCount("c"), { allowed: 0, asked: 3, last: "git push -u", lastTime: "u" });
});

test("a call recorded while the log is read counts once, whether another write put it in the file before the reading ended or not", async () => {
  const file = [];
  let began, release;
  const log = { forCounts: () => new Promise((resolve) => { began(); release = () => resolve([...file]); }) };
  const habits = createHabits(log, { identify: () => undefined }, async () => {});
  const reading = () => { const started = new Promise((resolve) => { began = resolve; }); habits.count(); return started; };
  const allowed = (id, summary) => ({ id, time: "t", tool: "bash", reason: "r", outcome: "allow", decision: "allow", by: "rule", allowedBy: ["a"], summary });
  const once = (id) => ({ id, time: "t", tool: "bash", reason: "r", outcome: "allow", decision: "ask", by: "user", answer: "once", project: "/p", offered: [{ kind: "command", prefix: ["npm", "test"] }] });
  const suggestion = { kind: "command", prefix: ["npm", "test"] };
  const answered = (entry) => { habits.recorded(entry); habits.allowedOnce({ suggestion }, "/p", entry.id); };
  await reading();
  // Recorded after the reading began; another write put the first of each in the file before it was read.
  for (const entry of [allowed("e1", "git push"), allowed("e2", "git push origin")]) habits.recorded(entry);
  for (const entry of [once("o1"), once("o2")]) answered(entry);
  file.push(allowed("e1", "git push"), once("o1"));
  release();
  await habits.counted();
  assert.deepEqual(habits.ruleCount("a"), { allowed: 2, asked: 0 });
  assert.equal(habits.habit(suggestion, "/p"), 2);
  // The next reading finds the second of each in the file too: still counted once.
  file.push(allowed("e2", "git push origin"), once("o2"));
  await reading();
  release();
  await habits.counted();
  assert.deepEqual(habits.ruleCount("a"), { allowed: 2, asked: 0 });
  assert.equal(habits.habit(suggestion, "/p"), 2);
});

/** A Pi whose questions are answered with `choice`, with `rules` saved for all projects. */
async function asking(rules, { level = "balanced", choice = "deny" } = {}) {
  const box = await machine();
  await trusting(box, level);
  const asked = [];
  const pi = await startPi(box, { responders: [async (request) => { asked.push(request); return { choice, by: "user" }; }] });
  await pi.permissions.rules.apply(rules.map(([words, decision]) => ({ kind: "add", scope: "global", rule: { type: "command", prefix: words.split(" "), decision } })));
  return { box, pi, asked };
}

test("the question says which allow rule held, and that it still asks; a refusal at Strict says so to the model", async () => {
  const { pi, asked } = await asking([["git push", "allow"]]);
  await pi.bash("git push --force");
  assert.equal(asked.at(-1).overruled, text.prompt.overruled('rule for commands starting with "git push"', true));
  const narrow = await asking([["git push origin main", "allow"]]);
  await narrow.pi.bash("git push origin main > ~/.zshrc");
  assert.equal(narrow.asked.at(-1).overruled, text.prompt.overruled('rule for the command "git push origin main"', false), "a rule for one push is named as what it covers");
  await pi.bash("git fetch origin");
  assert.equal(asked.at(-1).overruled, undefined, "a question about a command no allow rule held for says nothing of one");
  const noScreen = await machine();
  await trusting(noScreen);
  const headless = await startPi(noScreen, { hasUI: false });
  await headless.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["git", "push"], decision: "allow" } });
  assert.match((await headless.bash("git push --force")).reason, /The user's rule for commands starting with "git push" is set to allow/);
  const strict = await asking([["git push", "allow"]], { level: "strict" });
  const { reason } = await strict.pi.bash("git push --force");
  assert.match(reason, /The user's rule for commands starting with "git push" is set to allow\. This command is still blocked\./);
  assert.equal(strict.asked.length, 0);
  // No one was asked: the log does not count it against the rule.
  await strict.pi.permissions.log.flush();
  assert.doesNotMatch(await logText(strict.box), /"overruled"/);
});

test("the rule list marks an allow rule the log shows only as overruled, and its page says how often; one that also let calls through is not marked", async () => {
  const { box, pi } = await asking([["git push", "allow"], ["npm test", "allow"]]);
  await pi.bash("git push --force");
  await pi.bash("npm test");
  await pi.permissions.log.flush();
  const lines = (await logText(box)).split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.kind === undefined);
  assert.ok(lines.some((line) => line.overruled?.length === 1 && line.summary === "git push --force"), "the question is in the log with the rule's id");
  assert.ok(lines.some((line) => line.allowedBy?.length === 1 && line.summary === "npm test"));
  assert.ok(lines.every((line) => !JSON.stringify(line.overruled ?? []).includes("git push")), "no text of a rule in the log");
  await pi.permissions.counted();
  const [, list, page] = await pi.page("", "Rules for commands", "git push");
  assert.ok(list.options.some((row) => row.startsWith(`git push   ${text.page.commands.stillAsked("allow")}`)), list.options.join("\n"));
  assert.ok(list.options.some((row) => row.startsWith("npm test   allow   ")), list.options.join("\n"));
  assert.ok(page.title.includes(text.page.commands.inLog(0, 1)), page.title);
  assert.ok(page.title.includes(text.page.commands.lastAsked("git push --force")), page.title);
  // Let through after the log was last read: counted all the same, and the rule is no longer marked.
  await pi.bash("git push origin main");
  const [, after, again] = await pi.page("", "Rules for commands", "git push");
  assert.ok(after.options.some((row) => row.startsWith("git push   allow   ")), after.options.join("\n"));
  assert.ok(again.title.includes(text.page.commands.inLog(1, 1)), again.title);
  // Asked again: the page names the latest, also before the log is read again.
  await pi.bash("git push --force origin main");
  const [, , latest] = await pi.page("", "Rules for commands", "git push");
  assert.ok(latest.title.includes(text.page.commands.lastAsked("git push --force origin main")), latest.title);
});
