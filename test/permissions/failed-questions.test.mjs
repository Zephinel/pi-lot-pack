// What happens when a question cannot be shown, and what the guide and the log say. B3: a question that could not be shown is not the user's answer; B4: the guide does not say a variable is hidden
// when it is not; B5: the log names every variable an answer allowed; B6: a log entry without a reason opens.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { text } from "../../extensions/permissions/copy.ts";
import { runSandboxGuide } from "../../extensions/permissions/pages/sandbox.ts";
import { sandboxText } from "../../extensions/permissions/sandbox-copy.ts";
import { createSiteQuestions } from "../../extensions/permissions/sites.ts";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { rulesFor } from "./support/corpus-fixture.mjs";
import { mergeSettings } from "./support/settings.mjs";

const DENY = text.site.no;
const ONCE = text.site.once;

/** A site question with a dialog that answers as `select` says, and what it recorded and paused. */
function siteQuestion(select, { signal, inTurn = (ask) => ask() } = {}) {
  const recorded = [];
  let denied = 0;
  const sites = createSiteQuestions({
    context: () => ({ hasUI: true, mode: "rpc", ui: { select } }),
    mayAsk: () => true,
    inTurn,
    record: (entry) => recorded.push(entry),
    onDenied: () => { denied += 1; },
  });
  return { ask: () => sites.ask("example.test", signal), recorded, denied: () => denied };
}

test("a site question: a no and Esc are the user's, a dialog that fails or a question taken back is nobody's", async () => {
  // A no: the user's, and it pauses the sandbox.
  const no = siteQuestion(async () => DENY);
  assert.equal(await no.ask(), "no");
  assert.equal(no.recorded[0].by, "user");
  assert.equal(no.recorded[0].answer, "no");
  assert.equal(no.recorded[0].outcome, "deny");
  assert.equal(no.denied(), 1);
  // Esc: the user's answer too.
  const esc = siteQuestion(async () => undefined);
  assert.equal(await esc.ask(), "no");
  assert.equal(esc.recorded[0].by, "user");
  assert.equal(esc.denied(), 1);
  // The dialog fails: nobody answered. Blocked, said as an error, nothing paused, and the model is not told the user said no.
  const failed = siteQuestion(async () => { throw new Error("dialog disconnected"); });
  assert.equal(await failed.ask(), "unasked");
  assert.equal(failed.recorded[0].by, "error");
  assert.equal(failed.recorded[0].answer, undefined);
  assert.equal(failed.recorded[0].outcome, "deny");
  assert.equal(failed.denied(), 0);
  assert.doesNotMatch(text.page.log.headline({ ...failed.recorded[0], time: "2026-11-22T12:00:00Z" }), /you denied it/);
  assert.doesNotMatch(JSON.stringify(failed.recorded), /dialog disconnected/, "the error's own text is not kept");
  // A dialog that fails at once, not later: the same.
  const atOnce = siteQuestion(() => { throw new Error("no dialog"); });
  assert.equal(await atOnce.ask(), "unasked");
  assert.equal(atOnce.recorded[0]?.by, "error");
  assert.equal(atOnce.denied(), 0);
  // The turn stopped before the question opened: never shown, nobody's no.
  const stopped = siteQuestion(async () => DENY, { inTurn: async () => undefined });
  assert.equal(await stopped.ask(), "unasked");
  assert.equal(stopped.recorded[0].by, "default");
  assert.equal(stopped.denied(), 0);
  // The commands ended while it was open: taken back, nobody's answer.
  const stop = new AbortController();
  const taken = siteQuestion(async () => { stop.abort(); return undefined; }, { signal: stop.signal });
  assert.equal(await taken.ask(), "unasked");
  assert.equal(taken.recorded[0].by, "default");
  assert.equal(taken.denied(), 0);
  // Allowed: recorded as allowed, and only allowing answers are.
  for (const [label, answer] of [[ONCE, "once"], [text.site.session, "session"], [text.site.always("example.test"), "always"]]) {
    const yes = siteQuestion(async () => label);
    assert.equal(await yes.ask(), answer);
    assert.equal(yes.recorded[0].outcome, "allow", answer);
    assert.equal(yes.recorded[0].by, "user");
    assert.equal(yes.denied(), 0);
  }
});

test("in the sandbox, a site question that fails is not said to the model as the user's no", async () => {
  const box = await machine();
  mergeSettings(box.runtimeDir, { sandbox: { enabled: true, guided: true } });
  const asked = [];
  const backend = {
    askCallbackDenyReason: true,
    updateConfig() {},
    async initialize(_config, ask) { asked.push(ask); },
    async wrapWithSandbox(command) { return command; },
    getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }),
    async reset() {},
  };
  const { createSandbox } = await import("../../extensions/permissions/sandbox.ts");
  const sandbox = createSandbox({ closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), register: () => undefined, message: () => 0, platform: "darwin", load: async () => backend, temporary: box.temporary, askSite: async () => { throw new Error("dialog disconnected"); } });
  await sandbox.start({ cwd: box.project, sessionId: "s1" }, Promise.resolve());
  const answer = await asked[0]({ host: "example.test", port: 443 });
  assert.equal(answer.allow, false);
  assert.doesNotMatch(answer.reason, /did not allow/);
  assert.match(answer.reason, /not on the sandbox's list/);
  await sandbox.stop();
});

test("a question whose dialog fails is not the user's cancel: blocked as an error, and the model is not told the user cancelled", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { responders: [async () => { throw new Error("dialog disconnected"); }] });
  try {
    const result = await pi.bash("npm test");
    assert.equal(result?.block, true);
    assert.doesNotMatch(result.reason, /The user cancelled|The user said no/);
    assert.match(result.reason, /The question to the user could not be shown\./);
    assert.doesNotMatch(result.reason, /dialog disconnected/);
    const entry = pi.permissions.log.recent().at(-1);
    assert.equal(entry.by, "error");
    assert.equal(entry.answer, undefined);
    assert.equal(entry.outcome, "deny");
  } finally { await pi.fire("session_shutdown"); }
});

test("a question no way of asking answered, and none failed: the user's cancel, as before", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { responders: [async () => undefined] });
  try {
    const result = await pi.bash("npm test");
    assert.match(result.reason, /The user cancelled the question/);
    const entry = pi.permissions.log.recent().at(-1);
    assert.equal(entry.by, "user");
    assert.equal(entry.answer, "cancel");
  } finally { await pi.fire("session_shutdown"); }
});

test("the first way of asking fails and the next one answers: the answer used is the one given", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { responders: [async () => { throw new Error("no terminal view"); }, async () => ({ choice: "once", by: "user" })] });
  try {
    assert.equal(await pi.bash("npm test"), undefined);
    const entry = pi.permissions.log.recent().at(-1);
    assert.equal(entry.by, "user");
    assert.equal(entry.answer, "once");
  } finally { await pi.fire("session_shutdown"); }
});

test("Esc on the question is still the user's cancel", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { responders: [async () => ({ choice: "cancel", by: "user" })] });
  try {
    const result = await pi.bash("npm test");
    assert.match(result.reason, /The user cancelled the question/);
    assert.equal(pi.permissions.log.recent().at(-1).by, "user");
  } finally { await pi.fire("session_shutdown"); }
});

test("the sandbox guide asks whether commands should see a variable, and does not say they cannot when it is kept", async () => {
  const titles = [];
  const ui = { ask: async (page) => { titles.push(page({}).title); return undefined; } };
  const control = { state: () => ({ available: true }), guideAnswers: {}, caches: () => [], groups: () => [], secretNames: () => ["GH_TOKEN"], settings: () => ({ keep: ["GH_TOKEN"], guided: true }) };
  await runSandboxGuide({ hasUI: false, ui: { notify() {} } }, ui, control);
  assert.equal(titles.length, 1, "the guide asked about the variable");
  for (const count of [["GH_TOKEN"], ["GH_TOKEN", "NPM_TOKEN"]]) titles.push(sandboxText.guide.variables(count));
  for (const title of titles) {
    assert.doesNotMatch(title, /cannot see/, title);
    assert.match(title, /\?/, `${title}: asked, not said`);
  }
});

test("a yes that allowed two variables names them all in Recent decisions, not one", async () => {
  const box = await machine();
  await trusting(box, "relaxed");
  const pick = (start) => (_title, options) => options.find((option) => option.startsWith(start));
  const pi = await startPi(box, { answer: pick("Allow once") });
  try {
    for (const run of [1, 2]) await pi.bash(`FOO=${run} BAR=${run} npm test`);
    pi.ui.answer = pick("Allow, and let commands start with");
    await pi.bash("FOO=3 BAR=3 npm test");
    const names = pi.permissions.rules.current().assignable;
    assert.ok(names.includes("FOO") && names.includes("BAR"), names.join(", "));
    const entry = pi.permissions.log.recent().at(-1);
    assert.equal(entry.answer, "assignable");
    const said = text.page.log.headline(entry);
    assert.doesNotMatch(said, /the variable at the start/, said);
    assert.match(said, /variable names/, said);
  } finally { await pi.fire("session_shutdown"); }
});

test("a log entry without a reason opens, with what it has", async () => {
  const box = await machine();
  await trusting(box);
  const folder = join(box.folder, "logs");
  mkdirSync(folder, { recursive: true });
  const entry = { time: "2026-11-22T12:00:00Z", tool: "bash", summary: "npm test", outcome: "allow", decision: "allow", by: "rule" };
  writeFileSync(join(folder, "log.2026-11-22.jsonl"), `${JSON.stringify(entry)}\n`);
  const pi = await startPi(box);
  try {
    assert.ok((await pi.page("log"))[0].options.some((option) => option.includes("npm test")));
    const detail = await pi.page("log", "npm test");
    assert.ok(detail[1]?.title.includes("npm test"), detail.map((page) => page.title).join(" | "));
  } finally { await pi.fire("session_shutdown"); }
});
