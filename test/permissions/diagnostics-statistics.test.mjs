// The statistics of what permission diagnostics saved: what each number counts, and that nothing else comes out of them.
// Everything here is made up; no real log or session is read.
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { diagnosticsText as words } from "../../extensions/permissions/diagnostics-copy.ts";
import { openFolder } from "../../extensions/shared/browser.ts";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { savedFiles } from "../../src/permissions/diagnostics/reader.ts";
import { statisticsOf } from "../../src/permissions/diagnostics/statistics.ts";
import { collecting, filesOf, folderOf, ran, read, stateOf, writes, written } from "./support/diagnostics.mjs";
import { BUILTINS, builtin } from "./support/fake-pi.mjs";
import { mergeSettings } from "./support/settings.mjs";

const pick = (label) => (_title, options) => options.find((option) => option.startsWith(label));
const plain = (map) => Object.fromEntries([...map].sort());
const KEYS = ["relevant", "no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"];
/** Approve for me's model: refuses what `refuses` says. */
const registry = (refuses = () => false) => ({
  findOfType: (_type, provider, id) => ({ provider, id }), getAvailableOfType: async () => [{ provider: "typesafe", id: "jev-latest" }],
  classify: async (_model, { state }) => ({ provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 300, output: 10, totalTokens: 310, cost: { total: 0.0005 } }, answers: Object.fromEntries(KEYS.map((key) => [key, { type: "bool", probability: key === "no_loss" && refuses(state.tool_call.command) ? 0.9 : 0.05 }])) }),
});
const delegating = (box, pi) => { mergeSettings(box.runtimeDir, { delegate: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } }); pi.permissions.rules.checkStale(true); };
const file = (box, index = 0) => join(folderOf(box), filesOf(box)[index]);
/** What the pages say, all of them. */
const said = (statistics) => words.statistics.tabs.map(({ id }) => words.statistics.page(id, statistics)).join("\n");

test("nothing saved, and a folder that is not there: zeros, no percentage of nothing, and nothing is made or turned on", async () => {
  const { box, pi } = await collecting({ on: false });
  const none = await statisticsOf(folderOf(box));
  assert.deepEqual([none.records, none.files, none.batches, none.calls, none.first], [0, 0, 0, 0, undefined]);
  assert.match(words.statistics.page("files", none), /First record: not known/);
  assert.equal(words.statistics.page("decisions", none), "No records are saved yet.");
  assert.doesNotMatch(said(none), /NaN|undefined|Infinity/);
  const shown = await pi.page("diagnostics", "Statistics");
  assert.ok(shown.some(({ title }) => title.includes("Nothing is saved.") && title.includes("Records: 0")));
  assert.equal(existsSync(folderOf(box)), false);
  assert.equal(stateOf(box).current(true), undefined);
});

test("who decided, how calls ended and which tools: every call once, also those only counted", async () => {
  const { box, pi, records } = await collecting({ tools: [...BUILTINS, { ...builtin("send_mail", { to: { type: "string" } }), sourceInfo: { source: "npm:pi-mail@1.0.0", path: "/x/mail.ts" } }] });
  await writes(pi, "Look around.");
  await pi.call("bash", { command: "git status" }, "a"); await ran(pi, "a");
  await pi.call("read", { path: "README.md" }, "b"); await ran(pi, "b", { toolName: "read", isError: true });
  await pi.call("grep", { pattern: "x", path: "src" }, "c"); await ran(pi, "c", { toolName: "grep", durationMs: null });
  await pi.call("read", { path: ".env" }, "d");
  pi.ui.answer = pick("Allow once");
  await pi.call("bash", { command: "npm run build" }, "e");
  pi.ui.answer = pick("Deny");
  await pi.call("send_mail", { to: "x" }, "f");
  await records();
  const some = await statisticsOf(folderOf(box));
  assert.deepEqual(plain(some.decided), { "auto-allow": 3, "auto-deny": 1, "user-allow": 1, "user-deny": 1 });
  assert.deepEqual([some.calls, some.counted, some.questions, some.modelAsks], [6, 0, 2, 0]);
  assert.deepEqual(plain(some.ended), { error: 1, "not-started": 1, ok: 1, unknown: 1 }, "of the four that were allowed");
  assert.deepEqual(plain(some.tools), { bash: 2, builtin: 1, extension: 1, files: 2 });
  assert.equal(some.records, read(box).length, "records are not calls");
  assert.match(words.statistics.page("decisions", some), /6 calls were checked[\s\S]*Allowed automatically: 3 \(50%\)[\s\S]*Decided by you: 2 \(33%\), 1 allowed and 1 blocked[\s\S]*How the 4 allowed calls with details ended\n {2}Without an error: 1 \(25%\)/);

  // Left to chance: only counted, and counted.
  const other = await collecting({ random: 1 });
  await writes(other.pi, "Look around.");
  for (const id of ["a", "b", "c", "d"]) await other.pi.call("bash", { command: "git status" }, id);
  await other.pi.call("read", { path: "README.md" }, "e");
  await other.pi.fire("agent_end", {});
  await other.records();
  const few = await statisticsOf(folderOf(other.box));
  assert.deepEqual([few.calls, few.counted, plain(few.decided), plain(few.tools)], [5, 4, { "auto-allow": 5 }, { bash: 4, files: 1 }]);
});

test("Approve for me: calls it was prepared for, requests sent, answers used again, and what the user allowed against it", async () => {
  const { box, pi, records } = await collecting({ modelRegistry: registry((command) => command.includes("clean")) });
  delegating(box, pi);
  await writes(pi, "Build it.");
  await pi.call("bash", { command: "make a" }, "a");
  await pi.call("bash", { command: "make a" }, "again");
  assert.equal((await pi.call("bash", { command: "make clean" }, "refused"))?.block, true);
  pi.ui.answer = pick("Allow");
  await pi.tools.find((item) => item.name === "request_approval").execute("ask1", { call: "refused", reason: "The user asked for it." }, undefined, undefined, pi.context);
  assert.equal(await pi.call("bash", { command: "make clean" }, "retried"), undefined);
  await pi.call("bash", { command: "git status" }, "plain");
  await records();
  const found = await statisticsOf(folderOf(box));
  assert.deepEqual([found.calls, found.modelAsks], [5, 1], "the model's question is no call of its own");
  assert.deepEqual([found.entered, found.sent, found.sentCalls, found.reused], [3, 2, 2, 1]);
  assert.deepEqual([found.overruled, found.questions], [1, 1], "once, not again for the call that it lets run");
  assert.deepEqual(plain(found.decided), { "auto-allow": 1, "delegate-allow": 2, "delegate-deny": 1, "user-allow": 1 });
  const input = found.measures.get("delegate_input_complete");
  assert.deepEqual([input.yes, input.no, input.unknown], [2, 0, 0], "said only of what was sent");
  assert.match(words.statistics.page("completeness", found), /What Approve for me received is complete \(2 requests\)\n[^\n]*\n {2}Does not apply to 4 calls/);
  assert.match(words.statistics.page("decisions", found), /it did not allow, but you did: 1\. This does not mean that it was wrong\./);
});

test("yes, no and not known are counted apart, with the reasons in words; what is hidden, cut or left out is counted by call", async () => {
  const { box, pi, records } = await collecting({ level: "relaxed" });
  await writes(pi, "Look around.");
  await pi.call("bash", { command: "git status" }, "sure");
  const auth = `${"Authorization"}: Bearer ${"abcd1234efgh5678"}`;
  await pi.call("bash", { command: `curl -H '${auth}' https://example.com` }, "hidden");
  await pi.call("bash", { command: `echo ${"word ".repeat(30_000)}` }, "cut");
  await pi.call("write", { path: "notes.txt", content: "plain text" }, "left");
  await records();
  const found = await statisticsOf(folderOf(box));
  const of = (name) => { const { yes, no, unknown, why } = found.measures.get(name); return [yes, no, unknown, plain(why)]; };
  assert.deepEqual(of("decision_replayable"), [2, 1, 1, { cut: 1, hidden: 1 }]);
  assert.deepEqual(of("operation_evidence_complete").slice(0, 3), [1, 3, 0]);
  assert.deepEqual(of("authorization_context_complete").slice(0, 3), [4, 0, 0]);
  assert.deepEqual(plain(found.lost), { cut: 1, hidden: 1, omitted: 1 });
  const page = words.statistics.page("completeness", found);
  assert.match(page, /The decision can be checked again \(4 calls\)\n {2}Yes: 2 \(50%\)\. No: 1 \(25%\)\. Not known: 1 \(25%\)\./);
  assert.match(page, /it was too long to save in full \(1\)/);
});

test("a call that names what is not in the files is counted: its rules, its tool, and each kind of message", async () => {
  const { box, pi } = await collecting();
  for (let index = 0; index < 8; index++) await writes(pi, `Message ${index}.`);
  await pi.call("bash", { command: "git status" }, "a");
  await written(pi);
  const whole = readFileSync(file(box), "utf8");
  assert.equal((await statisticsOf(folderOf(box))).missing, 0);
  const lines = whole.split("\n");
  const contexts = lines.filter((line) => line && JSON.parse(line).kind === "context");
  assert.ok(["rules", "tool", "message", "earlier-messages"].every((what) => contexts.some((line) => JSON.parse(line).what === what)));
  for (const gone of contexts) {
    writeFileSync(file(box), lines.filter((line) => line !== gone).join("\n"));
    assert.equal((await statisticsOf(folderOf(box))).missing, 1, JSON.parse(gone).what);
  }
});

test("several collections, windows and days; records that were lost, and why", async () => {
  const { box, pi } = await collecting();
  await writes(pi, "Look around.");
  await pi.call("bash", { command: "git status" }, "a");
  await written(pi);
  const [one] = read(box);
  const [, writer] = /\.(w_[0-9a-f]{16})\./.exec(filesOf(box)[0]);
  const line = (n, more, time) => `${JSON.stringify({ ...one, n, event: `${writer}.${n}`, time, ...more })}\n`;
  // Another part of the same window, whose number sorts before by its letters.
  for (const [part, n, time] of [[10, 900, "2030-01-02T00:00:00.000Z"], [9, 800, "2030-01-01T00:00:00.000Z"]]) writeFileSync(join(folderOf(box), one.batch, `2030-01-01.${writer}.${part}.jsonl`), line(n, { kind: "gap", since: new Date(Date.parse(time) - 3600_000).toISOString(), counts: { queue: 2, unwritable: 3 } }, time));
  // Read last, and the oldest.
  const other = `b_${"f".repeat(16)}`;
  mkdirSync(join(folderOf(box), other));
  writeFileSync(join(folderOf(box), other, `2020-01-01.${writer}.0.jsonl`), line(1, { kind: "gap", batch: other, since: "2020-01-01T00:00:00.000Z", counts: { full: 1, unwritable: 1 } }, "2020-01-01T00:00:00.000Z"));
  const found = await statisticsOf(folderOf(box));
  assert.deepEqual([found.batches, found.files, found.first, found.last], [2, 4, "2020-01-01T00:00:00.000Z", "2030-01-02T00:00:00.000Z"]);
  assert.deepEqual([plain(found.gaps), found.failed], [{ full: 1, queue: 4, unwritable: 7 }, { from: "2030-01-01T23:00:00.000Z", to: "2030-01-02T00:00:00.000Z" }], "a gap says when the first of it was lost, and is written after the last");
  assert.match(words.statistics.page("files", found), /Records that were not saved: 12\n {2}the files were not writable \(7\)\n {2}too many calls at the same time \(4\)\n {2}the limit of 1 GB was reached \(1\)/);
  assert.deepEqual((await savedFiles(folderOf(box))).files.filter(({ batch }) => batch === one.batch).map(({ name }) => /\.(\d+)\.jsonl$/.exec(name)[1]), ["0", "9", "10"], "as the window wrote them");
});

test("damaged lines, an unfinished one, links and other files are counted apart and stop nothing", async () => {
  const { box, pi } = await collecting();
  await writes(pi, "Look around.");
  await pi.call("bash", { command: "git status" }, "a");
  await written(pi);
  const whole = await statisticsOf(folderOf(box));
  const [first] = read(box);
  appendFileSync(file(box), `{"broken\nnull\n${JSON.stringify({ ...first, v: 2 })}\n${JSON.stringify({ ...first, batch: "b_other" })}\n${"x".repeat(4 * 1024 ** 2 + 1)}\n`);
  appendFileSync(file(box), Buffer.concat([Buffer.from(`{"v":1,"kind":"note","text":"`), Buffer.from([0xff]), Buffer.from('"}\n{"half')]));
  symlinkSync(file(box), join(folderOf(box), first.batch, `2030-01-01.${first.writer}.7.jsonl`));
  symlinkSync(box.outside, join(folderOf(box), `b_${"2".repeat(16)}`));
  writeFileSync(join(folderOf(box), first.batch, ".DS_Store"), "x");
  const found = await statisticsOf(folderOf(box));
  assert.deepEqual(plain(found.bad), { "not-a-record": 2, "not-json": 2, "other-format": 1, "too-long": 1 });
  assert.deepEqual([found.unfinished, plain(found.left), found.records, found.calls], [1, { link: 2, "other-file": 1 }, whole.records, whole.calls]);
});

test("the statistics hold numbers, times and fixed words: no command, message, path or secret", async () => {
  const { box, pi } = await collecting();
  await writes(pi, "Mandarin words of the user");
  await pi.call("bash", { command: "echo pomegranate > /tmp/quince" }, "a");
  await written(pi);
  const raw = readFileSync(file(box), "utf8");
  assert.match(raw, /pomegranate/);
  // A reason that no version of this writes: not shown as it is.
  writeFileSync(file(box), raw.replace('"authorization_context_complete":{"value":true,"why":[]}', '"authorization_context_complete":{"value":false,"why":["mirabelle"]}'));
  const found = await statisticsOf(folderOf(box));
  assert.doesNotMatch(said(found), /pomegranate|quince|Mandarin|mirabelle|\/tmp/);
  assert.match(said(found), /Main reasons: another reason \(1\)/);
  const shown = await pi.page("diagnostics", "Statistics", "Decisions", "Completeness", "Tools");
  assert.doesNotMatch(JSON.stringify(shown), /pomegranate|quince|Mandarin|mirabelle/);
  assert.ok(shown.some(({ title }) => title.includes("Bash: 1 (100%)")), "each part has a page of its own");
});

test("stopped while it reads; what is not a collection is not looked at; a folder that cannot be read is said", async (t) => {
  const { box, pi } = await collecting();
  await pi.call("bash", { command: "git status" }, "a");
  await written(pi);
  await assert.rejects(statisticsOf(folderOf(box), AbortSignal.abort()));
  writeFileSync(join(folderOf(box), "not-a-folder"), "");
  assert.ok((await statisticsOf(folderOf(box))).records);
  t.after(() => chmodSync(folderOf(box), 0o700));
  chmodSync(folderOf(box), 0o300);
  await pi.page("diagnostics", "Statistics");
  assert.equal(pi.ui.notices.at(-1).message, words.statistics.failed);
});

test("the folder is opened with the computer's own program, never through a shell; one that is not there is said, and stays so", async (t) => {
  const opened = [];
  const options = { diagnostics: { random: () => 0, openFolder: async (folder) => { opened.push(folder); return opened.length === 1; } } };
  const off = await collecting({ on: false, ...options });
  await off.pi.page("diagnostics", "Open the folder");
  assert.match(off.pi.ui.notices.at(-1).message, /does not exist yet/);
  assert.deepEqual([opened, existsSync(folderOf(off.box)), stateOf(off.box).current(true)], [[], false, undefined]);
  const { box, pi } = await collecting(options);
  await pi.page("diagnostics", "Open the folder");
  assert.deepEqual(opened, [folderOf(box)]);
  await pi.page("diagnostics", "Open the folder");
  assert.match(pi.ui.notices.at(-1).message, /could not be opened/);
  // A program of the test in the place of `open`: it says what it was given.
  const programs = join(box.root, "programs");
  mkdirSync(programs);
  writeFileSync(join(programs, "open"), `#!/bin/sh\nprintf '%s|' "$#" "$@" > "${programs}/given"\n`, { mode: 0o755 });
  const name = join(box.root, "a $(touch ran) `touch ran`; b");
  const { PATH } = process.env;
  t.after(() => { process.env.PATH = PATH; });
  process.env.PATH = programs;
  assert.equal(await openFolder(name, "darwin"), true);
  assert.equal(readFileSync(join(programs, "given"), "utf8"), `1|${name}|`);
});
