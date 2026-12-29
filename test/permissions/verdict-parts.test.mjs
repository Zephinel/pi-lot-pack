// The verdict on one call, part by part, each written out: the answers a question offers and what each stores, what it
// warns of, who is written down, where the call runs, and what an answer is still for when things changed. No gate and no screen: `verdict-answers.test.mjs` drives those.
import assert from "node:assert/strict";
import { test } from "node:test";

import { compare, failureVerdict, foldersNow, judgeCall, refreshItems, sessionOfferNow, takeInSandbox } from "../../src/permissions/verdict.ts";
import { failureDecision, startFor, wholeCallSummary } from "../../src/permissions/verdict-start.ts";
import { fakeEnvironment, rulesFor } from "./support/corpus-fixture.mjs";

const NO_SANDBOX = { level: "balanced", own: true, mac: false, enabled: false, live: false, paused: false, holdsAll: true, closesSecrets: false, useInPass: false, folders: false, readOnly: false, listed: false, belowClosed: () => false };
/** On a Mac with the switch off: a question offers to turn it on. */
const OFF = { ...NO_SANDBOX, mac: true };
const LIVE = { ...OFF, enabled: true, live: true };
const PROJECT = "/work/project", SKILL = ".agents/skills/x/SKILL.md", HOOK = ".git/hooks/pre-commit";
const LAUNCH = { source: "npm:a", schema: "1", builtin: false, parameters: { type: "object", properties: { task: { type: "string" } } } };
const UNSEEN = { ...fakeEnvironment(), search: { files: () => undefined, leavingOut: () => [] } };

const inputOf = (command, { box = NO_SANDBOX, occasion = "call", rules = {}, input = {}, call = { tool: "bash", input: { command, ...input } }, tools = [], version = 1, identity, look = () => false, count = () => 0, env = fakeEnvironment() } = {}) => ({
  call, occasion, box, identity, look, count, env, snapshot: { version, rules: { ...rulesFor(box.level), ...rules }, entries: [], tools, session: {} },
});
const verdict = (command, more) => judgeCall(inputOf(command, more));
const asked = (command, more) => verdict(command, more).rule.question();
const launch = (more) => verdict("", { call: { tool: "launch", input: { task: "t" } }, identity: LAUNCH, ...more });
const search = (more) => verdict("", { call: { tool: "grep", input: { pattern: "x", path: "." } }, identity: { source: "builtin", schema: "1", builtin: true, parameters: {} }, env: UNSEEN, ...more });
const choices = (items) => items.map((item) => item.choice);
const allow = (...prefix) => ({ type: "command", prefix, decision: "allow" });
const file = (path) => ({ type: "file", path: `${PROJECT}/${path}` });
const saves = (scope, ...rules) => rules.map((rule) => ({ scope, rule }));

// ---- The answers a question offers.

test("each question offers its answers in order, each with what it stores and for how long", () => {
  const once = { choice: "once" }, no = { choice: "deny" };
  const other = { type: "directory", path: "/other", access: "read-and-change" };
  // A command is remembered for the project, a folder for good, a protected file for the session.
  assert.deepEqual(asked("curl https://a.example").items, [once, { choice: "session", save: saves("session", allow("curl")) }, { choice: "always", save: saves("project", allow("curl")) }, no]);
  assert.deepEqual(asked("touch /other/x").items, [once, { choice: "session", save: saves("session", other) }, { choice: "always", save: saves("global", other) }, no]);
  assert.deepEqual(asked(`echo x > ${SKILL}`).items, [once, { choice: "session", save: saves("session", file(SKILL)) }, no]);
  assert.deepEqual(asked("sudo ls").items, [no, once]);
  // What needs both is offered both, each kept as its kind is.
  assert.deepEqual(asked("foo /other/x").items.slice(1, 3), [{ choice: "session", save: saves("session", allow("foo"), other) }, { choice: "always", save: [...saves("project", allow("foo")), ...saves("global", other)] }]);
  // A tool, for good; it can be looked at where that is offered. A command cannot.
  const tool = { type: "tool", tool: "launch", decision: "allow", pathFields: [], source: "npm:a", schema: "1" };
  assert.deepEqual(launch().rule.question().items, [once, { choice: "session", save: saves("session", tool) }, { choice: "always", save: saves("global", tool) }, no]);
  assert.deepEqual(choices(launch({ look: (name) => name === "launch" }).rule.question().items), ["once", "session", "always", "look", "deny"]);
  assert.deepEqual(choices(asked("curl https://a.example", { look: () => true }).items), ["once", "session", "always", "deny"]);
  // The scripts of two folders: one answer, which stores both.
  const scripts = (...folders) => [{ choice: "scripts", save: saves("project", ...folders.map((folder) => ({ type: "command", scripts: `${PROJECT}/${folder}`, decision: "allow" }))) }];
  const ofScripts = (command) => asked(command).items.filter((item) => item.choice === "scripts");
  assert.deepEqual(ofScripts("bash scripts/x.sh && bash tools/y.sh"), scripts("scripts", "tools"));
  assert.deepEqual(ofScripts("bash scripts/x.sh && bash scripts/y.sh"), scripts("scripts"));
});

test("a question that can only be allowed once offers nothing that lasts, and says what it would store: nothing", () => {
  for (const v of [verdict("foo .git"), verdict("foo .git", { box: LIVE, count: () => 2 }), verdict("mytool cat vault/p.txt", { rules: { directories: [{ path: PROJECT, access: "read-and-change" }, { path: `${PROJECT}/vault`, access: "blocked" }] } })]) {
    assert.equal(v.decision.once, true);
    const q = v.rule.question();
    assert.deepEqual([q.items, q.variablesOffered, q.rememberKeys, q.careful], [[{ choice: "once" }, { choice: "deny" }], false, undefined, true]);
  }
  // A rule of the user's that asks each time is not one of these: it is only never remembered.
  const each = asked("docker ps", { rules: { commands: [{ prefix: ["docker"], decision: "ask" }] } });
  assert.deepEqual([choices(each.items), each.offers, each.rememberKeys, each.careful], [["once", "deny"], [], undefined, false]);
  // What may name a password file, or a refused folder, is allowed once at most, protected configuration or not.
  const vault = { rules: { directories: [{ path: PROJECT, access: "read-and-change" }, { path: `${PROJECT}/vault`, access: "blocked" }] } };
  for (const q of [asked("eval :; echo x > .agents/skills/x/.env"), asked("mytool vault/.git/hooks/pre-commit", vault)]) assert.deepEqual(choices(q.items), ["once", "deny"]);
  // Nor is the command it runs offered in its place.
  assert.deepEqual(choices(asked("rtk foo a", { rules: { commands: [{ prefix: ["rtk"], decision: "ask" }] } }).items), ["once", "deny"]);
  assert.deepEqual([asked(`echo x > ${SKILL}`).rememberKeys, asked("sudo ls").rememberKeys], [[`${PROJECT}/${SKILL}`], undefined]);
  assert.equal(asked("foo /other/x").rememberKeys.length, 2);
});

test("a variable allowed twice before is offered for the list, before what is offered for the session, also when that is so only in the question's turn", () => {
  const twice = () => 2, never = () => 0;
  for (const [name, box, order] of [["a sandbox to turn on", OFF, ["once", "assignable", "sandbox", "deny"]], ["folders to allow", NO_SANDBOX, ["once", "assignable", "folders", "deny"]], ["neither", { ...NO_SANDBOX, mac: true, enabled: true }, ["once", "assignable", "deny"]]]) {
    const before = asked("MYVAR=1 OTHERVAR=1 ls", { box, count: never }), after = asked("MYVAR=1 OTHERVAR=1 ls", { box, count: twice });
    assert.deepEqual(before.unlisted, ["MYVAR", "OTHERVAR"]);
    assert.deepEqual(choices(after.items), order, name);
    assert.deepEqual(after.items[1], { choice: "assignable", names: ["MYVAR", "OTHERVAR"] }, name);
    assert.deepEqual(refreshItems(before, twice), after.items, `${name}: counted meanwhile`);
    assert.deepEqual(refreshItems(after, never), before.items, `${name}: no longer counted`);
    // One of the two only: the offer is for that one.
    const one = refreshItems(after, (variable) => (variable === "MYVAR" ? 2 : 1));
    assert.deepEqual([choices(one), one[1]], [order, { choice: "assignable", names: ["MYVAR"] }], name);
    // Nothing changed: the very same answers, so that nothing is drawn again.
    assert.equal(refreshItems(before, never), before.items);
    assert.equal(refreshItems(after, twice), after.items);
  }
  // Nothing of it where a yes is for once, or the no comes first.
  const dangerous = asked("sudo ls", { count: twice });
  assert.equal(refreshItems({ ...dangerous, unlisted: ["MYVAR"] }, twice), dangerous.items);
  assert.deepEqual(choices(asked("MYVAR=1 foo a", { count: twice }).items), ["once", "folders", "deny"], "a line that would be asked about anyway offers no variable");
});

test("what is offered for the session: the sandbox where it can be turned on, the folders where there is none, only for what it would take over", () => {
  const offered = (command, box, more) => { const v = verdict(command, { box, ...more }); return [v.rule.question().items.find((item) => item.choice === "sandbox" || item.choice === "folders")?.choice, sessionOfferNow(v, box)]; };
  assert.deepEqual(offered("foo a", OFF), ["sandbox", "sandbox"]);
  assert.deepEqual(offered("foo a", NO_SANDBOX), ["folders", "folders"]);
  // Without a sandbox nothing keeps a command from the network, alone or beside another; one that is turned on does.
  for (const command of ["curl https://a.example", "foo a && curl https://a.example"]) assert.deepEqual([offered(command, NO_SANDBOX)[1], offered(command, OFF)[1]], [undefined, "sandbox"], command);
  // On a Mac with the switch on, it is starting, paused or failed: the question offers neither.
  assert.deepEqual(offered("foo a", { ...OFF, enabled: true }), [undefined, undefined]);
  for (const box of [OFF, NO_SANDBOX]) {
    for (const part of [{ own: false }, { folders: true }, { readOnly: { network: true } }, { listed: true }, { holdsAll: false }]) assert.deepEqual(offered("foo a", { ...box, ...part }), [undefined, undefined], JSON.stringify(part));
    assert.deepEqual(offered("foo a", box, { input: { outsideSandbox: true } }), [undefined, undefined]);
    assert.deepEqual(offered("foo a", box, { occasion: "model" }), [undefined, undefined]);
  }
  // You Shall Pass, chosen while the question is open: nothing is to be turned on for it.
  for (const box of [OFF, NO_SANDBOX]) assert.equal(sessionOfferNow(verdict("foo a", { box }), { ...box, level: "pass" }), undefined);
});

test("the folders allowed for the session settle what they would take over, and nothing else", () => {
  const box = { ...NO_SANDBOX, folders: true };
  const settled = (command, part = {}, more = {}) => { const now = { ...box, ...part }; return foldersNow(verdict(command, { box: now, ...more }), now); };
  assert.equal(settled("foo a"), true);
  assert.equal(verdict("foo a", { box }).rule.resolution.kind, "folders");
  for (const command of ["ls", "sudo ls", "cat .env", "curl https://a.example", "foo a && curl https://a.example", `echo x > ${SKILL}`, "git push"]) assert.equal(settled(command), false, command);
  assert.deepEqual([settled("foo a", { live: true }), settled("foo a", { own: false }), settled("foo a", { readOnly: { network: true } }), settled("foo a", {}, { input: { outsideSandbox: true } })], [false, false, false, false]);
});

// ---- What a question says.

test("a question warns of what sets it apart from an ordinary one, by its reason, and of nothing else", () => {
  const refused = { rules: { directories: [{ path: PROJECT, access: "read-and-change" }, { path: `${PROJECT}/vault`, access: "blocked" }] } };
  const warned = [
    ["dangerous-command", verdict("sudo ls")], ["protected-config", verdict(`echo x > ${SKILL}`)], ["protected-use", verdict(`foo ${SKILL}`, { box: LIVE })],
    ["secret-guess", verdict("mytool cat vault/p.txt", refused)], ["deny-rule-guess", verdict("todo add rm the old branch", { rules: { commands: [{ prefix: ["rm"], decision: "deny" }] } })], ["unseen-search", search()],
  ];
  for (const [reason, v] of warned) assert.deepEqual([v.decision.reason, v.rule.question().warning], [reason, reason]);
  for (const v of [verdict("foo a"), verdict("touch /other/x"), verdict("curl https://a.example"), launch(), verdict("docker ps", { rules: { commands: [{ prefix: ["docker"], decision: "ask" }] } })]) assert.equal(v.rule.question().warning, undefined, v.decision.reason);
  assert.deepEqual(warned.map(([, v]) => v.rule.question().unseen), [false, false, false, false, false, true]);
});

test("who is asked, and whether a no pauses the sandbox", () => {
  assert.deepEqual([asked("foo a").speaker, asked("sudo ls").speaker, asked("foo a", { occasion: "changed" }).speaker, asked("foo a", { occasion: "model" }).speaker], ["delegate-first", "human", "human", "human"]);
  assert.deepEqual([asked("foo a").askedAgain, asked("foo a", { occasion: "changed" }).askedAgain, asked("foo a", { occasion: "model-changed" }).askedAgain], [false, true, true]);
  // A no to the model's request to run a command outside means "stay in it". A tool has no such request, whatever it calls its inputs.
  assert.equal(asked("foo a", { box: LIVE, input: { outsideSandbox: true } }).pauseOnNo, false);
  assert.equal(asked("foo a", { box: LIVE }).pauseOnNo, true);
  assert.equal(launch({ call: { tool: "launch", input: { task: "t", outsideSandbox: true } } }).rule.question().pauseOnNo, true);
});

test("who decided is written down: the mode, a rule of the user's, or the usual rules", () => {
  const by = (command, more) => { const { rule } = verdict(command, more); return [rule.kind, rule.by, rule.how, rule.secret]; };
  const rule = (decision) => ({ rules: { commands: [{ prefix: ["foo"], decision }] } }), strict = { box: { ...NO_SANDBOX, level: "strict" } }, pass = { box: { ...NO_SANDBOX, level: "pass" } };
  assert.deepEqual(by("ls"), ["allow", "default", undefined, undefined]);
  assert.deepEqual(by("foo a", rule("allow")), ["allow", "rule", undefined, undefined]);
  assert.deepEqual(by("foo a", pass), ["allow", "pass", undefined, undefined]);
  // In Strict, only what would otherwise be asked about is Strict's refusal.
  assert.deepEqual(by("foo a", strict), ["deny", "default", "strict", false]);
  assert.deepEqual(by("foo a", { ...strict, ...rule("deny") }), ["deny", "rule", "rule", false]);
  assert.deepEqual(by("cat .env", strict), ["deny", "default", "rule", true]);
});

test("a tool whose parameters changed is said to have changed, only where that is why it is asked about", () => {
  const rule = { tool: "launch", decision: "allow", source: "npm:a", schema: "0", params: ["old"] };
  const said = (v) => [v.decision.reason, v.schemaChanged, v.allowedWith];
  assert.deepEqual(said(launch({ tools: [rule] })), ["no-tool-rule", true, ["old"]]);
  assert.deepEqual(said(launch({ tools: [{ ...rule, schema: "1" }], rules: { tools: [{ tool: "launch", decision: "allow" }] } })), ["user-allow-rule", false, undefined]);
  // Another tool's rule says nothing of this one, nor does one that refuses.
  assert.deepEqual(said(launch({ tools: [{ ...rule, tool: "other" }] })), ["no-tool-rule", false, undefined]);
  const secret = launch({ call: { tool: "launch", input: { task: ".env" } }, tools: [rule] });
  assert.notEqual(secret.decision.reason, "no-tool-rule", secret.decision.reason);
  assert.deepEqual([secret.schemaChanged, secret.allowedWith], [false, undefined]);
});

test("a call whose input is not what its tool takes is judged, and never fails here", () => {
  for (const input of [undefined, null, {}, { command: 5 }]) for (const box of [NO_SANDBOX, OFF, LIVE, { ...LIVE, level: "pass" }]) {
    const v = verdict("", { box, call: { tool: "bash", input } });
    assert.equal(v.rule.kind, box.level === "pass" ? "allow" : "ask");
    assert.equal(v.binding(box, undefined).kind, box === LIVE ? "inside" : "unbound", JSON.stringify(input));
    if (v.rule.kind === "ask") assert.equal(v.rule.question().notice, "none");
  }
});

test("an error of ours becomes a question that nobody but the user answers, and says what failed", () => {
  for (const [tool, reason] of [["bash", "no-command-rule"], ["launch", "no-tool-rule"]]) {
    const decision = failureDecision({ tool, input: {} }, new Error("the reason"));
    assert.deepEqual(decision, { kind: "ask", reason, detail: "internal error: the reason", facts: { tool, paths: [], commands: [], scriptsAsked: [], network: false }, delegable: false });
    assert.equal(failureDecision({ tool, input: {} }, "text").detail, "internal error: text");
    const v = failureVerdict({ tool, input: {} }, decision, inputOf("").snapshot, NO_SANDBOX, () => false, () => 0), q = v.rule.question();
    assert.deepEqual([v.occasion, v.entries, q.speaker, q.consultable, choices(q.items)], ["call", [], "human", false, ["once", "deny"]]);
  }
});

test("a call in words: its command, else its tool with the first path", () => {
  const facts = (tool, ...paths) => ({ tool, paths: paths.map((raw) => ({ raw })), commands: [], network: false });
  assert.equal(wholeCallSummary({ tool: "bash", input: { command: "  foo a\n" } }, facts("bash")), "foo a");
  assert.equal(wholeCallSummary({ tool: "launch", input: { command: "foo a" } }, facts("launch", "x.txt")), "launch x.txt");
  for (const input of [undefined, null, {}, { command: 5 }]) assert.equal(wholeCallSummary({ tool: "bash", input }, facts("bash")), "bash");
});

// ---- Where a call runs.

test("a guessed use of a protected file keeps the command in the sandbox; a change of it that shows does not", () => {
  const says = (command, more) => { const v = verdict(command, { box: LIVE, ...more }), q = v.rule.question(); return [q.notice, v.decision.facts.held === true, v.binding(LIVE).kind]; };
  assert.deepEqual(says(`foo ${SKILL}`), ["none", true, "inside"]);
  assert.deepEqual(says(`echo x > ${SKILL}`), ["outside", false, "outside"]);
  // A folder on the way to one, or a change of another beside it: nothing is held, and the question is about the change.
  assert.deepEqual(says("foo .git"), ["outside", false, "outside"]);
  assert.deepEqual(says(`foo ${SKILL} && echo x > ${HOOK}`), ["outside", false, "outside"]);
  assert.deepEqual(says("foo a"), ["none", false, "inside"]);
  // Changes that the user allowed for this session, and files the sandbox itself keeps closed, are no reason to leave it.
  const agreed = { rules: { configExceptions: [`${PROJECT}/${SKILL}`] } };
  assert.deepEqual(says(`foo ${SKILL}`, agreed), ["none", false, "inside"]);
  assert.equal(verdict(`foo ${SKILL}`, { box: LIVE, ...agreed }).rule.resolution.kind, "sandbox");
  assert.deepEqual(says("foo .vscode/x.json"), ["none", false, "inside"]);
  assert.equal(verdict("foo .vscode/x.json", { box: LIVE }).rule.resolution.kind, "sandbox");
  // With no sandbox that runs, such a file is where a sandbox would not let it write: the folders do not settle it.
  assert.equal(sessionOfferNow(verdict("foo .vscode/x.json"), NO_SANDBOX), undefined);
});

test("a question says that a call stays in only where it would leave, and that it runs in the sandbox only where it does", () => {
  const says = (command, part = {}, more) => { const q = asked(command, { box: { ...LIVE, ...part }, ...more }); return [q.notice, q.kept, q.contained]; };
  const set = { readOnly: { network: true } };
  assert.deepEqual([says("foo a"), says("foo a", set), says("foo a", {}, { input: { outsideSandbox: true } }), says("foo a", set, { input: { outsideSandbox: true } })], [["none", false, true], ["none", false, true], ["outside", false, false], ["none", true, true]]);
  assert.deepEqual([says("git push"), says("git push", set)], [["outside", false, false], ["none", true, true]]);
  // Another extension's bash runs where that puts it, whatever this sandbox is.
  assert.deepEqual([says("git push", { own: false }), says("foo a", { own: false }, { input: { outsideSandbox: true } })], [["none", false, false], ["none", false, false]]);
});

test("the sandbox takes over only a question", () => {
  const taken = (command, box = LIVE, more) => takeInSandbox(verdict(command, { box, ...more }), box);
  assert.deepEqual(taken("foo a"), { kind: "inside", writes: [] });
  assert.deepEqual(taken("curl https://a.example"), { kind: "inside", writes: [] });
  for (const command of ["ls", "sudo ls", "cat .env", "git push"]) assert.equal(taken(command), undefined, command);
  for (const part of [{ own: false }, { live: false }, { paused: true }, { holdsAll: false }, { listed: true }]) assert.equal(taken("foo a", { ...LIVE, ...part }), undefined, JSON.stringify(part));
  assert.equal(taken("foo a", LIVE, { input: { outsideSandbox: true } }), undefined);
  assert.deepEqual(taken("foo a", { ...LIVE, readOnly: { network: false } }), { kind: "inside", writes: [], limit: { network: false } });
  // A removal in /tmp keeps its question, also where another part of the line only writes the same file.
  const shared = { rules: { directories: [{ path: PROJECT, access: "read-and-change" }, { path: "/tmp", access: "read-and-change", shared: true }] } };
  assert.notEqual(taken("rtk touch /tmp/x", LIVE, shared), undefined);
  for (const command of ["rm /tmp/x", "foo a && rm /tmp/x && rtk touch /tmp/x", "rtk touch /tmp/x && rm /tmp/x"]) assert.equal(taken(command, LIVE, shared), undefined, command);
  // In a read-only tool set, a line not read whole goes in too: what it only lists is not taken for more.
  assert.deepEqual(taken("cd .git && foo $X", { ...LIVE, readOnly: { network: true } }), { kind: "inside", writes: [], limit: { network: true } });
});

test("in You Shall Pass a command is not judged as held by the sandbox, and the log says what would have been asked", () => {
  for (const useInPass of [false, true]) assert.deepEqual([verdict(`foo ${HOOK}`, { box: { ...LIVE, level: "pass", useInPass } }).decision.detail, verdict(`foo ${HOOK}`, { box: LIVE }).decision.reason], ["you shall pass: protected-config", "protected-use"]);
});

test("where a call that is let through runs, by the sandbox of then and what its question said", () => {
  const bound = (command, box, told, more) => verdict(command, { box, ...more }).binding(box, told);
  const outside = (consented) => ({ kind: "outside", consented }), unbound = { kind: "unbound" };
  // Another tool than bash has no place to run.
  assert.deepEqual(launch({ box: LIVE }).binding(LIVE, undefined), unbound);
  // Nobody was asked: only a command on the user's list was agreed to.
  assert.deepEqual([bound("git push", LIVE, undefined), bound("git push", LIVE, true), bound("ls", { ...LIVE, listed: true }, undefined)], [outside(false), outside(true), outside(true)]);
  // Told that it runs outside: outside of what is there. With nothing there, it runs as any command does.
  assert.deepEqual([bound("ls", NO_SANDBOX, true), bound("ls", { ...NO_SANDBOX, closesSecrets: true }, true), bound("ls", { ...LIVE, own: false }, true)], [unbound, outside(true), unbound]);
  // Told that it does not: it stays in, whatever it does.
  assert.deepEqual(bound("git push", LIVE, false), { kind: "inside", writes: [] });
  const pass = { ...LIVE, level: "pass" };
  assert.deepEqual([bound("ls", pass), bound("ls", { ...pass, listed: true }), bound("ls", pass, undefined, { input: { outsideSandbox: true } })], [unbound, outside(true), outside(false)]);
});

test("in the sandbox, a call may write where its question said: outside the folders, or in one that is only read", () => {
  const writes = (command, access = "read-and-change") => verdict(command, { box: LIVE, rules: { directories: [{ path: PROJECT, access }] } }).binding(LIVE).writes;
  assert.deepEqual(writes("touch a.txt && touch /other/x"), ["/other/x"]);
  assert.deepEqual(writes("touch a.txt && touch /other/x", "read-only"), [`${PROJECT}/a.txt`, "/other/x"]);
  assert.deepEqual(writes("cat a.txt /other/x", "read-only"), []);
});

test("a command said to run outside that nobody agreed to keeps the refused folders closed, one nobody spoke of too, and one bound inside never runs outside", () => {
  const start = (binding, box = LIVE) => startFor(binding, box, true, false).kind;
  assert.deepEqual([start({ kind: "outside", consented: false }), start({ kind: "outside", consented: true })], ["refused-profile", "host"]);
  assert.equal(startFor({ kind: "unbound", consented: true }, { ...NO_SANDBOX, level: "pass" }, false, false).kind, "refused-profile");
  assert.deepEqual([start({ kind: "inside", writes: [] }), start({ kind: "inside", writes: [] }, { ...NO_SANDBOX, level: "pass" })], ["inside", "not-started"]);
});

// ---- An answer that comes when things changed.

test("what an answer is still for, when the rules changed before it came", () => {
  const yes = (choice, by = "user") => ({ choice, by }), old = verdict("foo a");
  const holds = (now, answer, phase = "answer", from = old) => compare(from, now, phase, answer);
  const rule = (decision, ...prefix) => verdict("foo a", { rules: { commands: [{ prefix, decision }] } });
  // Allowed meanwhile: any yes is still one. Refused meanwhile: only the user's own yes to this question, not one given for later.
  for (const choice of ["once", "session", "always"]) assert.equal(holds(rule("allow", "foo"), yes(choice)), true, choice);
  const denied = rule("deny", "foo");
  assert.deepEqual([holds(denied, yes("once")), holds(denied, yes("once", "delegate")), holds(denied, yes("once"), "replay")], [true, false, false]);
  // A rule that asks each time offers nothing to remember any more: a yes for once holds, one for longer does not.
  const each = rule("ask", "foo");
  assert.deepEqual(["once", "sandbox", "session", "always"].map((choice) => holds(each, yes(choice))), [true, true, false, false]);
  // It would store less than the question said: it holds. More, or something else: it does not.
  const open = { directories: [{ path: PROJECT, access: "read-and-change" }, { path: "/other", access: "read-and-change" }] };
  const both = verdict("foo /other/x"), less = verdict("foo /other/x", { rules: open });
  for (const choice of ["session", "always"]) assert.deepEqual([holds(less, yes(choice), "answer", both), holds(both, yes(choice), "answer", less), holds(both, yes("once"), "answer", less)], [true, false, true], choice);
  // A call that nobody was asked about has no answer.
  for (const command of ["ls", "cat .env"]) assert.equal(compare(verdict(command), verdict(command), "answer", yes("once")), false, command);
  // A question about to be shown, or that Approve for me answers, is for the rules it was judged by.
  const later = verdict("foo a", { version: 2 });
  assert.deepEqual(["show", "delegate", "answer", "replay"].map((phase) => holds(later, yes("once"), phase)), [false, false, true, true]);
});

test("the same judgement serves another occasion, and names the call by all it does", () => {
  const v = verdict("foo a.txt && bar b");
  assert.equal(v.forOccasion("call"), v);
  assert.equal(v.forOccasion("changed").rule.question().askedAgain, true);
  const [paths, commands] = JSON.parse(v.terms().object);
  assert.deepEqual([paths.map(([, path]) => path), commands], [v.decision.facts.paths.map((path) => path.resolved), [["foo", "a.txt"], ["bar", "b"]]]);
  assert.ok(paths.some(([, path]) => path === `${PROJECT}/a.txt`));
});
