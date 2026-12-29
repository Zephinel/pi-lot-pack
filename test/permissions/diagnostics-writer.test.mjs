// How permission diagnostics are written: only appended to, one file for each window, never above the limit, never in the
// way, and what is lost is said. The switch beside it: off unless this computer's own file says on.
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

import { createWriter } from "../../src/permissions/diagnostics/writer.ts";
import { createDiagnosticsState } from "../../src/permissions/storage/diagnostics.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { temporary } from "../support/temporary.mjs";
import { ends } from "../support/time.mjs";

async function world({ on = true } = {}) {
  const runtimeDir = await temporary("plp-diagnostics-");
  const layout = layoutOf(runtimeDir);
  mkdirSync(layout.state, { recursive: true });
  const state = createDiagnosticsState(layout);
  if (on) state.enable();
  const files = () => { try { return readdirSync(layout.diagnostics, { recursive: true }).filter((name) => name.endsWith(".jsonl")).sort(); } catch { return []; } };
  const lines = () => files().flatMap((name) => readFileSync(join(layout.diagnostics, name), "utf8").split("\n").filter(Boolean)).map((line) => JSON.parse(line));
  let now = Date.parse("2030-01-01T12:00:00Z");
  const writer = (options = {}) => createWriter({ state, header: () => ({ about: "test" }), now: () => now, ...options });
  return { runtimeDir, layout, state, files, lines, writer, pass: (ms) => { now += ms; } };
}
const note = (text) => () => ({ kind: "note", text });
const notes = (lines) => lines.filter((line) => line.kind === "note").map((line) => line.text);

test("off by default, and off for a switch that is damaged, of another format, or not this computer's", async () => {
  const { layout, state, runtimeDir } = await world({ on: false });
  const fresh = (dir = runtimeDir) => createDiagnosticsState(layoutOf(dir)).current(true);
  assert.equal(fresh(), undefined);
  assert.throws(() => statSync(layout.diagnostics), "nothing is made by asking");
  state.enable();
  const good = readFileSync(layout.diagnosticsState, "utf8");
  assert.ok(fresh());
  for (const bad of ["", "{", "null", "[]", "true", good.replace('"format": 1', '"format": 2'), good.replace('"on": true', '"on": "yes"'), good.replace(/"batch": "[^"]+"/, '"batch": "../../x"'), good.replace(/"key": "[^"]+"/, '"key": ""'), good.replace(/"key": ("[^"]+")/, '"key": [$1]'), good.replace(/"batch": ("[^"]+")/, '"batch": [$1]')]) {
    writeFileSync(layout.diagnosticsState, bad);
    assert.equal(fresh(), undefined, bad);
  }
  writeFileSync(layout.diagnosticsState, good);
  assert.ok(fresh());
  // The folder copied to another computer, or put back from a copy: another folder, so off there.
  const other = await temporary("plp-diagnostics-");
  cpSync(runtimeDir, other, { recursive: true });
  assert.equal(fresh(other), undefined);
});

test("a switch that is not written as this computer writes it is off, and clearing does not turn it on", async () => {
  const wrong = [...["false", "true", "", 0, 1, null, [], [true], {}, undefined].map((on) => ({ on })), { batch: undefined }, { batch: "b_1" }, { since: undefined }, { since: "yesterday" }, { since: 5 }];
  for (const part of wrong) {
    const { layout, state, writer, files } = await world();
    const one = writer();
    one.put(state.current(), 1, note("a"));
    await one.flush();
    writeFileSync(layout.diagnosticsState, JSON.stringify({ ...JSON.parse(readFileSync(layout.diagnosticsState, "utf8")), ...part }));
    const again = createDiagnosticsState(layout);
    assert.equal(again.current(true), undefined, JSON.stringify(part));
    again.clear();
    assert.deepEqual([again.current(true), files(), readdirSync(layout.diagnostics)], [undefined, [], []], `${JSON.stringify(part)}: cleared, and still off`);
    assert.ok(!existsSync(layout.diagnosticsState), "nor is a switch left that would be on for what was deleted, if it were put right");
  }
});

/** The two ways in which the switch cannot be read for a while: the file itself, and the folder it is in. */
const CLOSED = (t, { layout }) => [["the file", layout.diagnosticsState, 0o600], ["its folder", layout.state, 0o700]].map(([name, path, mode]) => {
  const open = () => { if (existsSync(path)) chmodSync(path, mode); };
  t.after(open);
  return { name, close: () => chmodSync(path, 0), open };
});

test("a switch that is off, not there, damaged or not to be read now are told apart, and none of them collects", async (t) => {
  const at = await world({ on: false });
  const seen = () => { const fresh = createDiagnosticsState(at.layout); return [fresh.look(true).is, fresh.current(true), at.state.look(true).is, at.state.current(true)]; };
  const all = (is) => [is, undefined, is, undefined];
  assert.deepEqual(seen(), all("missing"));
  at.state.enable();
  assert.deepEqual([at.state.look(true).is, createDiagnosticsState(at.layout).look(true).is], ["on", "on"]);
  for (const { name, close, open } of CLOSED(t, at)) { close(); assert.deepEqual(seen(), all("unreadable"), name); open(); }
  assert.equal(at.state.look(true).is, "on");
  at.state.disable();
  assert.deepEqual(seen(), all("off"));
  writeFileSync(at.layout.diagnosticsState, "{");
  assert.deepEqual(seen(), all("invalid"));
});

test("a switch that could not be read for a while: the same collection goes on, and what is written then is there", async (t) => {
  for (const before of ["read before", "never read"]) for (const index of [0, 1]) {
    const at = await world();
    const { name, close, open } = CLOSED(t, at)[index];
    const batch = at.state.current(true).batch;
    const state = before === "read before" ? at.state : createDiagnosticsState(at.layout);
    const said = `${name}, ${before}`;
    close();
    for (const once of [true, false, true]) assert.equal(state.current(once), undefined, said);
    open();
    assert.equal(state.current(true)?.batch, batch, `${said}: not another one`);
    const one = createWriter({ state, header: () => ({}) });
    one.put(state.current(), 1, note("after"));
    await one.flush();
    assert.deepEqual([notes(at.lines()), one.status().stopped, one.status().lost], [["after"], undefined, 0], said);
    assert.ok(at.files()[0].startsWith(batch));
  }
});

test("what became of the switch while it could not be read is what holds then: nothing turns itself on", async (t) => {
  const at = await world();
  const [file, folder] = CLOSED(t, at);
  const off = readFileSync(at.layout.diagnosticsState, "utf8").replace('"on": true', '"on": false');
  file.close();
  assert.equal(at.state.current(true), undefined);
  file.open();
  writeFileSync(at.layout.diagnosticsState, off);
  assert.equal(at.state.current(true), undefined, "turned off meanwhile");

  // Turned off here, where that could be neither saved nor read: it stays off here, whatever the file says later.
  at.state.enable();
  folder.close();
  assert.throws(() => at.state.disable());
  assert.equal(at.state.current(true), undefined);
  folder.open();
  assert.ok(createDiagnosticsState(at.layout).current(true), "the others still have it on");
  assert.equal(at.state.current(true), undefined, "off in this window");
  createDiagnosticsState(at.layout).clear();
  assert.equal(at.state.current(true), undefined, "also when another window clears");
  at.state.enable();
  assert.ok(at.state.current(true), "until the user turns it on here");
});

test("turned off while the switch cannot be read: it is off, also once it could be read again", async (t) => {
  const at = await world();
  const [file] = CLOSED(t, at);
  file.close();
  at.state.disable();
  assert.deepEqual([existsSync(at.layout.diagnosticsState), at.state.current(true), createDiagnosticsState(at.layout).current(true)], [false, undefined, undefined]);
});

test("clearing while the switch cannot be read deletes nothing and says so; after that all goes on, and can be cleared", async (t) => {
  for (const index of [0, 1]) {
    const at = await world();
    const { name, close, open } = CLOSED(t, at)[index];
    const one = at.writer();
    one.put(at.state.current(), 1, note("kept"));
    await one.flush();
    const { batch } = at.state.current(true);
    for (const state of [at.state, createDiagnosticsState(at.layout)]) { close(); assert.throws(() => state.clear(), name); open(); }
    assert.equal(at.state.current(true).batch, batch, name);
    assert.ok(existsSync(at.state.current().folder), `${name}: what the switch names is there`);
    one.put(at.state.current(), 1, note("after"));
    await one.flush();
    assert.deepEqual(notes(at.lines()), ["kept", "after"], name);
    at.state.clear();
    assert.notEqual(at.state.current(true).batch, batch);
    one.put(at.state.current(), 1, note("new"));
    await one.flush();
    assert.deepEqual(notes(at.lines()), ["new"], name);
  }
});

test("clearing where the new collection cannot be saved: it says so, and the switch still names one that is there", async () => {
  const { layout, state, writer, lines } = await world();
  const one = writer();
  one.put(state.current(), 1, note("kept"));
  await one.flush();
  // It fails on the way to the file, as on a full disk.
  assert.throws(() => createDiagnosticsState(layout, () => { throw new Error("full"); }).clear());
  assert.ok(existsSync(state.current(true).folder));
  assert.deepEqual(readdirSync(layout.diagnostics), [state.current().batch], "and nothing half made is left");
  one.put(state.current(), 1, note("after"));
  await one.flush();
  assert.deepEqual(notes(lines()), ["kept", "after"]);
});

test("what waited when the switch could not be read is not written, and is said once it can be", async (t) => {
  const at = await world();
  const [file] = CLOSED(t, at);
  const one = at.writer();
  one.put(at.state.current(), 1, note("a"));
  file.close();
  await ends(one.flush(), "the flush");
  assert.deepEqual([at.lines(), one.status().lost], [[], 1]);
  file.open();
  // And one that is made when it cannot be read any more.
  one.put(at.state.current(true), 1, () => { file.close(); return { kind: "note", text: "b" }; });
  await ends(one.flush(), "the flush");
  assert.deepEqual([at.lines(), one.status().lost], [[], 2]);
  file.open();
  one.put(at.state.current(true), 1, note("c"));
  await one.flush();
  assert.deepEqual([notes(at.lines()), at.lines().find((line) => line.kind === "gap").counts, one.status().lost], [["c"], { unwritable: 2 }, 0]);
});

test("a folder that cannot be read is not an empty one: its size is not known, and clearing says that it failed", async (t) => {
  const none = await world({ on: false });
  assert.equal(none.state.size(), 0, "only a folder that is not there is empty");
  none.state.clear();

  for (const which of ["the folder", "a collection in it"]) {
    const { layout, state, writer, files } = await world();
    const one = writer();
    one.put(state.current(), 1, note("a"));
    await one.flush();
    const kept = files();
    const closed = which === "the folder" ? layout.diagnostics : state.current().folder;
    const open = () => { for (const name of ["", ...readdirSync(layout.diagnostics)]) chmodSync(join(layout.diagnostics, name), 0o700); };
    t.after(() => { chmodSync(layout.diagnostics, 0o700); open(); });
    chmodSync(closed, 0o300);
    assert.equal(state.size(), undefined, which);
    assert.throws(() => state.clear(), which);
    chmodSync(layout.diagnostics, 0o700);
    open();
    assert.equal(files().length, kept.length, `${which}: what could not be deleted is still there`);
    assert.ok(state.size() > 0);
    state.clear();
    assert.deepEqual([files(), state.size()], [[], 0], `${which}: and is deleted once it can be`);
    assert.ok(state.current(true), "still on");
  }
});

test("where it cannot be told how much is kept, nothing is written, and it says so and goes on later", async () => {
  const { state, writer, lines, pass, layout } = await world();
  const said = [];
  const one = writer({ onStopped: (why) => said.push(why) });
  chmodSync(layout.diagnostics, 0o300);
  try {
    one.put(state.current(), 1, note("a"));
    await ends(one.flush(), "the flush");
    assert.deepEqual([said, one.status().stopped, one.status().full, one.status().lost], [["unwritable"], "unwritable", false, 1]);
  } finally { chmodSync(layout.diagnostics, 0o700); }
  assert.deepEqual(lines(), []);
  pass(30_000);
  one.put(state.current(), 1, note("b"));
  await one.flush();
  assert.deepEqual([notes(lines()), lines().find((line) => line.kind === "gap").counts], [["b"], { unwritable: 1 }]);
});

test("only the user can read the folder, the switch and the files; the key is in no file that is collected", async () => {
  const { layout, state, files, writer } = await world();
  const one = writer();
  one.put(state.current(), 1, note("a"));
  await one.flush();
  const mode = (path) => statSync(path).mode & 0o777;
  assert.deepEqual([mode(layout.diagnostics), mode(state.current().folder), mode(layout.diagnosticsState), mode(join(layout.diagnostics, files()[0]))], [0o700, 0o700, 0o600, 0o600]);
  const { key, source, batch } = state.current();
  const text = readFileSync(join(layout.diagnostics, files()[0]), "utf8");
  assert.ok(!text.includes(key));
  const [head] = text.split("\n").map((line) => line && JSON.parse(line));
  assert.deepEqual([head.kind, head.v, head.source, head.batch, head.about], ["file", 1, source, batch, "test"]);
  // One made earlier by something else, open to others.
  const loose = await world({ on: false });
  mkdirSync(loose.layout.diagnostics, { mode: 0o755 });
  loose.state.enable();
  assert.equal(mode(loose.layout.diagnostics), 0o700);
});

test("off and on again: another collection of the same computer; clearing keeps it on and leaves everything else", async () => {
  const { layout, state, writer, lines, files } = await world();
  mkdirSync(layout.logs, { recursive: true });
  writeFileSync(join(layout.logs, "log.2030-01-01.jsonl"), "{}\n");
  writeFileSync(join(layout.diagnostics, "mine.txt"), "x");
  const first = state.current();
  const one = writer();
  one.put(first, 1, note("a"));
  await one.flush();
  state.disable();
  assert.equal(state.current(), undefined);
  assert.equal(files().length, 1, "turned off, what was collected stays");
  state.enable();
  const second = state.current();
  assert.deepEqual([second.source, second.key], [first.source, first.key]);
  assert.notEqual(second.batch, first.batch);
  one.put(second, 1, note("b"));
  await one.flush();
  assert.deepEqual(notes(lines()).sort(), ["a", "b"]);
  state.clear();
  assert.deepEqual(files(), []);
  assert.ok(state.current(true), "still on");
  assert.deepEqual(readdirSync(layout.diagnostics).sort(), [state.current().batch, "mine.txt"].sort(), "only what was collected goes");
  assert.equal(readFileSync(join(layout.logs, "log.2030-01-01.jsonl"), "utf8"), "{}\n");
  state.disable();
  state.clear();
  assert.equal(state.current(true), undefined, "clearing does not turn it on");
});

test("turned off where the switch cannot be written: it is off all the same, or off here and said", async (t) => {
  const { layout, state } = await world();
  chmodSync(layout.state, 0o500);
  t.after(() => chmodSync(layout.state, 0o755));
  assert.throws(() => state.disable());
  assert.equal(state.current(), undefined, "off in this window");
});

test("turned off while another window holds the switch: it is off, and this computer keeps its name", async () => {
  const { layout, state } = await world();
  const { source, key } = state.current();
  mkdirSync(`${layout.diagnosticsState}.lock`);
  state.disable();
  assert.equal(createDiagnosticsState(layout).current(), undefined);
  rmdirSync(`${layout.diagnosticsState}.lock`);
  state.enable();
  assert.deepEqual([state.current(true).source, state.current(true).key], [source, key]);
});

test("what a window still has to write is not written once it was turned off or cleared, also by another window", async () => {
  const { state, layout, writer, lines } = await world();
  const one = writer();
  one.put(state.current(), 1, note("before"));
  createDiagnosticsState(layout).disable();
  await one.flush();
  assert.deepEqual(lines(), []);
  state.enable();
  one.put(state.current(true), 1, note("old"));
  createDiagnosticsState(layout).clear();
  await one.flush();
  assert.deepEqual(notes(lines()), [], "of a collection that is gone");
  one.put(state.current(true), 1, note("new"));
  await one.flush();
  assert.deepEqual(notes(lines()), ["new"]);
});

test("turned off while its text is made: it is not written", async () => {
  const { state, layout, writer, files } = await world();
  const one = writer();
  one.put(state.current(), 1, () => { createDiagnosticsState(layout).disable(); return { kind: "note", text: "a" }; });
  await one.flush();
  assert.deepEqual(files(), []);
});

test("cleared while a record of before is made: what comes after is written, all of it, and counted", async () => {
  const { state, layout, writer, lines } = await world();
  const one = writer();
  const old = state.current();
  one.put(old, 1, () => {
    // Another window clears, and this one goes on, before the writer looks at the switch again.
    createDiagnosticsState(layout).clear();
    const fresh = state.current(true);
    for (const text of ["new 1", "new 2", "new 3"]) one.put(fresh, 1, note(text));
    return { kind: "note", text: "old" };
  });
  one.put(old, 1, note("old too"));
  await one.flush();
  assert.deepEqual(notes(lines()), ["new 1", "new 2", "new 3"]);
  assert.deepEqual([one.status().written, one.status().lost], [3, 0]);
  assert.ok(lines().every((line) => line.batch === state.current(true).batch));
});

test("what was lost before is still said when a clearing comes between", async () => {
  const { state, layout, writer, lines } = await world();
  const one = writer({ limits: { queued: 1 } });
  one.put(state.current(), 1, () => {
    createDiagnosticsState(layout).clear();
    one.put(state.current(true), 1, note("new"));
    return { kind: "note", text: "old" };
  });
  one.put(state.current(), 1, note("too many"));
  await one.flush();
  assert.deepEqual([notes(lines()), lines().filter((line) => line.kind === "gap").map(({ counts }) => counts)], [["new"], [{ queue: 1 }]]);
});

test("cleared between making the text and writing it: nothing comes back, and nothing failed", async () => {
  const { state, layout, lines } = await world();
  const { appendFile } = await import("node:fs/promises");
  let clear = true;
  const one = createWriter({ state, header: () => ({}), append: async (file, text) => { if (clear) { clear = false; createDiagnosticsState(layout).clear(); } await appendFile(file, text); } });
  one.put(state.current(), 1, note("a"));
  await one.flush();
  assert.deepEqual(lines(), []);
  assert.deepEqual([one.status().stopped, one.status().lost], [undefined, 0]);
});

test("at the limit nothing more is written and nothing is deleted; after clearing it goes on, and says what is missing", async () => {
  const { state, writer, lines, layout, pass } = await world();
  const said = [];
  const one = writer({ limits: { bytes: 2000 }, onStopped: (why) => said.push(why) });
  writeFileSync(join(state.current().folder, "2030-01-01.w_other.0.jsonl"), `${JSON.stringify({ kind: "note", text: "x".repeat(2000) })}\n`);
  const before = lines();
  one.put(state.current(), 1, note("a"));
  await one.flush();
  one.put(state.current(), 1, note("b"));
  await one.flush();
  assert.deepEqual(lines(), before, "what another window wrote counts, and stays");
  assert.deepEqual([said, one.status().stopped, one.status().lost], [["full"], "full", 2]);
  createDiagnosticsState(layout).clear();
  pass(30_000);
  one.put(state.current(true), 1, note("c"));
  await one.flush();
  assert.deepEqual(notes(lines()), ["c"]);
  assert.deepEqual(lines().filter((line) => line.kind === "gap").map(({ counts }) => counts), [{ full: 2 }]);
  assert.deepEqual([one.status().stopped, one.status().lost], [undefined, 0]);
});

test("a write that fails: it stops for a while, goes on in a file of its own, and says what is missing", async () => {
  const { state, writer, files, pass } = await world();
  const { appendFile } = await import("node:fs/promises");
  let broken = true;
  const said = [];
  // As a full disk leaves it: half a line.
  const one = writer({ onStopped: (why) => said.push(why), append: async (file, text) => { if (broken) { await appendFile(file, text.slice(0, 40)); throw Object.assign(new Error("no space"), { code: "ENOSPC" }); } await appendFile(file, text); } });
  one.put(state.current(), 1, note("lost"));
  await one.flush();
  assert.equal(one.put(state.current(), 1, note("also lost")), false, "not even queued while it is stopped");
  assert.deepEqual([said, one.status().lost], [["unwritable"], 2]);
  broken = false;
  pass(30_000);
  one.put(state.current(), 1, note("kept"));
  await one.flush();
  const [cut, whole] = files().map((name) => readFileSync(join(state.root, name), "utf8"));
  assert.throws(() => JSON.parse(cut), "the cut line is in the file that was left");
  const good = whole.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.deepEqual(good.map((line) => line.kind), ["file", "gap", "note"]);
  assert.deepEqual(good[1].counts, { unwritable: 2 });
});

test("what is queued just as a write ends is written before a flush says so", async () => {
  // As many turns after the write as it takes to meet every moment at which it ends.
  for (let turns = 0; turns < 16; turns++) {
    const { state, writer, lines } = await world();
    let second;
    const one = writer({ append: async (file, text) => {
      await appendFile(file, text);
      if (!second) second = (async () => { for (let turn = 0; turn < turns; turn++) await undefined; one.put(state.current(), 1, note("b")); await one.flush(); return notes(lines()); })();
    } });
    one.put(state.current(), 1, note("a"));
    await one.flush();
    assert.deepEqual(await second, ["a", "b"], `${turns}`);
  }
});

test("a queue that is full loses what comes, not what waits; one record that fails or is too long loses only itself", async () => {
  const { state, writer, lines } = await world();
  const one = writer({ limits: { queued: 3, queuedCharacters: 100, record: 1000 } });
  assert.deepEqual([one.put(state.current(), 90, note("a")), one.put(state.current(), 20, note("too much")), one.put(state.current(), 1, () => { throw new Error("cannot be made"); }), one.put(state.current(), 1, (_emit, bare) => ({ kind: "note", text: bare ? "short" : "x".repeat(2000) })), one.put(state.current(), 1, note("fourth"))], [true, false, true, true, false]);
  await one.flush();
  one.put(state.current(), 1, note("later"));
  await one.flush();
  assert.deepEqual(notes(lines()), ["a", "short", "later"]);
  assert.deepEqual(lines().filter((line) => line.kind === "gap").map(({ counts }) => counts), [{ queue: 2 }, { record: 1 }]);
});

test("records keep their order and their own number, also over midnight; each window has a file of its own for each day", async () => {
  const { state, writer, files, lines, pass } = await world();
  const [one, two] = [writer(), writer()];
  for (let index = 0; index < 30; index++) (index % 2 ? one : two).put(state.current(), 1, note(index));
  await Promise.all([one.flush(), two.flush()]);
  pass(24 * 60 * 60 * 1000);
  one.put(state.current(), 1, note(30));
  await one.flush();
  assert.equal(files().length, 3);
  assert.equal(new Set(lines().map((line) => line.event)).size, lines().length, "no two alike");
  for (const { id } of [one, two]) { const mine = lines().filter((line) => line.writer === id && line.kind === "note"); assert.deepEqual(mine.map((line) => line.text), mine.map((line) => line.text).toSorted((a, b) => a - b)); }
});

test("several processes write at once, and one is killed: every whole line stays whole", async () => {
  const { layout, lines, files } = await world();
  const code = `
    import { createWriter } from ${JSON.stringify(new URL("../../src/permissions/diagnostics/writer.ts", import.meta.url).href)};
    import { createDiagnosticsState } from ${JSON.stringify(new URL("../../src/permissions/storage/diagnostics.ts", import.meta.url).href)};
    const state = createDiagnosticsState(${JSON.stringify({ diagnostics: layout.diagnostics, diagnosticsState: layout.diagnosticsState })});
    const writer = createWriter({ state, header: () => ({}) });
    for (let round = 0; round < 20 || process.argv[1] === "on"; round++) {
      for (let index = 0; index < 20; index++) writer.put(state.current(), 1, () => ({ kind: "note", text: "x".repeat(3000) }));
      await writer.flush();
      if (round === 3) process.stdout.write("going");
    }`;
  const start = (word) => spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", code, word], { stdio: ["ignore", "pipe", "inherit"] });
  const [first, second, killed] = [start("end"), start("end"), start("on")];
  // Listened for from the start: they can be done before the third one says anything.
  const others = Promise.all([once(first, "exit"), once(second, "exit")]);
  await ends(once(killed.stdout, "data"), "the first records");
  killed.kill("SIGKILL");
  await ends(others, "the others");
  assert.equal(files().length, 3);
  for (const name of files()) {
    const text = readFileSync(join(layout.diagnostics, name), "utf8").split("\n");
    text.pop();
    for (const line of text) assert.doesNotThrow(() => JSON.parse(line));
  }
  assert.ok(notes(lines()).length >= 2 * 400 + 80);
});
