// What an answer does, with the gate driven directly: each call has a context, a signal and a sandbox of its own that the
// test changes at a chosen moment. That an answer is for the call that was shown and a saved rule for those it covers, what
// holds when things changed before the answer was given, and that every call is recorded by its own id.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";

import { remembered, text } from "../../extensions/permissions/copy.ts";
import { TypingUnknown } from "../../extensions/shared/typing.ts";
import { createGate } from "../../extensions/permissions/gate.ts";
import { blocked, toModel } from "../../extensions/permissions/model-copy.ts";
import { question } from "../../extensions/permissions/question.ts";
import { edit, mergeToolRules } from "../../src/permissions/rules/model.ts";
import { startFor } from "../../src/permissions/verdict-start.ts";
import { closedGuesses, compare, foldersNow, judgeCall, sessionOfferNow } from "../../src/permissions/verdict.ts";
import { settled, until } from "../support/time.mjs";
import { DEFAULT_ASSIGNABLE } from "../../src/permissions/evaluate/variables.ts";
import { PROJECT, fakeEnvironment, rulesFor } from "./support/corpus-fixture.mjs";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { putSandbox } from "./support/settings.mjs";

const PLACE = { project: "/work" };
const NO_SANDBOX = { level: "balanced", own: true, mac: false, enabled: false, live: false, paused: false, holdsAll: true, closesSecrets: false, useInPass: false, folders: false, readOnly: false, listed: false, belowClosed: () => false };
const LIVE = { ...NO_SANDBOX, mac: true, enabled: true, live: true };
/** On a Mac with the switch off: a question offers to turn it on. */
const OFF = { ...NO_SANDBOX, mac: true };

/** A gate and all it is told. `respond(request, n)` answers the nth question, from 1; `without`: what it is not told, by name; `written`: when a save is said to be done. */
function world({ box = NO_SANDBOX, respond = () => "once", activate, without = [], written = Promise.resolve(), ...more } = {}) {
  const w = {
    version: 1, level: "balanced", directories: [{ path: "/work", access: "read-and-change" }], commands: [], secrets: [], files: [], entries: [], tools: [], assignable: undefined, paused: undefined,
    temporary: ["/shared"], delivered: 0, box, stale: 0, judged: 0,
    shown: [], saved: [], records: {}, log: [], notes: [], denied: [], names: [], activated: [],
  };
  const rules = {
    current: () => ({ version: w.version, paused: w.paused, rules: { level: w.level, directories: w.directories, secrets: w.secrets, secretExceptions: [], configPaths: [".agents/skills/**"], configExceptions: w.files, commands: w.commands, tools: mergeToolRules(w.tools), ...(w.assignable ? { assignable: w.assignable } : {}) }, entries: w.entries, tools: w.tools, session: {} }),
    checkStale() { w.stale++; },
    // As the real store: it holds when this returns, and is said to be saved later.
    apply(change) {
      w.saved.push(change);
      for (const one of [change].flat()) {
        if (one.kind === "assignable") { w.assignable = [...(w.assignable ?? DEFAULT_ASSIGNABLE), ...one.add]; continue; }
        const rule = one.rule.type === "command" ? { id: `saved ${w.saved.length}`, ...one.rule } : one.rule;
        edit(w, one.kind, rule);
        w.entries = [...w.entries, { scope: one.scope, rule: one.rule, ...(rule.id ? { id: rule.id } : {}) }];
      }
      w.version++;
      return written.then(() => ({ saved: true }));
    },
  };
  const told = {
    rules, log: { record: (entry) => { w.log.push(entry); return entry; } }, onRecorded: () => {}, message: () => 0, delivered: () => w.delivered,
    // Asked once for each judgement.
    catalog: { identify: () => { w.judged++; return undefined; } },
    environment: (cwd) => ({ cwd, home: "/homes/u", realpath: (path) => path, temporary: w.temporary }),
    responders: [async (request) => {
      w.shown.push(request);
      const given = await respond(request, w.shown.length, w);
      return typeof given === "string" ? { choice: given, by: "user" } : given;
    }],
    box: () => ({ ...w.box, level: w.level }),
    record: (id, binding) => { w.records[id] ??= binding; },
    activate: async (choice, event) => { w.activated.push([choice, event.toolCallId]); return activate ? activate(choice, event, w) : { ...w.box, level: w.level }; },
    whyNotRun: () => text.sandbox.gone,
    onNote: (event, _call, note) => w.notes.push([event.toolCallId, note]),
    onDenied: (event) => w.denied.push(event.toolCallId),
    assignable: { count: (name) => w.names.filter((one) => one === name).length, add: (names) => w.names.push(...names) },
    ...more,
  };
  for (const name of without) delete told[name];
  w.gate = createGate(told);
  w.call = (id, command, more = {}, context = {}) => w.gate.check({ toolName: "bash", input: { command, ...more }, toolCallId: id }, { cwd: "/work", hasUI: true, ...context }, PLACE);
  /** The user's answers in the log, by call. */
  w.answers = () => Object.fromEntries(w.log.filter((entry) => entry.answer !== undefined).map((entry) => [entry.call, `${entry.outcome} ${entry.answer}`]));
  return w;
}
const ran = (result) => (result === undefined ? "runs" : "blocked");

test("three calls: a rule that the user saves lets those it covers run unasked, and the one that does more is asked about", async () => {
  // What the third still asks for, a file at the top of the home folder, no rule is offered for.
  const w = world({ respond: (request) => ({ choice: request.options.some((option) => option.choice === "always") ? "always" : "once", by: "user", note: `about ${request.id}` }) });
  const results = await Promise.all([w.call("a", "foo a"), w.call("b", "foo b"), w.call("c", "foo ~/x.txt")]);
  assert.deepEqual(results.map(ran), ["runs", "runs", "runs"]);
  assert.deepEqual(w.shown.map((request) => request.summary), ["foo a", "foo ~/x.txt"]);
  // The user answered about two; the rule decided the other, which has no answer and no note.
  assert.deepEqual(w.answers(), { a: "allow always", c: "allow once" });
  assert.deepEqual(w.log.filter((entry) => entry.call === "b").map(({ outcome, by }) => [outcome, by]), [["allow", "rule"]]);
  assert.deepEqual(w.notes, [["a", "about a"], ["c", "about c"]]);
  assert.equal(w.saved.filter(({ rule }) => rule.type === "command" && rule.prefix.join(" ") === "foo").length, 1, JSON.stringify(w.saved));
});

test("three calls: the one that Pi stopped does not run, and what the user saves with the next one shown serves the others", async () => {
  for (const stopped of [0, 1, 2]) {
    const signals = [0, 1, 2].map(() => new AbortController());
    const w = world({ respond: (request) => { signals[stopped].abort(); return { choice: "always", by: "user", note: `about ${request.id}` }; } });
    const results = await Promise.all(["foo a", "foo b", "foo c"].map((command, at) => w.call(`${at}`, command, {}, { signal: signals[at].signal })));
    assert.deepEqual(results.map(ran), [0, 1, 2].map((at) => (at === stopped ? "blocked" : "runs")), `${stopped}`);
    const shown = stopped === 0 ? ["0", "1"] : ["0"], answered = shown.at(-1);
    assert.deepEqual(w.shown.map((request) => request.id), shown);
    assert.deepEqual(w.answers(), { [stopped]: "deny cancel", [answered]: "allow always" });
    // Nobody said no, and what a stopped call would have saved is not saved.
    assert.deepEqual([w.denied, w.saved.length, w.notes], [[], 1, [[answered, `about ${answered}`]]], `${stopped}`);
  }
});

test("a rule holds for the next in line before anybody is told that it was saved", async () => {
  const { promise: written, resolve: done } = Promise.withResolvers();
  const w = world({ written, respond: () => "session" });
  assert.deepEqual((await Promise.all([w.call("a", "foo a"), w.call("b", "foo b")])).map(ran), ["runs", "runs"]);
  assert.deepEqual([w.shown.length, w.log.at(-1).by], [1, "rule"]);
  done();
});

test("a variable is counted for each call the user allows, and the offer to list it comes with what was counted", async () => {
  const w = world({ respond: (request) => (request.options.some((option) => option.choice === "assignable") ? "assignable" : "once") });
  await Promise.all([w.call("a", "MYVAR=1 ls"), w.call("b", "MYVAR=1 ls")]);
  assert.deepEqual([w.shown.length, w.names], [2, ["MYVAR", "MYVAR"]]);
  // The third offers it, and what it offers it saves; the list then settles the calls behind it.
  await Promise.all([w.call("c", "MYVAR=1 ls"), w.call("d", "MYVAR=1 cat a.txt")]);
  const offered = (one) => one.shown.map((request) => request.options.some((option) => option.choice === "assignable"));
  assert.deepEqual(offered(w), [false, false, true]);
  assert.deepEqual([w.saved, w.log.at(-1).call, w.log.at(-1).outcome], [[{ kind: "assignable", add: ["MYVAR"] }], "d", "allow"]);
  // Three in line: what the first two are allowed counts for the third, whose question was made before.
  const line = world();
  await Promise.all([line.call("a", "MYVAR=1 ls"), line.call("b", "MYVAR=1 ls"), line.call("c", "MYVAR=1 cat a.txt")]);
  assert.deepEqual(offered(line), [false, false, true]);
});

test("turned on for the session, the sandbox runs the call that was shown and takes over those that wait, each by its own id", async () => {
  for (const [name, commands] of [["different calls", ["foo a", "foo b"]], ["the same call", ["foo a", "foo a"]]]) {
    const w = world({ box: OFF, respond: () => "sandbox", activate: (_choice, _event, now) => { now.box = LIVE; return { ...LIVE }; } });
    const results = await Promise.all(commands.map((command, at) => w.call(`${at}`, command)));
    assert.deepEqual(results.map(ran), ["runs", "runs"], name);
    assert.equal(w.shown.length, 1, name);
    assert.deepEqual([w.answers(), w.log.at(-1).call, w.log.at(-1).by], [{ 0: "allow sandbox" }, "1", "sandbox"], name);
    assert.deepEqual(w.records, { 0: { kind: "inside", writes: [] }, 1: { kind: "inside", writes: [] } }, name);
    assert.deepEqual(w.activated, [["sandbox", "0"]], name);
  }
});

test("a sandbox that does not start runs none of the calls, and the model is told why; a stop meanwhile comes first", async () => {
  const w = world({ box: OFF, respond: () => "sandbox" });
  const results = await Promise.all([w.call("a", "foo a"), w.call("b", "foo b")]);
  assert.deepEqual(results, [0, 1].map(() => ({ block: true, reason: text.sandbox.notRun(text.sandbox.gone) })));
  assert.deepEqual([w.records, w.answers(), w.shown.length], [{}, { a: "deny sandbox", b: "deny sandbox" }, 2], "each was asked about, as it is still offered");
  const stop = new AbortController();
  const other = world({ box: OFF, respond: () => "sandbox", activate: () => { stop.abort(); return { ...OFF }; } });
  const result = await other.call("a", "foo a", {}, { signal: stop.signal });
  assert.doesNotMatch(result.reason, /sandbox/);
  assert.deepEqual(other.answers(), { a: "deny cancel" });
  // One that starts but no longer takes the call (it cannot hold a rule, or was paused) does not run it either.
  for (const part of [{ holdsAll: false }, { paused: true }]) {
    const changed = world({ box: OFF, respond: () => "sandbox", activate: () => ({ ...LIVE, ...part }) });
    assert.deepEqual([await changed.call("a", "foo a"), changed.records], [{ block: true, reason: text.sandbox.notRun(text.sandbox.gone) }, {}]);
  }
  // What fails while it is put in place is an error of ours, never a run.
  const failing = world({ box: OFF, respond: () => "sandbox", activate: () => { throw new Error("no"); } });
  assert.deepEqual(await failing.call("a", "foo a"), { block: true, reason: text.entry.cannotJudge });
});

test("an answer for the session that is no longer offered when it is given is not used: the question comes anew without it", async () => {
  const w = world({ box: OFF, respond: (_request, n, now) => { if (n > 1) return "once"; now.box = { ...OFF, listed: true }; return "sandbox"; } });
  assert.equal(await w.call("a", "foo a"), undefined);
  assert.deepEqual(w.shown.map((request) => request.options.some((option) => option.choice === "sandbox")), [true, false]);
  assert.deepEqual([w.activated, w.answers()], [[], { a: "allow once" }]);
});

test("allowed for the session where no sandbox can run: the calls that wait run, and later ones are not asked about", async () => {
  const w = world({ respond: () => "folders", activate: (_choice, _event, now) => { now.box = { ...NO_SANDBOX, folders: true }; return now.box; } });
  assert.deepEqual((await Promise.all([w.call("a", "foo a"), w.call("b", "foo b")])).map(ran), ["runs", "runs"]);
  assert.equal(await w.call("c", "bar c"), undefined);
  assert.equal(w.shown.length, 1);
  assert.deepEqual([w.log.at(-1).reason, w.log.at(-1).by], ["session-folders", "rule"]);
});

test("where a call runs is read when it is let through: another level, a sandbox that is gone, a side the question said", async () => {
  const outside = { outsideSandbox: true };
  for (const [name, change, input, expected, questions = 1] of [
    ["nothing changed", () => undefined, {}, { kind: "inside", writes: ["/other/x.txt"] }],
    ["said to run outside", () => undefined, outside, { kind: "outside", consented: true }],
    // The rules allow it by then: the question's word holds, and nobody agreed to a run outside in You Shall Pass.
    ["You Shall Pass", (w) => { w.level = "pass"; }, outside, { kind: "outside", consented: false }],
    // The question spoke of a sandbox that is there no more: asked anew.
    ["the sandbox stopped", (w) => { w.box = { ...LIVE, live: false }; }, {}, { kind: "unbound" }, 2],
  ]) {
    const w = world({ box: LIVE, respond: (_request, n, now) => { if (n === 1) change(now); return "once"; } });
    assert.equal(await w.call("a", "foo > /other/x.txt", input), undefined, name);
    assert.deepEqual([w.records.a, w.shown.length], [expected, questions], name);
  }
});

test("the user's yes holds over a refusal saved meanwhile, never over a secret or settings that cannot be read", async () => {
  const yesAfter = async (change) => { const w = world({ respond: (_request, _n, now) => { change(now); now.version++; return "once"; } }); return { w, result: await w.call("a", "foo a.key") }; };
  const denied = await yesAfter((w) => { w.commands = [{ prefix: ["foo"], decision: "deny" }]; });
  assert.deepEqual([denied.result, denied.w.answers()], [undefined, { a: "allow once" }]);
  const secret = await yesAfter((w) => { w.secrets = ["*.key"]; });
  assert.deepEqual([ran(secret.result), secret.w.log.at(-1).reason], ["blocked", "secret-path"]);
  const paused = await yesAfter((w) => { w.paused = "unreadable"; });
  assert.deepEqual(paused.result, { block: true, reason: text.entry.paused("unreadable") });
});

test("a yes that no longer fits is asked about again, with one more judgement and no second one for the new question", async () => {
  const w = world({ box: LIVE, respond: (_request, n, now) => { if (n === 1) { now.before = now.judged; now.box = { ...LIVE, live: false }; } else now.after = now.judged; return "once"; } });
  assert.equal(await w.call("a", "foo > /other/x.txt"), undefined);
  assert.equal(w.shown.length, 2);
  assert.match(w.shown[1].warning, new RegExp(text.prompt.askedAgain));
  // The answer's check, and the new question's turn.
  assert.equal(w.after - w.before, 2);
});

/** A gate whose Approve for me refuses what it is asked. */
const refusing = (more) => world({ delegate: async () => ({ verdict: "refuse", judgement: { model: "m", would: "ask", flagged: ["no_loss"], bar: {}, evidence: {}, ms: 1 } }), ...more });
const REMOVAL = "rm -rf /shared/build";

test("the model asks the user: allowed, the very same call runs once, until the next message, and its note goes to the model", async () => {
  const w = refusing({ box: LIVE, respond: () => ({ choice: "once", by: "user", note: "only this" }) });
  const input = { outsideSandbox: true, outsideReason: "It needs the host." };
  assert.equal(ran(await w.call("a", "foo a", input)), "blocked");
  assert.equal(w.shown.length, 0);
  assert.equal(await w.gate.approve("a", "It is\nthe task.", { cwd: "/work", hasUI: true }, PLACE), toModel.approval.allowed("only this"));
  assert.deepEqual([w.notes, w.shown[0].careful, w.shown[0].delegable], [[], true, false]);
  assert.match(w.shown[0].said, /It is the task\./);
  // Only the retry gets a place to run.
  assert.deepEqual(w.records, {});
  assert.equal(await w.call("b", "foo a", { ...input, outsideReason: "Other words." }), undefined);
  assert.deepEqual(w.records.b, { kind: "outside", consented: true });
  assert.equal(w.shown.length, 1);
  // Used up: refused again, it goes to the user at once.
  await w.call("c", "foo a", input);
  assert.equal(w.shown.length, 2);
  // Another call, or another message, and the yes does not count.
  const later = refusing();
  await later.call("a", "foo a");
  await later.gate.approve("a", "", { cwd: "/work", hasUI: true }, PLACE);
  assert.equal(ran(await later.call("b", "foo b")), "blocked", "another call");
  later.delivered++;
  await later.call("c", "foo a");
  assert.equal(later.shown.length, 2, "asked again after a message");
});

test("the model asks about a call that is dangerous by then: asked as the model's; one that becomes so while open is a question of its own", async () => {
  const w = refusing({ respond: () => "once" });
  assert.equal(ran(await w.call("a", REMOVAL)), "blocked");
  w.temporary = [];
  assert.equal(await w.gate.approve("a", "Needed.", { cwd: "/work", hasUI: true }, PLACE), toModel.approval.allowed(undefined));
  assert.deepEqual([w.shown.length, w.shown[0].category, w.shown[0].careful], [1, "dangerous", true]);
  assert.match(w.shown[0].said, /Needed\./);
  // A yes to a dangerous call is for that call only: the same one made again is asked about.
  await w.call("b", REMOVAL);
  assert.equal(w.shown.length, 2);

  const open = refusing({ respond: (_request, n, now) => { if (n === 1) { now.temporary = []; now.version++; } return "once"; } });
  await open.call("a", REMOVAL);
  await open.gate.approve("a", "Needed.", { cwd: "/work", hasUI: true }, PLACE);
  assert.deepEqual(open.shown.map((request) => request.category), ["path", "dangerous"]);
  assert.match(open.shown[1].warning, new RegExp(text.prompt.askedAgain));
  assert.equal(open.shown[1].said, undefined, "no longer the model's question");
});

test("a model's question that became another one stays the model's; in Strict it is refused by the rules", async () => {
  const w = refusing({ box: LIVE, respond: (_request, n, now) => { if (n === 1) now.box = { ...LIVE, live: false }; return "once"; } });
  await w.call("a", "foo > /other/x.txt");
  assert.equal(await w.gate.approve("a", "Needed.", { cwd: "/work", hasUI: true }, PLACE), toModel.approval.allowed(undefined));
  assert.equal(w.shown.length, 2);
  for (const request of w.shown) assert.match(request.said, /Needed\./);
  assert.match(w.shown[1].warning, new RegExp(text.prompt.askedAgain));

  const strict = refusing();
  await strict.call("a", "foo a");
  strict.level = "strict";
  const said = await strict.gate.approve("a", "Needed.", { cwd: "/work", hasUI: true }, PLACE);
  const { decision } = judgeCall({
    call: { tool: "bash", input: { command: "foo a" } }, env: { cwd: "/work", home: "/homes/u", realpath: (path) => path, temporary: [] }, box: { ...NO_SANDBOX, level: "strict" }, occasion: "model", look: () => false, count: () => 0,
    snapshot: { version: 1, rules: { level: "strict", directories: strict.directories, secrets: [], secretExceptions: [], configPaths: [], commands: [], tools: [] }, entries: [], tools: [], session: {} },
  });
  assert.deepEqual([said, strict.shown.length], [toModel.approval.blocked(blocked(decision, "rule")), 0]);
});

test("what Approve for me found or did not answer stays in the question when its answers change while it waits", async () => {
  const COMMAND = "MYVAR=1 cat a.txt", outside = { outsideSandbox: true };
  const judgement = { model: "m", would: "ask", flagged: ["no_loss"], concerns: ["timeout"], bar: {}, evidence: {}, ms: 1 };
  for (const [verdict, line] of [["human", text.delegate.noAnswer("timeout")], ["refuse", text.delegate.found(["no_loss"])]]) for (const changes of [false, true]) {
    let queued = false;
    const w = world({ box: LIVE, delegate: async () => ({ verdict, judgement }), respond: (_request, _n, now) => { if (queued && changes) now.names.push("MYVAR", "MYVAR"); return "once"; } });
    // The user allowed it after a refusal, and used that up: refused again, it goes to the user.
    if (verdict === "refuse") {
      await w.call("a", COMMAND, outside);
      await w.gate.approve("a", "", { cwd: "/work", hasUI: true }, PLACE);
      await w.call("b", COMMAND, outside);
    }
    w.names.length = 0;
    queued = true;
    await Promise.all([w.call("first", "sudo ls"), w.call("c", COMMAND, outside)]);
    const request = w.shown.at(-1), said = `${verdict} ${changes}`;
    assert.equal(request.id, "c", said);
    assert.equal(request.options.some((option) => option.choice === "assignable"), changes, said);
    assert.equal(request.warning, [text.sandbox.runsOutside(request.options.find((option) => option.choice === "always")?.label), line].join("\n"), said);
  }
});

test("Approve for me left it to the user meanwhile: the question waits its turn as things are then", async () => {
  let decide;
  const w = world({ delegate: () => new Promise((done) => { decide = done; }) });
  const waiting = w.call("a", "foo a");
  await until(() => decide, "Approve for me is asked");
  // Its answer is for the call as it was judged: allowed by a rule by now, nobody is asked.
  w.commands = [{ prefix: ["foo"], decision: "allow" }]; w.version++;
  decide({ verdict: "approve", judgement: { model: "m", would: "approve", bar: {}, evidence: {}, ms: 1 } });
  assert.equal(await waiting, undefined);
  assert.deepEqual([w.shown.length, w.log.at(-1).by], [0, "rule"]);
});

test("a no pauses the sandbox where the question was about it; a stop by Pi and a question that failed are nobody's no", async () => {
  const pauses = [];
  const asked = async (input, respond, context) => { pauses.length = 0; const w = world({ box: LIVE, respond, onDenied: (_event, pause) => pauses.push(pause) }); return { result: await w.call("a", "foo > /other/x.txt", input, context), w }; };
  for (const no of ["deny", "deny-stop", "cancel"]) {
    await asked({}, () => no);
    assert.deepEqual(pauses, [true], no);
    // A no to the request to run outside means "stay in it".
    await asked({ outsideSandbox: true }, () => no);
    assert.deepEqual(pauses, [false], no);
  }
  const stop = new AbortController();
  await asked({}, () => { stop.abort(); return "cancel"; }, { signal: stop.signal });
  assert.deepEqual(pauses, []);
  const { w } = await asked({}, () => { throw new Error("no dialog"); });
  assert.deepEqual([pauses, w.log.at(-1).by], [[], "error"]);
});

test("a judgement that fails is made again before anybody is asked; one that keeps failing blocks the call", async () => {
  const failing = (times, more) => { let left = times; return world({ environment: (cwd) => { if (left-- > 0) throw new Error("boom"); return { cwd, home: "/homes/u", realpath: (path) => path, temporary: [] }; }, ...more }); };
  for (const [command, questions] of [["ls", 0], ["foo a", 1]]) {
    const once = failing(1);
    assert.equal(await once.call("a", command), undefined);
    assert.deepEqual([once.shown.length, once.shown[0]?.why === undefined, once.log[0].decision], [questions, questions === 0, "error"], command);
  }
  const always = failing(Infinity);
  assert.deepEqual([await always.call("a", "ls"), always.shown.length], [{ block: true, reason: text.entry.cannotJudge }, 0]);
  // Nobody can be asked: what could not be judged does not run.
  assert.equal(ran(await failing(1).call("a", "ls", {}, { hasUI: false })), "blocked");
});

test("the rules' code that cannot be loaded blocks every call and is written down", async () => {
  // In a process of its own, whose first load of the module fails.
  const script = `
    import { registerHooks } from "node:module";
    let failures = 1;
    registerHooks({ resolve: (name, context, next) => { if (name.endsWith("/verdict.ts") && failures-- > 0) throw new Error("not there"); return next(name, context); } });
    const { createGate } = await import(${JSON.stringify(new URL("../../extensions/permissions/gate.ts", import.meta.url).href)});
    const rules = { current: () => ({ version: 1, rules: { level: "balanced", directories: [{ path: "/work", access: "read-and-change" }], secrets: [], secretExceptions: [], configPaths: [], commands: [], tools: [] }, entries: [], tools: [], session: {} }), checkStale() {} };
    const logged = [];
    const gate = createGate({ rules, catalog: { identify: () => undefined }, log: { record: (entry) => { logged.push([entry.decision, entry.by, entry.outcome]); } }, onRecorded() {}, message: () => 0, delivered: () => 0, responders: [], environment: (cwd) => ({ cwd, home: "/homes/u", realpath: (path) => path, temporary: [] }) });
    const call = () => gate.check({ toolName: "bash", input: { command: "ls" }, toolCallId: "a" }, { cwd: "/work", hasUI: true }, { project: "/work" });
    const first = await call();
    console.log(JSON.stringify([first, [...logged], await call() ?? "runs"]));
  `;
  const { stdout } = await promisify(execFile)(process.execPath, ["--no-warnings", "--input-type=module", "-e", script], { env: process.env });
  assert.deepEqual(JSON.parse(stdout), [{ block: true, reason: text.entry.cannotJudge }, [["error", "error", "deny"]], { block: true, reason: text.entry.cannotJudge }]);
});

test("another bash that takes the place of ours while the sandbox starts is asked about: the answer was for ours", async () => {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: false, guided: true });
  let pi;
  const backend = {
    // While it starts, another extension puts its own bash in place of ours.
    async initialize() { pi.tools = [{ ...pi.tools.find((tool) => tool.name === "bash"), sourceInfo: { source: "npm:other", path: "/other/index.ts" } }, ...pi.tools.filter((tool) => tool.name !== "bash")]; },
    updateConfig() {}, async reset() {}, wrapWithSandbox: async (command) => command, getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }),
  };
  pi = await startPi(box, { mode: "tui", answer: (_title, options) => options.find((option) => option === "Allow, and turn on the sandbox for this session") ?? options.find((option) => option === "Allow once"), sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: process.env.PATH ?? "" }) } });
  assert.equal(await pi.bash("make build"), undefined);
  assert.equal(pi.permissions.sandbox.state().ready, true, "it is on for the session");
  assert.equal(pi.ui.selects.length, 2);
  assert.match(pi.ui.selects[1].title, new RegExp(text.prompt.askedAgain));
  assert.equal(pi.permissions.log.recent()[0].answer, "once");
});

// ---- The verdict itself, one call at a time.

const SKILL = ".agents/skills/x/SKILL.md", SKILL_PATH = `/work/project/${SKILL}`;
/** The verdict on a command, or on `call`, by the usual rules with `rules` put over them. */
const verdict = (command, { box = NO_SANDBOX, occasion = "call", rules = {}, input = {}, call = { tool: "bash", input: { command, ...input } }, tools = [], version = 1, identity } = {}) => judgeCall({
  call, occasion, box, identity, look: () => false, count: () => 0, env: fakeEnvironment(),
  snapshot: { version, rules: { ...rulesFor(box.level), ...rules }, entries: [], tools, session: {} },
});
const choices = (v) => v.rule.question().items.map((item) => item.choice);

test("one key does not answer what goes past the usual guards, whatever the reason", () => {
  for (const [careful, command, more] of [
    [false, "foo a"], [false, "ls /other/x"], [false, "git push"], [false, "foo a", { box: LIVE }],
    [true, "sudo ls"], [true, `echo x > ${SKILL}`], [true, `foo ${SKILL}`, { box: LIVE }], [true, "git push", { box: LIVE }],
    [true, "foo a", { box: LIVE, input: { outsideSandbox: true } }], [true, "foo a", { occasion: "model" }], [true, "foo a", { occasion: "model-changed" }],
  ]) assert.equal(verdict(command, more).rule.question().careful, careful, `${command} ${JSON.stringify(more)}`);
});

test("who refused is written down as it was: a rule of the user's, or the usual protection", () => {
  const denied = (command, more) => { const { rule } = verdict(command, more); return [rule.kind, rule.how, rule.secret, rule.by]; };
  assert.deepEqual(denied("foo a", { rules: { commands: [{ prefix: ["foo"], decision: "deny" }] } }), ["deny", "rule", false, "rule"]);
  assert.deepEqual(denied("cat .env"), ["deny", "rule", true, "default"]);
  assert.deepEqual(denied("foo a", { box: { ...NO_SANDBOX, level: "strict" } }), ["deny", "strict", false, "default"]);
});

test("a rule that says ask each time gets no offer to remember, nor does what can only be allowed once", () => {
  for (const box of [NO_SANDBOX, OFF, LIVE]) assert.deepEqual(choices(verdict("bash scripts/x.sh --a", { box, rules: { commands: [{ prefix: ["bash"], decision: "ask" }] } })), ["once", "deny"]);
  const once = { ...verdict("foo a", { box: OFF }) };
  assert.equal(sessionOfferNow(once, OFF), "sandbox");
  assert.equal(sessionOfferNow({ ...once, decision: { ...once.decision, once: true } }, OFF), undefined);
});

test("in Strict a running sandbox does not make a guessed change of a protected file a lesser question", () => {
  const reason = (box) => verdict(`foo ${SKILL}`, { box }).decision.reason;
  assert.deepEqual([reason(LIVE), reason({ ...LIVE, level: "strict" }), reason({ ...LIVE, paused: true }), reason(NO_SANDBOX)], ["protected-use", "protected-config", "protected-config", "protected-config"]);
});

test("a protected file a command may change is closed for it when it starts, unless its changes were allowed for this session", () => {
  const closed = (rules) => closedGuesses(`foo ${SKILL}`, "/work/project", { ...rulesFor("balanced"), ...rules }, fakeEnvironment());
  assert.deepEqual(closed({}), [SKILL_PATH]);
  assert.deepEqual(closed({ configExceptions: [SKILL_PATH] }), []);
});

test("a word only guessed to be a path opens nothing for the command and does not take it out of the sandbox", () => {
  const guessed = "cd /other && foo sub/x", box = { ...LIVE, belowClosed: (path) => path.startsWith("/other") };
  const v = verdict(guessed, { box });
  assert.equal(v.decision.facts.paths.find((path) => path.resolved === "/other/sub/x")?.guessed, true, JSON.stringify(v.decision.facts.paths));
  assert.deepEqual([v.rule.question().notice, v.binding(box)], ["none", { kind: "inside", writes: [] }]);
  // One that is named is opened, and where it cannot be opened alone the command runs outside.
  assert.deepEqual(verdict("foo /other/x", { box: LIVE }).binding(LIVE), { kind: "inside", writes: ["/other/x"] });
  assert.equal(verdict("foo /other/x", { box }).rule.question().notice, "outside");
});

test("what no longer fits a yes: another kind of question, another tool, other parameters, another side; You Shall Pass that uses the sandbox does", () => {
  const yes = { choice: "once", by: "user" }, open = { directories: [{ path: "/work/project", access: "read-and-change" }, { path: "/other", access: "read-and-change" }] };
  // Asked about the folder; with it open, the command is left to ask about.
  const folder = verdict("ls /other/x && foo a"), command = verdict("ls /other/x && foo a", { rules: open });
  assert.deepEqual([folder.rule.question().category, command.rule.question().category], ["path", "command"]);
  assert.deepEqual([compare(folder, folder, "answer", yes), compare(folder, command, "answer", yes)], [true, false]);
  const call = { tool: "launch", input: { task: "t" } }, IDENTITY = { source: "npm:a", schema: "1", builtin: false, parameters: { type: "object", properties: { task: { type: "string" } } } };
  const tool = (identity, more) => verdict("", { call, identity: { ...IDENTITY, ...identity }, ...more });
  assert.deepEqual([{}, { schema: "2" }, { source: "npm:b" }].map((part) => compare(tool({}), tool(part), "answer", yes)), [true, false, false]);
  // An allow given for other parameters is worth a word; one given to another tool of that name is not this tool's.
  const rule = { tool: "launch", decision: "allow", source: "npm:a", schema: "0" };
  assert.deepEqual([tool({}, { tools: [rule] }).schemaChanged, tool({ source: "npm:b" }, { tools: [rule] }).schemaChanged], [true, false]);
  const pass = (useInPass) => verdict("foo a", { box: { ...LIVE, level: "pass", useInPass } });
  assert.deepEqual([true, false].map((use) => compare(verdict("foo a", { box: LIVE }), pass(use), "answer", yes)), [true, false]);
});

test("the answer about a folder's scripts holds only while the question still offers it", () => {
  const command = "bash scripts/x.sh --a", scripts = { choice: "scripts", by: "user" }, before = verdict(command);
  assert.ok(choices(before).includes("scripts"));
  const asks = verdict(command, { rules: { commands: [{ prefix: ["bash"], decision: "ask" }] } });
  assert.deepEqual([compare(before, verdict(command), "answer", scripts), compare(before, asks, "answer", scripts), compare(before, asks, "answer", { choice: "once", by: "user" })], [true, false, true]);
});

test("the model's ask about a refused call is a question of its own, which nothing allowed for the session settles", () => {
  const box = { ...NO_SANDBOX, folders: true }, asked = verdict("foo a", { box });
  assert.deepEqual([foldersNow(asked, box), foldersNow(asked, { ...box, live: true }), foldersNow(asked.forOccasion("model"), box)], [true, false, false]);
});

// ---- A read-only tool set.

const READ_ONLY = { ...LIVE, readOnly: { network: true } };
const judged = (command, box, more = {}) => judgeCall({
  call: { tool: "bash", input: { command, ...more } }, snapshot: { version: 1, rules: rulesFor(box.level, "read-and-change", { commands: [{ prefix: ["docker"], decision: "ask" }] }), entries: [], tools: [], session: {} },
  env: fakeEnvironment(), box, occasion: "call", look: () => false, count: () => 0,
});

test("what a question says of where the command runs is where it starts, in every state of the sandbox", () => {
  let asked = 0, kept = 0;
  for (const command of ["docker ps", "docker push a", "sudo ls", "cat /work/Outside/a.txt", "echo x > .git/hooks/pre-commit", "foo .agents/skills/x/SKILL.md", "foo .agents/skills/x/SKILL.md && docker push a"])
    for (const level of ["balanced", "relaxed", "strict"]) for (const readOnly of [false, { network: true }, { network: false }]) for (const paused of [false, true]) for (const holdsAll of [true, false]) for (const listed of [false, true]) for (const outsideSandbox of [false, true]) {
      const box = { ...LIVE, level, readOnly, paused, holdsAll, listed };
      const v = judged(command, box, { outsideSandbox });
      if ((v.rule.kind !== "ask" && v.rule.kind !== "confirm") || v.rule.resolution.kind !== "ask") continue;
      const q = v.rule.question(), start = startFor(v.binding(box, q.notice !== "none"), box, true, outsideSandbox);
      const said = JSON.stringify({ command, level, readOnly, paused, holdsAll, listed, outsideSandbox, start });
      asked++;
      assert.equal(q.notice === "outside", start.kind !== "inside", said);
      assert.equal(q.contained, start.kind === "inside", said);
      if (q.kept) kept++;
      // The model's request and the user's list are for another tool set: here the same is asked, and it says why it stays in.
      if (readOnly && (outsideSandbox || listed)) {
        assert.equal(q.kept, true, said);
        const plain = judged(command, { ...box, listed: false }).rule.question();
        assert.deepEqual([q.category, q.items, q.offers], [plain.category, plain.items, plain.offers], said);
        assert.equal(q.careful, true, "a question with a warning is not answered by one key");
      }
      if (!readOnly) assert.equal(q.kept, false, said);
    }
  assert.ok(asked > 100 && kept > 50, `${asked} asked, ${kept} kept`);
});

test("in a read-only tool set, the question about a command meant to run outside says that it stays in the sandbox", async () => {
  const w = world({ box: READ_ONLY });
  assert.equal(ran(await w.call("a", "cat /else/a.txt", { outsideSandbox: true, outsideReason: "It needs the host." })), "runs");
  const [asked] = w.shown;
  assert.equal(asked.warning, text.sandbox.staysInside(true));
  assert.notEqual(asked.title, text.sandbox.outsideTitle);
  assert.equal(asked.said, text.sandbox.modelSays("It needs the host."), "why the model asked is still shown");
  assert.equal(w.records.a.kind, "inside");
  // Without an answer that is remembered, nothing is said of later; and one that was never meant to run outside has no warning.
  await w.call("b", "sudo ls", { outsideSandbox: true });
  await w.call("c", "cat /else/b.txt");
  assert.deepEqual(w.shown.slice(1).map((request) => request.warning), [text.sandbox.staysInside(false), undefined]);
});

test("in a read-only tool set, the question says what a remembered answer does later, whichever answers it offers", async () => {
  const offers = {};
  for (const [command, more] of [["echo x > .agents/skills/x/SKILL.md", {}], ["cat /else/a.txt", { outsideSandbox: true }], ["bash /else/x.sh", { outsideSandbox: true }], ["sudo ls", { outsideSandbox: true }]]) {
    const w = world({ box: READ_ONLY });
    await w.call("a", command, more);
    const remembers = w.shown[0].options.some((option) => ["session", "always", "scripts"].includes(option.choice));
    assert.equal(w.shown[0].warning, text.sandbox.staysInside(remembers), command);
    offers[command] = w.shown[0].options.map((option) => option.choice).join(" ");
  }
  // One that offers only the session, one that offers more, one that offers neither.
  assert.equal(offers["echo x > .agents/skills/x/SKILL.md"], "once session deny");
  assert.match(offers["cat /else/a.txt"], /session always/);
  assert.equal(offers["sudo ls"], "deny once");
});

test("in a read-only tool set, an answer that puts a variable on the list is a remembered one, also when it is offered only in the question's turn", async () => {
  const shown = async (names) => {
    const w = world({ box: READ_ONLY, respond: (_request, n, now) => { if (n === 1 && names === "later") now.names.push("MYVAR", "MYVAR"); return "once"; } });
    if (names === "before") w.names.push("MYVAR", "MYVAR");
    const first = names === "later" ? w.call("first", "sudo ls") : undefined;
    await Promise.all([first, w.call("a", "MYVAR=1 cat .agents/skills/x/SKILL.md", { outsideSandbox: true })]);
    return w.shown.at(-1);
  };
  for (const [when, offered] of [["never", false], ["before", true], ["later", true]]) {
    const request = await shown(when);
    assert.equal(request.options.some((option) => option.choice === "assignable"), offered, when);
    assert.equal(request.warning, text.sandbox.staysInside(offered), when);
  }
});

test("let through in a read-only tool set, a command changes nothing, also when the set changes before it starts", async () => {
  // Asked about and answered, allowed by a rule, and taken over by the sandbox without a question.
  for (const [command, more, asked] of [["foo /else/a.txt", { outsideSandbox: true }, 1], ["ls", {}, 0], ["touch /else/b.txt", {}, 0]]) {
    const w = world({ box: READ_ONLY });
    assert.equal(ran(await w.call("a", command, more)), "runs");
    assert.equal(w.shown.length, asked, command);
    const start = startFor(w.records.a, LIVE, true, more.outsideSandbox === true);
    assert.deepEqual([start.kind, start.writes, start.limit], ["inside", [], READ_ONLY.readOnly], command);
  }
});

test("the tool set changes while the user answers: the answer to a question that is no longer true does not count", async () => {
  for (const [before, after, says] of [[LIVE, READ_ONLY, "staysInside"], [READ_ONLY, LIVE, "runsOutside"]]) {
    const w = world({ box: before, respond: (_request, n, now) => { if (n === 1) now.box = after; return "once"; } });
    assert.equal(ran(await w.call("a", "sudo ls", { outsideSandbox: true })), "runs");
    assert.equal(w.shown.length, 2, says);
    assert.equal(w.shown[1].warning, `${text.prompt.askedAgain}\n${text.sandbox[says](...(says === "staysInside" ? [false] : []))}`);
    assert.equal(w.records.a.kind, after === READ_ONLY ? "inside" : "outside");
  }
  // A question that said nothing of it is not asked again.
  const w = world({ box: READ_ONLY, respond: (_request, _n, now) => { now.box = LIVE; return "once"; } });
  assert.equal(ran(await w.call("a", "sudo ls")), "runs");
  assert.equal(w.shown.length, 1);
});

test("in a read-only tool set, each call that waits is asked about as its own question says, and stays in the sandbox", async () => {
  const calls = async (answer) => {
    const w = world({ box: READ_ONLY, respond: () => answer });
    await Promise.all([w.call("a", "cat /else/a.txt"), w.call("b", "cat /else/b.txt", { outsideSandbox: true }), w.call("c", "cat /else/c.txt", { outsideSandbox: true })]);
    for (const id of ["a", "b", "c"]) assert.deepEqual([w.records[id].kind, w.records[id].limit], ["inside", READ_ONLY.readOnly], id);
    return w.shown.map((request) => request.warning !== undefined);
  };
  assert.deepEqual(await calls("once"), [false, true, true]);
  // The folder that the first saves is all that the others ask for.
  assert.deepEqual(await calls("always"), [false]);
});

test("a read-only tool set without a sandbox keeps nothing in one, and no question says so", () => {
  const box = { ...OFF, closesSecrets: true, readOnly: { network: true } };
  const v = judged("sudo ls", box, { outsideSandbox: true }), q = v.rule.question();
  assert.deepEqual([q.notice, q.kept, q.contained], ["secrets", false, false]);
  assert.equal(startFor(v.binding(box, true), box, false, true).kind, "host");
});

// ---- What the gate takes from an answer, and what its question shows.

const JUDGEMENT = { model: "m", would: "approve", flagged: [], bar: {}, evidence: {}, ms: 1 };
const labels = (request) => Object.fromEntries(request.options.map((option) => [option.choice, option.label]));
const reasonOf = (command, how, box = NO_SANDBOX) => blocked(judgeCall({
  call: { tool: "bash", input: { command } }, env: { cwd: "/work", home: "/homes/u", realpath: (path) => path, temporary: ["/shared"] }, box, occasion: "call", look: () => false, count: () => 0,
  snapshot: { version: 1, rules: { level: box.level, directories: [{ path: "/work", access: "read-and-change" }], secrets: [], secretExceptions: [], configPaths: [], commands: [], tools: [] }, entries: [], tools: [], session: {} },
}).decision, how);

test("only an answer that was shown counts, and only the user's makes a rule", async () => {
  for (const [command, answer, result, saved] of [
    ["foo a", { choice: "always", by: "user" }, "runs", 1], ["foo a", { choice: "always", by: "delegate" }, "blocked", 0], ["foo a", { choice: "once", by: "delegate" }, "runs", 0],
    // A dangerous command offers no answer that lasts, and no question here offers the sandbox.
    ["sudo ls", { choice: "always", by: "user" }, "blocked", 0], ["sudo ls", { choice: "sandbox", by: "user" }, "blocked", 0], ["sudo ls", { choice: "once", by: "user" }, "runs", 0],
  ]) {
    const w = world({ respond: () => answer }), said = JSON.stringify([command, answer]);
    assert.equal(ran(await w.call("a", command)), result, said);
    assert.equal(w.saved.length, saved, said);
    assert.deepEqual(w.activated, [], said);
    // Where it runs is written down for the user's yes; no other yes speaks for the question.
    assert.equal(w.records.a !== undefined, result === "runs" && answer.by === "user", said);
  }
});

test("a gate that nobody listens to judges, asks and refuses as any other", async () => {
  const bare = { without: ["box", "record", "assignable", "activate", "whyNotRun", "onDenied", "onNote"] };
  const w = world({ ...bare, respond: (_request, n) => (n === 1 ? "once" : "deny") });
  assert.equal(ran(await w.call("a", "MYVAR=1 ls", { outsideSandbox: true })), "runs");
  assert.equal(ran(await w.call("b", "foo a")), "blocked");
  // Without a sandbox to know of, no question names one or offers one.
  assert.deepEqual(w.shown.map((request) => [Object.keys(labels(request)), request.warning]), [[["once", "deny"], undefined], [["once", "session", "always", "deny"], undefined]]);
  const strict = world(bare);
  strict.level = "strict";
  assert.equal((await strict.call("a", "foo a")).reason, reasonOf("foo a", "strict", { ...NO_SANDBOX, level: "strict" }));
  assert.notEqual(reasonOf("foo a", "strict"), reasonOf("foo a", "rule"));
  // The sandbox was chosen, and nothing says why it does not hold the call: the usual words.
  const gone = world({ box: OFF, without: ["whyNotRun"], activate: async () => OFF, respond: () => "sandbox" });
  assert.equal((await gone.call("a", "foo a")).reason, text.sandbox.notRun(text.sandbox.gone));
  const held = world({ box: OFF, without: ["record"], activate: async (_choice, _event, now) => (now.box = LIVE), respond: () => "sandbox" });
  assert.equal(await held.call("a", "foo a"), undefined);
  // The folders are allowed for the session where nothing is to be put in place.
  assert.equal(await world({ without: ["activate"], respond: () => "folders" }).call("a", "foo a"), undefined);
  const taken = world({ box: LIVE, without: ["record"] });
  assert.equal(await taken.call("a", "foo a"), undefined);
  assert.equal(taken.shown.length, 0);
  // Nor is a run outside a sandbox written down where there is none.
  const pass = world({ without: ["box"] });
  pass.level = "pass";
  await pass.call("a", "foo a");
  assert.deepEqual(pass.records, { a: { kind: "unbound" } });
});

test("without a screen a question is refused as one nobody could be asked, also when Approve for me left it", async () => {
  for (const delegate of [undefined, async () => ({ verdict: "human", judgement: JUDGEMENT })]) {
    const w = world(delegate ? { delegate } : {});
    assert.deepEqual(await w.call("a", "foo a", {}, { hasUI: false }), { block: true, reason: reasonOf("foo a", "no-ui") });
    assert.deepEqual([w.shown.length, w.log.at(-1).outcome, w.log.at(-1).by], [0, "deny", "default"]);
    // A rule of the user's that allows the program and does not hold here is named, so that the model does not take it for a no.
    w.commands = [{ id: "r1", prefix: ["foo"], decision: "allow" }]; w.version++;
    w.entries = [{ id: "r1", scope: "project", rule: { type: "command", prefix: ["foo"], decision: "allow" } }];
    const { reason } = await w.call("b", "foo a > /else/x", {}, { hasUI: false });
    assert.match(reason, /The user's .*foo.* is set to allow\. This command is still blocked\./);
  }
});

test("what Approve for me allows runs where the question said, and it reads what the question warns of", async () => {
  const read = [];
  const w = world({ box: LIVE, delegate: async (request) => { read.push(request.warning); return { verdict: "approve", judgement: JUDGEMENT }; } });
  assert.equal(ran(await w.call("a", "git push")), "runs");
  assert.equal(ran(await w.call("b", "foo /else/x")), "runs");
  assert.equal(w.shown.length, 0);
  assert.deepEqual(w.records, { a: { kind: "outside", consented: true }, b: { kind: "inside", writes: ["/else/x"] } });
  assert.deepEqual(read, [text.sandbox.runsOutside("Always allow in this project"), undefined]);
});

test("Approve for me that gives no reason why it did not answer: the question says only that", async () => {
  const w = world({ delegate: async () => ({ verdict: "human", judgement: JUDGEMENT }) });
  await w.call("a", "foo a");
  assert.equal(w.shown[0].warning, text.delegate.noAnswer(undefined));
});

test("what a waiting question offers for the session is as things are when its turn comes", async () => {
  for (const [before, after, first, then] of [[OFF, { ...OFF, enabled: true }, "sandbox", undefined], [{ ...OFF, enabled: true }, OFF, undefined, "sandbox"]]) {
    const w = world({ box: before, respond: (_request, n, now) => { if (n === 1) now.box = after; return "once"; } });
    await Promise.all([w.call("a", "sudo ls"), w.call("b", "foo a")]);
    assert.equal(w.shown.length, 2);
    assert.equal(Object.keys(labels(w.shown[1])).find((choice) => choice === "sandbox"), then, `it was ${first}`);
  }
});

test("a note with a no is the reason the model is given, and is not sent after the call", async () => {
  const w = world({ respond: () => ({ choice: "deny", by: "user", note: "not now" }) });
  const result = await w.call("a", "foo a");
  assert.equal(ran(result), "blocked");
  assert.match(result.reason, /not now/);
  assert.deepEqual(w.notes, []);
});

test("Approve for me is given the call as it was judged and the question that is asked about it", async () => {
  for (const [box, input, said] of [[LIVE, { outsideSandbox: true }, ["outside", false, false]], [NO_SANDBOX, {}, ["none", false, false]], [{ ...LIVE, paused: true }, {}, ["none", true, false]], [{ ...LIVE, paused: true, readOnly: { network: true } }, { outsideSandbox: true }, ["none", true, true]]]) {
    const given = [];
    const w = world({ box, delegate: async (request, _context, _place, asking) => { given.push([request, asking]); return { verdict: "approve", judgement: JUDGEMENT }; } });
    assert.equal(ran(await w.call("a", "foo a", input)), "runs");
    const [[request, { v, q }]] = given;
    assert.deepEqual([v.call.input, [q.notice, q.contained, q.kept]], [{ command: "foo a", ...input }, said]);
    assert.equal(request.facts, v.decision.facts);
  }
});

test("a variable counts only when the user allows the call", async () => {
  for (const [answer, names] of [["once", ["MYVAR"]], ["deny", []], ["cancel", []], [{ choice: "once", by: "delegate" }, []]]) {
    const w = world({ respond: () => answer });
    await w.call("a", "MYVAR=1 ls");
    assert.deepEqual(w.names, names, JSON.stringify(answer));
  }
  const none = [];
  const w = world({ assignable: { count: () => 0, add: (names) => none.push(names) } });
  await w.call("a", "foo a");
  assert.deepEqual(none, [], "a call with no such variable counts none");
});

const LAUNCH = { source: "npm:a", schema: "1", builtin: false, params: ["task"], parameters: { type: "object", properties: { task: { type: "string" } } } };
const launch = (w, id, input = { task: "t" }) => w.gate.check({ toolName: "launch", input, toolCallId: id }, { cwd: "/work", hasUI: true }, PLACE);

test("a look at a tool's code is offered where there is one, starts once, and asks its question before the others that wait", async () => {
  const order = [];
  const options = { catalog: { identify: () => LAUNCH }, lookOffer: (tool) => tool === "launch", onLook: async (_context, tool) => { order.push(`look at ${tool}`); } };
  const w = world({ ...options, respond: (request, n) => { order.push(`question ${request.id}`); return n === 1 ? "look" : "once"; } });
  // The same call twice, and one behind them: only the one whose answer asked for a look starts one.
  const results = await Promise.all([launch(w, "a"), launch(w, "b"), w.call("c", "sudo ls")]);
  assert.deepEqual(results.map(ran), ["runs", "runs", "runs"]);
  await settled();
  assert.deepEqual(Object.keys(labels(w.shown[0])), ["once", "session", "always", "look", "deny"]);
  assert.deepEqual(order, ["question a", "look at launch", "question b", "question c"]);
  order.length = 0;
  await launch(world({ ...options, respond: () => "look" }), "a");
  await settled();
  assert.deepEqual(order, ["look at launch"], "for a call of its own as well");
  // No other answer starts one, nor is it offered where nothing says it may be. Offered with nothing to start (the
  // extension always gives both), the call still runs.
  for (const [part, answer] of [[{}, "once"], [{ lookOffer: () => false }, "once"], [{ lookOffer: undefined }, "once"], [{ onLook: undefined }, "look"]]) {
    order.length = 0;
    const other = world({ ...options, ...part, respond: () => answer });
    assert.equal(ran(await launch(other, "a")), "runs");
    await settled();
    assert.deepEqual(order, []);
    assert.equal(Object.hasOwn(labels(other.shown[0]), "look"), !("lookOffer" in part), JSON.stringify(Object.keys(part)));
  }
});

test("an answer that takes the place of a rule saved while its question was open says so; one that was there before does not", async () => {
  const folder = (access) => ({ id: access, scope: "session", rule: { type: "directory", path: "/else", access } });
  const replaced = async (before, meanwhile, command = "cat /else/a.txt") => {
    let told = 0;
    const w = world({ onReplaced: () => { told++; }, respond: (_request, _n, now) => { now.entries = meanwhile; return "session"; } });
    w.entries = before;
    assert.equal(ran(await w.call("a", command)), "runs");
    assert.equal(w.saved.length, 1);
    return told;
  };
  assert.equal(await replaced([], [folder("blocked")]), 1);
  assert.equal(await replaced([folder("blocked")], [folder("blocked")]), 0);
  assert.equal(await replaced([folder("read-and-change")], [folder("blocked")]), 1, "another one than the one that was there");
  assert.equal(await replaced([], []), 0);
  assert.equal(await replaced([], [folder("read-only")]), 0, "the same one");
  const command = (decision) => ({ id: decision, scope: "session", rule: { type: "command", prefix: ["foo"], decision } });
  assert.equal(await replaced([], [command("ask")], "foo a"), 1);
  assert.equal(await replaced([command("ask")], [command("ask")], "foo a"), 0);
});

test("only a search that was asked about because it cannot be listed goes on as written, once", async () => {
  const search = (w, id) => w.gate.check({ toolName: "grep", input: { pattern: "x", path: "." }, toolCallId: id }, { cwd: "/work", hasUI: true }, PLACE);
  const options = { catalog: { identify: () => ({ source: "builtin", schema: "1", builtin: true, parameters: {} }) }, environment: (cwd) => ({ cwd, home: "/homes/u", realpath: (path) => path, temporary: [], isDirectory: () => true, search: { files: () => undefined, leavingOut: () => [] } }) };
  const w = world(options);
  w.secrets = ["**/.env"];
  assert.equal(ran(await search(w, "a")), "runs");
  assert.equal(w.shown[0].reason, "unseen-search");
  assert.deepEqual([w.gate.unseenAllowed("a"), w.gate.unseenAllowed("a")], [true, false]);
  assert.equal(ran(await w.call("b", "foo a")), "runs");
  assert.equal(w.gate.unseenAllowed("b"), false);
  const no = world({ ...options, respond: () => "deny" });
  no.secrets = ["**/.env"];
  assert.equal(ran(await search(no, "a")), "blocked");
  assert.equal(no.gate.unseenAllowed("a"), false);
});

test("the model's reason is shown whole up to its length, and cut after it", async () => {
  for (const [length, shown] of [[299, "x".repeat(299)], [300, "x".repeat(300)], [301, `${"x".repeat(299)}…`]]) {
    const w = refusing();
    await w.call("a", "foo a");
    await w.gate.approve("a", "x".repeat(length), { cwd: "/work", hasUI: true }, PLACE);
    assert.equal(w.shown[0].said, text.delegate.piSays(shown), String(length));
  }
});

test("the title and the warning say what a command that runs outside may reach: past the sandbox, or the password and key files", async () => {
  const ask = async (command, box, more = {}) => { const w = world({ box }); await w.call("a", command, more); return w.shown[0]; };
  const always = "Always allow in this project", secrets = { ...NO_SANDBOX, closesSecrets: true }, reason = { outsideReason: "It needs\nthe host." };
  const outside = await ask("git push", LIVE), open = await ask("foo a", secrets, { outsideSandbox: true, ...reason });
  assert.equal(labels(outside).always, always);
  assert.deepEqual([outside.title, outside.warning, outside.said], [text.sandbox.outsideTitle, text.sandbox.runsOutside(always), undefined]);
  assert.deepEqual([open.title, open.warning, open.said], [text.sandbox.secretsOpenTitle, text.sandbox.secretsOpen(always), text.sandbox.modelSays("It needs the host.")]);
  // Nothing to remember, nothing said of later.
  assert.equal((await ask("sudo ls", secrets, { outsideSandbox: true })).warning, text.sandbox.secretsOpen(undefined));
  // The model's reason is shown only where it asked and where that means something.
  assert.equal((await ask("git push", LIVE, reason)).said, undefined);
  assert.equal((await ask("foo a", NO_SANDBOX, { outsideSandbox: true, ...reason })).said, undefined);
});

test("a question carries what its answers store and nothing that is not there", async () => {
  const w = world();
  await w.call("a", "foo a");
  await w.call("b", "bash scripts/x.sh");
  await w.call("c", "foo /else/x");
  await w.call("d", "echo x > .agents/skills/x/SKILL.md");
  await w.call("e", "sudo ls");
  const [plain, script, both, file, dangerous] = w.shown;
  assert.deepEqual([dangerous.remember, dangerous.suggestion], [undefined, undefined]);
  assert.deepEqual(["more", "scripts", "schemaChanged"].map((name) => plain[name]), [undefined, undefined, undefined]);
  assert.deepEqual(plain.remember, remembered(plain.suggestion));
  assert.deepEqual(both.more.map((item) => item.path), ["/else"]);
  assert.deepEqual(both.remember, remembered(both.suggestion, both.more));
  assert.deepEqual(script.scripts, { title: text.prompt.covers([labels(script).scripts]), lines: remembered({ kind: "scripts", path: "/work/scripts" }) });
  assert.deepEqual(file.remember, remembered(undefined, [], ["/work/.agents/skills/x/SKILL.md"]));
  const tool = world({ catalog: { identify: () => LAUNCH } });
  tool.tools = [{ tool: "launch", decision: "allow", source: "npm:a", schema: "0", params: ["old"] }];
  await launch(tool, "a");
  assert.deepEqual([tool.shown[0].schemaChanged, tool.shown[0].why], [true, text.prompt.schemaChanged(["old"], ["task"])]);
});

test("a call that is not asked about has no question", () => {
  assert.throws(() => question({ environment: () => ({ home: "/homes/u" }) }, { toolName: "bash", input: { command: "ls" }, toolCallId: "a" }, { cwd: "/work", hasUI: true }, verdict("ls"), PLACE), /only a call that is asked about/);
});

test("a question the user closes stays a no, also when the sandbox has started meanwhile and would take the call", async () => {
  for (const choice of ["cancel", "deny", "deny-stop"]) {
    const w = world({ box: OFF, respond: (_request, _n, now) => { now.box = LIVE; return choice; } });
    assert.equal(ran(await w.call("a", "foo a")), "blocked", choice);
    assert.deepEqual([w.answers(), w.records, w.denied], [{ a: `deny ${choice}` }, {}, ["a"]], choice);
  }
});

test("Approve for me is asked only about what it may answer; about the rest all goes as if it were off", async () => {
  // The script a runner starts is allowed by name; the runner is not. A protected file is the user's to answer for.
  const rules = (w) => { w.commands = [{ id: "r1", prefix: ["bash", ".agents/skills/x/run.sh"], decision: "allow" }]; return w; };
  const asked = [], delegate = async (request) => { asked.push(request.id); return { verdict: "approve", judgement: JUDGEMENT }; };
  const w = rules(world({ delegate }));
  await w.call("a", "uv run bash .agents/skills/x/run.sh");
  await w.call("b", "sudo ls");
  await w.call("c", "foo a");
  assert.deepEqual([asked, w.shown.map((request) => request.id)], [["c"], ["a", "b"]]);
  // The user stopped the call, and there is no screen: the same is said and written down.
  const signal = AbortSignal.abort(), said = [];
  for (const more of [{}, { delegate }]) { const one = world(more); said.push([await one.call("a", "sudo ls", {}, { signal, hasUI: false }), one.log.map(({ outcome, by, answer }) => [outcome, by, answer])]); }
  assert.deepEqual(said[1], said[0]);
});

test("folders allowed for the session settle a question that waits, also one asked while a read-only tool set kept them from it", async () => {
  const w = world({ box: { ...NO_SANDBOX, folders: true, readOnly: { network: true } }, respond: (_request, n, now) => { if (n === 1) now.box = { ...NO_SANDBOX, folders: true }; return "once"; } });
  assert.deepEqual((await Promise.all([w.call("a", "sudo ls"), w.call("b", "foo a")])).map(ran), ["runs", "runs"]);
  assert.deepEqual(w.shown.map((request) => request.id), ["a"]);
});

test("refused again after the user allowed it, the question says so, with what was found or, where nothing is named, without", async () => {
  for (const flagged of [["no_loss"], [], undefined]) {
    const w = refusing({ delegate: async () => ({ verdict: "refuse", judgement: { ...JUDGEMENT, flagged } }) });
    await w.call("a", "foo a");
    await w.gate.approve("a", "It is the task.", { cwd: "/work", hasUI: true }, PLACE);
    await w.call("b", "foo a");
    await w.call("c", "foo a");
    assert.equal(w.shown.length, 2);
    assert.ok(w.shown[1].warning.includes(text.delegate.found(flagged ?? [])), w.shown[1].warning);
  }
});

test("a call without an input is asked about, also when it would run outside the sandbox", async () => {
  const w = world({ box: { ...LIVE, listed: true } });
  assert.equal(ran(await w.gate.check({ toolName: "bash", input: undefined, toolCallId: "a" }, { cwd: "/work", hasUI: true }, PLACE)), "runs");
  assert.deepEqual([w.shown.length, w.shown[0].said], [1, undefined]);
});

test("whatever waits its turn waits for the look that was just asked for: a question, Approve for me at work, a question about a site", async () => {
  const order = [];
  const { promise: finished, resolve: done } = Promise.withResolvers(), { promise: decided, resolve: decide } = Promise.withResolvers();
  const w = world({ catalog: { identify: (tool) => (tool === "launch" ? LAUNCH : undefined) }, lookOffer: (tool) => tool === "launch", onLook: async () => { order.push("look"); await finished; order.push("look is over"); },
    // It says nothing about the tool, so that the tool's question comes first.
    delegate: (request) => (request.tool === "launch" ? undefined : decided.then(() => ({ verdict: "human", judgement: JUDGEMENT }))),
    thinking: () => { order.push("thinking"); return () => {}; },
    respond: (request) => { order.push(`question ${request.id}`); return request.id === "a" ? "look" : "once"; } });
  // The first call of a session waits for more than its turn; the calls here do not.
  await w.call("z", "ls");
  const first = launch(w, "a");
  const others = [w.call("b", "foo a"), w.call("c", "sudo ls"), w.gate.inTurn(async () => { order.push("site"); })];
  assert.equal(ran(await first), "runs", "the call itself does not wait for the look");
  await settled();
  assert.deepEqual(order, ["question a", "look"]);
  done();
  await settled();
  assert.deepEqual(order.splice(0), ["question a", "look", "look is over", "thinking"]);
  decide();
  await Promise.all(others);
  // The rest in the order in which it came; what Approve for me left to the user asks for a turn of its own by then.
  assert.deepEqual(order, ["question c", "site", "question b"]);
  // One that fails takes nobody's turn away.
  const failing = world({ catalog: { identify: (tool) => (tool === "launch" ? LAUNCH : undefined) }, lookOffer: () => true, onLook: () => { throw new Error("gone"); }, respond: (_request, n) => (n === 1 ? "look" : "once") });
  assert.deepEqual((await Promise.all([launch(failing, "a"), failing.call("b", "sudo ls")])).map(ran), ["runs", "runs"]);
});

test("an answer for the scripts of two folders is one answer: it names both, stores both, and holds while no more than that is asked about", async () => {
  const command = "bash scripts/x.sh && bash tools/y.sh";
  const w = world({ respond: () => "scripts" });
  assert.equal(ran(await w.call("a", command)), "runs");
  const [request] = w.shown;
  assert.equal(request.options.filter((option) => option.choice === "scripts").length, 1);
  assert.equal(labels(request).scripts, "Always allow scripts from these folders in this project");
  assert.deepEqual(request.scripts, { title: text.prompt.covers([labels(request).scripts]), lines: ["scripts", "tools"].flatMap((folder) => remembered({ kind: "scripts", path: `/work/${folder}` })) });
  assert.deepEqual(w.saved.flat().map(({ scope, rule }) => [scope, rule.scripts, rule.decision]), [["project", "/work/scripts", "allow"], ["project", "/work/tools", "allow"]]);
  const scripts = { choice: "scripts", by: "user" }, before = verdict(command);
  const saved = (folder, line = command) => verdict(line, { rules: { commands: [{ id: folder, scripts: `${PROJECT}/${folder}`, decision: "allow" }] } });
  assert.equal(compare(before, verdict(command), "answer", scripts), true);
  // Another window allowed one of the two while the question was open: the answer still covers what is left, and not the other way round.
  for (const folder of ["scripts", "tools"]) assert.deepEqual([compare(before, saved(folder), "answer", scripts), compare(saved(folder), before, "answer", scripts)], [true, false], folder);
  // So does what is left beside the scripts when the question named it, and not what it did not name.
  const beside = "bash scripts/x.sh && bash tools/y.sh && foo a", foo = { id: "foo", prefix: ["foo"], decision: "allow" }, folder = { id: "scripts", scripts: `${PROJECT}/scripts`, decision: "allow" };
  const having = (...commands) => verdict(beside, { rules: { commands } });
  assert.deepEqual([compare(having(), having(folder), "answer", scripts), compare(having(foo), having(folder), "answer", scripts)], [true, false]);
  // One command by the same words in two folders: a folder that was allowed then and is not now was never named.
  for (const twice of ["bash scripts/x.sh; cd sub && bash scripts/x.sh", "timeout 5 bash scripts/x.sh; cd sub && timeout 5 bash scripts/x.sh",
    "bash tools/y.sh; uv run bash scripts/x.sh; cd sub && uv run bash scripts/x.sh", "bash tools/y.sh; scripts/curl https://a.example; cd sub && scripts/curl https://a.example"]) {
    const one = verdict(twice, { rules: { commands: [{ id: "sub", scripts: `${PROJECT}/sub/scripts`, decision: "allow" }] } });
    assert.deepEqual([compare(verdict(twice), one, "answer", scripts), compare(one, verdict(twice), "answer", scripts)], [true, false], twice);
    // The other lasting answers are for the command as written, in any folder.
    for (const choice of ["session", "always"]) assert.equal(compare(one, verdict(twice), "answer", { choice, by: "user" }), true, choice);
  }
});

const UI = { cwd: "/work", hasUI: true };
const tell = (w) => w.log.map((entry) => [entry.call, entry.outcome, entry.by, entry.answer ?? "-"].join(" "));
const applyFor = (w, id, context = UI) => w.gate.approve(id, "Needed.", context, PLACE);
async function refusedTwice(options) {
  const w = refusing(options);
  for (const id of ["a", "b"]) assert.equal(ran(await w.call(id, "foo a")), "blocked");
  return w;
}

test("a rule can settle a waiting application without spending or granting any answer", async () => {
  for (const change of ["allow", "deny", "pass"]) for (const prior of [false, true]) {
    const w = await refusedTwice({ respond: (q, _n, state) => {
      if (q.id === "s") {
        if (change === "pass") state.level = "pass";
        else state.commands = [{ prefix: ["foo"], decision: change }];
        state.version++;
      }
      return "once";
    } });
    if (prior) await applyFor(w, "a");
    const first = w.call("s", "sudo ls");
    const pending = applyFor(w, "b");
    await first;
    const message = await pending;
    if (change === "deny") assert.match(message, /denies this/);
    else assert.equal(message, toModel.approval.settled);
    assert.deepEqual(w.shown.filter(q => q.id === "b"), []);
    assert.deepEqual(tell(w).filter(line => line.startsWith("b ")), ["b deny delegate deny"]);
    assert.equal(w.records.b, undefined);
    w.commands = []; w.level = "balanced"; w.version++;
    const count = w.shown.length;
    assert.equal(ran(await w.call("retry", "foo a")), prior ? "runs" : "blocked");
    assert.equal(w.shown.length, count);
    assert.equal(ran(await w.call("other", "foo b")), "blocked");
  }
});

test("each yes to the model buys one retry even when both questions wait", async () => {
  for (const together of [false, true]) {
    const w = await refusedTwice({ respond: () => "once" });
    if (together) await Promise.all([applyFor(w, "a"), applyFor(w, "b")]);
    else { await applyFor(w, "a"); await applyFor(w, "b"); }
    for (const id of ["c", "d"]) {
      assert.equal(await w.call(id, "foo a"), undefined);
      assert.equal(w.shown.length, 2);
      assert.equal(w.answers()[id], "allow approved");
    }
    await w.call("e", "foo a");
    assert.equal(w.shown.length, 3);
  }
});

test("only a person's refusal takes back an earlier answer to the model", async () => {
  for (const outcome of ["abort", "error", "typing", "deny", "note", "cancel", "deny-stop"]) {
    const controller = new AbortController();
    const w = await refusedTwice({ respond: (q) => {
      if (q.id !== "b") return "once";
      if (outcome === "abort") { controller.abort(); return "once"; }
      if (outcome === "error") throw Error("no screen");
      if (outcome === "typing") throw new TypingUnknown();
      if (outcome === "note") return { choice: "deny", by: "user", note: "wait" };
      return outcome;
    } });
    await applyFor(w, "a");
    const reply = await applyFor(w, "b", { ...UI, signal: controller.signal });
    if (outcome === "note") assert.match(reply, /wait/);
    assert.doesNotMatch(reply, /The user allowed it/);
    const keep = ["abort", "error", "typing"].includes(outcome);
    assert.equal(w.denied.includes("b"), !keep);
    assert.equal(ran(await w.call("retry", "foo a")), keep ? "runs" : "blocked");
    assert.equal(w.shown.length, 2);
  }
});

test("the no on a normal question withdraws an allowance given while that call waited", async () => {
  const w = await refusedTwice({ respond: q => q.id === "ordinary" ? "deny" : "once" });
  await applyFor(w, "a");
  w.delivered++;
  const pending = applyFor(w, "b");
  const ordinary = w.call("ordinary", "foo a");
  await pending;
  assert.equal(ran(await ordinary), "blocked");
  assert.deepEqual(w.shown.map(q => q.id), ["a", "b", "ordinary"]);
  assert.equal(ran(await w.call("retry", "foo a")), "blocked");
});

test("a remembered yes records the person's answer and only the retry runs", async () => {
  for (const choice of ["once", "session", "always"]) {
    const w = await refusedTwice({ respond: () => choice });
    assert.equal(await applyFor(w, "a"), toModel.approval.allowed(undefined));
    assert.deepEqual(w.shown[0].options.map(o => o.choice), ["once", "session", "always", "deny"]);
    w.gate.finished("a", false);
    assert.deepEqual(w.records, {});
    assert.equal(w.answers().a, "allow " + choice);
    assert.equal(await w.call("retry", "foo a"), undefined);
    w.gate.finished("retry", false);
    assert.deepEqual(w.log.filter(e => e.kind === "result").map(e => e.call), ["retry"]);
    assert.equal(w.log.find(e => e.call === "retry").by, choice === "once" ? "user" : "rule");
  }
});

test("a retry uses the first verdict that still fits and drops every verdict that no longer fits", async () => {
  const w = refusing();
  const command = "ls /other/x && foo a";
  for (const id of ["a", "b", "c"]) assert.equal(ran(await w.call(id, command)), "blocked");
  const original = w.directories;
  const opened = [...original, { path: "/other", access: "read-and-change" }];
  for (const [id, directories] of [["a", original], ["b", opened], ["c", opened]]) {
    w.directories = directories; w.version++;
    assert.equal(await applyFor(w, id), toModel.approval.allowed(undefined));
  }
  assert.deepEqual(w.shown.map(q => q.category), ["path", "command", "command"]);
  for (const id of ["first", "second"]) {
    assert.equal(await w.call(id, command), undefined);
    assert.equal(w.answers()[id], "allow approved");
  }
  w.directories = original; w.version++;
  await w.call("third", command);
  assert.equal(w.shown.at(-1).id, "third");
});

test("of two yeses that both fit, the retry uses the earlier one, and the later one is left", async () => {
  const w = refusing();
  const command = "ls /other/x && foo a";
  for (const id of ["a", "b"]) assert.equal(ran(await w.call(id, command)), "blocked");
  assert.equal(await applyFor(w, "a"), toModel.approval.allowed(undefined));
  w.directories = [...w.directories, { path: "/other", access: "read-and-change" }]; w.version++;
  assert.equal(await applyFor(w, "b"), toModel.approval.allowed(undefined));
  assert.deepEqual(w.shown.map((q) => q.category), ["path", "command"]);
  // Both fit a call that is allowed anyway; only the later one, about the command, fits once it is not.
  w.level = "pass"; w.version++;
  assert.equal(await w.call("first", command), undefined);
  w.level = "balanced"; w.version++;
  assert.equal(await w.call("second", command), undefined);
  assert.deepEqual([w.answers().second, w.shown.length], ["allow approved", 2]);
});

test("an inherited stop leaves the earlier yes available; a new session forgets both yeses", async () => {
  let turn = 0;
  const w = await refusedTwice({ message: () => turn, respond: q => q.id === "s" ? "deny-stop" : "once" });
  await applyFor(w, "a");
  const stopping = w.call("s", "sudo ls");
  const waiting = applyFor(w, "b");
  await stopping;
  assert.match(await waiting, /stop/i);
  assert.deepEqual(w.denied, ["s"]);
  turn++;
  assert.equal(await w.call("retry", "foo a"), undefined);
  assert.equal(w.answers().retry, "allow approved");
  for (const end of ["message", "session"]) {
    const both = await refusedTwice({});
    await applyFor(both, "a"); await applyFor(both, "b");
    if (end === "session") both.gate.forgetApprovals(); else both.delivered++;
    const result = await both.call("new", "foo a");
    assert.equal(both.shown.length, end === "session" ? 2 : 3);
    assert.equal(ran(result), end === "session" ? "blocked" : "runs");
    assert.notEqual(both.answers().new, "allow approved");
  }
});

test("a yes is for the last confirmation shown, including when danger later subsides", async () => {
  const w = refusing({ respond: (_r, n, state) => {
    if (n === 1) { state.temporary = []; state.version++; }
    return "once";
  } });
  await w.call("a", REMOVAL);
  assert.equal(await applyFor(w, "a"), toModel.approval.allowed(undefined));
  assert.deepEqual(w.shown.map(q => q.category), ["path", "dangerous"]);
  assert.equal(w.shown[1].said, undefined);
  w.temporary = ["/shared"]; w.version++;
  await w.call("retry", REMOVAL);
  assert.equal(w.shown.length, 3);
  assert.equal(w.shown[2].id, "retry");
});

test("a no takes back both unused yeses; asking without a screen keeps the refused id", async () => {
  const w = refusing({ respond: q => q.id === "c" ? "deny" : "once" });
  for (const id of ["a", "b", "c"]) await w.call(id, "foo a");
  for (const id of ["a", "b"]) await applyFor(w, id);
  const before = w.log.length;
  assert.equal(await applyFor(w, "c", { ...UI, hasUI: false }), toModel.approval.noScreen);
  assert.equal(w.log.length, before);
  assert.deepEqual(w.shown.map(q => q.id), ["a", "b"]);
  assert.match(await applyFor(w, "c"), /said no/);
  assert.equal(ran(await w.call("retry", "foo a")), "blocked");
  assert.equal(w.shown.length, 3);
});

test("a no to a call takes back an unused yes for it, however the call came to be asked about", async () => {
  for (const verdict of ["human", undefined]) {
    let answer = "refuse";
    const judgement = { model: "m", would: "ask", flagged: ["no_loss"], bar: {}, evidence: {}, ms: 1 };
    const w = world({ delegate: async () => answer && { verdict: answer, judgement }, respond: (q) => (q.id === "ordinary" ? "deny" : "once") });
    await w.call("a", "foo a");
    answer = verdict;
    const waiting = [w.call("s", "sudo ls"), applyFor(w, "a"), w.call("ordinary", "foo a")];
    assert.equal(ran((await Promise.all(waiting))[2]), "blocked");
    assert.deepEqual(w.shown.map((q) => q.id), ["s", "a", "ordinary"]);
    await w.call("retry", "foo a");
    assert.equal(w.shown.at(-1).id, "retry", `${verdict}: asked, not let through`);
    assert.notEqual(w.answers().retry, "allow approved");
  }
});

test("a question that could not be shown is never the user's cancel, also when Pi stopped the call meanwhile", async () => {
  for (const model of [true, false]) {
    const stop = new AbortController();
    const w = (model ? refusing : world)({ respond: () => { stop.abort(); throw new Error("no screen"); } });
    const context = { ...UI, signal: stop.signal };
    const first = await w.call("a", "foo a", {}, model ? {} : context);
    const reason = model ? await applyFor(w, "a", context) : first.reason;
    assert.match(reason, /could not be shown/);
    assert.deepEqual([w.log.at(-1).by, w.log.at(-1).answer, w.denied], ["error", undefined, []]);
  }
});

test("the note's help says that the call is made again, also where the model's ask became a confirmation", async () => {
  const w = refusing({ respond: (_r, n, state) => { if (n === 1) { state.temporary = []; state.version++; } return { choice: "once", by: "user", note: "careful" }; } });
  await w.call("a", REMOVAL);
  assert.equal(await applyFor(w, "a"), toModel.approval.allowed("careful"));
  assert.deepEqual(w.shown.map((q) => q.noteHelp), [text.prompt.noteFirst, text.prompt.noteFirst]);
  assert.deepEqual(w.notes, [], "it is not told twice");
});

test("with settings that cannot be read the model's ask shows no question and says why", async () => {
  for (const level of ["balanced", "pass"]) {
    const w = refusing();
    await w.call("a", "foo a");
    w.paused = "unreadable"; w.level = level; w.version++;
    assert.deepEqual([await applyFor(w, "a"), w.shown.length], [text.entry.paused("unreadable"), 0], level);
  }
});

test("settings that become unreadable while the model's ask waits: it is not shown, and the model is told why", async () => {
  const w = refusing({ respond: (q, _n, state) => { if (q.id === "s") { state.paused = "unreadable"; state.level = "pass"; state.version++; } return "once"; } });
  await w.call("a", "foo a");
  const [, told] = await Promise.all([w.call("s", "sudo ls"), applyFor(w, "a")]);
  assert.deepEqual([told, w.shown.map((q) => q.id)], [text.entry.paused("unreadable"), ["s"]]);
});

test("whether the user is typing cannot be told: a call of its own is blocked as not judged, the model's ask as not shown", async () => {
  const typing = () => { throw new TypingUnknown(); };
  assert.deepEqual(await world({ respond: typing }).call("a", "foo a"), { block: true, reason: text.entry.cannotJudge });
  const w = refusing({ respond: typing });
  await w.call("a", "foo a");
  assert.match(await applyFor(w, "a"), /could not be shown/);
});

// ---- One retry, one yes.

/** The rules allow changes in /shared, and it is temporary again, so removal needs no question. */
function allowRemoval(w, box) { w.temporary = ["/shared"]; w.directories = [...w.directories, { path: "/shared", access: "read-and-change" }]; Object.assign(w, { box }); w.version++; }
/** Two refused removals, dangerous by the time that the user says yes to `yeses` of them. */
async function dangerousYeses(yeses, input, onOther = () => {}) {
  const w = refusing({ box: LIVE, respond: async (q, _n, state) => { if (q.id === "other") await onOther(state); return q.id === "no" ? "deny" : "once"; } });
  for (const id of ["a", "b"]) assert.equal(ran(await w.call(id, REMOVAL, input)), "blocked");
  w.temporary = []; w.version++;
  for (const id of ["a", "b"].slice(0, yeses)) assert.equal(await applyFor(w, id), toModel.approval.allowed(undefined));
  return w;
}
const OUTSIDE = { outsideSandbox: true, outsideReason: "It needs the host." };
const unrelated = (w) => { w.commands = [{ id: "z", prefix: ["bar"], decision: "allow" }]; w.version++; };

test("a retry judged again while it waits takes one yes, and each yes says where one call runs", async () => {
  for (const [input, listed, asSaid, asNow] of [[OUTSIDE, false, { kind: "outside", consented: true }, { kind: "outside", consented: false }], [{}, true, { kind: "inside", writes: [] }, { kind: "outside", consented: true }]]) {
    for (const yeses of [1, 2]) for (const again of [false, true]) {
      const w = await dangerousYeses(yeses, input, again ? unrelated : undefined);
      await Promise.all([w.call("other", "sudo ls"), w.call("retry", REMOVAL, input)]);
      assert.deepEqual(w.shown.map((q) => q.id), [...["a", "b"].slice(0, yeses), "other", "retry"], "confirmed once");
      allowRemoval(w, { ...LIVE, listed });
      for (const id of ["next", "last"]) assert.equal(await w.call(id, REMOVAL, input), undefined);
      assert.deepEqual([w.records.next, w.records.last], [yeses === 2 ? asSaid : asNow, asNow], JSON.stringify({ listed, yeses, again }));
    }
    const first = await dangerousYeses(1, input);
    allowRemoval(first, { ...LIVE, listed });
    assert.equal(await first.call("retry", REMOVAL, input), undefined);
    assert.deepEqual(first.records.retry, asSaid);
  }
});

test("a yes given while the same call already waits is for the next one, whatever rule is saved meanwhile", async () => {
  // Allowed by then, the waiting call runs as the rules say now, and the next one as the question said.
  const w = refusing({ box: LIVE, respond: (_q, _n, state) => { allowRemoval(state, LIVE); return "once"; } });
  await w.call("a", REMOVAL, OUTSIDE);
  w.temporary = []; w.version++;
  await Promise.all([applyFor(w, "a"), w.call("waiting", REMOVAL, OUTSIDE)]);
  for (const id of ["next", "last"]) await w.call(id, REMOVAL, OUTSIDE);
  assert.deepEqual(w.shown.map((q) => q.id), ["a"]);
  assert.deepEqual(["waiting", "next", "last"].map((id) => w.records[id].consented), [false, true, false]);
  // Still a question, it is asked as it is without that rule.
  for (const saved of [false, true]) {
    // Approve for me refuses the first call and has no answer for the later ones.
    let answer = { verdict: "refuse", judgement: { model: "m", would: "ask", flagged: ["no_loss"], bar: {}, evidence: {}, ms: 1 } };
    const plain = world({ delegate: async () => answer, respond: (q, _n, state) => { if (q.id === "a" && saved) unrelated(state); return "once"; } });
    assert.equal(ran(await plain.call("a", "foo a")), "blocked");
    answer = undefined;
    await Promise.all([applyFor(plain, "a"), plain.call("waiting", "foo a")]);
    assert.deepEqual(plain.shown.map((q) => q.id), ["a", "waiting"], `${saved}`);
    assert.equal(await plain.call("next", "foo a"), undefined);
    assert.equal(plain.answers().next, "allow approved");
  }
});

test("a no, a new message or a new session ends the yes that a waiting call holds, and a newer yes is not for it", async () => {
  for (const end of ["nothing", "no", "message", "session"]) {
    const w = refusing({ box: LIVE, respond: (q, _n, state) => {
      if (q.id === "no") return "deny";
      if (q.id === "b") { if (end === "message") state.delivered++; if (end === "session") state.gate.forgetApprovals(); allowRemoval(state, LIVE); }
      return "once";
    } });
    for (const id of ["a", "no", "b"]) await w.call(id, REMOVAL, OUTSIDE);
    w.temporary = []; w.version++;
    await applyFor(w, "a");
    await Promise.all([w.call("other", "sudo ls"), ...(end === "no" ? [applyFor(w, "no")] : []), applyFor(w, "b"), w.call("waiting", REMOVAL, OUTSIDE)]);
    for (const id of ["next", "last"]) await w.call(id, REMOVAL, OUTSIDE);
    assert.deepEqual(["waiting", "next", "last"].map((id) => w.records[id].consented), [end === "nothing", true, false], end);
  }
});

test("a yes is for one call, also where another one has the same id", async () => {
  const w = await dangerousYeses(2, OUTSIDE);
  allowRemoval(w, LIVE);
  for (const consented of [true, true, false]) {
    delete w.records.same;
    assert.equal(await w.call("same", REMOVAL, OUTSIDE), undefined);
    assert.deepEqual(w.records.same, { kind: "outside", consented });
  }
});

test("a new message alone ends the yes that a waiting call holds", async () => {
  const w = await dangerousYeses(1, OUTSIDE, (state) => { state.delivered++; allowRemoval(state, LIVE); });
  await Promise.all([w.call("other", "sudo ls"), w.call("waiting", REMOVAL, OUTSIDE)]);
  assert.deepEqual(w.records.waiting, { kind: "outside", consented: false });
});

test("the yes that a waiting call holds is its own: other calls and other judgements leave it", async () => {
  // Two of the same call wait, and the user says no to a different one.
  const two = await dangerousYeses(2, OUTSIDE, (state) => allowRemoval(state, LIVE));
  await Promise.all([two.call("no", "sudo id"), two.call("other", "sudo ls"), two.call("first", REMOVAL, OUTSIDE), two.call("second", REMOVAL, OUTSIDE)]);
  assert.deepEqual([two.denied, two.records.first.consented, two.records.second.consented], [["no"], true, true]);
  // One yes is for a run in the sandbox, the other for one outside it. Only the second still fits once the sandbox is off.
  const OPEN = { ...NO_SANDBOX, closesSecrets: true }, said = { kind: "outside", consented: true };
  for (const judgements of [2, 3]) {
    const w = refusing({ box: LIVE, respond: (q, _n, state) => {
      if (q.id === "other") { if (judgements === 2) allowRemoval(state, OPEN); else unrelated(state); }
      if (q.id === "second" && judgements === 3) allowRemoval(state, OPEN);
      return "once";
    } });
    w.box = { ...LIVE, listed: true }; w.version++;
    for (const id of ["a", "b"]) assert.equal(ran(await w.call(id, REMOVAL)), "blocked", id);
    w.temporary = [];
    for (const [id, listed] of judgements === 2 ? [["a", false], ["b", true]] : [["b", true]]) { w.box = { ...LIVE, listed }; w.version++; assert.equal(await applyFor(w, id), toModel.approval.allowed(undefined)); }
    w.box = LIVE; w.version++;
    await Promise.all([w.call("other", "sudo ls"), ...(judgements === 2 ? [w.call("first", REMOVAL)] : []), w.call("second", REMOVAL)]);
    assert.deepEqual(w.records.second, said, `${judgements}`);
  }
});

test("a yes that a waiting call holds is dropped once it no longer fits, and does not come back", async () => {
  // The question becomes another one: the yes to the first does not answer it.
  // Then the sandbox is off for a while: the yes was for a run in it, which the rules allow again in the end.
  for (const [input, meanwhile, atLast] of [[OUTSIDE, LIVE, undefined], [{}, NO_SANDBOX, { ...LIVE, listed: true }]]) {
    let answer = { verdict: "refuse", judgement: { model: "m", would: "ask", flagged: ["no_loss"], bar: {}, evidence: {}, ms: 1 } };
    const w = world({ box: LIVE, delegate: async () => answer, respond: (q, _n, state) => {
      if (q.id === "other") { if (!atLast) state.temporary = ["/shared"]; state.box = meanwhile; state.version++; }
      if (q.id === "retry" && atLast) allowRemoval(state, atLast);
      return "once";
    } });
    assert.equal(ran(await w.call("a", REMOVAL, input)), "blocked");
    w.temporary = []; w.version++;
    assert.equal(await applyFor(w, "a"), toModel.approval.allowed(undefined));
    answer = undefined;
    await Promise.all([w.call("other", "sudo ls"), w.call("retry", REMOVAL, input)]);
    assert.deepEqual(w.shown.map((q) => q.id).filter((id) => id !== "other"), ["a", "retry"]);
    assert.deepEqual([w.answers().retry, w.records.retry], atLast ? [undefined, { kind: "outside", consented: true }] : ["allow once", { kind: "outside", consented: true }]);
  }
});

test("an error while a retry's question is prepared takes no second yes", async () => {
  let broken = false;
  const w = refusing({ box: LIVE, screen: () => { if (broken) { broken = false; throw new Error("no screen"); } return undefined; } });
  for (const id of ["a", "b"]) await w.call(id, REMOVAL, OUTSIDE);
  w.temporary = []; w.version++;
  for (const id of ["a", "b"]) assert.equal(await applyFor(w, id), toModel.approval.allowed(undefined));
  broken = true;
  await w.call("retry", REMOVAL, OUTSIDE);
  assert.equal(broken, false);
  allowRemoval(w, LIVE);
  for (const id of ["next", "last"]) assert.equal(await w.call(id, REMOVAL, OUTSIDE), undefined);
  assert.deepEqual([w.records.next.consented, w.records.last.consented], [true, false]);
});
