// The export of what permission diagnostics saved: what is in it, that it never says more than it has, and that another
// computer can check it, put it together with others and judge the calls again, with nothing but the folders.
// Everything here is made up; no real log or session is read, and nothing is exported from this computer.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createDiagnostics } from "../../extensions/permissions/diagnostics.ts";
import { diagnosticsText as words } from "../../extensions/permissions/diagnostics-copy.ts";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { exportSaved } from "../../src/permissions/diagnostics/export.ts";
import { createDiagnosticsState } from "../../src/permissions/storage/diagnostics.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { judgeCall } from "../../src/permissions/verdict.ts";
import { temporary } from "../support/temporary.mjs";
import { ends, until } from "../support/time.mjs";
import { corpusCase, HOME, PROJECT } from "./support/corpus-fixture.mjs";
import { collecting, exported, filesOf, folderOf, instead, ran, read, requestsOf, stateOf, treeOf, writes, written } from "./support/diagnostics.mjs";
import { examine, merge, readExport } from "./support/exports.mjs";
import { sessionOf } from "./support/session.mjs";
import { mergeSettings } from "./support/settings.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const pick = (label) => (_title, options) => options.find((option) => option.startsWith(label));
const file = (box, index = 0) => join(folderOf(box), filesOf(box)[index]);
/** The bytes of everything of the diagnostics on a machine, and who may read it. */
const stateOfDisk = (box) => { const { diagnostics, diagnosticsState } = layoutOf(box.runtimeDir); return JSON.stringify([diagnosticsState, ...treeOf(diagnostics).map((name) => join(diagnostics, name))].map((path) => { const { mode, mtimeMs, ino } = lstatSync(path); return [path, mode, mtimeMs, ino, lstatSync(path).isFile() ? readFileSync(path, "utf8") : ""]; })); };
/** Lets a manifest say what its files are, after a test changed one: as an export of another version would have written it. */
function signed(folder) {
  const path = join(folder, "manifest.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  for (const one of manifest.files) { const content = readFileSync(join(folder, one.path)); Object.assign(one, { bytes: content.length, sha256: createHash("sha256").update(content).digest("hex") }); }
  writeFileSync(path, JSON.stringify(manifest));
}

test("the page asks first and says what the copy holds, where it goes and how large it is; a no makes nothing", async () => {
  const opened = [];
  const { box, pi } = await collecting({ diagnostics: { random: () => 0, openFolder: async (folder) => { opened.push(folder); return true; } } });
  mkdirSync(join(box.home, "Downloads"));
  await pi.bash("git status");
  await written(pi);
  const before = stateOfDisk(box);
  const shown = await pi.page("diagnostics", "Export the saved", "Cancel");
  const { title } = shown.find((dialog) => dialog.title.startsWith("Export the saved diagnostics?"));
  for (const part of [/your messages, commands, scripts/, /Some can remain, and the copy is not anonymous/, /new folder in ~\/Downloads/, /about \d+ KB/, /Nothing is uploaded/, /Pi can read it where your permission settings allow it/]) assert.match(title, part);
  assert.deepEqual(treeOf(join(box.home, "Downloads")), []);
  const after = await pi.page("diagnostics export", "Export", "Open the exported folder");
  const [name] = readdirSync(join(box.home, "Downloads"));
  assert.match(name, /^Permission-Diagnostics-Export-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/);
  assert.match(after.at(-1).title, /The export is ready \(\d+ records, \d+ KB\)/);
  assert.deepEqual(opened, [join(box.home, "Downloads", name)]);
  assert.deepEqual(readExport(join(box.home, "Downloads", name)).problems, []);
  assert.equal(stateOfDisk(box), before, "the originals and the switch stay as they are");
  // Another export has a folder of its own.
  await pi.page("diagnostics export", "Export", "Close");
  assert.equal(readdirSync(join(box.home, "Downloads")).length, 2);
});

test("only the terminal exports: elsewhere what says yes may be a program", async () => {
  for (const mode of ["rpc", "print", "json"]) {
    const { box, pi } = await collecting({ mode, hasUI: mode === "rpc" });
    pi.ui.agree = true;
    await pi.bash("git status");
    await written(pi);
    await pi.page("diagnostics export", "Export", "Close");
    assert.equal(pi.ui.notices.at(-1).message, words.export.needsTerminal, mode);
    if (mode === "rpc") await pi.page("diagnostics", "Export the saved", "Export");
    assert.deepEqual(readdirSync(box.home), [".pi", ".ssh"], mode);
  }
});

test("turned off, and with a switch that cannot be read: what is saved is exported, and nothing is turned on or off", async (t) => {
  const { box, pi } = await collecting();
  const { diagnosticsState } = layoutOf(box.runtimeDir);
  await pi.bash("git status");
  await written(pi);
  await pi.command("diagnostics off");
  const off = readFileSync(diagnosticsState, "utf8");
  await pi.page("diagnostics export", "Export", "Close");
  const [first] = readdirSync(box.home).filter((name) => name.startsWith("Permission"));
  assert.equal(requestsOf(readExport(join(box.home, first)).records).length, 1);
  assert.equal(readFileSync(diagnosticsState, "utf8"), off);
  assert.equal(stateOf(box).look(true).is, "off");
  t.after(() => chmodSync(diagnosticsState, 0o600));
  chmodSync(diagnosticsState, 0);
  const { folder } = await exported(box);
  assert.equal(readExport(folder).manifest.hidden_again.names, "of-this-export", "it says that names for hidden values are not those of the records");
  assert.deepEqual([readExport(folder).problems, statSync(diagnosticsState).mode & 0o777], [[], 0]);
});

test("nothing saved, or no folder: it says so and makes nothing", async () => {
  const { box, pi } = await collecting({ on: false });
  await pi.command("diagnostics export");
  assert.equal(pi.ui.notices.at(-1).message, words.export.failed("nothing"));
  const { into, failed } = await exported(box);
  assert.deepEqual([failed, treeOf(into), existsSync(folderOf(box))], ["nothing", [], false]);
});

test("only the user can read it; the manifest has the size, lines and checksum of each file, and nothing that names the computer", async () => {
  const { box, pi } = await collecting();
  await writes(pi, "Look around.");
  await pi.call("bash", { command: "git status" }, "a"); await ran(pi, "a");
  pi.ui.answer = pick("Allow once");
  await pi.call("bash", { command: "npm test" }, "b");
  await written(pi);
  const { folder } = await exported(box);
  for (const name of ["", ...treeOf(folder)]) { const at = lstatSync(join(folder, name)); assert.equal(at.mode & 0o777, at.isDirectory() ? 0o700 : 0o600, name); }
  const { manifest, records, problems } = readExport(folder);
  assert.deepEqual(problems, []);
  // Byte for byte: the records, the times, what was known before a decision and after it, all as they were.
  assert.equal(readFileSync(join(folder, manifest.files[0].path), "utf8"), readFileSync(file(box), "utf8"));
  const [{ source, batch }] = records;
  assert.deepEqual([manifest.format, manifest.record_format, manifest.sources, manifest.complete, manifest.records], [1, 1, [source], true, records.length]);
  assert.deepEqual(manifest.batches.map((one) => [one.batch, one.source, one.first, one.last]), [[batch, source, records.map(({ time }) => time).sort()[0], records.map(({ time }) => time).sort().at(-1)]]);
  assert.deepEqual([manifest.events.request, manifest.events.decision, manifest.events.outcome, manifest.calls], [2, 2, 1, { all: 2, only_counted: 0, without_decision: 0, allowed_without_result: 1 }]);
  assert.ok(manifest.written_by[0].pi && manifest.exported_at.endsWith("Z"));
  assert.deepEqual(treeOf(folder), ["README.md", "data", `data/${batch}`, manifest.files[0].path, "manifest.json"].sort());
  const all = treeOf(folder).filter((name) => lstatSync(join(folder, name)).isFile()).map((name) => readFileSync(join(folder, name), "utf8")).join("");
  const { own } = stateOf(box).look(true);
  assert.ok(!all.includes(own.key) && !all.includes(own.folder), "neither the key nor what the switch knows of the folder");
  const list = readFileSync(join(folder, "manifest.json"), "utf8");
  for (const secret of [box.root, box.home, hostname(), userInfo().homedir]) assert.ok(!list.includes(secret), secret);
});

test("commands and scripts are copied and never run", async () => {
  const { box, pi } = await collecting({ level: "relaxed" });
  // A short name: a long one with digits looks like a key, and the commands would be hidden whole.
  const mark = join(await temporary("m", { short: true }), "ran");
  const evil = [`echo $(touch ${mark}) \`touch ${mark}\``, `python3 -c 'import os; os.system("touch ${mark}")'`, `node -e 'require("fs").writeFileSync("${mark}", "")'`, `x; touch ${mark} #\n{"kind":"request"}`];
  for (const [index, command] of evil.entries()) await pi.call("bash", { command }, `e${index}`);
  await pi.call("write", { path: "x.sh", content: `#!/bin/sh\ntouch ${mark}\n` }, "w");
  await written(pi);
  const { folder } = await exported(box);
  const { records } = readExport(folder);
  examine([folder]);
  const texts = (all) => requestsOf(all).map((record) => record.tool_call.command?.text ?? record.tool_call.arguments.content);
  assert.deepEqual(texts(records), texts(read(box)));
  assert.ok(texts(records).some((command) => command.includes("os.system")));
  assert.equal(existsSync(mark), false);
});

test("a secret that was not recognized before is hidden in the export, and all that has it or names it is no longer complete", async () => {
  const model = { findOfType: (_type, provider, id) => ({ provider, id }), getAvailableOfType: async () => [{ provider: "typesafe", id: "jev-latest" }], classify: async () => ({ provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 1, output: 1, totalTokens: 2, cost: { total: 0 } }, answers: Object.fromEntries(["relevant", "no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"].map((key) => [key, { type: "bool", probability: 0.05 }])) }) };
  const { box, pi } = await collecting({ modelRegistry: model });
  mergeSettings(box.runtimeDir, { delegate: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Use PLACEHOLDERA to look.");
  await pi.call("bash", { command: "make PLACEHOLDERB" }, "with");
  await pi.call("bash", { command: "git status" }, "same-message");
  await writes(pi, "Now something else.");
  for (let index = 0; index < 6; index++) await writes(pi, `Go on ${index}.`);
  await pi.call("bash", { command: "git log" }, "earlier-message");
  await written(pi);
  // As a version that did not know these forms would have saved them.
  const sample = "Zx81kQ0vLm27pRt5";
  const [said, typed] = ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", `--token=${sample}`];
  const raw = readFileSync(file(box), "utf8").replaceAll("PLACEHOLDERA", said).replaceAll("PLACEHOLDERB", typed);
  writeFileSync(file(box), raw);
  const { folder, hidden, complete } = await exported(box);
  const { manifest, records, problems } = readExport(folder);
  assert.deepEqual([problems, complete], [[], true], "nothing is left out");
  const text = readFileSync(join(folder, manifest.files[0].path), "utf8");
  for (const secret of [said, "Zx81kQ0vLm27pRt5"]) assert.ok(!text.includes(secret) && raw.includes(secret), secret);
  assert.equal(readFileSync(file(box), "utf8"), raw, "the original stays as it was");
  const of = (call) => requestsOf(records).find((record) => record.call === call);
  const measures = (record) => ["decision_replayable", "authorization_context_complete", "operation_evidence_complete"].map((name) => record[name].value);
  const was = Object.fromEntries(requestsOf(read(box)).map((record) => [record.call, measures(record)]));
  assert.deepEqual(was, { with: [true, true, true], "same-message": [true, true, true], "earlier-message": [true, "unknown", true] }, "of the last one, the message is only named: there are more than are kept");
  assert.deepEqual(measures(of("with")), ["unknown", false, false]);
  assert.deepEqual(measures(of("same-message")), [true, false, true], "the message that it names was changed, the call was not");
  assert.deepEqual(measures(of("earlier-message")), [true, false, true], "also one that is only named in a list");
  assert.ok(of("with").export.hidden.includes("/tool_call/command/text"));
  assert.deepEqual(of("with").decision_replayable.why, ["hidden-in-export"]);
  const sent = records.find((record) => record.state === "sent");
  assert.deepEqual([sent.delegate_input_complete, sent.export], [{ value: false, why: ["hidden-in-export"] }, { hidden: [], lowered: ["delegate_input_complete"], recorded: { delegate_input_complete: { value: true, why: [] } } }]);
  assert.equal(hidden, records.filter((record) => record.export).length);
  assert.deepEqual([manifest.hidden_again.records, manifest.hidden_again.lowered], [hidden, { authorization_context_complete: 3, decision_replayable: 1, delegate_input_complete: 1, operation_evidence_complete: 1 }]);
  // What was hidden once is not hidden again: another export is the same, and says the same of itself.
  assert.equal(readFileSync(join((await exported(box)).folder, manifest.files[0].path), "utf8"), text);
});

test("damaged lines, a half one, links and files that cannot be read are left out and counted; the export does not say that it is complete", async (t) => {
  const { box, pi } = await collecting();
  await pi.bash("git status");
  await written(pi);
  const whole = readFileSync(file(box), "utf8");
  const lines = whole.split("\n");
  const { batch, writer } = JSON.parse(lines[0]);
  // A half line only: the usual end of a file that is being written.
  appendFileSync(file(box), '{"v":1,"kind":"reque');
  const fine = await exported(box);
  assert.deepEqual([fine.complete, readExport(fine.folder).manifest.files[0].unfinished_bytes, readExport(fine.folder).problems], [true, 20, []]);
  assert.equal(readFileSync(join(fine.folder, "data", batch, basename(file(box))), "utf8"), whole);
  // Each of them alone is enough for "not complete".
  const link = join(folderOf(box), batch, `2030-01-01.${writer}.8.jsonl`);
  symlinkSync(join(box.project, ".env"), link);
  assert.equal((await exported(box)).complete, false, "a link");
  rmSync(link);
  writeFileSync(file(box), [lines[0], '{"broken', ...lines.slice(1)].join("\n"));
  assert.equal((await exported(box)).complete, false, "a damaged line");
  symlinkSync(join(box.project, ".env"), link);
  const closed = join(folderOf(box), batch, `2030-01-01.${writer}.9.jsonl`);
  writeFileSync(closed, whole, { mode: 0 });
  t.after(() => chmodSync(closed, 0o600));
  const { folder, complete } = await exported(box);
  const { manifest, problems } = readExport(folder);
  assert.deepEqual([complete, manifest.complete, problems], [false, false, []]);
  assert.deepEqual(manifest.skipped, { lines: { "not-json": 1 }, files: { link: 1, unreadable: 1 }, unfinished_files: 0 });
  assert.equal(readFileSync(join(folder, manifest.files[0].path), "utf8"), whole, "every record around the damaged line");
  assert.ok(!treeOf(folder).some((name) => name.includes("2030-01-01")));
  assert.match(words.export.done({ folder, records: 1, bytes: 1, hidden: 0, because: manifest.incomplete_because }), /could not be read and were left out/);
});

test("while windows write: each file up to where it was, every line whole, and nothing of a call without what came before it", async () => {
  const { box, pi } = await collecting();
  await pi.bash("git status");
  await written(pi);
  const layout = layoutOf(box.runtimeDir);
  const code = `
    import { createWriter } from ${JSON.stringify(new URL("../../src/permissions/diagnostics/writer.ts", import.meta.url).href)};
    import { createDiagnosticsState } from ${JSON.stringify(new URL("../../src/permissions/storage/diagnostics.ts", import.meta.url).href)};
    const state = createDiagnosticsState(${JSON.stringify({ diagnostics: layout.diagnostics, diagnosticsState: layout.diagnosticsState })});
    let day = Date.parse("2030-01-01T00:00:00Z");
    const writer = createWriter({ state, header: () => ({}), now: () => day });
    let going = true;
    process.stdin.on("data", () => { going = false; });
    for (let round = 0; going; round++) {
      // A new file each round, as after midnight.
      day += 24 * 3600 * 1000;
      for (let index = 0; index < 5; index++) writer.put(state.current(), 1, () => ({ kind: "note", round, index, text: "é".repeat(3000) }));
      await writer.flush();
      if (round === 3) process.stdout.write("going");
      if (round > 400) break;
    }
    process.exit(0);`;
  const windows = [0, 1].map(() => spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", code], { stdio: ["pipe", "pipe", "inherit"] }));
  const over = Promise.all(windows.map((window) => once(window, "exit")));
  await ends(Promise.all(windows.map((window) => once(window.stdout, "data"))), "the windows that write");
  const results = [];
  for (let round = 0; round < 3; round++) results.push(await exported(box));
  for (const window of windows) window.stdin.write("stop");
  await ends(over, "the windows");
  for (const { folder, complete } of results) {
    const { records, problems, manifest } = readExport(folder);
    assert.deepEqual([problems, complete], [[], true]);
    for (const writer of new Set(records.map((record) => record.writer))) {
      const numbers = records.filter((record) => record.writer === writer && record.kind === "note").map(({ round, index }) => round * 5 + index);
      assert.deepEqual(numbers, numbers.map((_, at) => at), "from the first on, with none missing");
    }
    // What is there now only goes on after it.
    // A file that had just been begun can have no whole line yet: it is in the list, and not in the folder.
    for (const { path, lines } of manifest.files) if (path === null) assert.equal(lines, 0); else assert.ok(readFileSync(join(folderOf(box), path.slice("data/".length)), "utf8").startsWith(readFileSync(join(folder, path), "utf8")));
  }
  // Exports of one computer overlap: each record counts once.
  const { records, repeated, conflicts } = merge(results.map(({ folder }) => readExport(folder)));
  assert.deepEqual([conflicts, records.length], [[], Math.max(...results.map(({ folder }) => readExport(folder).records.length))]);
  assert.ok(repeated > 0);
});

test("what is written once the export has begun is not in it, and the next export has it", async () => {
  const { box, pi } = await collecting();
  await pi.bash("git status");
  await written(pi);
  const whole = readFileSync(file(box), "utf8");
  const [line] = whole.split("\n");
  const { writer } = JSON.parse(line);
  const more = `${JSON.stringify({ ...JSON.parse(line), kind: "note", n: 900, event: `${writer}.900` })}\n`;
  const { folder, complete } = await instead("open", (own) => async (path, ...rest) => { if (String(path).endsWith("README.md")) appendFileSync(file(box), more); return own(path, ...rest); }, () => exported(box));
  const { manifest, problems } = readExport(folder);
  assert.deepEqual([complete, problems, manifest.files[0].unfinished_bytes], [true, [], 0]);
  assert.equal(readFileSync(join(folder, manifest.files[0].path), "utf8"), whole);
  const next = await exported(box);
  assert.equal(readFileSync(join(next.folder, manifest.files[0].path), "utf8"), whole + more);
});

test("deleted, or turned off and on, while it goes on: what was deleted is not exported; a new collection is not part of it", async () => {
  const make = async () => { const { box, pi } = await collecting(); await pi.bash("git status"); await written(pi); return box; };
  const during = (work) => (own) => async (path, ...rest) => { if (String(path).endsWith("README.md")) work(); return own(path, ...rest); };
  const cleared = await make();
  const gone = await instead("open", during(() => stateOf(cleared).clear()), () => exported(cleared));
  assert.deepEqual([gone.failed, treeOf(gone.into)], ["changed", []]);
  // Deleted once its last file is open: it could still be read to its end.
  const late = await make();
  const last = await instead("mkdir", (own) => async (path, ...rest) => { if (/data\/b_/.test(String(path))) stateOf(late).clear(); return own(path, ...rest); }, () => exported(late));
  assert.deepEqual([last.failed, treeOf(last.into)], ["changed", []]);
  const again = await make();
  const { batch } = stateOf(again).current(true);
  const kept = await instead("open", during(() => { stateOf(again).disable(); stateOf(again).enable(); }), () => exported(again));
  assert.deepEqual(readExport(kept.folder).manifest.batches.map((one) => one.batch), [batch]);
  assert.notEqual(stateOf(again).current(true).batch, batch);
});

test("no room, a folder that is not writable, an error on the way, and a stop: nothing is left that looks like an export", async (t) => {
  const { box, pi } = await collecting();
  await pi.bash("git status");
  await written(pi);
  const before = stateOfDisk(box);
  const full = await instead("statfs", () => async () => ({ bavail: 1, bsize: 4096 }), () => exported(box));
  assert.deepEqual([full.failed, treeOf(full.into)], ["no-room", []]);
  const failing = (code) => (own) => async (path, ...rest) => { const handle = await own(path, ...rest); if (/-incomplete\/data\//.test(String(path))) handle.writeFile = async () => { throw Object.assign(new Error(code), { code }); }; return handle; };
  for (const [code, why] of [["ENOSPC", "no-room"], ["EIO", "failed"], ["EROFS", "not-writable"]]) {
    const { failed, left, into } = await instead("open", failing(code), () => exported(box));
    assert.deepEqual([failed, left, treeOf(into)], [why, undefined, []], code);
  }
  const closed = realpathSync(await temporary("plp-export-"));
  t.after(() => chmodSync(closed, 0o700));
  chmodSync(closed, 0o500);
  assert.equal((await exported(box, { into: closed })).failed, "not-writable");
  const stop = new AbortController();
  const stopped = await instead("open", (own) => async (path, ...rest) => { if (String(path).endsWith("manifest.json")) stop.abort(); return own(path, ...rest); }, () => exported(box, { signal: stop.signal }));
  assert.deepEqual([stopped.failed, treeOf(stopped.into)], ["stopped", []]);
  // What cannot be deleted either is said, with where it is.
  const stuck = await instead("rm", () => async () => { throw new Error("no"); }, () => instead("open", failing("EIO"), () => exported(box)));
  assert.ok(stuck.left.endsWith("-incomplete"));
  assert.match(words.export.failed(stuck.failed, stuck.left), /Delete it yourself: .*-incomplete$/);
  assert.deepEqual(readExport(stuck.left).problems, ["not a finished export"]);
  assert.equal(stateOfDisk(box), before);
});

test("a process that is killed leaves a folder that says that it is not complete", async () => {
  const { box, pi } = await collecting();
  await pi.bash("git status");
  await written(pi);
  const into = realpathSync(await temporary("plp-export-"));
  const code = `
    import fs from "node:fs/promises"; import { syncBuiltinESMExports } from "node:module";
    fs.rename = async () => process.kill(process.pid, "SIGKILL"); syncBuiltinESMExports();
    const { exportSaved } = await import(${JSON.stringify(new URL("../../src/permissions/diagnostics/export.ts", import.meta.url).href)});
    await exportSaved(${JSON.stringify({ root: folderOf(box), into, by: {}, readme: "readme" })});`;
  const child = spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", code], { stdio: "inherit" });
  assert.equal((await ends(once(child, "exit"), "the export"))[1], "SIGKILL");
  const [left] = readdirSync(into);
  assert.match(left, /^Permission-Diagnostics-Export-[\d-]+-[0-9a-f]{8}-incomplete$/);
  assert.ok(existsSync(join(into, left, "manifest.json")), "all of it is there but the name");
  assert.deepEqual(readExport(join(into, left)).problems, ["not a finished export"]);
});

test("a secret under a name that is one itself: neither is in the export, also not in what says where it was", async () => {
  const { box, pi } = await collecting();
  await pi.call("send_mail", { PLACEHOLDERNAME: { note: "PLACEHOLDERVALUE" } }, "a");
  await written(pi);
  const [name, value] = ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", `${"ghp"}_zyxwvutsrqponmlkjihgfedcba9876543210`];
  writeFileSync(file(box), readFileSync(file(box), "utf8").replaceAll("PLACEHOLDERNAME", name).replaceAll("PLACEHOLDERVALUE", value));
  const { folder } = await exported(box);
  const { manifest, records } = readExport(folder);
  const text = readFileSync(join(folder, manifest.files[0].path), "utf8");
  assert.deepEqual([name, value].map((secret) => [readFileSync(file(box), "utf8").includes(secret), text.includes(secret)]), [[true, false], [true, false]]);
  const [request] = requestsOf(records);
  assert.ok(request.export.hidden.includes("/tool_call/arguments"), "where the name is, for all below it");
  assert.ok(!request.export.hidden.some((place) => place.startsWith("/tool_call/arguments/")));
  // Without the key of this computer, each export has names of its own for what it hides: still the same record.
  const [one, two] = [readExport((await exported(box, { key: undefined })).folder), readExport((await exported(box, { key: undefined })).folder)];
  assert.notDeepEqual(requestsOf(one.records), requestsOf(two.records));
  // A version that knew the value and not the name.
  const some = structuredClone(one);
  const [had] = requestsOf(some.records);
  had.tool_call.arguments = { [name]: { note: "SECRET_000000000000" } };
  had.export.hidden = had.export.hidden.map((place) => (place === "/tool_call/arguments" ? `${place}/${name}/note` : place));
  for (const order of [[one, two], [two, one], [some, two], [two, some]]) {
    const merged = merge(order);
    assert.deepEqual([merged.conflicts, merged.records.length], [[], one.records.length]);
    assert.ok(!JSON.stringify(merged.records).includes(name), "the copy that hides the name too");
  }
});

test("exports of versions that know more and less: in any order, nothing says again that it is complete", async () => {
  const { box, pi } = await collecting();
  await writes(pi, "Use PLACEHOLDER to look.");
  await pi.call("bash", { command: "git status" }, "a");
  await written(pi);
  writeFileSync(file(box), readFileSync(file(box), "utf8").replaceAll("PLACEHOLDER", "ghp_abcdefghijklmnopqrstuvwxyz0123456789"));
  const later = readExport((await exported(box)).folder);
  // An earlier version, which did not know the form: the records as they are saved.
  const earlier = { folder: "earlier", records: read(box) };
  const lowered = later.records.find((record) => record.kind === "request");
  assert.deepEqual([lowered.export, earlier.records.find((record) => record.kind === "request").authorization_context_complete.value], [{ hidden: [], lowered: ["authorization_context_complete"], recorded: { authorization_context_complete: { value: true, why: [] } } }, true], "only what it names was changed");
  for (const order of [[earlier, later], [later, earlier], [earlier, later, earlier], [later, earlier, later]]) {
    const merged = merge(order);
    assert.deepEqual([merged.conflicts, merged.repeated], [[], (order.length - 1) * later.records.length]);
    assert.deepEqual(merged.records, later.records);
  }
  // Each hides what the other shows: none of them can be kept.
  const marked = (hidden) => ({ folder: hidden, records: later.records.filter((record) => record.kind === "request").map((record) => ({ ...record, export: { hidden: [hidden], lowered: [] } })) });
  for (const order of [[marked("/call"), marked("/session")], [marked("/session"), marked("/call")]]) assert.deepEqual([merge(order).records, merge(order).conflicts.length], [[], 1]);
});

test("the same record in two exports: once, also when one of them hid more; another record of that name is a conflict, never chosen", async () => {
  const { box, pi } = await collecting();
  const sample = "Zx81kQ0vLm27pRt5";
  await pi.call("bash", { command: `echo --token=${sample}` }, "a");
  await written(pi);
  // One export of a version that did not know the form yet, and one of this version.
  writeFileSync(file(box), readFileSync(file(box), "utf8").replaceAll(/SECRET_[0-9a-f]{12}/g, "PLAINVALUE"));
  const earlier = await exported(box);
  writeFileSync(file(box), readFileSync(file(box), "utf8").replaceAll("PLAINVALUE", "Zx81kQ0vLm27pRt5"));
  const later = await exported(box);
  const path = join(earlier.folder, readExport(earlier.folder).manifest.files[0].path);
  writeFileSync(path, readFileSync(path, "utf8").replaceAll("PLAINVALUE", "Zx81kQ0vLm27pRt5"));
  signed(earlier.folder);
  const [first, second] = [readExport(earlier.folder), readExport(later.folder)];
  assert.deepEqual([first.problems, second.problems], [[], []]);
  // The earlier export says nothing of what it had not recognized: neither a mark, nor a measure that is lower for it.
  for (const record of first.records) { Object.assign(record, record.export?.recorded); delete record.export; }
  for (const [one, two] of [[first, second], [second, first]]) {
    const merged = merge([one, two]);
    assert.deepEqual([merged.conflicts, merged.repeated, merged.records.length], [[], second.records.length, second.records.length]);
    assert.ok(!JSON.stringify(merged.records).includes("Zx81kQ0vLm27pRt5"), "the copy that hides more is kept");
  }
  const other = structuredClone(first);
  other.folder = "other";
  other.records.find((record) => record.kind === "decision").outcome = "allow-nothing";
  const { conflicts, records } = merge([first, other]);
  assert.deepEqual(conflicts.map(({ folders }) => folders), [[first.folder, "other"]]);
  assert.equal(records.length, first.records.length - 1, "left out, whichever came first");
  // A manifest that does not fit its files is not used.
  writeFileSync(path, readFileSync(path, "utf8").replace("bash", "bush"));
  assert.match(readExport(earlier.folder).problems.join(), /^changed: data\//);
});

// ---- Two computers.

const cases = ["decisions", "everyday"].flatMap((name) => readFileSync(new URL(`corpus/${name}.jsonl`, import.meta.url), "utf8").split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)));
const BOX = { level: "balanced", mac: true, enabled: false, live: false, paused: false, holdsAll: true, closesSecrets: false, useInPass: false, folders: false, readOnly: false, listed: false, belowClosed: () => false };
/**
 * A computer that judges made-up calls and saves how: each call has the same id, session and folder on every computer.
 * `typed`: whether the user's message is known to be typed by the user.
 */
async function computer({ typed }) {
  const runtimeDir = await temporary("plp-mac-");
  const layout = layoutOf(runtimeDir);
  mkdirSync(layout.state, { recursive: true });
  const state = createDiagnosticsState(layout);
  state.enable();
  const message = { role: "user", content: "Look around.", timestamp: Date.parse("2100-01-01") };
  const manager = { getSessionId: () => "s1", ...sessionOf([{ type: "message", id: "m1", parentId: null, timestamp: "2100-01-01T00:00:00.000Z", message }]) };
  const diagnostics = createDiagnostics({
    state, names: { home: HOME, user: "u", host: "computer" }, random: () => 0,
    session: () => ({ manager, cwd: PROJECT, project: PROJECT, run: { kind: "main", because: "screen", screen: true, mode: "tui" } }),
    tools: () => [{ name: "bash", description: "Runs a command", parameters: { type: "object" }, sourceInfo: { source: "builtin", path: "builtin:bash" } }], ownBash: () => false, fromExtension: () => false, about: () => ({ pi: "test" }),
  });
  if (typed) diagnostics.input({ source: "interactive", text: message.content });
  diagnostics.reached(message, { ...message, manager, session: "s1" });
  let made = 0;
  return {
    layout,
    async judges(list) {
      const witness = diagnostics.witness();
      for (const item of list) {
        const { call, rules, env, info } = corpusCase(item, "balanced");
        const event = { toolName: call.tool, input: call.input, toolCallId: item.id };
        const input = { call, snapshot: { rules, entries: [], tools: rules.tools, version: 1, assignable: [], savedLevel: "balanced", delegate: { bar: "high" } }, env, box: { ...BOX, own: call.tool === "bash" }, occasion: "call", look: () => false, count: () => 3,
          ...(info.builtin ? { identity: { name: call.tool, source: "builtin", schema: "x", params: [], parameters: undefined, builtin: true } } : {}) };
        const verdict = judgeCall(witness.hear(event, input));
        witness.judged(event, { cwd: PROJECT }, input, verdict);
        const outcome = verdict.decision.kind === "allow" ? "allow" : "deny";
        witness.decided(event, { decision: verdict.decision, outcome, by: "default", at: "2030-01-01T00:00:00.000Z" });
        if (outcome === "allow") diagnostics.ended({ toolCallId: item.id, isError: false, durationMs: 1 });
        if (++made % 100 === 0) await diagnostics.flush();
      }
      await diagnostics.flush();
    },
    async exports(into) { return (await exportSaved({ root: layout.diagnostics, into, key: state.look(true).own.key, by: { extension: "test", commit: null }, readme: "readme" })).folder; },
  };
}

test("two computers, exported, copied to a third place and examined there with no way to the first two", async (t) => {
  const [desk, lap] = [await computer({ typed: true }), await computer({ typed: false })];
  const out = realpathSync(await temporary("plp-out-"));
  const third = await temporary("plp-third-");
  await desk.judges(cases.slice(0, 250));
  // More than a record keeps of one text, and a secret in a command.
  const auth = `${"Authorization"}: Bearer ${"abcd1234efgh5678"}`;
  const special = [{ id: "cut", tool: "bash", input: { command: `echo ${"word ".repeat(30_000)}` } }, { id: "hidden", tool: "bash", input: { command: `curl -H '${auth}' https://example.com` } }];
  await desk.judges(special);
  const first = await desk.exports(out);
  await desk.judges(cases.slice(250, 400));
  const second = await desk.exports(out);
  await lap.judges(cases.slice(0, 300));
  const other = await lap.exports(out);
  // The first export comes twice, and a folder's name says nothing.
  const folders = [first, second, other, first].map((folder, index) => { const to = join(third, `copy-${index}`); cpSync(folder, to, { recursive: true }); return to; });
  const count = (folder) => readExport(folder).records.length;
  const sizes = [first, second, other].map(count);

  // Another process that may read this package and the third place, and nothing else: the first two are still there.
  const run = promisify(execFile);
  const allowed = [...["src", "test", "node_modules", "package.json"].map((name) => join(ROOT, name)), realpathSync(join(ROOT, "node_modules")), third].map((folder) => `--allow-fs-read=${folder}`);
  const isolated = (args) => ends(run(process.execPath, ["--no-warnings", "--permission", ...allowed, ...args], { cwd: ROOT, maxBuffer: 64 * 1024 ** 2 }), "the third computer");
  for (const closed of [desk.layout.diagnostics, lap.layout.diagnostics, desk.layout.diagnosticsState, first, other]) {
    assert.ok(existsSync(closed));
    await assert.rejects(isolated(["-e", `const fs = require("fs"); fs.statSync(${JSON.stringify(closed)}).isFile()`]), /ERR_ACCESS_DENIED/, closed);
  }
  const found = JSON.parse((await isolated([join(ROOT, "test/permissions/support/exports.mjs"), ...folders])).stdout);

  assert.deepEqual(found.exports.map(({ problems, complete, records }) => [problems, complete, records]), [...sizes, sizes[0]].map((records) => [[], true, records]));
  assert.equal(new Set(found.exports.flatMap(({ sources }) => sources)).size, 2, "each computer has a name of its own");
  assert.equal(found.records, sizes[1] + sizes[2], "the second export of a computer holds all of the first");
  assert.equal(found.repeated, 2 * sizes[0], "the first export, and its second copy");
  assert.deepEqual(found.conflicts, []);
  for (const folder of [first, second, other]) assert.deepEqual([readExport(folder).manifest.hidden_again.records, readExport(folder).manifest.missing.records, readExport(folder).manifest.not_as_saved], [0, 0, 0], "nothing of an ordinary record is taken for a secret, for another form or for lost");
  assert.deepEqual(Object.values(found.sources).map(({ requests, decisions }) => [requests, decisions]).sort((a, b) => a[0] - b[0]), [[300, 300], [402, 402]], "the same calls with the same ids on both stay apart");
  assert.deepEqual(Object.values(found.sources).map(({ measures }) => measures.authorization_context_complete).sort((a, b) => (b.true ?? 0) - (a.true ?? 0)), [{ true: 402 }, { unknown: 300 }], "who wrote the message is known on one of them only, and is not guessed for the other");
  const { replay } = found;
  assert.deepEqual([replay.requests, replay.different, replay.sure.judged - replay.sure.same, replay.unsure.judged - replay.unsure.same], [702, [], 0, 0]);
  assert.equal(replay.sure.judged + replay.unsure.judged + 1, 702, "all but the one that is cut");
  assert.deepEqual(replay.not, { cut: 1 });
  assert.ok(replay.unsure.judged >= 1);
  t.diagnostic(JSON.stringify({ exports: found.exports.map(({ records }) => records), records: found.records, repeated: found.repeated, conflicts: found.conflicts.length, sources: Object.values(found.sources), replay: { ...replay, different: replay.different.length } }));
});
