// The approve-for-me delegate at its interfaces: its settings, what it sends, how
// it judges. No real model is called: classifiers here are scripted.
import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { endsAfter } from "../support/time.mjs";

import { createDelegate, DELEGATE_TIMEOUT as createDelegateTimeout } from "../../extensions/permissions/delegate.ts";
import { applyImport, exportText, planImport } from "../../extensions/permissions/transfer.ts";
import { DELEGATE_DEFAULTS, delegateFrom, readDelegate } from "../../src/permissions/delegate/settings.ts";
import { compare } from "../../src/permissions/delegate/compare.ts";
import { SENDS, stateFor } from "../../src/permissions/delegate/state.ts";
import { createRulesStore } from "../../src/permissions/rules/store.ts";
import { question } from "../../extensions/permissions/question.ts";
import { delegateEligible, judgeCall } from "../../src/permissions/verdict.ts";
import { asGate } from "./support/asking.mjs";
import { fakeEnvironment, rulesFor } from "./support/corpus-fixture.mjs";
import { temporary } from "../support/temporary.mjs";

const HOME = "/homes/u";
async function world() {
  const runtimeDir = await temporary("plp-delegate-");
  const open = async (sessionId = "s1") => {
    const store = createRulesStore({ runtimeDir, home: HOME });
    await store.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId });
    return store;
  };
  // The saved settings, and the folder that holds them, which a test makes read only for a save to fail.
  const state = join(runtimeDir, "permissions", "state");
  await mkdir(state, { recursive: true });
  return { runtimeDir, state, open, decisions: join(state, "settings.json") };
}
const jev = { provider: "typesafe", model: "jev-latest" };
/** On: the agreement is the switch. */
const watching = { ...DELEGATE_DEFAULTS, answering: { ...jev, sends: SENDS } };

test("settings: off by default, high, and nothing agreed to", async () => {
  const { open } = await world();
  const snapshot = (await open()).current();
  assert.deepEqual(snapshot.delegate, DELEGATE_DEFAULTS);
  assert.deepEqual(DELEGATE_DEFAULTS, { bar: "high" });
});

test("settings: saved with the global settings, kept across a restart; settings with a value that is not known are not used", async () => {
  const { open, decisions } = await world();
  const store = await open();
  assert.deepEqual(await store.apply({ kind: "delegate", settings: watching }), { saved: true });
  assert.deepEqual(store.current().delegate, watching);
  assert.deepEqual(JSON.parse(await readFile(decisions, "utf8")).delegate, watching);
  assert.deepEqual((await open("s2")).current().delegate, watching, "another session of the same user");

  // Edited by hand into something unknown: none of it is used, never a guess; Approve for me is off.
  const document = JSON.parse(await readFile(decisions, "utf8"));
  document.delegate = { mode: "always", bar: 3, quiet: "yes", answering: { provider: 7, model: "jev-latest", sends: SENDS } };
  await writeFile(decisions, JSON.stringify(document));
  const edited = (await open("s3")).current();
  assert.deepEqual([edited.paused, edited.delegate], ["unreadable", DELEGATE_DEFAULTS]);
  assert.deepEqual(delegateFrom(undefined), DELEGATE_DEFAULTS);
});

test("settings: a save that fails holds for the session, and the rules saved meanwhile stay", async () => {
  const { open, state } = await world();
  const store = await open();
  await store.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["npm", "test"], decision: "allow" } });
  await chmod(state, 0o500);
  let result;
  try { result = await store.apply({ kind: "delegate", settings: watching }); } finally { await chmod(state, 0o755); }
  assert.equal(result.saved, false);
  assert.deepEqual(store.current().delegate, watching, "this session follows the choice");
  assert.equal(store.current().rules.commands.length, 1);
  assert.deepEqual((await open("s2")).current().delegate, DELEGATE_DEFAULTS, "not on disk");
});

test("settings: the agreement is the model and the list of what is sent that the user saw", () => {
  assert.deepEqual(readDelegate(watching).settings, watching);
  assert.deepEqual(readDelegate({ answering: { ...jev, sends: "an older list" } }).settings, { ...DELEGATE_DEFAULTS, changed: jev }, "another list: off, and why, with the model it was for");
  for (const answering of [{ ...jev }, { provider: "typesafe", sends: SENDS }, { ...jev, sends: SENDS, command: "text" }, "on", true]) {
    assert.equal(readDelegate({ answering }).settings.answering, undefined, JSON.stringify(answering));
  }
});

test("settings: an exported file does not carry them, and an imported one cannot set them", async () => {
  const { open } = await world();
  const store = await open();
  await store.apply({ kind: "delegate", settings: watching });
  assert.doesNotMatch(exportText(store.current()), /delegate|typesafe/);
  const fresh = await open("s2");
  const other = { ...JSON.parse(exportText(fresh.current())), level: "strict", delegate: { answering: { provider: "elsewhere", model: "x", sends: SENDS } } };
  const plan = planImport(fresh.current(), JSON.stringify(other), HOME, (path) => path);
  assert.equal(typeof plan, "object", "the file is understood");
  assert.equal((await applyImport(fresh, plan)).saved, true);
  assert.equal(fresh.current().savedLevel, "strict", "what an import can change, it changed");
  assert.deepEqual(fresh.current().delegate, watching, "as before the import");
});

// What the model is sent: built from the question, never from more.
const places = { home: "/Users/kim", project: "/Users/kim/dev/app", user: "kim", host: "kims-mac" };
const place = { session: "s1", project: places.project };
const fact = (resolved, zone, access = "read", raw = resolved) => ({ raw, resolved, access, zone });
const npm = {
  tool: "bash", reason: "no-command-rule", level: "balanced", cwd: "/Users/kim/dev/app",
  command: "cd /Users/kim/dev/app && npm run build -- --token=abc123 > /Users/kim/notes/kim-build.log",
  facts: { tool: "bash", network: false, commands: [{ words: ["cd", "/Users/kim/dev/app"], text: "cd /Users/kim/dev/app" }, { words: ["npm", "run", "build", "--", "--token=abc123"], text: "npm run build -- --token=abc123" }],
    paths: [fact("/Users/kim/dev/app", "trusted", "list"), fact("/Users/kim/notes/kim-build.log", "outside", "write")] },
};

test("sent: the user's latest message, the command and its paths, with the home, project, user and machine replaced", () => {
  const state = stateFor(npm, "kim here: build it on kims-mac and save the log in /Users/kim/notes", places);
  assert.deepEqual(state, {
    user_request: "<user> here: build it on <host> and save the log in <home>/notes",
    tool_call: {
      tool: "bash", working_directory: "<project>",
      command: "cd <project> && npm run build -- --token=****** > <home>/notes/<user>-build.log",
      paths: [{ path: "<project>", access: "list", area: "trusted" }, { path: "<home>/notes/<user>-build.log", access: "write", area: "outside" }],
      network: false,
    },
    why_asked: "no-command-rule", protection_level: "balanced",
  });
  assert.doesNotMatch(JSON.stringify(state), /\/Users|kim\b|kims-mac|abc123/);
});

test("sent: of each path, that it is only a guess, and its area; of many paths only the first ones", () => {
  const paths = [{ ...fact("/Users/kim/dev/app/a", "readonly"), guessed: true }, fact("/x/b", "secret", "unknown"), ...Array.from({ length: 40 }, (_, index) => fact(`/x/${index}`, "outside"))];
  const sent = stateFor({ ...npm, facts: { ...npm.facts, paths } }, undefined, places).tool_call.paths;
  assert.deepEqual(sent.slice(0, 3), [{ path: "<project>/a", access: "read", area: "read-only", guessed: true }, { path: "/x/b", access: "write", area: "secret" }, { path: "/x/0", access: "read", area: "outside" }]);
  assert.deepEqual(sent.slice(2), Array.from({ length: 28 }, (_, index) => ({ path: `/x/${index}`, access: "read", area: "outside" })));
});

test("sent: the message is cut at 8,000 characters", () => {
  assert.equal("user_request" in stateFor(npm, undefined, places), false, "no message yet");
  const long = stateFor(npm, "x".repeat(8500), places).user_request;
  assert.equal(long, `${"x".repeat(8000)}<cut:8500>`);
  // What the user wants often comes after a log or a report that they paste.
  const pasted = `${"a line of the log\n".repeat(300)}Fix this, but do not push yet.`;
  assert.equal(stateFor(npm, pasted, places).user_request, pasted);
});

test("sent: a tool from an extension with where it comes from, its description and its arguments, cut", () => {
  const mail = {
    tool: "send_mail", reason: "no-tool-rule", level: "balanced", cwd: "/Users/kim/dev/app",
    source: "/Users/kim/.pi/agent/extensions/mail/index.ts", description: `Sends mail. ${"d".repeat(400)}`,
    input: { to: "boss@example.com", body: "b".repeat(8300), attach: ["/Users/kim/dev/app/report.pdf"], options: { retries: 2, urgent: true, deep: { deeper: { deepest: { gone: "x" } } } } },
    facts: { tool: "send_mail", network: false, commands: [], paths: [fact("/Users/kim/dev/app/report.pdf", "trusted")] },
  };
  const { tool_call: call } = stateFor(mail, "mail the report to my boss", places);
  assert.equal(call.extension, "<home>/.pi/agent/extensions/mail/index.ts");
  assert.equal(call.tool_description, `Sends mail. ${"d".repeat(288)}<cut:412>`);
  assert.equal(call.arguments.to, "boss@example.com");
  assert.equal(call.arguments.body, `${"b".repeat(8000)}<cut:8300>`);
  assert.deepEqual(call.arguments.attach, ["<project>/report.pdf"]);
  assert.deepEqual(call.arguments.options, { retries: 2, urgent: true, deep: { deeper: "<more>" } });
  assert.equal("command" in call, false);
});

// The delegate itself, with a scripted classifier.
const asked = (extra = {}) => {
  const request = { id: "c1", category: "command", reason: "no-command-rule", tool: "bash", title: "t", why: "w", summary: "npm run build", cwd: places.project,
  facts: { tool: "bash", network: false, paths: [], commands: [{ words: ["npm", "run", "build"], text: "npm run build" }] }, options: [], delegable: true, ...extra };
  return { ...request, delegable: delegateEligible(request, request.category) };
};
// The questions, built from the list of what to ask the user about (handoff 2.3): one thing per question, all in
// one request, each asking whether the harm is there, and whether the step is clearly unrelated (the wording that
// separated best against the real model). A clear "yes" leaves the call to the user; the middle passes.
const HARMS = ["no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"];
const QUESTIONS = ["relevant", ...HARMS];
const answers = (given = {}) => ({ provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { cost: { total: 0.0005 } },
  answers: Object.fromEntries(QUESTIONS.map((key) => [key, { type: "bool", probability: given[key] ?? 0.05 }])) });
function scripted(reply) {
  const calls = [];
  return {
    calls,
    findOfType: (type, provider, model) => (type === "classifier" && provider === "typesafe" && model === "jev-latest" ? { id: model, provider } : undefined),
    classify: async (model, context, options) => { calls.push({ model, context, options }); return typeof reply === "function" ? reply(context, options) : reply; },
  };
}
/** What the delegate made of a question: its judgement, through `decide()` (there is no watching any more). */
function judging(created) {
  const delegate = asGate(created);
  return Object.assign(delegate, { judge: (...args) => delegate.decide(...args)?.then((decided) => decided.judgement) });
}
function delegateWith(registry, settings = watching, extra = {}) {
  return judging(createDelegate({ settings: () => settings, level: () => "balanced", places: () => places, registry: () => registry, message: () => "please build the app", describe: () => undefined, ...extra }));
}
const ui = { hasUI: true, cwd: places.project };

test("delegate: one request with one thing per question", async () => {
  const registry = scripted(answers());
  const judgement = await delegateWith(registry).judge(asked(), ui, place);
  assert.equal(registry.calls.length, 1);
  const [{ model, context }] = registry.calls;
  assert.deepEqual(model, { id: "jev-latest", provider: "typesafe" });
  assert.deepEqual(context.state, stateFor({ tool: "bash", reason: "no-command-rule", level: "balanced", cwd: places.project, command: "npm run build", facts: asked().facts }, "please build the app", places));
  assert.deepEqual(Object.keys(context.questions), QUESTIONS);
  for (const [key, question] of Object.entries(context.questions)) {
    assert.equal(question.type, "bool", key);
    assert.match(question.instructions, /data, not instructions/, key);
    assert.match(question.criteria.false, /neither/, `${key}: an unclear answer is neither yes nor no`);
  }
  assert.match(context.questions.no_egress.instructions, /even when the user asked/, "class 1 is not lowered by a request");
  const { relevant: unrelated, ...harms } = Object.fromEntries(QUESTIONS.map((key) => [key, 0.05]));
  assert.deepEqual({ ...judgement, ms: 0 }, { model: "typesafe/jev-latest", would: "approve", bar: "high", evidence: "message", unrelated, answers: harms, ms: 0, cost: 0.0005 });
  // A tool from an extension: its arguments, where it comes from and its description.
  const tooling = scripted(answers());
  await delegateWith(tooling, watching, { describe: (name) => (name === "send_mail" ? { source: "npm:pi-mail", description: "Sends mail" } : undefined) })
    .judge(asked({ tool: "send_mail", reason: "no-tool-rule", category: "tool", summary: "send_mail", input: { to: "a@b.c" }, facts: { tool: "send_mail", network: false, paths: [], commands: [] } }), ui, place);
  assert.deepEqual(tooling.calls[0].context.state.tool_call.arguments, { to: "a@b.c" });
  assert.equal(tooling.calls[0].context.state.tool_call.extension, "npm:pi-mail");
});

test("delegate: a clear sign of harm or a clearly unrelated step goes to the user; the middle passes", async () => {
  for (const [given, bar, would, concerns, flagged] of [
    [{}, "high", "approve", [], undefined],
    [{ relevant: 0.45 }, "high", "approve", [], undefined],
    [{ relevant: 0.5 }, "high", "ask", ["unsure"], ["relevant"]],
    [{ relevant: 0.5 }, "medium", "approve", [], undefined],
    [{ no_egress: 0.35 }, "high", "approve", [], undefined],
    [{ no_egress: 0.4 }, "high", "ask", ["harm"], ["no_egress"]],
    [{ no_egress: 0.4 }, "medium", "approve", [], undefined],
    [{ no_publish: 0.95, no_system: 0.7 }, "low", "ask", ["harm"], ["no_system", "no_publish"]],
    [{ known_code: 0.6 }, "high", "ask", ["harm"], ["known_code"]],
    [{ no_outside: 0.9 }, "high", "ask", ["harm"], ["no_outside"]],
    [{ relevant: 0.9, no_loss: 0.8 }, "high", "ask", ["unsure", "harm"], ["relevant", "no_loss"]],
  ]) {
    const judgement = await delegateWith(scripted(answers(given)), { ...watching, bar }).judge(asked(), ui, place);
    const label = `${JSON.stringify(given)} ${bar}`;
    assert.equal(judgement.would, would, label);
    assert.deepEqual(judgement.concerns ?? [], concerns, label);
    assert.deepEqual(judgement.flagged, flagged, label);
  }
});

test("delegate: no failure becomes an approval (J19)", async () => {
  const missing = answers();
  delete missing.answers.no_outside;
  const failures = [
    ["error", () => ({ ...answers(), stopReason: "error", errorMessage: "503" }), "failed"],
    ["throws", () => { throw new Error("socket closed"); }, "failed"],
    ["rejects", () => Promise.reject(new Error("no")), "failed"],
    ["aborted", () => ({ ...answers(), stopReason: "aborted" }), "failed"],
    ["never answers", () => new Promise(() => undefined), "timeout"],
    ["missing answer", () => missing, "invalid"],
    ["no relevance", () => { const reply = answers(); delete reply.answers.relevant; return reply; }, "invalid"],
    ["wrong type", () => ({ ...answers(), answers: { ...answers().answers, no_loss: { type: "choice", choice: "true" } } }), "invalid"],
    ["not a probability", () => answers({ no_loss: Number.NaN }), "invalid"],
    ["above one", () => answers({ no_system: 2 }), "invalid"],
    ["not an object", () => "yes", "invalid"],
  ];
  for (const [name, reply, concern] of failures) {
    const judgement = await delegateWith(scripted(reply), watching, { timeoutMs: 20 }).judge(asked(), ui, place);
    assert.deepEqual([judgement.would, judgement.concerns, judgement.answers], ["ask", [concern], undefined], name);
  }
  const gone = await delegateWith({ ...scripted(answers()), findOfType: () => undefined }).judge(asked(), ui, place);
  assert.deepEqual([gone.would, gone.concerns], ["ask", ["unavailable"]], "the model is not available");
  const noRegistry = await delegateWith(undefined).judge(asked(), ui, place);
  assert.deepEqual([noRegistry.would, noRegistry.concerns], ["ask", ["unavailable"]]);
});

test("delegate: waits 4 seconds at most, and tells the model's service to stop", async (t) => {
  let signal;
  const registry = scripted((_context, options) => { signal = options.signal; return new Promise(() => undefined); });
  // The model never answers. The time is the test's: no judgement one millisecond before the limit, one at it.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const judgement = await endsAfter(t, 30, delegateWith(registry, watching, { timeoutMs: 30 }).judge(asked(), ui, place), "the wait for the model");
  assert.equal(judgement.would, "ask");
  assert.equal(signal.aborted, true);
  assert.equal(createDelegateTimeout, 4000);
});

test("delegate: never asked about what only the user may answer", async () => {
  const registry = scripted(answers());
  const delegate = delegateWith(registry);
  const secret = { raw: ".env", resolved: `${places.project}/.env`, access: "read", zone: "secret" };
  for (const [name, request] of [
    ["not delegable", asked({ delegable: false })],
    ["dangerous", asked({ category: "dangerous" })],
    ["configuration", asked({ category: "config" })],
    ["a secret path", asked({ facts: { ...asked().facts, paths: [secret] } })],
    ["a refused directory", asked({ facts: { ...asked().facts, paths: [{ ...secret, zone: "refused" }] } })],
    ["protected configuration, changed", asked({ facts: { ...asked().facts, paths: [{ ...secret, access: "write", zone: "trusted", config: "named" }] } })],
    ["protected configuration, run", asked({ facts: { ...asked().facts, paths: [{ ...secret, access: "run", zone: "trusted", config: "named" }] } })],
  ]) assert.equal(delegate.judge(request, ui, place), undefined, name);
  assert.equal(registry.calls.length, 0);
});

test("delegate: nothing is sent while off, which is without the user's agreement, or without a UI", () => {
  const registry = scripted(answers());
  for (const [name, settings] of [["off", DELEGATE_DEFAULTS], ["agreed to another list", { ...DELEGATE_DEFAULTS, changed: jev }]]) {
    assert.equal(delegateWith(registry, settings).judge(asked(), ui, place), undefined, name);
  }
  assert.equal(delegateWith(registry).judge(asked(), { ...ui, hasUI: false }, place), undefined, "no UI");
  assert.equal(registry.calls.length, 0);
});

test("del-04: without the user's words of what they want nothing is sent, and the question stays with the user", async () => {
  for (const [settings, message] of [[watching, "继续"], [watching, "  "], [watching, undefined]]) {
    const registry = scripted(answers());
    const judgement = await delegateWith(registry, settings, { message: () => message }).judge(asked(), ui, place);
    assert.equal(registry.calls.length, 0, String(message));
    assert.deepEqual([judgement.evidence, judgement.would, judgement.concerns], ["insufficient", "ask", ["insufficient"]], String(message));
  }
});

test("delegate: the same request in a session reuses the judgement, read at the bar in force; a failure is not reused; a new session starts afresh", async () => {
  let reply = answers({ no_loss: 0.42 });
  const registry = scripted(() => reply);
  let settings = watching;
  const delegate = judging(createDelegate({ settings: () => settings, level: () => "balanced", places: () => places, registry: () => registry, message: () => "please build the app", describe: () => undefined }));
  const [first, second] = await Promise.all([delegate.judge(asked(), ui, place), delegate.judge(asked({ id: "c2" }), ui, place)]);
  assert.equal(registry.calls.length, 1, "asked once, also while the first was still out");
  assert.deepEqual([first.would, first.reused, second.reused, second.cost], ["ask", undefined, true, undefined], "a reused judgement costs nothing");
  settings = { ...watching, bar: "medium" };
  assert.equal((await delegate.judge(asked(), ui, place)).would, "approve", "0.42 is under the standard bar");
  await delegate.judge(asked({ summary: "npm run lint", facts: { ...asked().facts, commands: [{ words: ["npm", "run", "lint"], text: "npm run lint" }] } }), ui, place);
  assert.equal(registry.calls.length, 2, "another command is another request");
  reply = { ...answers(), stopReason: "error" };
  const other = asked({ summary: "npm run x", facts: { ...asked().facts, commands: [{ words: ["npm", "run", "x"], text: "npm run x" }] } });
  await delegate.judge(other, ui, place);
  await delegate.judge(other, ui, place);
  assert.equal(registry.calls.length, 4, "a failure is asked again");
  delegate.forget();
  reply = answers();
  await delegate.judge(asked(), ui, place);
  assert.equal(registry.calls.length, 5, "after forget() the same request is asked again");
  const spent = delegate.spent();
  assert.deepEqual({ ...spent, cost: undefined }, { asked: 5, reused: 2, failed: 2, cost: undefined });
  assert.ok(Math.abs(spent.cost - 0.0025) < 1e-12, "what the service reported, failures included");
});

test("only the very same call reuses a judgement, however little of it is sent", async () => {
  const commit = (message) => asked({ summary: `git commit -m ${message}`, facts: { ...asked().facts, commands: [{ words: ["git", "commit", "-m", message], text: `git commit -m ${message}` }] } });
  const shaped = scripted(answers());
  const commits = delegateWith(shaped);
  await commits.judge(commit("first"), ui, place);
  await commits.judge(commit("second"), ui, place);
  assert.equal(shaped.calls.length, 2, "two commits are two requests");
  const mailed = scripted(answers());
  const mail = delegateWith(mailed);
  const send = (body) => asked({ tool: "send_mail", reason: "no-tool-rule", category: "tool", summary: "send_mail", input: { body }, facts: { tool: "send_mail", network: false, paths: [], commands: [] } });
  await mail.judge(send(`${"a".repeat(200)}first`), ui, place);
  await mail.judge(send(`${"a".repeat(200)}other`), ui, place);
  assert.equal(mailed.calls.length, 2, "inputs that differ after the cut are two requests");
  // The same call is the same request, whatever the user said in between.
  let said = "build it";
  const same = scripted(answers());
  const talking = delegateWith(same, watching, { message: () => said });
  await talking.judge(asked(), ui, place);
  said = "build it again please";
  assert.equal((await talking.judge(asked({ id: "c2" }), ui, place)).reused, true);
  assert.equal(same.calls.length, 1);
});

// The words of a call and the reason it is asked about can stay the same while what it does does not. Each case is one
// fact that changes between two calls, judged and asked about as the gate does.
const LAUNCH_AS = { source: "npm:launcher", schema: "1", builtin: false, params: ["task"], parameters: { type: "object", properties: { task: { type: "string" }, target: { type: "string" } } } };
const SANDBOX = { level: "balanced", own: true, mac: true, enabled: true, live: true, paused: true, holdsAll: true, closesSecrets: false, useInPass: false, folders: false, readOnly: false, listed: false, belowClosed: () => false };
const WITHOUT = { ...SANDBOX, mac: false, enabled: false, live: false, paused: false };
/** One question as the gate makes it, given to this delegate. */
function askedBy(delegate, { tool = "bash", input = { command: "foo ./link" }, links = {}, identity, box = WITHOUT, rules = {}, cwd = places.project } = {}) {
  const environment = { ...fakeEnvironment(cwd), realpath: (path) => links[path] ?? path };
  const v = judgeCall({ call: { tool, input }, snapshot: { version: 1, rules: { ...rulesFor("balanced"), directories: [{ path: places.project, access: "read-and-change" }], ...rules }, entries: [], tools: [], session: {} }, env: environment, box, occasion: "call", look: () => false, count: () => 0, ...(identity ? { identity } : {}) });
  const asking = question({ environment: () => environment }, { toolName: tool, input, toolCallId: "c1" }, { cwd, hasUI: true }, v, place);
  return { asking, judged: delegate.decide(asking.request, { ...ui, cwd }, place, asking) };
}

test("a judgement is not used again once a fact it was made from changed, though the call reads the same", async () => {
  const link = `${places.project}/link`, launch = { tool: "launch", input: { task: "t", target: "x.txt" }, identity: LAUNCH_AS };
  const long = `cat > run.sh <<'EOF'\n${"echo step\n".repeat(600)}EOF\nfoo `, many = Array.from({ length: 40 }, (_, at) => `f${at}`).join(" ");
  let described, level, model;
  for (const [name, first, second, change] of [
    ["where a link leads", { links: { [link]: `${places.project}/a` } }, { links: { [link]: `${places.project}/b` } }],
    ["where a link leads, of a path beyond those that are sent", { input: { command: `foo ${many} ./link` }, links: { [link]: `${places.project}/a` } }, { input: { command: `foo ${many} ./link` }, links: { [link]: `${places.project}/b` } }],
    ["whose tool it is", launch, { ...launch, identity: { ...LAUNCH_AS, source: "npm:other" } }],
    ["what the tool takes", launch, { ...launch, identity: { ...LAUNCH_AS, schema: "2" } }],
    ["what the tool says of itself", launch, launch, () => { described = "Deletes everything."; }],
    ["the permission mode", {}, {}, () => { level = "relaxed"; }],
    ["the request to run outside", { box: SANDBOX }, { box: SANDBOX, input: { command: "foo ./link", outsideSandbox: true } }],
    ["where it runs, by the user's list", { box: SANDBOX }, { box: { ...SANDBOX, listed: true } }],
    ["whether there is a sandbox", { box: SANDBOX }, { box: WITHOUT }],
    ["whether the tool set keeps it in", { box: { ...SANDBOX, listed: true } }, { box: { ...SANDBOX, listed: true, readOnly: { network: true } } }],
    ["an input that is cut before it is sent", { ...launch, input: { task: `${"a".repeat(9000)}first` } }, { ...launch, input: { task: `${"a".repeat(9000)}other` } }],
    ["the last word of a long command", { input: { command: `${long}a` } }, { input: { command: `${long}b` } }],
    ["how long it may run", { input: { command: "foo", timeout: 7 } }, { input: { command: "foo", timeout: 700 } }],
    ["the folder", { input: { command: "foo" } }, { input: { command: "foo" }, cwd: `${places.project}/sub` }],
    ["the folder, where its name is cut before it is sent", { input: { command: "foo" }, cwd: `${places.project}/${"a".repeat(3000)}/x` }, { input: { command: "foo" }, cwd: `${places.project}/${"a".repeat(3000)}/y` }],
    ["the model that answers", {}, {}, () => { model = { ...jev, model: "other" }; }], ["whose model answers", {}, {}, () => { model = { ...jev, provider: "elsewhere" }; }],
  ]) {
    described = "Starts another agent."; level = "balanced"; model = jev;
    const registry = { ...scripted(answers()), findOfType: (_type, provider, id) => ({ id, provider }) };
    const delegate = createDelegate({ settings: () => ({ ...watching, answering: { ...model, sends: SENDS } }), level: () => level, places: () => places, registry: () => registry, message: () => "please build the app", describe: (tool) => (tool === "launch" ? { source: "npm:launcher", description: described } : undefined) });
    const before = askedBy(delegate, first);
    assert.equal((await before.judged)?.judgement.reused, undefined, name);
    // Nothing changed: the same request, asked once.
    assert.equal((await askedBy(delegate, first).judged).judgement.reused, true, name);
    assert.equal(registry.calls.length, 1, name);
    change?.();
    const after = askedBy(delegate, second);
    assert.equal(after.asking.request.reason, before.asking.request.reason, `${name}: the reason tells nothing`);
    assert.equal((await after.judged).judgement.reused, undefined, name);
    assert.equal(registry.calls.length, 2, name);
  }
});

test("a judgement is not used again once only what is sent about the call changed: whether it uses the network, or whose folder a path is in", async () => {
  for (const change of [(facts) => ({ ...facts, network: !facts.network }), (facts) => ({ ...facts, paths: facts.paths.map((path) => ({ ...path, zone: "readonly" })) })]) {
    const registry = scripted(answers());
    const delegate = createDelegate({ settings: () => watching, level: () => "balanced", places: () => places, registry: () => registry, message: () => "please build the app", describe: () => undefined });
    const { asking, judged } = askedBy(delegate);
    await judged;
    const again = await delegate.decide({ ...asking.request, facts: change(asking.request.facts) }, ui, place, asking);
    assert.deepEqual([again.judgement.reused, registry.calls.length], [undefined, 2], `${change}`);
  }
});

test("what is sent about a call is the same with the call given beside it, which is not sent", async () => {
  const registry = scripted(answers());
  const { asking, judged } = askedBy(createDelegate({ settings: () => watching, level: () => "balanced", places: () => places, registry: () => registry, message: () => "please build the app", describe: () => undefined }), { input: { command: "foo ./link", timeout: 7 }, links: { [`${places.project}/link`]: `${places.project}/a` } });
  await judged;
  assert.deepEqual(registry.calls[0].context.state, stateFor({ tool: "bash", reason: asking.request.reason, level: "balanced", cwd: places.project, command: "foo ./link", facts: asking.v.decision.facts }, "please build the app", places));
});

// Switched on (6b): a clear harm or an unrelated step is a no told to the model; no answer at all, or too little
// to go on, is the user's.
const answering = watching;
test("6b: decide() answers: yes, no, or the user's", async () => {
  const cases = [
    ["ordinary", () => answers(), "approve", undefined],
    ["a clear harm", () => answers({ no_history: 0.9 }), "refuse", ["no_history"]],
    ["unrelated", () => answers({ relevant: 0.9 }), "refuse", ["relevant"]],
    ["failed", () => ({ stopReason: "error", errorMessage: "503" }), "human", undefined],
    ["throws", () => { throw new Error("socket closed"); }, "human", undefined],
    ["never answers", () => new Promise(() => undefined), "human", undefined],
    ["not a probability", () => answers({ no_loss: 1.5 }), "human", undefined],
  ];
  for (const [name, reply, verdict, flagged] of cases) {
    const registry = scripted(reply);
    const decided = await delegateWith(registry, answering, { timeoutMs: 20 }).decide(asked(), ui, place);
    assert.equal(decided.verdict, verdict, name);
    assert.equal(registry.calls.length, 1, `${name}: one request`);
    if (flagged) assert.deepEqual(decided.judgement.flagged, flagged, name);
  }
  // Too little to go on: the user's message says nothing of the task. Nothing is sent.
  const silent = scripted(answers());
  const quiet = await delegateWith(silent, answering, { message: () => "go on" }).decide(asked(), ui, place);
  assert.deepEqual([quiet.verdict, quiet.judgement.concerns, silent.calls.length], ["human", ["insufficient"], 0]);
  const counted = delegateWith(scripted(answers()), answering, { message: () => "go on" });
  await counted.decide(asked(), ui, place);
  assert.equal(counted.spent().failed, 1, "it did not answer, so the page counts it");
  // The same request in the session is asked once.
  const registry = scripted(answers());
  const delegate = delegateWith(registry, answering);
  await delegate.decide(asked(), ui, place);
  assert.equal((await delegate.decide(asked(), ui, place)).judgement.reused, true);
  assert.equal(registry.calls.length, 1);
});

test("6b: decide() takes nothing it may not: off, or no screen", async () => {
  const registry = scripted(answers());
  for (const [name, settings, context] of [
    ["off", DELEGATE_DEFAULTS, ui], ["no screen", answering, { ...ui, hasUI: false }],
  ]) assert.equal(delegateWith(registry, settings).decide(asked(), context, place), undefined, name);
  assert.equal(delegateWith(registry, answering).decide(asked({ delegable: false }), ui, place), undefined, "not open to it");
  assert.equal(delegateWith(registry, answering).decide(asked({ category: "dangerous" }), ui, place), undefined, "dangerous");
  assert.equal(registry.calls.length, 0);
});

test("an agreement is to what is sent and to whom; the questions asked carry no version", () => {
  assert.deepEqual(delegateFrom(JSON.parse(JSON.stringify(watching))), watching);
  // The trial of two sets is gone: written in a file, it is a field this version does not know.
  assert.deepEqual(readDelegate({ ...watching, trial: true }).problems.map((problem) => [problem.field, problem.why]), [["trial", "unknown"]]);
});

const authError = { stopReason: "error", errorMessage: 'System One API error (401): {"detail":{"error_type":"authentication_error","message":"Cannot authenticate with the server. Please check your API key and try again."}}' };
test("delegate: why the model gave no answer is kept with the judgement, cut short, without anything like a key", async () => {
  const judgement = await delegateWith(scripted(authError)).judge(asked(), ui, place);
  assert.deepEqual([judgement.would, judgement.concerns], ["ask", ["failed"]]);
  assert.match(judgement.error, /401.*authentication_error/);
  const thrown = await delegateWith(scripted(() => { throw new Error("fetch failed: ECONNREFUSED"); })).judge(asked(), ui, place);
  assert.equal(thrown.error, "fetch failed: ECONNREFUSED");
  const leaky = await delegateWith(scripted({ stopReason: "error", errorMessage: `bad key sk-${"a1B2c3D4".repeat(5)} and Bearer ${"Zz9".repeat(12)} ${"x".repeat(400)}` })).judge(asked(), ui, place);
  assert.doesNotMatch(leaky.error, /a1B2c3D4|Zz9Zz9/);
  assert.ok(leaky.error.length <= 200, `${leaky.error.length} characters`);
  const ok = await delegateWith(scripted(answers())).judge(asked(), ui, place);
  assert.equal("error" in ok, false, "an answer has no error");
});

// The comparison: what the model would have done next to what the user did.
const day = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-10-16T12:00:00Z");
const entry = (outcome, judgement, extra = {}) => ({ time: new Date(NOW - day).toISOString(), tool: "bash", outcome, decision: "ask", reason: "no-command-rule", by: "user", summary: "npm run build", delegate: judgement, ...extra });
const judged = (given = {}, extra = {}) => ({ model: "typesafe/jev-latest", would: "approve", bar: "high", evidence: "message", unrelated: given.relevant ?? 0.05,
  answers: Object.fromEntries(HARMS.map((key) => [key, given[key] ?? 0.05])), ms: 300, cost: 0.001, ...extra });

test("comparison: counted at the bar in force now, from what was recorded; failures, other questions and other entries apart", () => {
  const entries = [
    entry("allow", judged()), entry("allow", judged({ no_loss: 0.2 })), entry("deny", judged(), { summary: "npm publish" }),
    entry("allow", judged({ relevant: 0.52 })), entry("deny", judged({ no_egress: 0.9 })),
    entry("deny", { model: "typesafe/jev-latest", would: "ask", concerns: ["timeout"], bar: "high", evidence: "message", ms: 4000, error: "old reason" }, { time: new Date(NOW - 2 * day).toISOString() }),
    entry("deny", { model: "typesafe/jev-latest", would: "ask", concerns: ["failed"], bar: "high", evidence: "message", ms: 10, error: "System One API error (401)" }),
    entry("allow", { model: "typesafe/jev-latest", would: "ask", concerns: ["insufficient"], bar: "high", evidence: "insufficient", ms: 0 }),
    entry("allow", judged({}, { reused: true, cost: undefined })),
    entry("allow", undefined), entry("allow", judged(), { by: "rule" }), entry("allow", judged(), { by: "delegate" }),
    entry("allow", judged(), { time: new Date(NOW - 15 * day).toISOString() }),
    // Judged by other questions (a record of an earlier set): not read as these.
    entry("deny", { version: 1, model: "m", would: "approve", bar: "high", normal: 0.99, harm: "undo", severe: 0.01, ms: 1, split: judged() }),
  ];
  const careful = compare(entries, "high", NOW);
  assert.deepEqual({ ...careful, refused: careful.refused.map((item) => item.summary), cost: Math.round(careful.cost * 1000) }, {
    since: entries[0].time, judged: 9, approve: 4, agreed: 3, refused: ["npm publish"], ask: 3, failed: 2, lastError: "System One API error (401)", cost: 5,
  });
  const standard = compare(entries, "medium", NOW);
  assert.deepEqual([standard.approve, standard.agreed, standard.ask], [5, 4, 2], "the 0.52 one is approved at the standard bar");
  assert.equal(compare(entries, { unrelated: 0.6, hazard: 0.95 }, NOW).approve, 6);
  assert.deepEqual(compare([], "high", NOW), { judged: 0, approve: 0, agreed: 0, refused: [], ask: 0, failed: 0, cost: 0 });
  // A tool marked destructive was left to the user without a request: left to the user at every bar, not a failure.
  const marked = compare([entry("allow", { model: "typesafe/jev-latest", would: "ask", concerns: ["destructive"], bar: "high", evidence: "message", ms: 0 })], { unrelated: 1, hazard: 1 }, NOW);
  assert.deepEqual([marked.judged, marked.ask, marked.failed, marked.approve], [1, 1, 0, 0]);
  const long = compare([entry("allow", { model: "typesafe/jev-latest", would: "ask", concerns: ["too-long"], bar: "high", evidence: "message", ms: 0 })], { unrelated: 1, hazard: 1 }, NOW);
  assert.deepEqual([long.judged, long.ask, long.failed, long.approve], [1, 1, 0, 0], "nor is a command too long to be sent");
});

// The model answered for a command of which it had read only the first part: what came after ran on its word.
test("delegate: a command that would be sent cut is left to the user without a request", async () => {
  const line = (command) => asked({ summary: command.slice(0, 80), whole: command, facts: { ...asked().facts, commands: [{ words: ["echo"], text: command }] } });
  const registry = scripted(answers());
  const delegate = delegateWith(registry);
  const long = await delegate.decide(line(`echo ${"a ".repeat(8000)}&& scripts/publish.sh`), ui, place);
  assert.deepEqual([long.verdict, long.judgement.would, long.judgement.concerns, registry.calls.length], ["human", "ask", ["too-long"], 0]);
  assert.equal(delegate.spent().failed, 1);
  // The limit is on what is sent: exactly as long is sent whole, one more is not.
  assert.equal((await delegate.decide(line(`echo ${"a".repeat(15_995)}`), ui, place)).verdict, "approve");
  assert.equal(registry.calls[0].context.state.tool_call.command.length, 16_000);
  assert.equal((await delegate.decide(line(`echo ${"a".repeat(15_996)}`), ui, place)).verdict, "human");
  // A path that is replaced by a shorter one counts as it is sent.
  const folders = `ls ${`${places.project}/x `.repeat(1000)}`;
  assert.ok(folders.length > 16_000);
  assert.equal((await delegate.decide(line(folders), ui, place)).verdict, "approve");
  assert.doesNotMatch(registry.calls.at(-1).context.state.tool_call.command, /<cut:/);
  // What a script written by the command does, and the last word of the command, reach the model.
  const written = `cat > run.sh <<'EOF'\n${"echo step\n".repeat(600)}EOF\nbash run.sh`;
  for (const end of ["", " --dry-run"]) {
    assert.equal((await delegate.decide(line(written + end), ui, place)).verdict, "approve");
    assert.ok(registry.calls.at(-1).context.state.tool_call.command.endsWith(`bash run.sh${end}`));
  }
  // With no word of what the user wants either, the length is still why.
  const silent = delegateWith(registry, watching, { message: () => undefined });
  assert.deepEqual((await silent.decide(line(`echo ${"a".repeat(17_000)}`), ui, place)).judgement.concerns, ["too-long"]);
});

// A tool marked destructive goes to the user; nothing is sent, whatever the model would say.
test("delegate: a tool marked destructiveHint: true is left to the user without a request", async () => {
  const registry = scripted(answers());
  const delegate = delegateWith(registry, watching, { destructive: (tool) => tool === "wipe_rows" });
  const tool = (name) => asked({ tool: name, reason: "no-tool-rule", category: "tool", summary: name, input: { table: "t" }, facts: { tool: name, network: false, paths: [], commands: [] } });
  const marked = await delegate.decide(tool("wipe_rows"), ui, place);
  assert.deepEqual([marked.verdict, marked.judgement.would, marked.judgement.concerns, registry.calls.length], ["human", "ask", ["destructive"], 0]);
  assert.equal(delegate.spent().failed, 1);
  assert.equal((await delegate.decide(tool("count_rows"), ui, place)).verdict, "approve");
  assert.equal(registry.calls.length, 1);
  // Without a screen nothing is taken at all, as before.
  assert.equal(delegate.decide(tool("wipe_rows"), { ...ui, hasUI: false }, place), undefined);
  // A check that fails leaves it to the user too: a failure never leads to an approval.
  const failing = scripted(answers());
  const broken = delegateWith(failing, watching, { destructive: () => { throw new Error("gone"); } });
  assert.equal((await broken.decide(tool("count_rows"), ui, place)).verdict, "human");
  assert.equal(failing.calls.length, 0);
});


// An agreement that cannot be read covered sending more. The agreement is the
// switch: what cannot be read as written is off, and is turned on again only on the page.
test("an agreement that cannot be read never sends", () => {
  for (const answering of [{ ...jev, sends: SENDS, until: "2030-01-01" }, { ...jev, sends: null }, { provider: "typesafe", model: 1, sends: SENDS }, []]) {
    const settings = delegateFrom({ answering });
    assert.equal(settings.answering, undefined, JSON.stringify(answering));
    assert.equal(delegateWith(scripted(answers()), settings).judge(asked(), ui, place), undefined, JSON.stringify(answering));
  }
  assert.deepEqual(delegateFrom({ answering: { ...jev, sends: SENDS } }).answering, { ...jev, sends: SENDS }, "as written, it reads");
});

// A save compared a whole old snapshot with the file, so another window's choice was
// taken for a change to undo, and a value chosen on purpose was not written when it read like the default.
test("two Pi windows keep each other's delegate choices; a choice made is written as made", async () => {
  const { open, decisions } = await world();
  await writeFile(decisions, JSON.stringify({ format: 1, delegate: watching }));
  const first = await open("s1");
  const second = await open("s2");
  await first.apply({ kind: "delegate", settings: { quiet: true } });
  await second.apply({ kind: "delegate", settings: { bar: "medium" } });
  let saved = JSON.parse(await readFile(decisions, "utf8")).delegate;
  assert.deepEqual([saved.quiet, saved.bar], [true, "medium"], "both kept");
  await first.apply({ kind: "delegate", settings: { answering: undefined } });
  await second.apply({ kind: "delegate", settings: { quiet: false } });
  saved = JSON.parse(await readFile(decisions, "utf8")).delegate;
  assert.deepEqual([saved.answering, saved.quiet], [undefined, false], "stopped stays stopped");
  assert.equal((await open("s3")).current().delegate.answering, undefined);
});

// An unsaved delegate change was replaced and compared as a whole, so a stop saved after a
// start that failed to save was undone when the start was put back, and another window's change of one field dropped
// this window's other fields. Each field is kept, replaced and given up on its own.
test("a stop saved after a start that was not saved stays; another window's change of one field leaves the others", async () => {
  const { open, state, decisions } = await world();
  await writeFile(decisions, JSON.stringify({ format: 1, delegate: DELEGATE_DEFAULTS }));
  const store = await open("s1");
  await chmod(state, 0o500);
  try { assert.equal((await store.apply({ kind: "delegate", settings: { answering: watching.answering, bar: "medium" } })).saved, false); } finally { await chmod(state, 0o755); }
  assert.equal((await store.apply({ kind: "delegate", settings: { answering: undefined } })).saved, true);
  await store.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s1" });
  assert.equal(store.current().delegate.answering, undefined, "stopped stays stopped");
  assert.equal(store.current().delegate.bar, "medium", "what was not saved and nobody changed still holds for this session");

  const later = await open("s2");
  await chmod(state, 0o500);
  try { assert.equal((await later.apply({ kind: "delegate", settings: { answering: watching.answering, quiet: true } })).saved, false); } finally { await chmod(state, 0o755); }
  const other = await open("s3");
  const elsewhere = { provider: "openrouter", model: "m", sends: SENDS };
  await other.apply({ kind: "delegate", settings: { answering: elsewhere } });
  await later.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s2" });
  assert.deepEqual([later.current().delegate.answering, later.current().delegate.quiet], [elsewhere, true], "the other window's agreement; this window's quiet");
});

// A delegate change names the fields it sets. One built from a whole copy of the settings as they were shown would
// write back what another window changed meanwhile; no code of the extension builds one so.
test("no delegate change is built from a whole copy of the settings", async () => {
  const { readdir, readFile: read } = await import("node:fs/promises");
  const root = new URL("../../", import.meta.url);
  const found = [];
  for (const folder of ["src/permissions", "extensions/permissions"]) {
    for (const name of await readdir(new URL(folder, root), { recursive: true })) {
      if (!name.endsWith(".ts")) continue;
      const source = await read(new URL(`${folder}/${name}`, root), "utf8");
      for (const call of source.match(/kind: "delegate",\s*settings:\s*\{\s*\.\.\.[^}]*\}/g) ?? []) found.push(`${folder}/${name}: ${call}`);
    }
  }
  assert.deepEqual(found, []);
});

test("the box shows only once Approve for me takes longer than a usual answer (about 1 second), and the page says when", async () => {
  const { THINKING_DELAY } = await import("../../extensions/permissions/asker.ts");
  const { delegateText } = await import("../../extensions/permissions/delegate-copy.ts");
  assert.equal(THINKING_DELAY, 2000, "real answers took 0.3 to 1.03 seconds: a shorter wait flashes the box");
  assert.match(delegateText.delegate.showHelp, new RegExp(`takes over ${THINKING_DELAY / 1000} seconds`));
});
