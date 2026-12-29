import assert from "node:assert/strict";
import test from "node:test";

import * as protocol from "../protocol.ts";
const { createSegments, createStatusSamples, MAX_ID, MAX_SAMPLE, MAX_SEGMENTS, MAX_STATUSES, readMessage, readStatus, TOP_PRIORITY } = protocol;

test("a message is read strictly: version, id, text, tone and priority", () => {
  assert.deepEqual(readMessage({ v: 1, id: "todo.progress", text: "todo 3/7", short: "3/7", tone: "muted", priority: 40 }), {
    id: "todo.progress", segment: { id: "todo.progress", text: "todo 3/7", short: "3/7", tone: "muted", priority: 40 },
  });
  for (const bad of [null, "x", { v: 2, id: "a.b", text: "x" }, { v: 1, id: "nodot", text: "x" }, { v: 1, id: `a.${"b".repeat(63)}`, text: "x" }, { v: 1, id: "a.b", text: 5 }, { v: 1, id: "a b.c", text: "x" }]) {
    assert.equal(readMessage(bad), undefined, JSON.stringify(bad));
  }
  assert.deepEqual(readMessage({ v: 1, id: "a.b" }), { id: "a.b" }, "no text: take it away");
  for (const id of ["git.branch", "git.status"]) assert.equal(readMessage({ v: 1, id, text: "x" }), undefined, `${id} is built in`);
  assert.deepEqual(readMessage({ v: 1, id: "a.b", text: "\x1b[31m‮ \n" }), { id: "a.b" }, "nothing left after cleaning: take it away");
  const odd = readMessage({ v: 1, id: "a.b", text: "\x1b]8;;https://x\x07link\x1b]8;;\x07\tnow", tone: "rainbow", priority: 99 }).segment;
  assert.deepEqual([odd.text, odd.tone, odd.priority], ["link now", "text", TOP_PRIORITY], "escapes gone, an unknown tone is text, priority kept below the core modules");
});

function setup() {
  let now = 0;
  const timers = [];
  let changes = 0;
  const added = [];
  const segments = createSegments({
    changed: () => { changes += 1; },
    added: (id) => added.push(id),
    later: (work, ms) => { const timer = { at: now + ms, work }; timers.push(timer); return timer; },
    cancel: (timer) => timers.splice(timers.indexOf(timer), 1),
    now: () => now,
  });
  const pass = (ms) => { now += ms; for (const timer of timers.filter((one) => one.at <= now)) { timers.splice(timers.indexOf(timer), 1); timer.work(); } };
  return { segments, timers, pass, changes: () => changes, added };
}

test("updates of one id closer than 250 ms are drawn once, the last one counting", () => {
  const bus = setup();
  bus.segments.receive({ v: 1, id: "a.b", text: "1" });
  for (let n = 2; n <= 50; n += 1) bus.segments.receive({ v: 1, id: "a.b", text: `${n}` });
  assert.equal(bus.changes(), 1);
  bus.pass(250);
  assert.equal(bus.changes(), 2);
  assert.equal(bus.segments.list()[0].text, "50");
  bus.segments.receive({ v: 1, id: "a.b", text: "50" });
  bus.pass(250);
  assert.equal(bus.changes(), 2, "the same text is no change, and no redraw");
  assert.deepEqual(bus.added, ["a.b"]);
});

test("at most 32 items, a removal frees a place, and nothing on the bus throws", () => {
  const bus = setup();
  for (let n = 0; n < MAX_SEGMENTS + 5; n += 1) bus.segments.receive({ v: 1, id: `x.n${n}`, text: "x" });
  assert.equal(bus.segments.list().length, MAX_SEGMENTS);
  bus.segments.receive({ v: 1, id: "x.n0" });
  bus.pass(250);
  bus.segments.receive({ v: 1, id: "late.one", text: "x" });
  assert.ok(bus.segments.list().some((segment) => segment.id === "late.one"));
  const hostile = { get v() { throw new Error("no"); } };
  assert.doesNotThrow(() => bus.segments.receive(hostile));
});

test("after dispose nothing is applied and no timer is left", () => {
  const bus = setup();
  bus.segments.receive({ v: 1, id: "a.b", text: "1" });
  bus.segments.receive({ v: 1, id: "a.b", text: "2" });
  assert.equal(bus.timers.length, 1);
  bus.segments.dispose();
  assert.equal(bus.timers.length, 0);
  bus.segments.receive({ v: 1, id: "c.d", text: "x" });
  assert.deepEqual(bus.segments.list().map((segment) => segment.id), ["a.b"]);
});

test("a status said in advance is read strictly: version, key and sample", () => {
  assert.deepEqual(readStatus({ v: 1, key: "todo", sample: "todo 3/7", more: true }), { key: "todo", text: "todo 3/7" });
  assert.deepEqual(readStatus({ v: 1, key: "my todo/é", sample: "\x1b[31mtodo\n3/7" }), { key: "my todo/é", text: "todo 3/7" }, "any key setStatus takes; the sample is one plain line");
  assert.ok(readStatus({ v: 1, key: "k".repeat(MAX_ID), sample: "x".repeat(MAX_SAMPLE) }));
  for (const bad of [null, "x", [], { v: 2, key: "todo", sample: "x" }, { v: 1, sample: "x" }, { v: 1, key: "", sample: "x" }, { v: 1, key: " todo", sample: "x" }, { v: 1, key: "to\x1fdo", sample: "x" },
    { v: 1, key: "k".repeat(MAX_ID + 1), sample: "x" }, { v: 1, key: "todo" }, { v: 1, key: "todo", sample: 5 }, { v: 1, key: "todo", sample: "\x1b[31m \n" }, { v: 1, key: "todo", sample: "x".repeat(MAX_SAMPLE + 1) }]) {
    assert.equal(readStatus(bad), undefined, JSON.stringify(bad));
  }
});

test("statuses said in advance: the last sample of a key counts, at most 32 keys, and nothing on the bus throws", () => {
  const samples = createStatusSamples();
  for (let n = 0; n < MAX_STATUSES + 5; n += 1) samples.receive({ v: 1, key: `k${n}`, sample: "x" });
  assert.equal(samples.list().length, MAX_STATUSES);
  samples.receive({ v: 1, key: "k0", sample: "again" });
  samples.receive({ v: 1, key: "k1" });
  assert.deepEqual(samples.list().slice(0, 2), [{ key: "k0", text: "again" }, { key: "k1", text: "x" }], "a full list still takes a new sample; a bad message changes nothing");
  assert.doesNotThrow(() => samples.receive({ get v() { throw new Error("no"); } }));
});
