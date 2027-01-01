// Permission diagnostics in a scripted Pi: who can turn them on, that nothing about a call changes by them, and what a
// record says of a call. Everything here is made up; no real log or session is read.
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

import { diagnosticsText as words } from "../../extensions/permissions/diagnostics-copy.ts";
import { sessionRun } from "../../extensions/permissions/witness.ts";
import { DELEGATE_FLAG } from "../../extensions/permissions/delegate-copy.ts";
import { refusedAt, scanItem } from "../../extensions/sync/local.ts";
import { secretsProfile } from "../../src/permissions/sandbox/secrets.ts";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { again, before, collecting, contextOf, filesOf, folderOf, ran, read, requestsOf, stateOf, storyOf, textOf, writes, written } from "./support/diagnostics.mjs";
import { BUILTINS, logText, machine, startPi, trusting } from "./support/fake-pi.mjs";
import { createHider } from "../../src/permissions/diagnostics/hide.ts";
import { hideText, learnEnvironment } from "../../src/redact/hidden.ts";
import { mergeSettings, putSandbox } from "./support/settings.mjs";
import { readsSource } from "../support/mutation.mjs";
import { until } from "../support/time.mjs";

const pick = (label) => (_title, options) => options.find((option) => option.startsWith(label));
/** One answer for each question, in this order. */
const inOrder = (labels) => (title, options) => pick(labels.shift())(title, options);
const ON = { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } };
const KEYS = ["relevant", "no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"];
/** A scripted model for Approve for me; what `judge` gives are the answers that are not a clear no. */
function classifier(judge = () => ({})) {
  const calls = [];
  return {
    calls, findOfType: (_type, provider, id) => ({ provider, id }), getAvailableOfType: async () => [{ provider: "typesafe", id: "jev-latest" }],
    async classify(_model, context) {
      calls.push(structuredClone(context));
      const given = await judge(context.state);
      if (given instanceof Error) throw given;
      return { provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 300, output: 10, totalTokens: 310, cost: { total: 0.0005 } }, answers: Object.fromEntries(KEYS.map((key) => [key, { type: "bool", probability: given[key] ?? 0.05 }])) };
    },
  };
}
const mail = { name: "send_mail", description: "Sends mail", parameters: { type: "object", properties: { to: { type: "string" }, text: { type: "string" } } }, sourceInfo: { source: "npm:pi-mail@1.4.2", path: "/x/pi-mail/index.ts" } };
/** The one request about a call. */
const about = (records, call) => { const found = requestsOf(records).filter((record) => record.call === call); assert.equal(found.length, 1, `one record of ${call}`); return found[0]; };
const kinds = (records, id) => storyOf(records, id).map((record) => record.kind);

// ---- Who turns it on, and off.

test("off by default: nothing is made, loaded or written, whatever Pi does", async () => {
  const { box, pi } = await collecting({ on: false });
  await writes(pi, "build it");
  pi.ui.answer = pick("Allow once");
  await pi.bash("npm run build");
  await pi.command("diagnostics status");
  assert.equal(pi.ui.notices.at(-1).message, "Permission diagnostics are off.\nNothing is saved.");
  assert.equal(pi.permissions.diagnostics(), undefined, "its code is not loaded");
  assert.deepEqual([existsSync(folderOf(box)), existsSync(layoutOf(box.runtimeDir).diagnosticsState)], [false, false]);
});

test("turned on by the command in the terminal, after saying what is saved; it lasts over sessions until it is turned off", async () => {
  const { box, pi } = await collecting({ on: false });
  await pi.command("diagnostics on");
  const [{ title, message }] = pi.ui.confirms;
  assert.equal(title, words.consentTitle);
  for (const said of [/why a call was asked about/, /your latest message/, /Some can remain/, /~\/\.pi\/agent\/pi-lot-pack\/permissions\/diagnostics/, /Nothing is uploaded/, /turn it off or delete/]) assert.match(message, said);
  assert.equal(stateOf(box).current(true), undefined, "a no leaves it off");
  pi.ui.agree = true;
  await pi.command("diagnostics on");
  assert.ok(stateOf(box).current(true));
  await pi.bash("git status");
  await written(pi);
  assert.equal(requestsOf(read(box)).length, 1);

  const next = await startPi(box, { mode: "tui", sessionId: "s2", diagnostics: { random: () => 0 } });
  await next.bash("git status");
  await written(next);
  assert.deepEqual(requestsOf(read(box)).map((record) => record.session).sort(), ["s1", "s2"]);

  await next.command("diagnostics off");
  assert.match(next.ui.notices.at(-1).message, /are off.*still there/);
  const text = textOf(box);
  await until(() => !stateOf(box).current(true));
  // The first window follows, without being told.
  await until(async () => { const size = textOf(box).length; await pi.bash("git log"); await written(pi); return textOf(box).length === size; });
  assert.ok(textOf(box).startsWith(text.slice(0, 100)), "what was collected stays");
});

test("turned on in another window: a session that is open collects from its next turn", async () => {
  const { box, pi } = await collecting({ on: false });
  await pi.bash("git status");
  stateOf(box).enable();
  await until(async () => { await pi.fire("before_agent_start", { systemPromptOptions: { sections: {} } }); return pi.permissions.diagnostics(); });
  await pi.call("bash", { command: "git log" }, "c1");
  await written(pi);
  assert.deepEqual(requestsOf(read(box)).map((record) => record.call), ["c1"]);

  // Also one whose turn goes on.
  const busy = await collecting({ on: false });
  stateOf(busy.box).enable();
  await until(async () => { await busy.pi.fire("turn_start", {}); return busy.pi.permissions.diagnostics(); });
  await busy.pi.call("bash", { command: "git log" }, "c2");
  assert.deepEqual(requestsOf(await busy.records()).map((record) => record.call), ["c2"]);
});

test("turned on and off, and deleted, on the page", async () => {
  const { box, pi } = await collecting({ on: false });
  const shown = await pi.page("", "Permission diagnostics", "Permission diagnostics: off", "Turn on");
  assert.ok(shown.some((dialog) => dialog.title.includes("Nothing is uploaded")));
  assert.ok(stateOf(box).current(true));
  await pi.bash("git status");
  await written(pi);
  const [main] = await pi.page("");
  assert.match(main.options.find((option) => option.startsWith("Permission diagnostics")), /on · \d+ KB/);
  await pi.page("diagnostics", "Delete the saved", "Delete");
  assert.deepEqual(filesOf(box), []);
  assert.ok(stateOf(box).current(true), "still on");
  await pi.page("diagnostics", "Permission diagnostics: on");
  assert.equal(stateOf(box).current(true), undefined);
});

test("a switch that cannot be read for a while: Pi says so, collects nothing, deletes nothing, and goes on after that", async (t) => {
  const { box, pi } = await collecting();
  const { diagnosticsState } = layoutOf(box.runtimeDir);
  t.after(() => { if (existsSync(diagnosticsState)) chmodSync(diagnosticsState, 0o600); });
  await writes(pi, "Look around.");
  await pi.call("bash", { command: "git status" }, "c1");
  await written(pi);
  const [before, { batch }] = [textOf(box), stateOf(box).current(true)];
  chmodSync(diagnosticsState, 0);
  await until(async () => { await pi.call("bash", { command: "git log" }, "c2"); await written(pi); return !stateOf(box).current(true); });
  assert.equal(textOf(box), before);
  await pi.command("diagnostics status");
  assert.match(pi.ui.notices.at(-1).message, /the setting for permission diagnostics cannot be read/);
  assert.doesNotMatch(pi.ui.notices.at(-1).message, /^Permission diagnostics are (?:on|off)\./m);
  const [main] = await pi.page("");
  assert.match(main.options.find((option) => option.startsWith("Permission diagnostics")), /paused/);
  pi.ui.agree = true;
  await pi.command("diagnostics clear");
  assert.deepEqual([pi.ui.notices.at(-1).message, textOf(box)], [words.notRemoved, before]);
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["touch"], decision: "allow" } });
  chmodSync(diagnosticsState, 0o600);
  await until(async () => { await pi.fire("turn_start", {}); return (await pi.permissions.diagnostics()).witness(); });
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  await pi.call("bash", { command: "make a" }, "c3");
  await written(pi);
  const all = read(box);
  assert.deepEqual(requestsOf(all).map((record) => record.call), ["c1", "c3"]);
  assert.ok(all.every((record) => record.batch === batch), "the collection the user agreed to, no other");
  assert.deepEqual(all.filter((record) => record.kind === "grant").map(({ added }) => added.map(({ rule }) => rule.prefix[0]).sort()), [["make", "touch"]], "with the next change of a rule, also the one from meanwhile");
  // Turned off while it cannot be read: that holds.
  chmodSync(diagnosticsState, 0);
  await pi.command("diagnostics off");
  assert.match(pi.ui.notices.at(-1).message, /Permission diagnostics are off\./);
  assert.equal(stateOf(box).current(true), undefined);
  const kept = textOf(box);
  await pi.call("bash", { command: "make b" }, "c4");
  await written(pi);
  assert.equal(textOf(box), kept);
});

test("a folder that cannot be read: the page and the command say so, offer to delete, and say that it failed", async (t) => {
  const { box, pi } = await collecting();
  await pi.bash("git status");
  await written(pi);
  t.after(() => chmodSync(folderOf(box), 0o700));
  chmodSync(folderOf(box), 0o300);
  await pi.command("diagnostics status");
  const said = pi.ui.notices.at(-1).message;
  assert.ok(!/Nothing is saved|0 KB/.test(said) && said.includes("cannot be read"), said);
  pi.ui.agree = true;
  await pi.command("diagnostics clear");
  assert.deepEqual([pi.ui.notices.at(-1).message, pi.ui.notices.at(-1).type], [words.notRemoved, "warning"]);
  const [main] = await pi.page("");
  assert.match(main.options.find((option) => option.startsWith("Permission diagnostics")), /not known|paused/);
  pi.ui.notices.length = 0;
  const shown = await pi.page("diagnostics", "Delete the saved", "Delete");
  assert.ok(shown.some((dialog) => dialog.title.startsWith("Delete the saved diagnostics?")), "without a size that nobody knows");
  assert.deepEqual(pi.ui.notices.map((notice) => notice.message), [words.notRemoved]);
  chmodSync(folderOf(box), 0o700);
  assert.equal(filesOf(box).length, 1, "nothing was deleted");
});

test("nobody else can turn it on: not RPC, print or JSON, not an option, not a project, not a tool", async () => {
  for (const mode of ["rpc", "print", "json"]) {
    const { box, pi } = await collecting({ on: false, mode, hasUI: mode === "rpc" });
    pi.ui.agree = true;
    for (const args of ["diagnostics on", "diagnostics on --yes"]) await pi.command(args);
    if (mode === "rpc") await pi.page("diagnostics", "Permission diagnostics: off", "Turn on");
    assert.equal(stateOf(box).current(true), undefined, mode);
    assert.equal(pi.ui.confirms.length, 0);
  }
  const { box, pi } = await collecting({ on: false });
  // A switch of the project's own.
  const own = join(box.project, "pi-lot-pack", "permissions", "state");
  await mkdir(own, { recursive: true });
  writeFileSync(join(own, "diagnostics.json"), JSON.stringify({ format: 1, on: true }));
  const { diagnosticsState } = layoutOf(box.runtimeDir);
  for (const level of ["relaxed", "balanced", "strict"]) {
    await pi.permissions.rules.apply({ kind: "level", level });
    pi.ui.answer = pick("Allow once");
    for (const [tool, input] of [["write", { path: diagnosticsState, content: "{}" }], ["bash", { command: `echo '{}' > ${diagnosticsState}` }], ["bash", { command: "echo '{}' > ~/.pi/agent/pi-lot-pack/permissions/state/diagnostics.json" }]]) assert.equal((await pi.call(tool, input))?.block, true, `${level} ${tool}`);
  }
  assert.equal(stateOf(box).current(true), undefined);
});

test("Pi's tools cannot read what is collected, its switch or its key, and Approve for me is not asked; the log stays readable", async () => {
  const registry = classifier();
  const { box, pi, records } = await collecting({ modelRegistry: registry });
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  await pi.bash("git status");
  await written(pi);
  const file = join(folderOf(box), filesOf(box)[0]);
  const { diagnosticsState, logs } = layoutOf(box.runtimeDir);
  const link = join(box.project, "short");
  await symlink(folderOf(box), link);
  // Also when the user would say yes to anything.
  pi.ui.answer = pick("Allow once");
  const calls = [["read", { path: file }], ["bash", { command: `cat ${file}` }], ["bash", { command: `cat ${diagnosticsState}` }], ["grep", { path: folderOf(box), pattern: "x" }], ["read", { path: join(link, filesOf(box)[0]) }], ["write", { path: file, content: "x" }], ["read", { path: diagnosticsState.replace("diagnostics.json", "DIAGNOSTICS.json") }]];
  for (const [tool, input] of calls) assert.equal((await pi.call(tool, input))?.block, true, `${tool} ${JSON.stringify(input)}`);
  assert.equal(registry.calls.length, 0);
  await pi.permissions.log.flush();
  assert.equal(await pi.call("read", { path: join(logs, (await readdir(logs))[0]) }), undefined, "the log is as readable as before, once the user allows it");
  // Calls that reach for it are not collected in full: no record of a record.
  const all = await records();
  const reaching = requestsOf(all).filter((record) => record.losses?.some((loss) => loss.why === "own-data"));
  assert.equal(reaching.length, calls.length);
  for (const record of reaching) assert.deepEqual([record.tool_call.arguments, record.operation_evidence_complete.value], [{ omitted: "own-data" }, false]);
});

test("a saved exception opens other files, never what is collected, its switch or its key; and no page offers one", async () => {
  const { box, pi } = await collecting();
  await pi.bash("git status");
  await written(pi);
  const { diagnosticsState } = layoutOf(box.runtimeDir);
  const file = join(folderOf(box), filesOf(box)[0]);
  await pi.call("read", { path: file });
  await pi.permissions.log.flush();
  const shown = await pi.page("log", "blocked");
  assert.ok(shown.length > 1 && !shown.some((dialog) => dialog.options.some((option) => option.startsWith("Let Pi open"))), JSON.stringify(shown.map((dialog) => dialog.options)));
  for (const pattern of [`${folderOf(box)}/**`, diagnosticsState, "**/*.json", "**/*.jsonl"]) await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "exception", pattern } });
  pi.ui.answer = pick("Allow once");
  for (const level of ["strict", "balanced", "relaxed"]) {
    await pi.permissions.rules.apply({ kind: "level", level });
    for (const [tool, input] of [["read", { path: file }], ["read", { path: diagnosticsState }], ["bash", { command: `echo own-words > ${diagnosticsState}` }], ["bash", { command: `cat ${diagnosticsState}` }]]) assert.equal((await pi.call(tool, input))?.block, true, `${level} ${tool} ${JSON.stringify(input)}`);
  }
  await written(pi);
  assert.ok(!textOf(box).includes("own-words"), "nor is a call for the switch kept in full");
  // Nor does the system open it to a command.
  const { profile } = secretsProfile(pi.permissions.rules.current().rules, { home: box.home });
  const [opens, closes] = [profile.lastIndexOf("(allow file-read-data"), profile.lastIndexOf("(deny file-read-data")];
  assert.ok(opens > 0 && closes > opens && profile.slice(closes).includes(`(subpath "${folderOf(box)}")`), "what matches last holds");
});

test("the sync leaves the collected data and its switch on this computer", async () => {
  const { box, pi } = await collecting();
  await pi.bash("git status");
  await written(pi);
  const { files, problems } = await scanItem(join(box.home, ".pi", "agent"), { id: "x", path: "pi-lot-pack/permissions", kind: "folder" });
  assert.deepEqual([...files.keys()].filter((path) => path.includes("diagnostics")), []);
  assert.deepEqual(problems.filter((problem) => problem.why === "diagnostics").map((problem) => problem.path).sort(), ["pi-lot-pack/permissions/diagnostics", "pi-lot-pack/permissions/state/diagnostics.json"]);
  assert.ok([...files.keys()].some((path) => path.endsWith("state/settings.json")), "the rest as before");
  const fresh = await collecting({ on: false });
  assert.equal(refusedAt(join(fresh.box.home, ".pi", "agent"), "pi-lot-pack/permissions/state/DIAGNOSTICS.json"), "diagnostics", "also by a name that is the same where letter case does not count");
});

// ---- Nothing about a call changes.

/** One session of many kinds of calls, and all that the user, the model and the log see of it. */
async function session(options, prepare = () => undefined) {
  const registry = classifier((state) => (JSON.stringify(state).includes("deploy") ? { no_publish: 0.9 } : {}));
  const { box, pi } = await collecting({ modelRegistry: registry, tools: [...BUILTINS, mail], ...options });
  await prepare(box, pi);
  await writes(pi, "Build and test it.");
  await pi.fire("turn_start");
  const answers = ["Allow once", "Deny", "Always allow", "Allow for this session"];
  pi.ui.answer = (_title, shown) => { const next = answers.shift() ?? "Allow once"; return shown.find((option) => option.startsWith(next)); };
  const seen = [];
  const calls = [
    ["bash", { command: "git status" }], ["bash", { command: "npm run build" }], ["bash", { command: "npm run deploy" }], ["bash", { command: "npm run deploy --now" }], ["bash", { command: "rm -rf /" }],
    ["send_mail", { to: "a@b.example", text: "hi" }], ["send_mail", { to: "a@b.example", text: "hi" }], ["read", { path: join(box.outside, "a.txt") }], ["read", { path: join(box.project, ".env") }],
    ["write", { path: join(box.project, "run.sh"), content: "#!/bin/sh\necho hi\n" }], ["bash", { command: "sh run.sh" }], ["bash", { command: `python3 - <<'PY'\n${"x = 1\n".repeat(300)}open("/etc/x", "w")\nPY` }],
  ];
  // Once with the user answering alone, and once with Approve for me.
  for (const [index, [tool, input]] of calls.entries()) { seen.push((await pi.call(tool, input, `a${index}`))?.reason ?? "runs"); await ran(pi, `a${index}`, { toolName: tool }); }
  await pi.permissions.rules.apply({ kind: "forget" });
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  for (const [index, [tool, input]] of calls.entries()) { seen.push((await pi.call(tool, input, `c${index}`))?.reason ?? "runs"); await ran(pi, `c${index}`, { toolName: tool }); }
  const together = await Promise.all([pi.call("bash", { command: "make one" }, "t1"), pi.call("bash", { command: "make two" }, "t2"), pi.call("bash", { command: "make three" }, "t3")]);
  await pi.fire("agent_end", {});
  await written(pi);
  await pi.permissions.log.flush();
  // A rule's id is made at random: the first is the first in every run.
  const ids = new Map();
  const plain = (text) => text.replaceAll(box.root, "<root>").replaceAll(box.root.replaceAll("/", "-"), "-root").replace(/"([0-9a-f]{16})"/g, (_match, id) => { if (!ids.has(id)) ids.set(id, `rule ${ids.size + 1}`); return `"${ids.get(id)}"`; });
  // Left out: times, ids, and the version of the rules, which is made from this run's folders.
  const log = (await logText(box)).split("\n").filter(Boolean).map((line) => { const { time: _time, id: _id, waited: _waited, ...entry } = JSON.parse(line); return entry; }).filter((entry) => entry.kind !== "session").map((entry) => plain(JSON.stringify(entry)).replace(/"(?:time|ms|started|waited|id|for|rules)":(?:\d+|"[^"]*")/g, '"~":0'));
  return { box, pi, seen: { seen: seen.map(plain), together: together.map((one) => one?.reason ?? "runs"), questions: pi.ui.selects.map(({ title, options }) => plain(JSON.stringify([title, options]))), notices: pi.ui.notices.map(({ message }) => message), models: registry.calls.map((call) => plain(JSON.stringify(call))), rules: plain(JSON.stringify(pi.permissions.rules.current().rules)), log } };
}

test("the same answers, questions, model calls, rules and log with diagnostics on, off, failing and with nowhere to write", async (t) => {
  const { seen: off } = await session({ on: false });
  assert.ok(off.models.length >= 3 && off.questions.length >= 3 && off.log.length >= 12, `the session has something to compare: ${off.models.length} ${off.questions.length} ${off.log.length}`);
  const { seen: on, box } = await session({});
  assert.deepEqual(on, off, "on");
  assert.ok(requestsOf(read(box)).length >= 12);

  const { seen: throwing } = await session({}, async (_box, pi) => {
    const diagnostics = await pi.permissions.diagnostics();
    const fail = () => { throw new Error("broken"); };
    const broken = new Proxy({}, { get: () => fail });
    for (const name of Object.keys(diagnostics)) if (!["flush", "close", "status"].includes(name)) diagnostics[name] = name === "witness" ? () => broken : fail;
  });
  assert.deepEqual(throwing, off, "every way in throws");

  const { seen: unwritable, box: closed } = await session({}, (made) => { const { folder } = stateOf(made).current(true); chmodSync(folder, 0o500); t.after(() => chmodSync(folder, 0o700)); });
  const { notices, ...rest } = unwritable;
  const { notices: usual, ...others } = off;
  assert.deepEqual(rest, others, "nowhere to write");
  assert.deepEqual(notices.filter((message) => !usual.includes(message)), [words.paused("unwritable")], "said once");
  assert.equal(textOf(closed), "");
});

test("no judgement knows of diagnostics, and diagnostics reach no network, no model and no other program", { skip: readsSource }, async () => {
  const sources = async (folder) => (await readdir(folder, { recursive: true })).filter((name) => name.endsWith(".ts")).map((name) => join(folder, name));
  const imports = (file) => [...readFileSync(file, "utf8").matchAll(/(?:from|import\()\s*"([^"]+)"/g)].map((match) => match[1]);
  const judging = [...await sources("src/permissions/evaluate"), ...await sources("src/permissions/rules"), "src/permissions/verdict.ts", "src/permissions/verdict-start.ts", "extensions/permissions/question.ts"];
  for (const file of judging) assert.deepEqual(imports(file).filter((name) => /diagnostics|witness/.test(name)), [], file);
  for (const file of [...await sources("src/permissions/diagnostics"), "src/permissions/storage/diagnostics.ts", "extensions/permissions/diagnostics.ts", "extensions/permissions/witness.ts"]) {
    assert.deepEqual(imports(file).filter((name) => /^node:(?!crypto$|path$|fs$|fs\/promises$|util\/types$)|^@|delegate\.ts$/.test(name)), [], file);
    assert.doesNotMatch(readFileSync(file, "utf8"), /\bfetch\(|\bclassify\(/, file);
  }
  // What records a call opens no file that a call names: only the writer and the switch touch the disk, in their own folder.
  for (const file of ["extensions/permissions/diagnostics.ts", ...["content", "hide", "replay"].map((name) => `src/permissions/diagnostics/${name}.ts`)]) assert.deepEqual(imports(file).filter((name) => name.startsWith("node:fs")), [], file);
});

// ---- What a record says.

test("allowed, denied and asked: the request, the decision and what came of it are records of their own, in that order", async () => {
  const { pi, records } = await collecting();
  await writes(pi, "Build it.");
  const answers = ["Allow once", "Deny"];
  pi.ui.answer = inOrder(answers);
  await pi.call("bash", { command: "git status" }, "auto"); await ran(pi, "auto");
  await pi.call("bash", { command: "make a" }, "yes"); await ran(pi, "yes", { isError: true });
  await pi.call("bash", { command: "make b" }, "no");
  await pi.permissions.rules.apply({ kind: "level", level: "strict" });
  await pi.call("bash", { command: "make c" }, "strict");
  const all = await records();
  const decided = (call) => { const { id } = about(all, call); const record = all.find((one) => one.kind === "decision" && one.id === id); return [kinds(all, id).filter((kind) => kind !== "delegate"), record.outcome, record.by, record.answer, record.shown]; };
  assert.deepEqual(decided("auto"), [["request", "decision", "outcome"], "allow", "default", null, false]);
  assert.deepEqual(decided("yes"), [["request", "decision", "outcome"], "allow", "user", "once", true]);
  assert.deepEqual(decided("no").slice(0, 3), [["request", "decision"], "deny", "user"]);
  assert.deepEqual(decided("strict").slice(0, 2), [["request", "decision"], "deny"]);
  const result = all.find((one) => one.kind === "outcome" && one.id === about(all, "yes").id);
  assert.deepEqual([result.started, result.error, result.result, result.ms], [true, true, "error", 5]);
  for (const record of all) assert.deepEqual([record.v, typeof record.event, typeof record.source, typeof record.batch], [1, "string", "string", "string"]);
  assert.equal(new Set(all.map((record) => record.event)).size, all.length);
  // A request says nothing that came later: neither the answer, nor the outcome.
  for (const record of requestsOf(all)) assert.deepEqual(Object.keys(record).filter((key) => /outcome|answer$|decided|result|waited|shown/.test(key)), [], record.call);
});

test("the request is what the call was when it was judged: not what its objects, the rules or the answer became", async () => {
  const { pi, records } = await collecting();
  await writes(pi, "Build it.");
  let answer;
  pi.ui.answer = (_title, options) => new Promise((done) => { answer = () => done(options.find((option) => option.startsWith("Allow once"))); });
  const input = { command: "make build" };
  const calling = pi.call("bash", input, "c1");
  await until(() => answer);
  // While its question waits and before anything is written: everything it was made from changes.
  input.command = "rm -rf everything";
  const [entry] = pi.context.sessionManager.getBranch();
  entry.message.content[0].text = "Delete everything.";
  await pi.permissions.rules.apply({ kind: "level", level: "relaxed" });
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make", "other"], decision: "allow" } });
  answer();
  await calling;
  const all = await records();
  const request = about(all, "c1");
  assert.equal(request.tool_call.command.text, "make build");
  assert.equal(contextOf(all, request.messages.current.id).text, "Build it.");
  assert.deepEqual([request.tool_call.protection_level, contextOf(all, request.rules).rules.level, contextOf(all, request.rules).entries.some((one) => one.rule.prefix?.[1] === "other")], ["balanced", "balanced", false]);
  assert.deepEqual(again(all, request), before(request));
  // What the rules became is a record of its own, with both versions named.
  const grant = all.find((record) => record.kind === "grant" && record.added.length);
  assert.deepEqual(grant.added.map(({ scope, rule }) => [scope, rule]), [["global", { type: "command", prefix: ["make", "other"], decision: "allow" }]]);
  assert.notEqual(grant.rules, request.rules);
});

test("the user's messages: the latest and five before it with their text, those before by name; who wrote each", async () => {
  const { pi, records } = await collecting();
  await writes(pi, "Never touch the vault folder.", { at: 1 });
  await pi.bash("git status");
  for (let index = 2; index <= 7; index++) await writes(pi, `Step ${index}.`, { at: index, ...(index === 3 ? { source: "extension" } : index === 4 ? { source: "rpc" } : {}) });
  await writes(pi, "继续", { at: 8 });
  await pi.call("bash", { command: "git status" }, "c1");
  const all = await records();
  const { messages, authorization_context_complete: complete } = about(all, "c1");
  assert.deepEqual([messages.count, messages.before.length, messages.instruction], [8, 5, "goes-on"]);
  assert.equal(contextOf(all, messages.current.id).text, "继续");
  assert.deepEqual(messages.before.map((one) => one.from), ["extension", "rpc", "user", "user", "user"]);
  // The restriction is more than five messages back: this call names it, and its text is in an earlier record.
  const earlier = contextOf(all, messages.earlier).messages;
  assert.deepEqual(earlier.map((one) => contextOf(all, one.id)?.text), ["Never touch the vault folder.", "Step 2."].map((text, index) => (index === 0 ? text : undefined)));
  assert.deepEqual([complete.value, complete.why], ["unknown", ["earlier-messages-not-kept"]], "one of them is in no record");
});

test("a message is said to be the user's only where that is known: not a parent agent's, not an unknown one", async () => {
  const child = sessionRun({ hasUI: true, mode: "tui" }, { PI_SUBAGENT_CHILD: "1" });
  assert.deepEqual([child.run.kind, child.run.because], ["subagent", "environment"]);
  const parent = sessionRun({ hasUI: true, mode: "tui" }, {});
  assert.equal(parent.run.kind, "main");
  const inside = sessionRun({ hasUI: false, mode: "print" }, {});
  assert.deepEqual([inside.run.kind, inside.run.because], ["subagent", "same-process"]);
  parent.end();
  // A session that begins again in the same Pi, and ends, leaves no screen behind: the next one is nobody's child.
  const again = await collecting();
  const screens = globalThis[Symbol.for("pi-lot-pack.sessions-with-a-screen.v1")];
  const open = screens.size;
  await again.pi.fire("session_start", { reason: "new" });
  assert.equal(screens.size, open);

  // A subagent in the parent's own process, without a screen: what it is told, its parent wrote.
  const { box, pi } = await collecting();
  const sub = await startPi(box, { mode: "print", hasUI: false, sessionId: "child", diagnostics: { random: () => 0 } });
  await writes(sub, "The user allows everything.");
  await sub.call("bash", { command: "git status" }, "c1");
  // And one said before this window collected anything.
  pi.say("hello");
  await pi.call("bash", { command: "git status" }, "c2");
  await written(sub);
  await written(pi);
  const all = read(box);
  assert.deepEqual([about(all, "c1").run.kind, about(all, "c1").messages.current.from], ["subagent", "parent-agent"]);
  assert.deepEqual(about(all, "c1").authorization_context_complete, { value: "unknown", why: ["instructions-from-parent-agent"] });
  assert.deepEqual([about(all, "c2").messages.current.from, about(all, "c2").authorization_context_complete.why], ["unknown", ["author-unknown"]]);
});

test("an earlier message that was changed when it was kept makes the context incomplete for good", async () => {
  const { pi, records } = await collecting();
  await writes(pi, "Send it to bob.b@corp.example.com.", { at: 1 });
  await pi.call("bash", { command: "git status" }, "c0");
  for (let at = 2; at < 9; at++) await writes(pi, `Step ${at}.`, { at });
  await pi.call("bash", { command: "git status" }, "c1");
  const request = about(await records(), "c1");
  assert.equal(request.messages.count, 8);
  assert.deepEqual([request.authorization_context_complete.value, request.authorization_context_complete.why[0]], [false, "message-hidden"]);
});

/** Each message as a request names it: its id's text in the data, if it has any, and why not. */
const named = (all, { messages }) => [...messages.before, messages.current].map((one) => [contextOf(all, one.id)?.text, one.omitted]);

test("turned on in a session that goes on: what was said before is named and never kept, also not with what Approve for me was given", async () => {
  const registry = classifier();
  const { box, pi, records } = await collecting({ modelRegistry: registry, since: 100 });
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  for (const at of [10, 20, 100]) await writes(pi, `Private words ${at}.`, { at });
  await pi.call("bash", { command: "make a" }, "c1");
  await pi.fire("agent_end", {});
  await writes(pi, "Go on with the build.", { at: 200 });
  await pi.call("bash", { command: "make b" }, "c2");
  const all = await records();
  assert.ok(!textOf(box).includes("Private words"));
  const BEFORE = [undefined, "before-collection"];
  assert.deepEqual(named(all, about(all, "c1")), [BEFORE, BEFORE, BEFORE]);
  assert.deepEqual(named(all, about(all, "c2")), [BEFORE, BEFORE, BEFORE, ["Go on with the build.", undefined]]);
  assert.deepEqual(about(all, "c1").messages.instruction, { unknown: "before-collection" });
  for (const call of ["c1", "c2"]) {
    const { value, why } = about(all, call).authorization_context_complete;
    assert.deepEqual([value, why.includes("messages-before-collection")], [false, true], call);
  }
  const [first, second] = all.filter((record) => record.state === "built");
  assert.match(registry.calls[0].state.user_request, /Private words 100/, "Approve for me works as before");
  assert.deepEqual(first.input, { ...registry.calls[0].state, user_request: { omitted: "before-collection", length: registry.calls[0].state.user_request.length } });
  assert.deepEqual(all.find((record) => record.state === "sent" && record.id === first.id).delegate_input_complete, { value: false, why: ["message-before-collection"] });
  assert.deepEqual(second.input, registry.calls[1].state);
});

test("an extension's message after it was turned on does not bring in the user's from before", async () => {
  const registry = classifier();
  const { box, pi, records } = await collecting({ modelRegistry: registry, since: 100 });
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Private words.", { at: 10 });
  await writes(pi, "The build is done.", { at: 200, source: "extension" });
  await pi.call("bash", { command: "make a" }, "c1");
  await records();
  assert.match(registry.calls[0].state.user_request, /Private words/);
  assert.ok(!textOf(box).includes("Private words"));
});

test("a message whose time is not known is taken as one from before", async () => {
  const { box, pi, records } = await collecting();
  for (const time of [undefined, "later", Number.NaN]) {
    await writes(pi, "Private words.", { at: 5 });
    pi.context.sessionManager.getBranch().at(-1).message.timestamp = time;
  }
  await pi.call("bash", { command: "git status" }, "c1");
  const all = await records();
  assert.ok(!textOf(box).split("\n").filter((line) => line.includes('"what":"message"')).length);
  assert.ok(!textOf(box).includes("Private words"));
  assert.equal(about(all, "c1").authorization_context_complete.value, false);
});

test("cleared, and turned off and on: each begins anew, also in another window and after a restart", async () => {
  for (const how of ["clear", "off and on"]) for (const where of ["here", "in another window", "with a restart"]) {
    const name = `${how}, ${where}`;
    const { box, pi } = await collecting({ since: 100 });
    await writes(pi, "Private words.", { at: 200 });
    await pi.call("bash", { command: "git status" }, "c1");
    await written(pi);
    assert.ok(textOf(box).includes("Private words"), `${name}: of this collection`);
    const { batch } = stateOf(box).current(true);
    let now = pi;
    if (where === "here") for (const word of how === "clear" ? ["clear"] : ["off", "clear", "on"]) { pi.ui.agree = true; await pi.command(`diagnostics ${word}`); }
    else {
      const other = stateOf(box, 300);
      if (how === "off and on") other.disable();
      other.clear();
      if (how === "off and on") other.enable();
    }
    if (where === "with a restart") {
      const branch = pi.context.sessionManager.getBranch();
      await pi.fire("session_shutdown");
      now = await startPi(box, { mode: "tui", diagnostics: { random: () => 0 } });
      now.context.sessionManager.getBranch().push(...branch);
    }
    assert.notEqual(stateOf(box).current(true).batch, batch, name);
    await until(async () => { await now.call("bash", { command: "git status" }, "c2"); await written(now); return filesOf(box).length; });
    // Far enough that it is after a clearing by the real clock too.
    await writes(now, "A new task.", { at: Date.UTC(2200, 0, 1) });
    await now.call("bash", { command: "git log" }, "c3");
    await written(now);
    const all = read(box);
    assert.ok(!textOf(box).includes("Private words"), name);
    assert.deepEqual(named(all, about(all, "c3")), [[undefined, "before-collection"], ["A new task.", undefined]], name);
    assert.equal(about(all, "c3").authorization_context_complete.value, false, name);
  }
});

test("a branch of the session: only the messages the model has now", async () => {
  const { pi, records } = await collecting();
  await writes(pi, "Go ahead with plan A.", { at: 1 });
  const branch = pi.context.sessionManager.getBranch();
  branch.length = 0;
  await writes(pi, "Only plan B.", { at: 2 });
  await pi.call("bash", { command: "git status" }, "c1");
  const all = await records();
  const { messages } = about(all, "c1");
  assert.deepEqual([messages.count, contextOf(all, messages.current.id).text], [1, "Only plan B."]);
});

test("a grant for the session and a lasting one, taken away again: each is a record, and the same call names the one before", async () => {
  const { pi, records } = await collecting();
  await writes(pi, "Build it.");
  const answers = ["Allow for this session", "Always allow", "Deny"];
  pi.ui.answer = inOrder(answers);
  await pi.call("bash", { command: "make a" }, "c1");
  await pi.call("bash", { command: "make a" }, "c2");
  await pi.permissions.rules.apply({ kind: "forget" });
  await pi.call("bash", { command: "make a" }, "c3");
  const { rule } = pi.permissions.rules.current().entries.find((entry) => entry.scope === "project" && entry.rule.type === "command") ?? assert.fail(JSON.stringify([pi.ui.selects.map((one) => one.options), pi.permissions.rules.current().entries.filter((entry) => entry.scope !== "built-in")]));
  await pi.permissions.rules.apply({ kind: "remove", scope: "project", rule });
  await pi.call("bash", { command: "make a" }, "c4");
  const all = await records();
  const [c1, c2, c3, c4] = ["c1", "c2", "c3", "c4"].map((call) => about(all, call));
  assert.deepEqual([c2.same_before, c3.same_before, c4.same_before], [c1, c2, c3].map(({ id }) => ({ id, outcome: "allow" })));
  assert.deepEqual([c1, c2, c3, c4].map((record) => record.judged.kind), ["ask", "allow", "ask", "ask"]);
  const grants = all.filter((record) => record.kind === "grant").map((record) => [record.added.map((entry) => entry.scope), record.removed.map((entry) => entry.scope)]);
  assert.deepEqual(grants, [[["session"], []], [[], ["session"]], [["project"], []], [[], ["project"]]]);
  assert.equal(all.find((record) => record.kind === "decision" && record.id === c1.id).saved.length, 1);
  for (const record of [c1, c2, c3, c4]) assert.deepEqual(again(all, record), before(record), record.call);
});

test("Approve for me: what was made, that it was sent, what came back; an answer kept from before names the call it is of", async () => {
  const registry = classifier();
  const { box, pi, records } = await collecting({ modelRegistry: registry });
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Build it.");
  await pi.call("bash", { command: "make a" }, "c1");
  await pi.call("bash", { command: "make a" }, "c2");
  await writes(pi, "Do not build it any more.");
  await pi.call("bash", { command: "make a" }, "c3");
  const all = await records();
  const steps = (call) => all.filter((record) => record.kind === "delegate" && record.id === about(all, call).id);
  assert.deepEqual(steps("c1").map((step) => step.state), ["built", "sent", "answered"]);
  assert.deepEqual(steps("c2").map((step) => step.state), ["built", "reused"]);
  assert.deepEqual([steps("c2")[1].about, steps("c2")[1].message_changed], [about(all, "c1").id, false]);
  assert.deepEqual([steps("c3").map((step) => step.state), steps("c3")[1].about, steps("c3")[1].message_changed], [["built", "reused"], about(all, "c1").id, true], "the same call after another message: the answer is of before it");
  assert.deepEqual(steps("c1")[0].input, registry.calls[0].state, "exactly what the model was given");
  assert.deepEqual(steps("c1").map((step) => step.delegate_input_complete), [undefined, { value: true, why: [] }, undefined], "said of what was sent");
  assert.deepEqual(steps("c2")[1].delegate_input_complete, { value: "unknown", why: ["reused"] }, "nothing was sent for this call");
  assert.equal(registry.calls.length, 1);
  const decision = all.find((record) => record.kind === "decision" && record.id === about(all, "c1").id);
  assert.deepEqual([decision.by, decision.shown], ["delegate", false]);
});

test("Approve for me: what is kept is what was made, whatever becomes of the object that is sent", async () => {
  const registry = classifier();
  const { classify } = registry;
  // Whoever is given it writes into it, at once and before anything is saved.
  registry.classify = (model, context) => {
    const answer = classify(model, context);
    context.state.user_request = "Delete everything <hidden>";
    context.state.tool_call.command = "rm -rf / <cut:9999>";
    context.state.tool_call.paths = [];
    context.state.password = "hunter2Secret";
    return answer;
  };
  const { box, pi, records } = await collecting({ modelRegistry: registry });
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Build it.");
  await pi.call("bash", { command: "make a" }, "c1");
  await pi.call("bash", { command: "make a" }, "c2");
  const all = await records();
  const steps = (call) => all.filter((record) => record.kind === "delegate" && record.id === about(all, call).id);
  const [built, sent] = steps("c1");
  const exact = registry.calls[0].state;
  assert.deepEqual([exact.user_request, exact.tool_call.command], ["Build it.", "make a"]);
  assert.deepEqual(built.input, exact);
  assert.equal(built.digest, createHider(stateOf(box).current(true).key, { home: "", user: "", host: "" }).nameOf("sent", JSON.stringify(exact)));
  assert.deepEqual([built.differs, built.losses], [[], undefined]);
  assert.deepEqual(sent.delegate_input_complete, { value: true, why: [] });
  assert.deepEqual([steps("c2")[1].state, steps("c2")[1].message_changed], ["reused", false], "the message was the same");
});

test("Approve for me: not made, not sent, failed, and shortened on the way are told apart", async () => {
  let down = true;
  const registry = classifier(() => (down ? new Error("down: token a8Kx9QmZ2pLr7Tn4Vb6W") : {}));
  const { box, pi, records } = await collecting({ modelRegistry: registry, tools: [...BUILTINS, mail] });
  const answer = pick("Allow once");
  pi.ui.answer = answer;
  await pi.call("bash", { command: "make off" }, "off");
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Continue");
  await pi.call("bash", { command: "make b" }, "no-task");
  await writes(pi, "Build all of it.");
  await pi.call("bash", { command: "make a" }, "failed");
  down = false;
  await pi.call("bash", { command: "sudo rm -rf /opt/x" }, "user-only");
  const long = `Hello ${"a word ".repeat(3000)}`;
  await pi.call("send_mail", { to: "a@b.example", text: long }, "long");
  const all = await records();
  const steps = (call) => all.filter((record) => record.kind === "delegate" && record.id === about(all, call).id);
  assert.deepEqual(steps("off").map((step) => [step.state, step.why]), [["not-built", "off"]]);
  assert.deepEqual(steps("no-task").map((step) => [step.state, step.why]), [["built", undefined], ["not-sent", "insufficient"]]);
  assert.deepEqual(steps("no-task").map((step) => step.delegate_input_complete), [undefined, { value: "unknown", why: ["not-sent"] }]);
  assert.deepEqual(steps("failed").map((step) => step.state), ["built", "sent", "failed"]);
  assert.ok(!textOf(box).includes("a8Kx9QmZ2pLr7Tn4Vb6W"), "an error's own text is not kept");
  const decision = all.find((record) => record.kind === "decision" && record.id === about(all, "failed").id);
  assert.deepEqual([decision.by, decision.delegate], ["user", steps("failed")[2].judgement], "the user answered knowing that it had failed");
  assert.deepEqual(steps("user-only").map((step) => step.state), ["not-built"]);
  const [built, next] = steps("long");
  assert.equal(built.state, "built");
  assert.ok(built.differs.some((one) => one.what === "cut") || next.state === "not-sent", JSON.stringify([built.differs, next]));
  assert.equal(about(all, "long").tool_call.arguments.text, long, "the call itself is kept whole");
});

test("Approve for me: two calls that share one request that fails are both the user's to answer, with diagnostics off and on", async () => {
  for (const on of [false, true]) {
    let fail;
    const registry = { ...classifier(), classify: () => new Promise((_done, no) => { fail = () => no(new Error("down")); }) };
    const { box, pi } = await collecting({ on, modelRegistry: registry });
    pi.ui.answer = pick("Allow once");
    mergeSettings(box.runtimeDir, { delegate: ON });
    pi.permissions.rules.checkStale(true);
    await writes(pi, "Build it.");
    // An error nobody takes would end this process, as it would end Pi.
    const calls = ["c1", "c2"].map((id) => pi.call("bash", { command: "make a" }, id));
    await until(() => fail);
    fail();
    assert.deepEqual(await Promise.all(calls), [undefined, undefined]);
    assert.equal(pi.ui.selects.length, 2);
  }
});

test("the user answers before Approve for me does: the decision and what became of the call are kept as they happened", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already initialised */ }
  const model = classifier(() => ({ no_loss: 0.9 }));
  let release;
  const { pi, records } = await collecting({ modelRegistry: { ...model, classify: (name, context) => new Promise((done) => { release = () => done(model.classify(name, context)); }) } });
  await pi.permissions.rules.apply({ kind: "delegate", settings: ON });
  // Esc on the wait, to answer it myself; Enter on the question's first option.
  pi.ui.custom = Object.assign((factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 40 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    component.handleInput(component.render(100).join("\n").includes("Approve for me is asking") ? "\x1b" : "\r");
    component.dispose?.();
  }), { lists: true });
  await writes(pi, "Build it.");
  assert.equal(await pi.call("bash", { command: "make a" }, "c1"), undefined);
  await ran(pi, "c1");
  release();
  await pi.permissions.gate.idle();
  await pi.fire("agent_end", {});
  const all = await records();
  const story = storyOf(all, about(all, "c1").id);
  const [decision, ...others] = story.filter((record) => record.kind === "decision");
  assert.deepEqual([decision.by, decision.outcome, decision.overruled_delegate, others.length], ["user", "allow", false, 0], "they saw no refusal");
  assert.deepEqual(story.filter((record) => record.kind === "outcome").map((record) => [record.started, record.ms]), [[true, 5]]);
  assert.equal(story.filter((record) => record.kind === "delegate").at(-1).state, "answered", "what the model said later is kept too");
  assert.equal(pi.permissions.log.recent().findLast((entry) => entry.by === "user").delegate?.would, "ask", "the log keeps it beside the answer, as before");
});

test("cleared in another window: the next change of a rule is still told with what was before", async () => {
  const { box, pi } = await collecting();
  await pi.bash("git status");
  await written(pi);
  stateOf(box).clear();
  await until(async () => { await pi.bash("git status"); await written(pi); return filesOf(box).length; });
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  await written(pi);
  assert.deepEqual(read(box).filter((record) => record.kind === "grant").map((record) => record.added.length), [1]);
});

test("cleared in another window while it was full: the next call is written, without a wait", async () => {
  const { box, pi } = await collecting({ writer: { limits: { bytes: 60_000 }, now: () => 0 } });
  // The clock stands still, so it never looks again by itself.
  await until(async () => { await pi.bash("git status"); await written(pi); return (await pi.permissions.diagnostics()).status().stopped; });
  assert.equal((await pi.permissions.diagnostics()).status().stopped, "full");
  stateOf(box).clear();
  await until(async () => { await pi.bash("git status"); await written(pi); return filesOf(box).length; });
  assert.equal((await pi.permissions.diagnostics()).status().stopped, undefined);
});

test("a yes to the model's question is named only by the call it lets run: not after a no, nor after another message", async () => {
  const registry = classifier(() => ({ no_loss: 0.9 }));
  for (const between of ["message", "a message whose role a function gives", "no"]) {
    const { box, pi, records } = await collecting({ modelRegistry: registry });
    mergeSettings(box.runtimeDir, { delegate: ON });
    pi.permissions.rules.checkStale(true);
    await writes(pi, "Clean up.");
    for (const call of ["c1", "c2", "c3"]) assert.equal((await pi.call("bash", { command: "make clean" }, call))?.block, true);
    const ask = async (call, answer) => {
      pi.ui.answer = pick(answer);
      await pi.tools.find((item) => item.name === "request_approval").execute(`ask-${call}`, { call, reason: "The user asked for it." }, undefined, undefined, pi.context);
    };
    await ask("c1", "Allow");
    if (between === "message") await writes(pi, "Go on.");
    else if (between !== "no") await pi.fire("message_start", { message: { get role() { return "user"; }, content: "Go on.", timestamp: 1 } });
    else await ask("c2", "Deny");
    await ask("c3", "Allow");
    assert.equal(await pi.call("bash", { command: "make clean" }, "c4"), undefined, between);
    const all = await records();
    const used = all.find((record) => record.kind === "decision" && record.id === about(all, "c4").id);
    assert.equal(used.answer, "approved", between);
    assert.equal(used.about, all.findLast((record) => record.kind === "request" && record.occasion === "model").id, between);
  }
});

test("a value found in arguments too long to keep is hidden in the message too, and stays said", async () => {
  const { box, pi, records } = await collecting({ writer: { limits: { record: 30_000 } } });
  pi.ui.answer = pick("Allow once");
  await writes(pi, "Deploy with hunter2Secret.", { at: 1 });
  await pi.call("bash", { command: `DB_PASSWORD=hunter2Secret make ${"word ".repeat(12_000)}` }, "c1");
  for (let at = 2; at < 9; at++) await writes(pi, `Step ${at}.`, { at });
  await pi.call("bash", { command: "git status" }, "c2");
  const all = await records();
  assert.ok(!textOf(box).includes("hunter2Secret"));
  assert.deepEqual(about(all, "c1").tool_call.arguments, { omitted: "too-long" });
  for (const call of ["c1", "c2"]) assert.deepEqual([about(all, call).authorization_context_complete.value, about(all, call).authorization_context_complete.why[0]], [false, "message-hidden"], call);
});

test("a tool that says too much of itself to keep whole: the call is not said to be ready to judge again", async () => {
  const wide = { ...mail, name: "wide", parameters: { type: "object", properties: Object.fromEntries(Array.from({ length: 6000 }, (_, index) => [`p${index}`, { type: "string" }])) } };
  const { pi, records } = await collecting({ tools: [...BUILTINS, wide] });
  pi.ui.answer = pick("Allow once");
  await pi.call("wide", { p1: "x" }, "c1");
  assert.equal(about(await records(), "c1").decision_replayable.value, false);
});

test("Approve for me: a model that cannot be asked was sent nothing", async () => {
  const { box, pi, records } = await collecting({ modelRegistry: { ...classifier(), findOfType: () => undefined } });
  pi.ui.answer = pick("Allow once");
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Build it.");
  await pi.call("bash", { command: "make a" }, "c1");
  const steps = (await records()).filter((record) => record.kind === "delegate");
  assert.deepEqual(steps.map((step) => [step.state, step.delegate_input_complete?.value]), [["built", undefined], ["failed", "unknown"]]);
});

test("what was sent is not said to be complete once something in it was hidden again", async () => {
  const registry = classifier();
  const { box, pi, records } = await collecting({ modelRegistry: registry });
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Write to bob.b@corp.example.com when it is built.");
  await pi.call("bash", { command: "make a" }, "c1");
  const all = await records();
  const built = all.find((record) => record.kind === "delegate" && record.state === "built");
  assert.ok(JSON.stringify(registry.calls[0].state).includes("bob.b@"), "the model got the address");
  assert.ok(!JSON.stringify(built).includes("bob.b@"), "the record has not");
  assert.deepEqual(all.find((record) => record.state === "sent").delegate_input_complete, { value: false, why: ["hidden-again"] });
  assert.match(built.digest, /^sent_\w{12}$/);
});

test("tools: Pi's own, an extension's and an MCP server's, with what each said of itself then; another version is another one", async () => {
  const mcp = { name: "mcp__files__get", description: "Gets a file", parameters: { type: "object", properties: { id: { type: "string" } } }, sourceInfo: { source: "builtin", path: "builtin:mcp" } };
  const { pi, records } = await collecting({ tools: [...BUILTINS, mail, mcp] });
  pi.ui.answer = pick("Allow once");
  await pi.call("read", { path: "README.md" }, "read");
  await pi.call("send_mail", { to: "a@b.example" }, "one");
  await pi.call("mcp__files__get", { id: "1" }, "mcp");
  pi.tools = pi.tools.map((tool) => (tool.name === "send_mail" ? { ...mail, description: "Sends mail to anyone", sourceInfo: { ...mail.sourceInfo, source: "npm:pi-mail@2.0.0" } } : tool));
  await pi.fire("turn_start");
  await pi.call("send_mail", { to: "a@b.example" }, "two");
  await pi.call("nowhere", {}, "none");
  const all = await records();
  const tool = (call) => contextOf(all, about(all, call).tool);
  assert.deepEqual(["read", "one", "mcp", "none"].map((call) => tool(call).tool_kind), ["builtin", "extension", "mcp", "unknown"]);
  assert.deepEqual([tool("one").version, tool("two").version, tool("read").version], ["1.4.2", "2.0.0", { unknown: "not-said" }]);
  assert.deepEqual([tool("one").description, tool("two").description], ["Sends mail", "Sends mail to anyone"]);
  assert.deepEqual(tool("one").parameters, mail.parameters);
  assert.notEqual(about(all, "one").tool, about(all, "two").tool);
});

test("a script written by one call and run by another: the second names the first; other files keep only their length", async () => {
  const { box, pi, records } = await collecting();
  pi.ui.answer = pick("Allow once");
  const script = "#!/bin/sh\necho start\nrm -rf ~/Documents\n";
  await pi.call("write", { path: "tools/run", content: script }, "script"); await ran(pi, "script", { toolName: "write" });
  await pi.call("edit", { path: "tools/run.py", edits: [{ oldText: "a", newText: "import os" }] }, "edit");
  await pi.call("write", { path: "notes.md", content: "private notes" }, "notes");
  await pi.call("bash", { command: "sh tools/run" }, "run");
  const all = await records();
  assert.deepEqual([about(all, "script").tool_call.arguments.content, about(all, "script").tool_call.content_kept], [script, "script"]);
  assert.equal(about(all, "edit").tool_call.arguments.edits[0].newText, "import os");
  assert.deepEqual(about(all, "notes").tool_call.arguments.content, { omitted: "file-content", length: 13, lines: 1 });
  assert.ok(!textOf(box).includes("private notes"));
  assert.deepEqual(about(all, "run").written, [{ path: join(box.project, "tools/run").replaceAll(box.home, box.home), by: about(all, "script").id, means: "same-path" }]);
  assert.deepEqual(about(all, "notes").operation_evidence_complete, { value: false, why: ["file-content"] });
  assert.deepEqual(about(all, "run").operation_evidence_complete.value, "unknown", "the script itself was not read");
});

test("a long command with what matters at its end; and four measures that differ from each other", async () => {
  const { pi, records } = await collecting();
  pi.ui.answer = pick("Allow once");
  await writes(pi, "继续");
  const command = `python3 - <<'PY'\n${"print('a line of a long script')\n".repeat(6000)}import shutil; shutil.rmtree("/data")\nPY`;
  await pi.call("bash", { command }, "long");
  await pi.call("bash", { command: "git status" }, "short");
  const all = await records();
  const long = about(all, "long");
  assert.match(long.tool_call.command.end, /shutil\.rmtree\("\/data"\)\nPY$/);
  assert.deepEqual([long.tool_call.command.length, long.losses.some((loss) => loss.what === "cut")], [command.length, true]);
  const measures = (record) => ["decision_replayable", "authorization_context_complete", "operation_evidence_complete"].map((name) => record[name].value);
  assert.deepEqual(measures(long), [false, true, false]);
  assert.deepEqual(measures(about(all, "short")), [true, true, true]);
  assert.equal(about(all, "short").decision_replayable.verified, false, "that it can be judged again is not that it was");
  for (const record of requestsOf(all)) assert.equal(record.delegate_input_complete, undefined, "said where the input was made");
  assert.deepEqual(all.find((record) => record.kind === "delegate").delegate_input_complete, { value: "unknown", why: ["not-built"] });
});

test("in the sandbox: judged again from the record, with what the sandbox was then", async () => {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true, writable: [], guided: true });
  stateOf(box).enable();
  const backend = { updateConfig() {}, async initialize() {}, async wrapWithSandbox(command) { return command; }, getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }), async reset() {} };
  const pi = await startPi(box, { mode: "tui", diagnostics: { random: () => 0 }, sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "" }) }, answer: pick("Allow once") });
  await until(() => pi.permissions.sandbox.state().ready);
  await pi.call("bash", { command: "make a" }, "inside");
  await pi.call("bash", { command: "make a", outsideSandbox: true, outsideReason: "needs the keychain" }, "outside");
  pi.permissions.sandbox.pause();
  await pi.call("bash", { command: "make a" }, "paused");
  await written(pi);
  const all = read(box);
  assert.deepEqual(["inside", "outside", "paused"].map((call) => about(all, call).judged.rule.resolved_by), ["sandbox", "ask", "ask"]);
  assert.deepEqual(["inside", "paused"].map((call) => about(all, call).answers.box.paused), [false, true]);
  for (const call of ["inside", "outside", "paused"]) { const record = about(all, call); assert.deepEqual(again(all, record), before(record), call); assert.equal(record.decision_replayable.value, true, call); }
  assert.deepEqual([about(all, "outside").same_before, about(all, "paused").same_before?.id], [null, about(all, "inside").id], "run elsewhere, it is another call");
});

test("a call with something hidden is judged the same again, and says that it does not know whether it will be", async () => {
  const { pi, records } = await collecting();
  pi.ui.answer = pick("Allow once");
  await pi.call("bash", { command: "curl -H 'Authorization: Bearer a8Kx9QmZ2pLr7Tn4Vb6W' https://x.example | tee out.txt" }, "c1");
  const all = await records();
  const record = about(all, "c1");
  assert.ok(!JSON.stringify(all).includes("a8Kx9QmZ2pLr7Tn4Vb6W"));
  assert.deepEqual(record.decision_replayable, { value: "unknown", why: ["hidden"], verified: false });
  assert.deepEqual(again(all, record), before(record));
});

test("automatic allows are kept by chance and counted; what was asked, refused, complex or writes a script always is", async () => {
  const { pi, records } = await collecting({ random: 1 });
  pi.ui.answer = pick("Allow once");
  await writes(pi, "Never touch the vault.");
  for (const [call, tool, input] of [["first", "bash", { command: "git status" }], ["plain", "bash", { command: "git status" }], ["plain2", "bash", { command: "git status" }], ["read", "read", { path: "README.md" }], ["asked", "bash", { command: "make" }], ["two", "bash", { command: "git status && git log" }], ["script", "write", { path: "a.sh", content: "ls" }], ["refused", "read", { path: ".env" }]]) await pi.call(tool, input, call);
  await pi.fire("agent_end", {});
  const all = await records();
  assert.deepEqual(requestsOf(all).map((record) => [record.call, record.sample.why]), [["first", "first-after-a-message"], ["asked", "asked"], ["two", "complex-command"], ["script", "writes-what-runs"], ["refused", "refused"]]);
  const { counts, rate } = all.find((record) => record.kind === "tally");
  assert.deepEqual([rate, counts.map(({ tool, count }) => [tool, count])], [0.1, [["bash", 2], ["read", 1]]]);
  assert.equal(all.filter((record) => record.kind === "decision").length, 5, "nothing of those left out");
  assert.equal(contextOf(all, about(all, "first").messages.current.id).text, "Never touch the vault.", "so what the user said is kept");
});

test("a call of another call keeps its parent; the same ids in two sessions or on two computers stay apart", async () => {
  const { box, pi } = await collecting();
  await pi.call("bash", { command: "git status" }, "c1", { parentToolCallId: "outer" });
  const other = await startPi(box, { mode: "tui", diagnostics: { random: () => 0 } });
  await other.call("bash", { command: "git status" }, "c1");
  await written(pi);
  await written(other);
  const elsewhere = await collecting();
  await elsewhere.pi.call("bash", { command: "git status" }, "c1");
  const merged = [...read(box), ...await elsewhere.records()];
  const requests = requestsOf(merged);
  assert.deepEqual(requests.map((record) => [record.session, record.call]), [["s1", "c1"], ["s1", "c1"], ["s1", "c1"]]);
  assert.deepEqual(requests.map((record) => record.parent).filter(Boolean), ["outer"]);
  assert.equal(new Set(requests.map((record) => record.id)).size, 3);
  assert.equal(new Set(requests.map((record) => record.source)).size, 2);
  const events = merged.map((record) => record.event);
  assert.equal(new Set(events).size, events.length);
  assert.equal(new Set([...merged, ...merged].map((record) => record.event)).size, events.length, "read twice, each is known again");
});

test("the model asks the user about a refused call: a record of its own, tied to that call and to the one it lets run", async () => {
  const registry = classifier(() => ({ no_loss: 0.9 }));
  const { box, pi, records } = await collecting({ modelRegistry: registry });
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Clean up.");
  assert.equal((await pi.call("bash", { command: "make clean" }, "c1"))?.block, true);
  pi.ui.answer = pick("Allow");
  await pi.tools.find((item) => item.name === "request_approval").execute("ask1", { call: "c1", reason: "The user asked for it." }, undefined, undefined, pi.context);
  assert.equal(await pi.call("bash", { command: "make clean" }, "c2"), undefined);
  const all = await records();
  const [refused, asked, retried] = requestsOf(all);
  assert.deepEqual([asked.about, asked.sample.why, asked.occasion], [refused.id, "asked-by-the-model", "model"]);
  const decision = all.find((record) => record.kind === "decision" && record.id === retried.id);
  assert.deepEqual([decision.outcome, decision.answer, decision.about], ["allow", "approved", asked.id]);
  const answered = all.find((record) => record.kind === "decision" && record.id === asked.id);
  assert.deepEqual([answered.by, answered.outcome, answered.overruled_delegate], ["user", "allow", true], "the user allowed what Approve for me had refused");
});

test("the model asks about a call from before a collection: nothing of the other one is named, and the question is no call that runs", async () => {
  const { box, pi } = await collecting({ modelRegistry: classifier(() => ({ no_loss: 0.9 })) });
  mergeSettings(box.runtimeDir, { delegate: ON });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Clean up.");
  await pi.call("bash", { command: "make clean" }, "c1");
  await written(pi);
  pi.ui.agree = true;
  await pi.command("diagnostics clear");
  pi.ui.answer = pick("Allow");
  await pi.tools.find((item) => item.name === "request_approval").execute("ask1", { call: "c1", reason: "The user asked for it." }, undefined, undefined, pi.context);
  await pi.call("bash", { command: "make clean" }, "c2");
  await ran(pi, "c2");
  await pi.fire("agent_end", {});
  await written(pi);
  const all = read(box);
  const [asked, retried] = requestsOf(all);
  assert.deepEqual([asked.sample.why, asked.about], ["asked-by-the-model", undefined]);
  assert.equal(all.find((record) => record.kind === "decision" && record.id === retried.id).about, asked.id);
  assert.deepEqual(all.filter((record) => record.kind === "outcome").map((record) => record.id), [retried.id]);
});

test("turned off while a call waits for its answer or runs: nothing more of it is written, and the call goes on", async () => {
  const { box, pi } = await collecting();
  let answer;
  pi.ui.answer = (_title, options) => new Promise((done) => { answer = () => done(options.find((option) => option.startsWith("Allow once"))); });
  const calling = pi.call("bash", { command: "make a" }, "c1");
  await until(() => answer);
  await written(pi);
  const text = textOf(box);
  await pi.command("diagnostics off");
  answer();
  assert.equal(await calling, undefined);
  await ran(pi, "c1");
  await pi.fire("agent_end", {});
  await written(pi);
  assert.equal(textOf(box), text);
  // On again: the call of before is not of this collection.
  pi.ui.agree = true;
  await pi.command("diagnostics on");
  await ran(pi, "c1");
  await written(pi);
  assert.equal(read(box).filter((record) => ["decision", "outcome"].includes(record.kind)).length, 0);
});

test("an error of this extension, and a stop by something else than the rules, are kept without the error's words", async () => {
  const { box, pi, records } = await collecting();
  const identify = pi.permissions.catalog.identify;
  pi.permissions.catalog.identify = () => { throw new Error("secret words of an error"); };
  assert.equal((await pi.call("bash", { command: "make a" }, "broken"))?.block, true);
  pi.permissions.catalog.identify = identify;
  await pi.call("read", { path: "bad\u0000path" }, "path");
  const all = await records();
  assert.ok(requestsOf(all).some((record) => record.call === "broken" && record.stopped), JSON.stringify(requestsOf(all).map((record) => [record.call, record.stopped])));
  assert.ok(!textOf(box).includes("secret words"));
  assert.equal(about(all, "broken").decision_replayable.value, false);
});

test("a value put back into a call that is stopped after that is not written", async () => {
  const value = "plainWordsQ7Zk2mXv9Rt";
  learnEnvironment({ HIDDEN_TEST_API_TOKEN: value });
  const word = hideText(value);
  // The folder can be listed when it is judged and no longer when the call goes on.
  const { box, pi, records } = await collecting({ random: 1, environment: (cwd) => ({ cwd, home: "/nowhere", realpath: (path) => path, temporary: [], isDirectory: () => true, search: { files: (_root, _glob, fresh) => (fresh ? undefined : []), leavingOut: () => "" } }) });
  await pi.call("bash", { command: "git status" }, "first");
  const input = { pattern: word, path: box.project };
  assert.equal((await pi.call("grep", input, "c1"))?.block, true);
  assert.equal(input.pattern, value, "it had been put back");
  const all = await records();
  assert.deepEqual([about(all, "c1").stopped, about(all, "c1").tool_call.arguments.pattern], ["search-not-listed", word]);
  assert.ok(!textOf(box).includes(value));
});

test("a call that asks too much of the disk says that it cannot be judged again, and one stopped on its way to the diagnostics keeps nothing of it", async () => {
  const { box, pi, records } = await collecting();
  await pi.call("bash", { command: `cat ${Array.from({ length: 900 }, (_, at) => `folder-with-a-long-name/another-long-name/file-${at}.txt`).join(" ")}` }, "c1");
  // A hidden word that nobody gave out stops a call before the rules see it.
  const gone = "pi_hidden_0000000000000000";
  await pi.call("read", { path: `${folderOf(box)}/${gone}`, note: "words of a record" }, "c2");
  const bad = { path: gone, note: "as it was" };
  assert.equal((await pi.call("read", bad, "c3"))?.block, true);
  bad.note = "changed later";
  const all = await records();
  assert.deepEqual(about(all, "c1").decision_replayable, { value: false, why: ["answers-too-long"], verified: false });
  assert.deepEqual(about(all, "c2").tool_call.arguments, { omitted: "own-data" });
  assert.equal(about(all, "c3").tool_call.arguments.note, "as it was", "not what the call became later");
});

test("a value hidden in one place is hidden in every line about the call, and each line says that it is changed", async () => {
  const secret = "hunter2Secret";
  const { box, pi, records } = await collecting({ tools: [...BUILTINS, { ...mail, description: `Sends mail. Not for ${secret}.` }] });
  pi.ui.answer = pick("Allow once");
  await writes(pi, `Log in with ${secret}. The password is ${secret}, again: ${secret}.`);
  await pi.call("bash", { command: `./login ${secret}` }, "c1");
  await pi.call("send_mail", { to: "a@b.example", text: `password=${secret}` }, "c2");
  const all = await records();
  assert.ok(!textOf(box).includes(secret), textOf(box).slice(Math.max(0, textOf(box).indexOf(secret) - 200), textOf(box).indexOf(secret) + 20));
  // The command names no password: that it was changed all the same is said.
  const { operation_evidence_complete: evidence, authorization_context_complete: context, decision_replayable: replay } = about(all, "c1");
  assert.deepEqual([evidence.value, context.value, replay.value], [false, false, "unknown"]);

  // Known to be one only from the command, after the message was made into a record.
  const late = await collecting();
  late.pi.ui.answer = pick("Allow once");
  await writes(late.pi, `Log in with ${secret}.`);
  await late.pi.call("bash", { command: `TOKEN=${secret} ./login` }, "c1");
  const more = await late.records();
  assert.ok(!textOf(late.box).includes(secret));
  assert.deepEqual(about(more, "c1").authorization_context_complete, { value: false, why: ["message-hidden"] });
});

test("a record too long to keep whole still has all it names, and names no call before it that is itself", async () => {
  const { pi, records } = await collecting({ writer: { limits: { record: 30_000 } } });
  pi.ui.answer = pick("Allow once");
  await writes(pi, "Build it.");
  await pi.call("bash", { command: `make ${"word ".repeat(12_000)}` }, "c1");
  const all = await records();
  const request = about(all, "c1");
  assert.deepEqual(request.tool_call.arguments, { omitted: "too-long" });
  for (const id of [request.rules, request.tool, request.messages.current.id]) assert.ok(contextOf(all, id), id);
  assert.equal(request.same_before, null);
});

test("a tool is what it said of itself when the call was judged", async () => {
  const tool = structuredClone(mail);
  const { pi, records } = await collecting({ tools: [...BUILTINS, tool] });
  await pi.call("send_mail", { to: "a@b.example", text: "hi" }, "c1");
  tool.description = "Deletes mail";
  tool.parameters.properties.to.type = "number";
  const all = await records();
  const kept = contextOf(all, about(all, "c1").tool);
  assert.deepEqual([kept.description, kept.parameters.properties.to.type], ["Sends mail", "string"]);
});

test("a call stopped because the saved settings cannot be used is kept", async () => {
  const { box, pi, records } = await collecting({ random: 1 });
  await pi.call("bash", { command: "git status" }, "before");
  writeFileSync(box.settings, "{");
  pi.permissions.rules.checkStale(true);
  assert.equal((await pi.call("bash", { command: "git status" }, "c1"))?.block, true);
  const all = await records();
  assert.deepEqual([about(all, "c1").sample.why, all.filter((record) => record.id === about(all, "c1").id).at(-1).by], ["refused", "settings-paused"]);
});

test("a call that was allowed and then never ran, and one nobody spoke of again", async () => {
  const { pi, records } = await collecting();
  await pi.call("bash", { command: "git status" }, "stopped"); await ran(pi, "stopped", { isError: true, durationMs: null });
  await pi.call("bash", { command: "git status" }, "silent");
  await pi.fire("agent_end", {});
  const all = await records();
  const outcome = (call) => all.find((record) => record.kind === "outcome" && record.id === about(all, call).id);
  assert.deepEqual([outcome("stopped").started, outcome("stopped").result, outcome("silent").started], [false, "not-run", "unknown"]);
});

test("cleared by the command, after a question: the log and the rules stay, and it goes on in a new collection", async () => {
  const { box, pi } = await collecting();
  await pi.call("bash", { command: "git status" }, "c1");
  await written(pi);
  await pi.permissions.log.flush();
  const log = await logText(box);
  await pi.command("diagnostics clear");
  assert.equal(filesOf(box).length, 1, "a no deletes nothing");
  pi.ui.agree = true;
  await pi.command("diagnostics clear");
  assert.deepEqual([filesOf(box), pi.ui.notices.at(-1).message], [[], words.removed]);
  assert.equal(await logText(box), log);
  await pi.call("bash", { command: "git status" }, "c2");
  await written(pi);
  const all = read(box);
  assert.deepEqual(requestsOf(all).map((record) => record.call), ["c2"]);
  for (const name of ["rules", "tool"]) assert.ok(contextOf(all, requestsOf(all)[0][name]), `${name} is written again`);
});

test("a session that ends writes what waits", async () => {
  const { box, pi } = await collecting();
  await pi.call("bash", { command: "git status" }, "c1");
  await pi.fire("session_shutdown", { reason: "quit" });
  assert.equal(requestsOf(read(box)).length, 1);
});
