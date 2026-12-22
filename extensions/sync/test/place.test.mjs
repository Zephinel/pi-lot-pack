// What a location has more of, put into Pi's own session files while Pi may be writing them: no line of either side is
// lost, Pi goes on where the session went on last, and the hint names the session another computer went on with.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { arrivedFrom, arrivedIn, keepArrived, opened, placeSession } from "../place.ts";
import { folderOf, readSession } from "../sessions.ts";

const at = (second) => Date.UTC(2026, 11, 1, 0, 0, second);
const T = (second) => new Date(at(second)).toISOString();
const CWD = "/work/project";
const FOLDER = folderOf(CWD);
const ID = "01a2c0de-0000-7000-8000-000000000001";
const PATH = `${FOLDER}/2026-12-01T00-00-00-000Z_${ID}.jsonl`;
const OTHER = `${FOLDER}/2026-12-01T00-00-00-000Z_01a2c0de-0000-7000-8000-000000000002.jsonl`;
const msg = (id, parentId, second) => ({ type: "message", id, parentId, timestamp: T(second), message: { role: "user", content: [{ type: "text", text: id }], timestamp: at(second) } });
const text = (...entries) => [{ type: "session", version: 3, id: ID, timestamp: T(0), cwd: CWD }, ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
const session = (fileText) => { const read = readSession(fileText); assert.ok(read.ok, read.why); return read.session; };
const a1 = msg("a1", null, 1), a2 = msg("a2", "a1", 2), a3 = msg("a3", "a2", 3), b2 = msg("b2", "a1", 5), b3 = msg("b3", "b2", 6);

function computer(fileText) {
  const dir = temporarySync("sync-place-");
  const file = join(dir, "sessions", ...PATH.split("/"));
  mkdirSync(dirname(file), { recursive: true });
  if (fileText !== undefined) writeFileSync(file, fileText);
  const read = () => readFileSync(file, "utf8");
  return {
    dir, file, read, place: (there, before, wasHere = fileText !== undefined, more = {}) => placeSession(dir, PATH, session(there), { wasHere, beforeWrite: before, ...more }),
    ids: () => read().trim().split("\n").slice(1).map((line) => JSON.parse(line).id),
    said: () => SessionManager.open(file).buildSessionContext().messages.map((one) => one.content[0].text),
  };
}

test("a session not here is made as the location has it, with its own time, and never over a file that came meanwhile", async () => {
  const here = computer();
  assert.equal((await here.place(text(a1, a2))).done, "created");
  assert.equal(here.read(), text(a1, a2));
  assert.equal(statSync(here.file).mtimeMs, at(2));
  const raced = computer();
  assert.deepEqual(await raced.place(text(a1, a2), (file) => writeFileSync(file, text(b2))), { done: "later" });
  assert.equal(raced.read(), text(b2));
  assert.deepEqual(readdirSync(dirname(raced.file)).length, 1, "nothing left beside it");
});

test("lines this computer lacks go at the end of the file that is here, after what Pi writes meanwhile; a second time nothing is added", async () => {
  const here = computer(text(a1));
  const { ino } = statSync(here.file);
  const placed = await here.place(text(a1, a2, a3), (file) => appendFileSync(file, `${JSON.stringify(b2)}\n`));
  assert.deepEqual(placed, { done: "added", ahead: true, split: false });
  assert.deepEqual(here.ids(), ["a1", "b2", "a2", "a3"]);
  assert.equal(statSync(here.file).ino, ino, "the file Pi has open, not another in its place");
  // Pi's line, the latest, is not the last one: placed once more, the session goes on there, and then nothing is added.
  assert.deepEqual(await here.place(text(a1, a2, a3)), { done: "added", ahead: false, split: true });
  assert.deepEqual(here.said(), ["a1", "b2"]);
  const before = here.read();
  assert.deepEqual(await here.place(text(a1, a2, a3)), { done: "later" });
  assert.equal(here.read(), before);
});

test("where this computer went on last, its branch stays the one Pi continues; both computers come to the same lines", async () => {
  const here = computer(text(a1, b2, b3)), there = computer(text(a1, a2, a3));
  assert.deepEqual(await here.place(there.read()), { done: "added", ahead: false, split: true });
  assert.deepEqual(here.said(), ["a1", "b2", "b3"]);
  assert.deepEqual(await there.place(here.read()), { done: "added", ahead: true, split: true });
  assert.deepEqual(there.said(), ["a1", "b2", "b3"]);
  assert.deepEqual(here.ids().toSorted(), there.ids().toSorted());
  // Handed back and forth: each ends where the session went on last, and no mark is added without need.
  const count = there.ids().length;
  const c = msg("c", there.ids().at(-1), 20);
  appendFileSync(there.file, `${JSON.stringify(c)}\n`);
  assert.deepEqual(await here.place(there.read()), { done: "added", ahead: true, split: false });
  assert.deepEqual(here.said(), ["a1", "b2", "b3", "c"]);
  assert.equal(here.ids().length, count + 1);
});

test("a session deleted here since it was read is not made again", async () => {
  const here = computer();
  assert.deepEqual(await here.place(text(a1, a2), undefined, true), { done: "later" });
  assert.equal(existsSync(here.file), false);
  // Nor one deleted after it was read for the lines it lacks.
  const gone = computer(text(a1));
  assert.deepEqual(await gone.place(text(a1, a2), (file) => rmSync(file)), { done: "later" });
  assert.equal(existsSync(gone.file), false);
});

test("two computers that each mark the same end write the same line", async () => {
  const one = computer(text(a1, b2, b3)), two = computer(text(a1, b2, b3));
  for (const each of [one, two]) await each.place(text(a1, a2));
  assert.equal(one.read(), two.read());
  assert.deepEqual(await one.place(two.read()), { done: "later" });
});

test("only opened here and not continued, the earlier copy goes on where the other computer did", async () => {
  const here = computer(text(a1, { type: "model_change", id: "k", parentId: "a1", timestamp: T(50), provider: "p", modelId: "m" }));
  assert.deepEqual(await here.place(text(a1, a2, a3)), { done: "added", ahead: true, split: false });
  assert.deepEqual(here.said(), ["a1", "a2", "a3"]);
});

test("a file whose last line is being written, one with another line of one id, and a link are left as they are", async () => {
  for (const held of [text(a1).slice(0, -1), text({ ...a1, timestamp: T(9) })]) {
    const here = computer(held);
    assert.deepEqual(await here.place(text(a1, a2)), { done: "later" });
    assert.equal(here.read(), held);
  }
  const linked = computer();
  const outside = join(linked.dir, "outside.jsonl");
  writeFileSync(outside, text(a1));
  symlinkSync(outside, linked.file);
  assert.deepEqual(await linked.place(text(a1, a2)), { done: "later" });
  assert.equal(readFileSync(outside, "utf8"), text(a1));
});

test("a sessions folder that cannot be written is said", { skip: process.getuid?.() === 0 && "root writes every folder" }, async () => {
  const here = computer();
  chmodSync(dirname(here.file), 0o500);
  try { assert.deepEqual(await here.place(text(a1)), { done: "unwritable" }); } finally { chmodSync(dirname(here.file), 0o700); }
  assert.equal(existsSync(here.file), false);
});

test("while another process writes the session as Pi does, no line of it and none that came is lost", async () => {
  const here = computer(text(a1));
  const writer = fork(fileURLToPath(new URL("./pi-writes.mjs", import.meta.url)), [here.file]);
  const says = () => new Promise((done, failed) => { writer.once("message", done); writer.once("exit", (code) => failed(new Error(`the writer ended: ${code}`))); });
  await says();
  // Each longer than the half megabyte Node writes at a time when it appends by itself.
  const long = "y".repeat(3_000_000);
  const came = [a1];
  for (let n = 0; n < 12; n++) {
    const one = msg(`r${n}`, came.at(-1).id, 10 + n);
    one.message.content[0].text = long;
    came.push(one);
    await here.place(text(...came));
  }
  const ended = says();
  writer.send("stop");
  const wrote = await ended;
  await here.place(text(...came));
  const ids = here.ids();
  assert.equal(new Set(ids).size, ids.length, "no line twice");
  for (const id of [...wrote, ...came.map((one) => one.id)]) assert.ok(ids.includes(id), id);
  session(here.read());
});

test("the session that came last to a project is the one the hint names, until it is opened: decided once, when it comes", async () => {
  const here = computer(text(a1, a2));
  utimesSync(here.file, new Date(at(2)), new Date(at(2)));
  const other = join(here.dir, "sessions", ...OTHER.split("/"));
  const otherAt = (second) => { writeFileSync(other, "x"); utimesSync(other, new Date(at(second)), new Date(at(second))); };
  assert.equal(await arrivedIn(here.dir, FOLDER), undefined);
  const came = arrivedFrom(PATH, session(text(a1, a2)), { end: "a2", split: true });
  const with_ = (...ids) => (id) => ids.includes(id);
  otherAt(3);
  await keepArrived(here.dir, came);
  assert.equal(await arrivedIn(here.dir, FOLDER), undefined, "a session here was newer when it came");
  otherAt(1);
  await keepArrived(here.dir, came);
  await keepArrived(here.dir, { ...came, path: OTHER, time: at(1) });
  assert.deepEqual(await arrivedIn(here.dir, FOLDER), { path: PATH, end: "a2", time: at(2), split: true, title: "a1" });
  assert.equal(await arrivedIn(here.dir, folderOf("/work/other")), undefined);
  await opened(here.dir, OTHER, with_("a1", "a2"));
  assert.ok(await arrivedIn(here.dir, FOLDER), "another session opened");
  otherAt(3);
  assert.ok(await arrivedIn(here.dir, FOLDER), "told of until it is opened, also once a session here is newer");
  await opened(here.dir, PATH, with_("a1"));
  assert.ok(await arrivedIn(here.dir, FOLDER), "opened without what came");
  // It went on further before the Pi that read it as it was says so: only what that Pi has is told of no more.
  otherAt(1);
  await keepArrived(here.dir, { ...came, end: "a3", time: at(3) });
  assert.equal((await arrivedIn(here.dir, FOLDER)).end, "a2", "not told of until its lines are here");
  writeFileSync(here.file, text(a1, a2, a3));
  await opened(here.dir, PATH, with_("a1", "a2"));
  assert.equal((await arrivedIn(here.dir, FOLDER)).end, "a3");
  await opened(here.dir, PATH, with_("a1", "a2", "a3"));
  assert.equal(await arrivedIn(here.dir, FOLDER), undefined);
});

test("half a line that was being added is ended, wherever it stopped; one Pi wrote, or wrote after, is left", async () => {
  const long = { ...a2, message: { ...a2.message, content: [{ type: "text", text: "héllo" }] } };
  const [start, whole] = [Buffer.from(text(a1)), Buffer.from(text(a1, long, a3))];
  for (let cut = start.length + 1; cut < whole.length; cut++) {
    const here = computer(whole.subarray(0, cut));
    const { done } = await here.place(text(a1, long, a3), undefined, true, { half: true });
    assert.deepEqual([done, here.read()], ["added", whole.toString()], `stopped at ${cut}`);
  }
  for (const tail of [JSON.stringify(b2).slice(0, 30), `${JSON.stringify(a2).slice(0, 30)}${JSON.stringify(b2)}`]) {
    const held = text(a1) + tail;
    const here = computer(held);
    assert.deepEqual(await here.place(text(a1, a2, a3), undefined, true, { half: true }), { done: "later" });
    assert.equal(here.read(), held);
  }
});
