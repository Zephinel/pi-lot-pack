// Finding file servers by asking the network, as on Linux and Windows: the question, the answers read from bytes as a
// responder sends them (names that point back to earlier ones included), a question and answer on a real socket, and
// the servers that answered while the search was open.
import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { test } from "node:test";

import { endsAfter, stays, until } from "../../../test/support/time.mjs";

const { question, readAnswer, browse } = await import("../mdns.ts");
const { findServers } = await import("../servers.ts");

const name = (...labels) => Buffer.concat([...labels.map((label) => { const bytes = Buffer.from(label, "utf8"); return Buffer.concat([Buffer.from([bytes.length]), bytes]); }), Buffer.from([0])]);
const pointer = (at) => Buffer.from([0xc0 | (at >> 8), at & 0xff]);
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const record = (owner, type, ttl, data) => Buffer.concat([owner, u16(type), u16(1), u32(ttl), u16(data.length), data]);
const header = (flags, questions, answers, additional) => Buffer.concat([u16(0), u16(flags), u16(questions), u16(answers), u16(0), u16(additional)]);
// The question's name starts right after the header: a responder points back to it.
const SERVICE = 12;

/** An answer as responders send it: the question again, a record for each server, and where one of them is. */
function answer() {
  const ask = Buffer.concat([name("_smb", "_tcp", "local"), u16(12), u16(1)]);
  return Buffer.concat([
    header(0x8400, 1, 4, 1),
    ask,
    record(pointer(SERVICE), 12, 4500, Buffer.concat([Buffer.from([7]), Buffer.from("Storage"), pointer(SERVICE)])),
    record(pointer(SERVICE), 12, 4500, Buffer.concat([name("Sam's Mac.studio", "_smb", "_tcp", "local")])),
    // A server that says it is gone, and a record of another service.
    record(pointer(SERVICE), 12, 0, Buffer.concat([Buffer.from([4]), Buffer.from("Gone"), pointer(SERVICE)])),
    record(name("_afpovertcp", "_tcp", "local"), 12, 4500, name("Old", "_afpovertcp", "_tcp", "local")),
    record(Buffer.concat([Buffer.from([7]), Buffer.from("Storage"), pointer(SERVICE)]), 33, 120, Buffer.concat([u16(0), u16(0), u16(445), name("Storage", "local")])),
  ]);
}

test("the question asks for the servers that share files with SMB, as one DNS question", () => {
  assert.deepEqual([...question()], [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 4, ...Buffer.from("_smb"), 4, ...Buffer.from("_tcp"), 5, ...Buffer.from("local"), 0, 0, 12, 0, 1]);
});

test("an answer gives each server of the service with the host name it gave; gone ones, other services and broken messages give none", () => {
  assert.deepEqual(readAnswer(answer()), [{ name: "Storage", address: "Storage.local" }, { name: "Sam's Mac.studio" }]);
  // A question, not an answer.
  assert.deepEqual(readAnswer(question()), []);
  // Cut short anywhere: nothing is read past the end.
  const whole = answer();
  for (let length = 0; length < whole.length; length++) assert.ok(Array.isArray(readAnswer(whole.subarray(0, length))), `cut at ${length}`);
  assert.deepEqual(readAnswer(whole.subarray(0, whole.length - 3)), []);
  // A name that points to itself.
  const circle = Buffer.concat([header(0x8400, 1, 0, 0), pointer(SERVICE), u16(12), u16(1)]);
  assert.deepEqual(readAnswer(circle), []);
  // A label of a kind not in use (its first two bits 01): read as a length, it would make a server's name of 69 bytes.
  const odd = Buffer.concat([header(0x8400, 0, 1, 0),
    record(name("_smb", "_tcp", "local"), 12, 4500, Buffer.concat([Buffer.from([0x45]), Buffer.alloc(69, "x"), name("_smb", "_tcp", "local")]))]);
  assert.deepEqual(readAnswer(odd), []);
});

test("a name in a record ends within the record, and one that a terminal would read as a command is left out", () => {
  const ask = Buffer.concat([name("_smb", "_tcp", "local"), u16(12), u16(1)]);
  const instance = Buffer.concat([Buffer.from([7]), Buffer.from("Storage"), pointer(SERVICE)]);
  // A location record whose host name runs on past it, into bytes after the last record.
  const srv = Buffer.concat([u16(0), u16(0), u16(445), Buffer.from([5])]);
  const short = Buffer.concat([header(0x8400, 1, 1, 1), ask, record(pointer(SERVICE), 12, 4500, instance), record(instance, 33, 120, srv), Buffer.from("Wrong"), name("local")]);
  assert.deepEqual(readAnswer(short), [{ name: "Storage" }]);
  // A location record too short to hold a host name at all.
  const none = Buffer.concat([header(0x8400, 1, 1, 1), ask, record(pointer(SERVICE), 12, 4500, instance), record(instance, 33, 120, u16(0)), Buffer.from([0, 0, 0, 0, 5]), name("Wrong", "local")]);
  assert.deepEqual(readAnswer(none), [{ name: "Storage" }]);
  // A server's name that runs on past its record.
  const over = Buffer.concat([header(0x8400, 1, 1, 0), ask, record(pointer(SERVICE), 12, 4500, Buffer.from([7])), Buffer.from("Storage"), pointer(SERVICE)]);
  assert.deepEqual(readAnswer(over), []);
  const control = Buffer.concat([header(0x8400, 1, 2, 1), ask,
    record(pointer(SERVICE), 12, 4500, Buffer.concat([name("Bad\x1b[2J", "_smb", "_tcp", "local")])),
    record(pointer(SERVICE), 12, 4500, instance),
    record(instance, 33, 120, Buffer.concat([u16(0), u16(0), u16(445), name("Box\x07one", "local")])),
  ]);
  assert.deepEqual(readAnswer(control), [{ name: "Storage" }]);
});

test("a question goes out on a socket, and each server that answers is heard until the search stops", async () => {
  const responder = createSocket({ type: "udp4" });
  const asked = [];
  responder.on("message", (message, from) => { asked.push(message); responder.send(answer(), from.port, from.address); });
  await new Promise((resolve) => responder.bind(0, "127.0.0.1", resolve));
  const heard = [];
  const stop = browse((one) => heard.push(one), { to: { address: "127.0.0.1", port: responder.address().port }, through: ["127.0.0.1"] });
  try {
    await until(() => heard.length === 2, "the answers");
    assert.deepEqual(asked, [question()]);
    assert.deepEqual(heard, [{ name: "Storage", address: "Storage.local" }, { name: "Sam's Mac.studio" }]);
  } finally {
    stop();
    responder.close();
  }
});

test("an answer from another port than the responders' is not heard", async () => {
  const responder = createSocket({ type: "udp4" });
  const other = createSocket({ type: "udp4" });
  const asked = [];
  responder.on("message", (message, from) => { asked.push(message); other.send(answer(), from.port, from.address); });
  await new Promise((resolve) => responder.bind(0, "127.0.0.1", resolve));
  await new Promise((resolve) => other.bind(0, "127.0.0.1", resolve));
  const heard = [];
  const stop = browse((one) => heard.push(one), { to: { address: "127.0.0.1", port: responder.address().port }, through: ["127.0.0.1"] });
  try {
    await until(() => asked.length === 1, "the question");
    await stays(() => heard.length === 0, "an answer from another port");
  } finally {
    stop();
    responder.close();
    other.close();
  }
});

test("a network that cannot be set is passed over; the question goes out once on each that can, or once where the system sends it", async () => {
  for (const [through, times] of [[["127.0.0.1", "not an address"], 1], [["not an address"], 1], [[], 1], [["127.0.0.1", "127.0.0.1"], 2]]) {
    const responder = createSocket({ type: "udp4" });
    const asked = [];
    responder.on("message", (message) => asked.push(message));
    await new Promise((resolve) => responder.bind(0, "127.0.0.1", resolve));
    const stop = browse(() => undefined, { to: { address: "127.0.0.1", port: responder.address().port }, through });
    try {
      await until(() => asked.length === times, () => `${times} questions through ${through.join(", ") || "none"}`);
      await stays(() => asked.length === times, () => `only ${times} questions through ${through.join(", ") || "none"}`);
    } finally {
      stop();
      responder.close();
    }
  }
});

test("off a Mac, the servers are those that answered while the search was open, once each, none of them to connect here", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let stopped = 0;
  const ask = (heard) => {
    heard({ name: "Storage" });
    heard({ name: "Storage", address: "Storage.local" });
    heard({ name: "iStoreOS", address: "iStoreOS.local" });
    heard({ name: "Storage" });
    return () => { stopped++; };
  };
  const found = await endsAfter(t, 1000, findServers(undefined, "linux", ask), "the search");
  assert.deepEqual(found, [
    { name: "iStoreOS", host: "iStoreOS.local", address: "iStoreOS.local", canConnect: false },
    { name: "Storage", host: "Storage.local", address: "Storage.local", canConnect: false },
  ]);
  assert.equal(stopped, 1);
  // Esc stops the search at once.
  const stop = new AbortController();
  const early = findServers(stop.signal, "win32", ask);
  stop.abort();
  assert.equal((await early).length, 2);
  assert.equal(stopped, 2);
});
