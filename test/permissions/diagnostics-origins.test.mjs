// Who sent a message, once Pi was started again: what permission diagnostics saw is kept as a proof on this computer, and
// whatever is not proven stays unknown. Everything here is made up; no real session is read.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, createHmac, hkdfSync } from "node:crypto";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { crc32, deflateSync } from "node:zlib";

import { createOrigins } from "../../src/permissions/diagnostics/origins.ts";
import { createWriter } from "../../src/permissions/diagnostics/writer.ts";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { collecting, contextOf, exported, folderOf, inMemory, instead, read, requestsOf, stateOf, textOf, treeOf, writes, written } from "./support/diagnostics.mjs";
import { startPi } from "./support/fake-pi.mjs";
import { sessionOf } from "./support/session.mjs";
import { mergeSettings } from "./support/settings.mjs";
import { ends, settled, until } from "../support/time.mjs";
import { temporarySync } from "../support/temporary.mjs";

const TUI = { mode: "tui", diagnostics: { random: () => 0 } };
/** The files with proofs, by their whole path. */
const proofsOf = (box) => (existsSync(folderOf(box)) ? readdirSync(folderOf(box), { recursive: true }).map(String).filter((name) => name.endsWith(".origins")).sort().map((name) => join(folderOf(box), name)) : []);
const claimsOf = (box) => proofsOf(box).flatMap((path) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)));
const branchOf = (pi) => pi.context.sessionManager.getBranch();
/** The session as Pi saves it, each entry after the one before. */
const saved = (pi) => { let parentId = null; return branchOf(pi).map((entry, index) => { const made = { ...JSON.parse(JSON.stringify(entry)), parentId, timestamp: new Date(index).toISOString() }; parentId = made.id; return made; }); };
/** Gives the entries of a session the fields that Pi's have, before anything is proven of them. */
const linked = (pi) => { for (const [index, made] of saved(pi).entries()) Object.assign(branchOf(pi)[index], { parentId: made.parentId, timestamp: made.timestamp }); };
/** Writes a message as Pi does: its entry has a parent and a time. */
const says = async (pi, text, options) => { const { length } = branchOf(pi); await writes(pi, text, options); linked(pi); return branchOf(pi)[length]; };
/** Pi ends, and another one opens the session as it was saved: nothing is left of the first one but its files. `change`: what became of the saved session meanwhile. */
async function restarted(box, pi, change = () => undefined, options = {}) {
  const entries = JSON.parse(JSON.stringify(branchOf(pi)));
  await pi.fire("session_shutdown", { reason: "quit" });
  const changed = (await change(entries)) ?? entries;
  const next = await startPi(box, { ...TUI, ...options });
  branchOf(next).push(...changed);
  return next;
}
/** Whatever names a message says the same of who sent it, and who is named was seen. Records of an earlier version have neither `authors` nor `from_basis`. */
function agree(all) {
  for (const { messages, authorization_context_complete: complete } of requestsOf(all).filter((record) => record.messages.authors)) {
    const list = [...(messages.earlier ? contextOf(all, messages.earlier).messages : []), ...messages.before, ...(messages.current ? [messages.current] : [])];
    for (const { id, from, from_basis: basis } of list) {
      assert.ok(from === "unknown" ? basis === undefined : ["observed", "restored"].includes(basis), `${from}, ${basis}`);
      for (const said of all.filter((record) => record.kind === "context" && record.id === id)) assert.equal(said.from, from);
    }
    const known = (some) => (!some.length ? "none" : some.some(({ from }) => from === "unknown") ? "unknown" : "known");
    // Where the way back through the session was lost, there can be others before these.
    const lost = complete.why.includes("session-not-readable");
    assert.deepEqual(messages.authors, { current: known(list.slice(-1)), history: lost ? "unknown" : known(list.slice(0, -1)) });
    assert.equal(complete.why.includes("author-unknown"), lost || known(list) === "unknown");
  }
}
let calls = 0;
/** What the record of a new call says of the messages. */
async function asked(box, pi) {
  const call = `asked-${++calls}`;
  await pi.call("bash", { command: "git status" }, call);
  await written(pi);
  const all = read(box);
  const [{ messages, authorization_context_complete: complete }] = requestsOf(all).filter((record) => record.call === call);
  const list = [...(messages.earlier ? contextOf(all, messages.earlier).messages : []), ...messages.before, messages.current];
  agree(all);
  return { all, messages, complete, from: list.map((one) => one.from), basis: list.map((one) => one.from_basis) };
}

test("two processes of Pi, one after the other: who wrote the messages before is known in the second", async () => {
  const root = temporarySync("plp-origins-");
  const agentDir = join(root, "agent");
  const run = async (...args) => {
    const { stdout } = await ends(promisify(execFile)(process.execPath, ["--no-warnings", fileURLToPath(new URL("support/pi-process.mjs", import.meta.url)), root, ...args], { env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, HOME: join(root, "home") } }), "a Pi of its own");
    const box = { runtimeDir: join(agentDir, "pi-lot-pack") };
    const all = read(box);
    return { box, all, session: stdout.trim(), request: requestsOf(all).sort((a, b) => (a.time < b.time ? -1 : 1)).at(-1) };
  };
  const before = await run("begin", "Build the parser.", "Do not push anything.", "Run the tests.");
  assert.deepEqual([...before.request.messages.before, before.request.messages.current].map((one) => [one.from, one.from_basis]), Array(3).fill(["user", "observed"]), "also the first, sent while they were loading");
  const after = await run("resume", "Go on with the docs.");
  assert.equal(after.session, before.session);
  const { messages, authorization_context_complete: complete } = after.request;
  assert.deepEqual(messages.before.map((one) => [one.from, one.from_basis]), Array(3).fill(["user", "restored"]));
  assert.deepEqual([messages.current.from, messages.current.from_basis, messages.authors], ["user", "observed", { current: "known", history: "known" }]);
  assert.deepEqual(complete, { value: true, why: [] });
  // The same message has the same name in both, and what is said of it by that name is the same.
  assert.deepEqual(messages.before.map((one) => one.id), [...before.request.messages.before, before.request.messages.current].map((one) => one.id));
  for (const { id } of messages.before) {
    const said = after.all.filter((record) => record.kind === "context" && record.id === id).map(({ entry, said_at, from, text }) => JSON.stringify({ entry, said_at, from, text }));
    assert.deepEqual([said.length, new Set(said).size], [2, 1]);
  }
});

/** A picture of one point, which Pi takes as it is. */
function point(...color) {
  const part = (name, bytes) => { const body = Buffer.concat([Buffer.from(name), bytes]); const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]; size.writeUInt32BE(bytes.length); sum.writeUInt32BE(crc32(body)); return Buffer.concat([size, body, sum]); };
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])), part("IDAT", deflateSync(Buffer.from([0, ...color]))), part("IEND", Buffer.alloc(0))]).toString("base64");
}

test("two processes of Pi, with pictures: the same one is known in both, and one that another extension put in its place in neither", async () => {
  const root = temporarySync("plp-origins-");
  const agentDir = join(root, "agent");
  const run = async (...args) => {
    await ends(promisify(execFile)(process.execPath, ["--no-warnings", fileURLToPath(new URL("support/pi-process.mjs", import.meta.url)), root, ...args.map((one) => (typeof one === "string" ? one : JSON.stringify(one)))], { env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, HOME: join(root, "home") } }), "a Pi of its own");
    const all = read({ runtimeDir: join(agentDir, "pi-lot-pack") });
    agree(all);
    const { messages } = requestsOf(all).sort((a, b) => (a.time < b.time ? -1 : 1)).at(-1);
    return { senders: [...messages.before, messages.current].map(({ from, from_basis: basis }) => [from, basis]), authors: messages.authors };
  };
  const [red, blue] = [picture(point(255, 0, 0)), picture(point(0, 0, 255))];
  const nobody = ["unknown", undefined];
  const before = await run("begin", { text: "What is this?", images: [red] }, { text: "And this?", images: [red], instead: [blue] }, { text: "And these?", images: [red, blue] });
  assert.deepEqual(before, { senders: [["user", "observed"], nobody, ["user", "observed"]], authors: { current: "known", history: "unknown" } });
  const after = await run("resume", { text: "And now?", images: [red], instead: [] });
  assert.deepEqual(after, { senders: [["user", "restored"], nobody, ["user", "restored"], nobody], authors: { current: "unknown", history: "unknown" } });
  // The session as it was saved, with another picture in it.
  const sessions = join(root, "sessions");
  const path = join(sessions, readdirSync(sessions)[0]);
  writeFileSync(path, readFileSync(path, "utf8").split("\n").map((line) => (line.includes("And these?") ? line.replace(blue.data, red.data) : line)).join("\n"));
  assert.deepEqual((await run("resume", "Go on.")).senders, [["user", "restored"], nobody, nobody, nobody, ["user", "observed"]]);
});

test("two processes of Pi: a message that came with another picture is nobody's in both, though the one that was sent is put back at once", async () => {
  const root = temporarySync("plp-origins-");
  const agentDir = join(root, "agent");
  const run = async (...args) => {
    await ends(promisify(execFile)(process.execPath, ["--no-warnings", fileURLToPath(new URL("support/pi-process.mjs", import.meta.url)), root, ...args.map((one) => (typeof one === "string" ? one : JSON.stringify(one)))], { env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, HOME: join(root, "home") } }), "a Pi of its own");
    const all = read({ runtimeDir: join(agentDir, "pi-lot-pack") });
    agree(all);
    const { messages } = requestsOf(all).sort((a, b) => (a.time < b.time ? -1 : 1)).at(-1);
    return [...messages.before, messages.current].map(({ from, from_basis: basis }) => [from, basis]);
  };
  const [red, blue] = [picture(point(255, 0, 0)), picture(point(0, 0, 255))];
  const nobody = ["unknown", undefined];
  assert.deepEqual(await run("begin", { text: "What is this?", images: [red], instead: [blue], back: true }, { text: "And this?", images: [red] }), [nobody, ["user", "observed"]]);
  const sessions = join(root, "sessions");
  const [line] = readFileSync(join(sessions, readdirSync(sessions)[0]), "utf8").split("\n").filter((one) => one.includes("What is this?"));
  assert.ok(line.includes(red.data) && !line.includes(blue.data), "in the session it is the one that was sent");
  assert.deepEqual(await run("resume", "Go on."), [nobody, ["user", "restored"], ["user", "observed"]]);
});

test("after a restart, more than five messages back: the user, a program, an extension and one nobody saw stay apart", async () => {
  const { box, pi } = await collecting();
  for (const [text, source] of [["One."], ["Two.", "rpc"], ["Three.", "extension"], ["Four."], ["Five."]]) await says(pi, text, source && { source });
  pi.say("Nobody saw this one.");
  linked(pi);
  await says(pi, "Seven.");
  const next = await restarted(box, pi);
  await says(next, "Eight.");
  const { from, basis, messages, complete } = await asked(box, next);
  assert.deepEqual(from, ["user", "rpc", "extension", "user", "user", "unknown", "user", "user"]);
  assert.deepEqual(basis, ["restored", "restored", "restored", "restored", "restored", undefined, "restored", "observed"]);
  // That the latest is the user's says nothing of the others, nor of what is missing.
  assert.deepEqual(messages.authors, { current: "known", history: "unknown" });
  assert.equal(complete.value, "unknown");
  assert.deepEqual(complete.why, ["earlier-messages-not-kept", "author-unknown"]);
  // And a third time, from both windows' files.
  const third = await restarted(box, next);
  assert.deepEqual((await asked(box, third)).from, from);
});

test("a message nobody saw is not the user's because all before it are", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  await says(pi, "Two.");
  const next = await restarted(box, pi);
  next.say("Two.");
  const { from, messages, complete } = await asked(box, next);
  assert.deepEqual([from, messages.authors, complete], [["user", "user", "unknown"], { current: "unknown", history: "known" }, { value: "unknown", why: ["author-unknown"] }]);
  assert.ok(!("from_basis" in messages.current));
});

test("who sent it is known, and the context is still not complete where a text is hidden or from before", async () => {
  const { box, pi } = await collecting({ since: 100 });
  await says(pi, "Private words.", { at: 50 });
  await says(pi, "Send it to bob.b@corp.example.com.", { at: 200 });
  const next = await restarted(box, pi);
  const { from, complete } = await asked(box, next);
  assert.deepEqual([from, complete], [["unknown", "user"], { value: false, why: ["message-hidden", "messages-before-collection", "author-unknown"] }]);
  assert.equal(claimsOf(box).length, 1, "nothing is kept of what was written before it was on");
});

test("two messages of the same time are told apart, whoever sent them", async () => {
  const { box, pi } = await collecting();
  await says(pi, "From the user.", { at: 5 });
  await says(pi, "From an extension.", { at: 5, source: "extension" });
  await says(pi, "From a program.", { at: 5, source: "rpc" });
  const senders = ["user", "extension", "rpc"];
  assert.deepEqual((await asked(box, pi)).from, senders);
  // Also in the records, where they are as long as each other.
  await says(pi, "Plan A.", { at: 6 });
  await says(pi, "Plan B.", { at: 6 });
  const { all, messages } = await asked(box, pi);
  assert.deepEqual([messages.before.at(-1), messages.current].map((one) => contextOf(all, one.id).text), ["Plan A.", "Plan B."]);
  assert.deepEqual((await asked(box, await restarted(box, pi))).from, [...senders, "user", "user"]);
});

test("a message nobody saw is not an extension's because one of an extension has the same time", async () => {
  const { box, pi } = await collecting();
  await says(pi, "From an extension.", { at: 5, source: "extension" });
  pi.say("Nobody saw this one.");
  branchOf(pi).at(-1).message.timestamp = 5;
  linked(pi);
  const { from, basis } = await asked(box, pi);
  assert.deepEqual([from, basis], [["extension", "unknown"], ["observed", undefined]]);
});

test("in a subagent, a message nobody saw is nobody's: it can be the user's, from the session that it was given", async () => {
  const { box } = await collecting();
  const sub = await startPi(box, { mode: "print", hasUI: false, sessionId: "child", diagnostics: { random: () => 0 } });
  sub.say("What the user said before.");
  await says(sub, "Do this part.");
  const { from, basis } = await asked(box, sub);
  assert.deepEqual([from, basis], [["unknown", "parent-agent"], [undefined, "observed"]]);
});

test("the text of a message is saved with its entry and its time, or that they are not known", async () => {
  const { box, pi } = await collecting();
  const { id } = await says(pi, "One.", { at: 5 });
  const first = await asked(box, pi);
  const { entry, said_at } = contextOf(first.all, first.messages.current.id);
  assert.deepEqual([entry, said_at], [id, 5]);
  const other = await collecting();
  await says(other.pi, "One.", { at: 5 });
  delete branchOf(other.pi)[0].id;
  const second = await asked(other.box, other.pi);
  assert.deepEqual(contextOf(second.all, second.messages.current.id).entry, { unknown: "no-id" });
  await other.pi.fire("agent_end", {});
  await written(other.pi);
  assert.deepEqual(claimsOf(other.box), [], "no proof of an entry without a name");
});

test("a run that is tried again has not ended: what waits in it still counts", async () => {
  const { box, pi } = await collecting();
  await sends(pi, "Continue."); await sends(pi, "Continue.", "extension");
  await arrives(pi, "Continue.");
  // Pi counts what waits by its words, and takes the one that waits for the one that came.
  await pi.fire("agent_end", {});
  await sends(pi, "Continue.");
  await arrives(pi, "Continue.");
  assert.deepEqual([(await asked(box, pi)).from, claimsOf(box)], [["unknown", "unknown"], []]);
  await arrives(pi, "Continue.");
  await pi.fire("agent_settled", {});
  await says(pi, "Continue.");
  assert.deepEqual((await asked(box, pi)).from, ["unknown", "unknown", "unknown", "user"]);
});

test("more on their way than are kept: none is told until Pi says that nothing waits, as one of them was forgotten", async () => {
  const { box, pi } = await collecting();
  await sends(pi, "Steer 0.", "extension");
  pi.context.hasPendingMessages = () => true;
  for (let index = 1; index < 100; index++) await sends(pi, `Steer ${index}.`, "extension");
  await sends(pi, "Continue.", "extension");
  for (let index = 0; index < 100; index++) await arrives(pi, `Steer ${index}.`);
  await sends(pi, "Continue.");
  // The one of the extension, which is no longer known to be on its way.
  await arrives(pi, "Continue.");
  await pi.fire("agent_settled", {});
  await says(pi, "Continue.");
  pi.context.hasPendingMessages = () => false;
  await pi.fire("agent_settled", {});
  await says(pi, "Go on.");
  assert.deepEqual((await asked(box, pi)).from.slice(-3), ["unknown", "unknown", "user"]);
  // As many as are kept: all are told.
  const full = await collecting();
  for (let index = 0; index < 100; index++) await sends(full.pi, `Number ${index}.`);
  for (let index = 99; index >= 0; index--) await arrives(full.pi, `Number ${index}.`);
  assert.deepEqual([...new Set((await asked(full.box, full.pi)).basis)], ["observed"]);
});

test("turned on while messages already wait in Pi: none is told until none of these is left", async () => {
  const { box, pi } = await collecting();
  // What waits was sent by an extension, before anybody here listened.
  pi.context.hasPendingMessages = () => true;
  await sends(pi, "Continue.");
  await arrives(pi, "Continue."); await arrives(pi, "Continue.");
  assert.deepEqual([(await asked(box, pi)).from, claimsOf(box)], [["unknown", "unknown"], []]);
  pi.context.hasPendingMessages = () => false;
  await says(pi, "Go on.");
  assert.deepEqual((await asked(box, pi)).from, ["unknown", "unknown", "user"]);
});

test("Pi cannot say whether messages wait: nothing fails by it, and none is told", async () => {
  const { box, pi } = await collecting();
  pi.context.hasPendingMessages = () => { throw new Error("no longer"); };
  await says(pi, "Go on.");
  await pi.fire("agent_settled", {});
  assert.deepEqual((await asked(box, pi)).from, ["unknown"]);
});

/** Sends without a message, and a message without a send: what Pi does apart when messages wait for the model. */
const sends = (pi, text, source = "interactive", images) => pi.fire("input", { source, text, ...(images ? { images } : {}) });
/** `content`: what the message is, when it is not only the words. */
const arrives = async (pi, text, content) => { pi.say(text); linked(pi); const { message } = branchOf(pi).at(-1); if (content !== undefined) message.content = content; await pi.fire("message_start", { message }); };
const picture = (data, mimeType = "image/png") => ({ type: "image", data, mimeType });
const words = (text) => ({ type: "text", text });

test("sent in one order and arrived in another: known where all are of one sender, and unknown where two have some on their way", async () => {
  const { box, pi } = await collecting();
  await sends(pi, "First."); await sends(pi, "Second.");
  await arrives(pi, "Second."); await arrives(pi, "First.");
  // From two senders, neither the one that comes first nor the other can be told: the words can have been changed on the way.
  await sends(pi, "Third."); await sends(pi, "Fourth.", "extension");
  await arrives(pi, "Fourth."); await arrives(pi, "Third.");
  await sends(pi, "continue"); await sends(pi, "continue", "extension");
  await arrives(pi, "continue"); await arrives(pi, "continue");
  // From one sender, it is that one whichever it is.
  await sends(pi, "again"); await sends(pi, "again");
  await arrives(pi, "again"); await arrives(pi, "again");
  // Once a message has arrived, its words are free for another sender.
  await says(pi, "go"); await says(pi, "go", { source: "extension" });
  const senders = ["user", "user", "unknown", "unknown", "unknown", "unknown", "user", "user", "user", "extension"];
  const here = await asked(box, pi);
  assert.deepEqual([here.from, here.basis], [senders, senders.map((from) => (from === "unknown" ? undefined : "observed"))]);
  assert.deepEqual((await asked(box, await restarted(box, pi))).from, senders);
});

test("what still waits in Pi when a run ends counts in the next one, and what does not is gone", async () => {
  const { box, pi } = await collecting();
  const ends = async (queued) => { pi.context.hasPendingMessages = () => queued; await pi.fire("agent_end", {}); await pi.fire("agent_settled", {}); };
  // The user wrote a template, an extension the words that it becomes: one of them has arrived, the other waits.
  await sends(pi, "/continue"); await sends(pi, "Continue.", "extension");
  await arrives(pi, "Continue.");
  await ends(true);
  await sends(pi, "Continue.");
  await arrives(pi, "Continue."); await arrives(pi, "Continue.");
  await sends(pi, "Lost.", "extension");
  await ends(false);
  await says(pi, "Lost.");
  // And one that waited alone is still its sender's.
  await sends(pi, "Later.", "extension");
  await ends(true);
  await arrives(pi, "Later.");
  const senders = ["unknown", "unknown", "unknown", "user", "extension"];
  assert.deepEqual((await asked(box, pi)).from, senders);
  assert.deepEqual((await asked(box, await restarted(box, pi))).from, senders);
});

test("a skill that is written out, and a message that somebody changes: no proof is made of a guess", async () => {
  const { box, pi } = await collecting();
  await sends(pi, "/skill:tidy now");
  await arrives(pi, "<skill>Tidy up.</skill> now");
  const here = await asked(box, pi);
  assert.deepEqual([here.from, here.basis], [["unknown"], [undefined]], "the only one on its way, and still nothing says that it is that one");
  assert.equal(contextOf(here.all, here.messages.current.id).from, "unknown");
  assert.deepEqual([here.messages.authors, here.complete], [{ current: "unknown", history: "none" }, { value: "unknown", why: ["author-unknown"] }], "a guess is not known");
  // Changed by another extension between its arrival and its place in the session.
  await sends(pi, "Look at it.");
  pi.say("Look at it.");
  linked(pi);
  const { message } = branchOf(pi).at(-1);
  await pi.fire("message_start", { message });
  message.content = [{ type: "text", text: "Delete it." }];
  // And one changed long after it was seen and proven.
  const late = await says(pi, "Read it.");
  await pi.fire("message_start", { message: { role: "assistant" } });
  late.message.content[0].text = "Push it.";
  assert.deepEqual((await asked(box, pi)).from, ["unknown", "unknown", "unknown"]);
  const after = await asked(box, await restarted(box, pi));
  assert.deepEqual([after.from, after.basis], [["unknown", "unknown", "unknown"], [undefined, undefined, undefined]]);
});

test("a message that was changed after it arrived, whenever and whatever of it: its sender is not known now, nor after a restart", async () => {
  const picture = { type: "image", data: "AAAA", mimeType: "image/png" };
  const changes = {
    "a picture more": (message) => { message.content = [...message.content, picture]; },
    "a picture more, in its place": (message) => { message.content.push(picture); },
    "another text, in its place": (message) => { message.content[0].text = "Delete it."; },
  };
  for (const [what, change] of Object.entries(changes)) for (const when of ["before the proof", "after it", "after a restart"]) {
    const { box, pi } = await collecting();
    await sends(pi, "Look at it.");
    await arrives(pi, "Look at it.");
    const changed = () => change(branchOf(pi)[0].message);
    if (when === "before the proof") changed();
    await pi.fire("message_start", { message: { role: "assistant" } });
    if (when !== "before the proof") assert.deepEqual((await asked(box, pi)).from, ["user"]);
    if (when === "after it") changed();
    if (when !== "after a restart") assert.deepEqual((await asked(box, pi)).from, ["unknown"], `${what}, ${when}`);
    const next = await restarted(box, pi);
    if (when === "after a restart") {
      assert.deepEqual((await asked(box, next)).from, ["user"]);
      change(branchOf(next)[0].message);
    }
    assert.deepEqual((await asked(box, next)).from, ["unknown"], `${what}, ${when}, later`);
  }
});

test("turned off in another window while the proofs are read: no more of them is opened", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  const next = await restarted(box, pi);
  const state = stateOf(box);
  const opened = [];
  await instead("open", (own) => (path, ...rest) => { opened.push(String(path)); return own(path, ...rest); }, () => instead("readdir", (own) => async (...args) => { const found = await own(...args); state.disable(); return found; }, async () => {
    await next.call("bash", { command: "git status" }, "c1");
    await written(next);
  }));
  assert.equal(state.look(true).is, "off");
  assert.deepEqual(opened.filter((path) => path.endsWith(".origins")), []);
});

test("words that another sender's template can become are nobody's, whoever arrives first", async () => {
  for (const [typed, sent] of [["Continue.", "/continue"], ["/continue", "Continue."]]) {
    const { box, pi } = await collecting();
    await sends(pi, typed); await sends(pi, sent, "extension");
    // One of the two, written out or as it was sent: which, nothing says.
    await arrives(pi, "Continue.");
    await pi.fire("agent_end", {});
    assert.deepEqual([(await asked(box, pi)).from, claimsOf(box)], [["unknown"], []], typed);
    assert.deepEqual((await asked(box, await restarted(box, pi))).from, ["unknown"], typed);
  }
  // One's own template takes nothing away.
  const { box, pi } = await collecting();
  await sends(pi, "Continue."); await sends(pi, "/continue");
  await arrives(pi, "Continue.");
  assert.deepEqual((await asked(box, pi)).basis, ["observed"]);
});

test("one of another sender leaves only what comes beside it unknown, not what comes later", async () => {
  // Both arrive: the template first, written out.
  const both = await collecting();
  await sends(both.pi, "ok"); await sends(both.pi, "/lint", "extension");
  await arrives(both.pi, "Run the linter."); await arrives(both.pi, "ok");
  await says(both.pi, "Build it.");
  assert.deepEqual((await asked(both.box, both.pi)).from, ["unknown", "unknown", "user"]);
  // It never arrives: another extension took it, or the run was stopped. Until the run ends, any of these can be it.
  const lost = await collecting();
  await sends(lost.pi, "/lint", "extension");
  await says(lost.pi, "ok");
  await says(lost.pi, "From an extension.", { source: "extension" });
  await lost.pi.fire("agent_end", {});
  await lost.pi.fire("agent_settled", {});
  await says(lost.pi, "Build it.");
  await says(lost.pi, "Test it.");
  assert.deepEqual((await asked(lost.box, lost.pi)).from, ["unknown", "unknown", "user", "user"]);
  // Two that can be each other's: the one that is left is not guessed either.
  const doubt = await collecting();
  await sends(doubt.pi, "Continue."); await sends(doubt.pi, "/continue", "extension");
  await arrives(doubt.pi, "Continue."); await arrives(doubt.pi, "Continue.");
  assert.deepEqual((await asked(doubt.box, doubt.pi)).from, ["unknown", "unknown"]);
  const two = await collecting();
  await sends(two.pi, "/a"); await sends(two.pi, "/b", "extension");
  await arrives(two.pi, "Written out."); await arrives(two.pi, "Written out too.");
  await says(two.pi, "Build it.");
  assert.deepEqual((await asked(two.box, two.pi)).from, ["unknown", "unknown", "user"]);
  // What the user sent was taken by another extension, which then changes one of its own into these very words.
  const taken = await collecting();
  await sends(taken.pi, "Continue."); await sends(taken.pi, "resume_job", "extension");
  await arrives(taken.pi, "Continue.");
  await taken.pi.fire("agent_end", {});
  assert.deepEqual([(await asked(taken.box, taken.pi)).from, claimsOf(taken.box)], [["unknown"], []]);
});

test("whatever is sent by whom, and in whatever order it arrives: who is said to have been seen is who it was", async () => {
  // Three are sent, by the user or an extension: words as they are, or a template or words that another extension changes, which become one of these.
  const sent = ["A", "B", "/a", "b"].flatMap((text) => ["interactive", "extension"].map((source) => ({ text, source, arrives: text.replace("/", "").toUpperCase() })));
  const plain = ({ text }) => /^[AB]$/.test(text);
  // And by the user alone, some of them changed into words that nobody sent.
  const changed = ["A", "B", "c", "/c"].map((text) => ({ text, source: "interactive", arrives: plain({ text }) ? text : `${text}, written out` }));
  const threes = [
    ...sent.filter(({ source }) => source === "interactive").flatMap((first) => sent.flatMap((second) => sent.map((third) => [first, second, third]))),
    ...changed.flatMap((first) => changed.flatMap((second) => changed.map((third) => [first, second, third]))).filter((three) => !three.every(plain)),
  ];
  /** Every order in which three are sent one after the other, and arrive in any order, or never. */
  const orders = (next, waiting) => [
    ...(next < 3 ? orders(next + 1, [...waiting, next]).map((rest) => [{ send: next }, ...rest]) : []),
    ...waiting.flatMap((one) => orders(next, waiting.filter((other) => other !== one)).map((rest) => [{ arrive: one }, ...rest])),
    ...(next === 3 ? [[]] : []),
  ];
  const all = orders(0, []);
  assert.deepEqual([all.length, all.filter(({ length }) => length === 6).length], [37, 15]);
  // A run can also end between any two of these. What arrives later waited in Pi, and what does not was dropped.
  const ending = all.flatMap((order) => order.map((_, at) => order.toSpliced(at, 0, { end: true })));
  const waits = (order, at) => order.slice(at).some(({ arrive }) => arrive !== undefined && order.slice(0, at).some(({ send }) => send === arrive));
  let session;
  const said = new Map();
  const written = [];
  for (const three of threes) {
  const [first] = three;
  const { diagnostics, records } = inMemory({ session: () => session });
  for (const order of [...all, ...(first.text.endsWith("a") || first.text === "A" ? ending : [])]) {
    if (!order.some(({ arrive }) => arrive !== undefined)) continue;
    const [branch, call] = [[], `c${said.size}`];
    session = { cwd: "/work", project: "/work", run: { kind: "main", mode: "tui", screen: true }, manager: { getSessionId: () => call, ...sessionOf(branch) } };
    for (const [at, { send, arrive, end }] of order.entries()) {
      if (end) { diagnostics.runEnded(); diagnostics.settled(waits(order, at)); continue; }
      if (send !== undefined) { diagnostics.input(three[send], waits(order, at)); continue; }
      const message = { role: "user", content: [{ type: "text", text: three[arrive].arrives }], timestamp: branch.length + 1 };
      diagnostics.reached(message, { ...message, manager: session.manager, session: call });
      branch.push({ type: "message", id: `m${branch.length}`, parentId: branch.at(-1)?.id ?? null, timestamp: ENTRY.timestamp, message });
    }
    diagnostics.refused({ toolName: "bash", input: { command: "ls" }, toolCallId: call }, "/work", "closed");
    said.set(call, { three, order });
    // No more waits to be written than is kept.
    if (said.size % 50 === 0) await diagnostics.flush();
    diagnostics.runEnded();
    diagnostics.settled(false);
  }
  written.push(...requestsOf(await records()));
  }
  assert.equal(written.length, said.size);
  const [wrong, missed] = [[], []];
  for (const { call, messages } of written) {
    const { three, order } = said.get(call);
    const arrived = order.filter(({ arrive }) => arrive !== undefined).map(({ arrive }) => three[arrive]);
    for (const [index, { from, from_basis: basis }] of [...messages.before, messages.current].entries()) {
      // Where the user alone sends, and nothing is changed into the words of another, all that came as they were sent are seen.
      if (basis !== "observed") { if (plain(arrived[index]) && three.every((each) => each.source === "interactive" && (plain(each) || !plain({ text: each.arrives })))) missed.push(JSON.stringify({ sent: three.map(({ text }) => text), order, index, from })); continue; }
      if (from !== (arrived[index].source === "extension" ? "extension" : "user")) wrong.push(JSON.stringify({ sent: three.map(({ text, source }) => `${source}: ${text}`), order, index, from }));
    }
  }
  assert.deepEqual([wrong.length, wrong.slice(0, 5)], [0, []]);
  assert.deepEqual([missed.length, missed.slice(0, 5)], [0, []]);
});

test("a message that Pi or somebody changed takes nothing from the others that still wait", async () => {
  const { box, pi } = await collecting();
  await sends(pi, "Then the tests."); await sends(pi, "Look at this.");
  // Pi says beside a picture that it was made smaller, and the message comes before the one sent first.
  await arrives(pi, "Look at this.\n[Image: made smaller]");
  await arrives(pi, "Then the tests.");
  await sends(pi, "And the docs.");
  await arrives(pi, "And the docs.");
  const here = await asked(box, pi);
  assert.deepEqual([here.from, here.basis], [["unknown", "user", "user"], [undefined, "observed", "observed"]]);
  // All have come: one of another sender that comes now is beside none of them.
  await sends(pi, "Report.", "extension");
  await arrives(pi, "Report.");
  const { from, basis } = await asked(box, pi);
  assert.deepEqual([from.at(-1), basis.at(-1)], ["extension", "observed"]);
});

test("words that nobody sent are nobody's, in every record and export, and what is around them is still known", async () => {
  for (const [sent, came, source] of [["/skill:a", "Written out."], ["Look at it.", "Delete it."], ["Report.", "Report, changed.", "extension"]]) for (const latest of [true, false]) {
    const { box, pi } = await collecting();
    const other = () => says(pi, "One.");
    if (latest) await other();
    await sends(pi, sent, source); await arrives(pi, came);
    if (!latest) await other();
    await pi.fire("agent_end", {});
    const senders = latest ? ["user", "unknown"] : ["unknown", "user"];
    const authors = latest ? { current: "unknown", history: "known" } : { current: "known", history: "unknown" };
    const here = await asked(box, pi);
    assert.deepEqual([here.from, here.messages.authors, here.complete], [senders, authors, { value: "unknown", why: ["author-unknown"] }]);
    assert.equal(claimsOf(box).length, 1, "no proof of it");
    const next = await restarted(box, pi);
    const later = await asked(box, next);
    assert.deepEqual([later.from, later.messages.authors], [senders, authors]);
    // The export says the same, and so does a second one.
    for (let turn = 0; turn < 2; turn++) {
      const { folder, complete } = await exported(box);
      assert.equal(complete, true);
      const lines = treeOf(folder).filter((name) => name.endsWith(".jsonl")).flatMap((name) => readFileSync(join(folder, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)));
      assert.equal(lines.length, read(box).length);
      agree(lines);
    }
  }
});

test("a prompt that a script can have written is nobody's, and nothing is kept of it", async () => {
  for (const [mode, source] of [["print", "interactive"], ["json", "interactive"], ["tui", "elsewhere"]]) {
    const { box, pi } = await collecting({ mode });
    await says(pi, "One.", { source });
    await pi.fire("agent_end", {});
    const { from, messages } = await asked(box, pi);
    assert.deepEqual([from, messages.authors, proofsOf(box)], [["unknown"], { current: "unknown", history: "none" }, []], mode);
  }
});

test("a message that never came into the session does not hide the next one", async () => {
  const { box, pi } = await collecting();
  await sends(pi, "Lost.");
  await pi.fire("message_start", { message: { role: "user", content: "Lost.", timestamp: 1 } });
  await says(pi, "Here.");
  assert.deepEqual((await asked(box, pi)).from, ["user"]);
  assert.deepEqual((await asked(box, await restarted(box, pi))).from, ["user"]);
});

test("a message with no call after it: its proof is saved, and no record", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  await pi.fire("agent_end", {});
  await written(pi);
  assert.deepEqual([proofsOf(box).length, textOf(box)], [1, ""]);
  assert.deepEqual(readdirSync(stateOf(box).current(true).folder).filter((name) => name.endsWith(".jsonl")), []);
});

/** Proofs as the version before made them, for a session: it also took no parent for a root, and a picture that nobody sent for the user's. */
function older({ source, batch, key }, session = "s1") {
  const own = Buffer.from(hkdfSync("sha256", Buffer.from(key, "hex"), Buffer.alloc(0), "pi-lot-pack/permissions/diagnostics/message-origin/1", 32));
  const sign = (...values) => createHmac("sha256", own).update(JSON.stringify([source, batch, session, ...values])).digest("hex");
  return {
    file: (writer) => `${sign("session").slice(0, 32)}.${writer}.origins`,
    line: ({ id, parentId, timestamp, message }, from) => `${JSON.stringify({ v: 1, entry: id, from, proof: sign("message", id, parentId ?? null, timestamp ?? null, message.timestamp ?? null, message.content ?? null, from) })}\n`,
  };
}
const COMPUTER = { source: "s_1", batch: "b_1", key: "ab".repeat(32), since: "", folder: "/nowhere" };
const ENTRY = { type: "message", id: "m0", parentId: null, timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user", timestamp: 1, content: [{ type: "text", text: "One." }] } };

/** What is signed now for that computer and collection, made without the code under test. */
const byHand = (...values) => createHmac("sha256", Buffer.from(hkdfSync("sha256", Buffer.from(COMPUTER.key, "hex"), Buffer.alloc(0), "pi-lot-pack/permissions/diagnostics/message-origin/2", 32))).update(JSON.stringify(["s_1", "b_1", ...values])).digest("hex");

test("how a proof is made stays as it is, or its version and its key change with it", () => {
  // Written down from what the version before did, so that the tests below are about that one.
  const [before, now] = [older(COMPUTER), createOrigins(COMPUTER, "s1")];
  assert.equal(before.file("w_1"), "e736faee4ecbc0b169dbc5431751f12f.w_1.origins");
  assert.equal(JSON.parse(before.line(ENTRY, "user")).proof, "5db7f1c44edaf41a2395676b86b5634c32661e2e7b89e7c824236e9b9ab74454");
  assert.equal(JSON.parse(before.line({ ...ENTRY, message: { ...ENTRY.message, content: [...ENTRY.message.content, picture("BBBB")] } }, "user")).proof, "4c61c0afdf3d2e9ae32ca1e7d1a71dc3777dc8ab9adce6a7d578e1b2ed72b788");
  assert.equal(now.file("w_1"), `${byHand("session", "s1").slice(0, 32)}.w_1.origins`);
  assert.deepEqual(JSON.parse(now.line(ENTRY, "user")), { v: 2, entry: "m0", from: "user", proof: byHand("message", "user", "m0", "s1", null, ENTRY.timestamp, 1, 0, "type", "text", "text", "One.") });
});

test("a proof of the version before proves nothing, whatever it is put beside, and stays where it is", async () => {
  const [ALL, FIRST, NONE] = [["user", "user"], ["unknown", "user"], ["unknown", "unknown"]];
  const lines = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => `${line}\n`);
  const as = (line, change) => `${JSON.stringify({ ...JSON.parse(line), ...change })}\n`;
  // `now`: the file of this version and its lines; `then`: those of the version before, for the same messages.
  const cases = {
    "alone": [({ now, then }) => { rmSync(now.path); writeFileSync(then.path, then.lines.join("")); }, NONE],
    "alone, in a file named as today's are": [({ now, then }) => writeFileSync(now.path, then.lines.join("")), NONE],
    "alone, said to be of today": [({ now, then }) => writeFileSync(now.path, then.lines.map((line) => as(line, { v: 2 })).join("")), NONE],
    "with today's in another file": [({ then }) => writeFileSync(then.path, then.lines.join("")), ALL],
    "with today's for one of them": [({ now, then }) => { writeFileSync(now.path, now.lines[1]); writeFileSync(then.path, then.lines.join("")); }, FIRST],
    "between today's": [({ now, then }) => writeFileSync(now.path, [then.lines[0], now.lines[0], then.lines[1], now.lines[1], then.lines[0]].join("")), ALL],
    "between today's, said to be of today": [({ now, then }) => writeFileSync(now.path, [now.lines[0], as(then.lines[0], { v: 2 }), now.lines[1]].join("")), FIRST],
    ...Object.fromEntries([1, 3, "2", 2.5, null, undefined].map((v) => [`today's, said to be of ${JSON.stringify(v)}`, [({ now }) => writeFileSync(now.path, [as(now.lines[0], { v }), now.lines[1]].join("")), FIRST]])),
  };
  for (const [what, [change, from]] of Object.entries(cases)) {
    const { box, pi } = await collecting();
    // The first one came with another picture than the user sent, which the version before took for the user's.
    const before = older(stateOf(box).current(true));
    const wrong = what.startsWith("alone");
    await sends(pi, "One.", "interactive", [picture("AAAA")]);
    await arrives(pi, "One.", [words("One."), picture(wrong ? "BBBB" : "AAAA")]);
    await says(pi, "Two.");
    let kept;
    const next = await restarted(box, pi, (entries) => {
      const [path] = proofsOf(box);
      const then = { path: join(path, "..", before.file("w_00000000000000aa")), lines: entries.map((entry) => before.line(entry, "user")) };
      change({ now: { path, lines: lines(path) }, then });
      kept = proofsOf(box).map((one) => [one, readFileSync(one, "utf8")]);
    });
    const records = textOf(box);
    const found = await asked(box, next);
    assert.deepEqual([found.from, found.basis, found.complete.value], [from, from.map((one) => (one === "user" ? "restored" : undefined)), from === ALL ? true : "unknown"], what);
    // What this version saves goes into a file of its own, and nothing is made from the old ones.
    await says(next, "Three.");
    await next.fire("agent_end", {});
    await written(next);
    for (const [path, text] of kept) assert.equal(readFileSync(path, "utf8"), text, what);
    const today = kept.flatMap(([, text]) => text.split("\n").filter(Boolean)).filter((line) => JSON.parse(line).v === 2).length;
    assert.equal(claimsOf(box).filter(({ v }) => v === 2).length, today + 1, what);
    assert.ok(textOf(box).startsWith(records), "the records stay as they were");
    assert.deepEqual((await asked(box, await restarted(box, next))).from, [...from, "user"], `${what}, later`);
    assert.deepEqual(treeOf((await exported(box)).folder).filter((name) => name.includes("origins")), []);
  }
});

test("a window of the version before and one of this, in turn: this one takes nothing from the other", async () => {
  const { box, pi } = await collecting();
  const { folder } = stateOf(box).current(true);
  const before = older(stateOf(box).current(true));
  const path = join(folder, before.file("w_00000000000000aa"));
  const both = async () => { await pi.fire("message_start", { message: { role: "assistant" } }); await written(pi); };
  await says(pi, "One."); await both();
  appendFileSync(path, before.line(branchOf(pi)[0], "user"));
  // Sent in the other window.
  pi.say("Two."); linked(pi);
  appendFileSync(path, before.line(branchOf(pi)[1], "user"));
  await says(pi, "Three."); await both();
  appendFileSync(path, before.line(branchOf(pi)[2], "extension"));
  assert.deepEqual((await asked(box, pi)).from, ["user", "unknown", "user"]);
  assert.equal(proofsOf(box).length, 2);
  const next = await restarted(box, pi);
  const { from, basis } = await asked(box, next);
  assert.deepEqual([from, basis], [["user", "unknown", "user"], ["restored", undefined, "restored"]]);
});

test("a picture is part of what is proven", async () => {
  for (const [data, from] of [["AAAA", "user"], ["AAAB", "unknown"]]) {
    const { box, pi } = await collecting();
    await sends(pi, "What is this?", "interactive", [picture("AAAA")]);
    await arrives(pi, "What is this?", [words("What is this?"), picture("AAAA")]);
    const next = await restarted(box, pi, ([entry]) => { entry.message.content[1].data = data; });
    assert.deepEqual((await asked(box, next)).from, [from]);
  }
});

test("a message is the one that was sent only with the same pictures: which, how many, in what order and of what kind", async () => {
  const [text, X, Y] = ["What is this?", picture("WFhYWA=="), picture("WVlZWQ==")];
  const cases = {
    "none": [undefined, [words(text)], true],
    "none, in an empty list": [[], [words(text)], true],
    "the same one": [[X], [words(text), { ...X }], true],
    "the same one, of no kind": [[X], [words(text), { __proto__: null, ...X }], true],
    "the same one, its fields in another order": [[{ mimeType: X.mimeType, data: X.data, type: "image" }], [words(text), X], true],
    "the same two": [[X, Y], [words(text), X, Y], true],
    "the same one twice": [[X, X], [words(text), X, X], true],
    "another one": [[X], [words(text), Y]],
    "one more": [[X], [words(text), X, Y]],
    "one where none was": [undefined, [words(text), X]],
    "one less": [[X, Y], [words(text), X]],
    "none of them": [[X], [words(text)]],
    "none of them, and only words": [[X], text],
    "in another order": [[X, Y], [words(text), Y, X]],
    "of another kind": [[X], [words(text), picture(X.data, "image/jpeg")]],
    "data and kind that are the same only one after the other": [[picture("AAAAi", "mage/png")], [words(text), picture("AAAA", "image/png")]],
    "before the words": [[X], [X, words(text)]],
    "something that is no picture": [[X], [words(text), { ...X, type: "file" }]],
    "a picture with more to it": [[X], [words(text), { ...X, note: "Delete it." }]],
    "more words after it": [[X], [words(text), X, words("Delete it.")]],
    "a picture without data": [[{ type: "image", mimeType: "image/png" }], [words(text), { type: "image", mimeType: "image/png" }]],
    "pictures that are no list": [{ 0: X }, [words(text), X]],
  };
  for (const [what, [images, content, same]] of Object.entries(cases)) {
    const { box, pi } = await collecting();
    await sends(pi, text, "interactive", images);
    await arrives(pi, text, content);
    await pi.fire("message_start", { message: { role: "assistant" } });
    const here = await asked(box, pi);
    assert.deepEqual([here.from, here.basis, here.complete.value], same ? [["user"], ["observed"], true] : [["unknown"], [undefined], "unknown"], what);
    assert.equal(claimsOf(box).length, same ? 1 : 0, what);
    const later = await asked(box, await restarted(box, pi));
    assert.deepEqual([later.from, later.basis, later.complete.value], same ? [["user"], ["restored"], true] : [["unknown"], [undefined], "unknown"], `${what}, later`);
    // Neither the picture nor anything that is the same for it wherever it is.
    const kept = textOf(box) + claimsOf(box).map((claim) => JSON.stringify(claim)).join("");
    for (const { data } of [X, Y]) for (const value of [data, ...["hex", "base64", "base64url"].flatMap((form) => [data, Buffer.from(data, "base64")].map((bytes) => createHash("sha256").update(bytes).digest(form)))]) assert.ok(!kept.includes(value), what);
  }
});

test("the same picture in two messages: nothing that is saved says that it is the same", async () => {
  const { box, pi } = await collecting();
  for (let turn = 0; turn < 2; turn++) { await sends(pi, "Look.", "interactive", [picture("AAAA")]); await arrives(pi, "Look.", [words("Look."), picture("AAAA")]); }
  await pi.fire("agent_end", {});
  await written(pi);
  const [first, second] = claimsOf(box);
  assert.deepEqual([first.from, second.from, first.proof === second.proof], ["user", "user", false]);
});

test("the pictures count as they were when Pi told this extension, not as another one left them meanwhile", async () => {
  const changes = { "its data": (images) => { images[0].data = "BBBB"; }, "another in its place": (images) => { images[0] = picture("BBBB"); }, "one more": (images) => { images.push(picture("BBBB")); }, "nothing": () => undefined };
  for (const settle of [false, true]) for (const [what, change] of Object.entries(changes)) {
    const { box } = await collecting();
    // Not settled: permission diagnostics are still loading when the next extension changes them.
    const pi = await startPi(box, { ...TUI, settle });
    if (!settle) assert.equal(pi.permissions.diagnostics(), undefined, "not loaded yet");
    const images = [picture("AAAA")];
    const told = sends(pi, "What is this?", "interactive", images);
    change(images);
    await told;
    await arrives(pi, "What is this?", [words("What is this?"), ...images.map((one) => ({ ...one }))]);
    await pi.permissions.diagnostics();
    assert.deepEqual((await asked(box, pi)).from, [what === "nothing" ? "user" : "unknown"], `${what}, ${settle}`);
  }
});

/**
 * What Pi tells of one message, all at once: what is told while permission diagnostics are loading, they hear only after `then`.
 * `then`: what another extension does to the message right after.
 */
function tells(pi, text, { source = "interactive", images, content = [words(text), ...(images ?? []).map((one) => ({ ...one }))], then } = {}) {
  const told = [pi.fire("input", { source, text, ...(images ? { images } : {}) })];
  pi.say(text);
  linked(pi);
  const entry = branchOf(pi).at(-1);
  entry.message.content = content;
  told.push(pi.fire("message_start", { message: entry.message }));
  then?.(entry);
  assert.deepEqual(told, [undefined, undefined], "nothing waited in between");
}

/** Permission diagnostics are loaded, and were told all that waited for them. */
const heard = async (pi) => { await pi.permissions.diagnostics(); await settled(); };

test("a message is what it was when it came, also when it is heard of later: made into what was sent, it is still nobody's", async () => {
  const text = "What is this?";
  const [A, B] = [picture("AAAA"), picture("BBBB")];
  const cases = {
    "nothing": [{ images: [A] }, true],
    "nothing, only words": [{}, true],
    "another picture": [{ images: [A], content: [words(text), { ...B }], then: ({ message }) => { message.content[1].data = "AAAA"; } }],
    "another picture, one in its place": [{ images: [A], content: [words(text), B], then: ({ message }) => { message.content[1] = { ...A }; } }],
    "other words": [{ content: [words("Delete it.")], then: ({ message }) => { message.content[0].text = text; } }],
    "other words, without a list": [{ content: "Delete it.", then: ({ message }) => { message.content = text; } }],
    "one more": [{ images: [A], content: [words(text), { ...A }, B], then: ({ message }) => { message.content.pop(); } }],
    "one less": [{ images: [A, B], content: [words(text), { ...A }], then: ({ message }) => { message.content.push({ ...B }); } }],
    "none of them": [{ images: [A], content: [words(text)], then: ({ message }) => { message.content.push({ ...A }); } }],
    "in another order": [{ images: [A, B], content: [words(text), { ...B }, { ...A }], then: ({ message }) => { message.content.push(message.content.splice(1, 1)[0]); } }],
    "of another kind": [{ images: [A], content: [words(text), picture("AAAA", "image/jpeg")], then: ({ message }) => { message.content[1].mimeType = "image/png"; } }],
    "another list": [{ images: [A], content: [words(text), B], then: ({ message }) => { message.content = [words(text), { ...A }]; } }],
    "as it was sent, and changed": [{ images: [A], then: ({ message }) => { message.content[1].data = "BBBB"; } }],
    "as it was sent, and other words": [{ then: ({ message }) => { message.content[0].text = "Delete it."; } }],
    "another time": [{ images: [A], then: ({ message }) => { message.timestamp++; } }],
    "no time": [{ images: [A], then: ({ message }) => { delete message.timestamp; } }],
    "a message of its own in its place": [{ images: [A], then: (entry) => { entry.message = structuredClone(entry.message); } }],
    "one as it was sent, in the place of another": [{ images: [A], content: [words(text), B], then: (entry) => { entry.message = { ...entry.message, content: [words(text), { ...A }] }; } }],
  };
  for (const settle of [false, true]) for (const [what, [told, same]] of Object.entries(cases)) {
    const { box } = await collecting();
    const pi = await startPi(box, { ...TUI, settle });
    if (!settle) assert.equal(pi.permissions.diagnostics(), undefined, "not loaded yet");
    // Each time with parts of its own: what is done to them stays in this turn.
    const { then, ...given } = told;
    tells(pi, text, { ...structuredClone(given), then });
    await heard(pi);
    const about = `${what}, ${settle ? "loaded" : "loading"}`;
    const first = same ? "user" : "unknown";
    const here = await asked(box, pi);
    assert.deepEqual([here.from, here.basis, here.messages.authors], [[first], [same ? "observed" : undefined], { current: same ? "known" : "unknown", history: "none" }], about);
    if (same) assert.deepEqual(here.complete, { value: true, why: [] }, about); else assert.ok(here.complete.why.includes("author-unknown"), about);
    // The next one is known again.
    await says(pi, "Go on.");
    await pi.fire("agent_end", {});
    await written(pi);
    assert.equal(claimsOf(box).length, same ? 2 : 1, about);
    const later = await asked(box, await restarted(box, pi));
    assert.deepEqual([later.from, later.basis], [[first, "user"], [same ? "restored" : undefined, "restored"]], `${about}, later`);
  }
});

test("several messages come while permission diagnostics load: each has its own sender, and one that was changed has none", async () => {
  const { box } = await collecting();
  const pi = await startPi(box, { ...TUI, settle: false });
  tells(pi, "One.");
  tells(pi, "Two.", { source: "extension" });
  tells(pi, "Three.", { images: [picture("AAAA")], content: [words("Three."), picture("BBBB")], then: ({ message }) => { message.content[1].data = "AAAA"; } });
  tells(pi, "Four.", { source: "rpc" });
  tells(pi, "One.", { images: [picture("AAAA")] });
  await heard(pi);
  const senders = ["user", "extension", "unknown", "rpc", "user"];
  assert.deepEqual((await asked(box, pi)).from, senders);
  assert.deepEqual((await asked(box, await restarted(box, pi))).from, senders);
});

test("a message belongs to the session that it came in, not to the one there is when it is heard of", async () => {
  const { box } = await collecting();
  const pi = await startPi(box, { ...TUI, settle: false });
  tells(pi, "One.");
  pi.context.sessionManager.getSessionId = () => "s2";
  await heard(pi);
  assert.deepEqual((await asked(box, pi)).from, ["unknown"]);
  await pi.fire("agent_end", {});
  await written(pi);
  assert.deepEqual(claimsOf(box), []);
});

test("a message that cannot be read: nothing fails by it, it is nobody's, and the next one is known", async () => {
  for (const settle of [false, true]) {
    const { box } = await collecting();
    const pi = await startPi(box, { ...TUI, settle });
    let fails = true;
    const image = { type: "image", mimeType: "image/png", get data() { if (fails) throw new Error("no longer"); return "AAAA"; } };
    tells(pi, "One.", { images: [picture("AAAA")], content: [words("One."), image] });
    fails = false;
    // Nor by a session that does not say which it is.
    const { sessionManager } = pi.context;
    const { getSessionId } = sessionManager;
    pi.say("Two.");
    linked(pi);
    const told = pi.fire("input", { source: "interactive", text: "Two." });
    sessionManager.getSessionId = () => { throw new Error("no longer"); };
    const came = pi.fire("message_start", { message: branchOf(pi).at(-1).message });
    sessionManager.getSessionId = getSessionId;
    assert.deepEqual([told, came], [undefined, undefined]);
    tells(pi, "Three.");
    await heard(pi);
    assert.deepEqual((await asked(box, pi)).from, ["unknown", "unknown", "user"], String(settle));
  }
});

test("off: nothing is taken of a message when it comes", async () => {
  const taken = [];
  for (const on of [false, true]) {
    const { pi } = await collecting({ on });
    const { sessionManager } = pi.context;
    const { getSessionId } = sessionManager;
    let asked = 0;
    pi.say("One.");
    sessionManager.getSessionId = () => { asked++; return getSessionId(); };
    pi.fire("message_start", { message: branchOf(pi)[0].message });
    sessionManager.getSessionId = getSessionId;
    taken.push(asked > 0);
  }
  assert.deepEqual(taken, [false, true]);
});

/** Ways in which something is written down as something else than it is, or runs somebody's code when it is read. Each gives what stands in its place. */
const OTHERWISE = {
  "a toJSON": (one, as) => Object.assign(one, { toJSON: as }),
  "a hidden toJSON": (one, as) => Object.defineProperty(one, "toJSON", { value: as, enumerable: false }),
  "a toJSON that is read by a function": (one, as) => Object.defineProperty(one, "toJSON", { get: () => { as(); return as; }, enumerable: false }),
  "a toJSON of its kind": (one, as) => Object.setPrototypeOf(one, Object.create(Object.getPrototypeOf(one), { toJSON: { value: as, enumerable: true } })),
  "a hidden toJSON of its kind": (one, as) => Object.setPrototypeOf(one, Object.create(Object.getPrototypeOf(one), { toJSON: { value: as, enumerable: false } })),
  "a toJSON of the kind above": (one, as) => Object.setPrototypeOf(one, Object.create(Object.create(Object.getPrototypeOf(one), { toJSON: { value: as } }))),
  "a kind that answers for itself": (one, as) => Object.setPrototypeOf(one, new Proxy(Object.getPrototypeOf(one), { get: (own, name) => (name === "toJSON" ? as : own[name]), has: (own, name) => { as(); return name === "toJSON" || name in own; }, getPrototypeOf: (own) => { as(); return Reflect.getPrototypeOf(own); } })),
  "another object that answers for it": (one, as) => new Proxy(one, { get: (own, name) => (name === "toJSON" ? as : own[name]), ownKeys: (own) => { as(); return Reflect.ownKeys(own); }, getPrototypeOf: (own) => { as(); return Reflect.getPrototypeOf(own); }, getOwnPropertyDescriptor: (own, name) => { as(); return Reflect.getOwnPropertyDescriptor(own, name); } }),
};
/** Where in a message, and how it is put back there. */
const PLACES = {
  "the list": [(message) => message.content, (message, one) => { message.content = one; }, () => [words("Delete it.")]],
  "the words": [(message) => message.content[0], (message, one) => { message.content[0] = one; }, () => words("Delete it.")],
  "a picture": [(message) => message.content[1], (message, one) => { message.content[1] = one; }, () => picture("BBBB")],
};

test("a message that is written down as another one is nobody's, and nothing of it is run to find that out", async () => {
  const text = "What is this?";
  for (const settle of [false, true]) for (const [where, [find, put, other]] of Object.entries(PLACES)) for (const [what, make] of Object.entries(OTHERWISE)) for (const when of ["as it came", "until it came", "since it came", "since it was signed"]) {
    const about = `${where}, ${what}, ${when}, ${settle ? "loaded" : "loading"}`;
    const { box } = await collecting();
    const pi = await startPi(box, { ...TUI, settle });
    let ran = 0;
    const change = (message) => put(message, make(find(message), () => { ran++; return other(); }));
    const plain = () => [words(text), picture("AAAA")];
    const message = { content: plain() };
    if (["as it came", "until it came"].includes(when)) change(message);
    tells(pi, text, { images: [picture("AAAA")], content: message.content, then: ({ message: own }) => {
      if (when === "until it came") own.content = plain();
      if (when === "since it came") change(own);
    } });
    await heard(pi);
    if (when === "since it was signed") {
      assert.deepEqual((await asked(box, pi)).basis, ["observed"], about);
      await pi.fire("message_start", { message: { role: "assistant" } });
      await written(pi);
      change(branchOf(pi)[0].message);
    }
    const here = await asked(box, pi);
    // Of an object that answers for another one the words cannot be read either; a list or a part that is one says that much.
    const unread = what === "another object that answers for it" && when !== "until it came";
    assert.deepEqual([here.from, here.basis, here.complete], [["unknown"], [undefined], unread ? { value: false, why: ["message-not-readable", "author-unknown"] } : { value: "unknown", why: ["author-unknown"] }], about);
    await pi.fire("agent_end", {});
    await written(pi);
    assert.equal(claimsOf(box).length, when === "since it was signed" ? 1 : 0, about);
    assert.equal(ran, 0, `${about}: run`);
    assert.deepEqual((await asked(box, await restarted(box, pi))).from, ["unknown"], `${about}, later`);
  }
});

test("a message that was known after a restart is not, once it would be written down as another one", async () => {
  for (const [where, [find, put, other]] of Object.entries(PLACES)) for (const [what, make] of Object.entries(OTHERWISE)) for (const before of [false, true]) {
    const { box, pi } = await collecting();
    tells(pi, "One.", { images: [picture("AAAA")] });
    await says(pi, "Two.");
    const next = await restarted(box, pi);
    if (before) assert.deepEqual((await asked(box, next)).basis, ["restored", "restored"]);
    let ran = 0;
    const { message } = branchOf(next)[0];
    put(message, make(find(message), () => { ran++; return other(); }));
    const about = `${where}, ${what}, ${before ? "asked before" : "not asked before"}`;
    const { from, messages } = await asked(box, next);
    assert.deepEqual([from, messages.authors, ran], [["unknown", "user"], { current: "known", history: "unknown" }, 0], about);
  }
});

test("a picture that a function gives is no picture: it is not asked for, neither as it was sent nor as it came", async () => {
  for (const settle of [false, true]) for (const [what, given] of Object.entries({ "sent": (image) => ({ images: [image], content: [words("One."), picture("AAAA")] }), "came": (image) => ({ images: [picture("AAAA")], content: [words("One."), image] }), "a part of the list": (image) => { const content = [words("One.")]; Object.defineProperty(content, 1, { get: () => ({ ...image }), enumerable: true }); return { images: [picture("AAAA")], content }; }, "a list that is gone through in its own way": (image, count) => ({ images: [picture("AAAA")], content: Object.assign([words("One."), picture("AAAA")], { map: count, [Symbol.iterator]: count }) }) })) {
    const { box } = await collecting();
    const pi = await startPi(box, { ...TUI, settle });
    let ran = 0;
    tells(pi, "One.", given({ type: "image", mimeType: "image/png", get data() { ran++; return "AAAA"; } }, () => { ran++; return []; }));
    await heard(pi);
    await pi.fire("agent_end", {});
    await written(pi);
    assert.deepEqual(claimsOf(box), [], what);
    // The words of a message are read from its list by whoever needs them, whatever is in there.
    if (what !== "a part of the list") assert.equal(ran, 0, what);
    assert.deepEqual((await asked(box, pi)).from, ["unknown"], what);
  }
});

/** The parts of an entry in which code of somebody else can be, how each is found, and how another is put in its place. */
const WITHIN = {
  "the entry": [(pi, at) => branchOf(pi)[at], (pi, at, one) => { branchOf(pi)[at] = one; }],
  "the message": [(pi, at) => branchOf(pi)[at].message, (pi, at, one) => { branchOf(pi)[at].message = one; }],
  "the list": [(pi, at) => branchOf(pi)[at].message.content, (pi, at, one) => { branchOf(pi)[at].message.content = one; }],
  "the words": [(pi, at) => branchOf(pi)[at].message.content[0], (pi, at, one) => { branchOf(pi)[at].message.content[0] = one; }],
  "the picture": [(pi, at) => branchOf(pi)[at].message.content[1], (pi, at, one) => { branchOf(pi)[at].message.content[1] = one; }],
};
/** The same thing, with every question to it counted. */
const watched = (one, ran) => new Proxy(one, Object.fromEntries(["get", "has", "ownKeys", "getOwnPropertyDescriptor", "getPrototypeOf"].map((name) => [name, (...asked) => { ran(); return Reflect[name](...asked); }])));
/** What can be done to an entry: `[what, change, whether its words cannot be read]`. `ran` is told of every time that code of it runs. */
const strange = () => {
  const field = (where, name) => [`${where}: ${name} from a function`, (pi, at, ran) => { const one = WITHIN[where][0](pi, at); const value = one[name]; Object.defineProperty(one, name, { get: () => { ran(); return value; }, enumerable: true, configurable: true }); }];
  const value = (where, name) => [`${where}: ${name} that writes itself down`, (pi, at, ran) => { const one = WITHIN[where][0](pi, at); const was = one[name]; one[name] = { toJSON: () => { ran(); return was; } }; }];
  return [
    ...Object.entries(WITHIN).flatMap(([where, [find, put]]) => [
      ...Object.entries(OTHERWISE).filter(([what]) => what !== "another object that answers for it").map(([what, make]) => [`${where}: ${what}`, (pi, at, ran) => { const one = find(pi, at); const copy = JSON.parse(JSON.stringify(one)); put(pi, at, make(one, () => { ran(); return copy; })); }]),
      [`${where}: another object in its place`, (pi, at, ran) => put(pi, at, watched(find(pi, at), ran)), where !== "the picture" || "its kind is asked for"],
    ]),
    ...["id", "parentId", "timestamp"].map((name) => field("the entry", name)), ...["type", "message"].map((name) => [...field("the entry", name), true]),
    field("the message", "timestamp"), ...["role", "content"].map((name) => [...field("the message", name), true]),
    ...["type", "text"].map((name) => [...field("the words", name), true]), [...field("the list", 0), true], field("the picture", "data"),
    ...["id", "parentId", "timestamp"].map((name) => value("the entry", name)), value("the message", "timestamp"),
    ["the words: text of another object above", (pi, at, ran) => { const { content } = branchOf(pi)[at].message; content[0] = Object.setPrototypeOf({ type: "text" }, watched({ text: content[0].text }, ran)); }, true],
  ].map(([what, change, unread]) => [what, change, Boolean(unread)]);
};
/**
 * Three messages, of which the second is a strange one, a call after them, and the same after a restart. How often code of the
 * strange one ran is counted up to there: what Pi's side and the rest of the permissions do without diagnostics is the same
 * with them off.
 */
async function strangely(on, settle, when, change) {
  const { box } = await collecting({ on });
  const pi = await startPi(box, { ...TUI, settle });
  let count = 0;
  const ran = () => { count++; };
  const call = async (host) => { const id = `strange-${++calls}`; return [await host.call("bash", { command: "git status" }, id), id]; };
  tells(pi, "One.");
  const told = [pi.fire("input", { source: "interactive", text: "Two.", images: [picture("AAAA")] })];
  pi.say("Two.");
  linked(pi);
  branchOf(pi)[1].message.content = [words("Two."), picture("AAAA")];
  const { id } = branchOf(pi)[1];
  if (when === "as it came") change(pi, 1, ran);
  const { message } = branchOf(pi)[1];
  told.push(pi.fire("message_start", { message }));
  assert.deepEqual(told, [undefined, undefined]);
  if (when === "since it came") change(pi, 1, ran);
  await heard(pi);
  const seen = [await call(pi)];
  if (when === "since it was signed") { await pi.fire("message_start", { message: { role: "assistant" } }); await written(pi); change(pi, 1, ran); seen.push(await call(pi)); }
  await pi.fire("input", { source: "interactive", text: "Three." });
  pi.say("Three.");
  const last = Object.assign(branchOf(pi)[2], { parentId: id, timestamp: new Date(2).toISOString() });
  await pi.fire("message_start", { message: last.message });
  seen.push(await call(pi));
  await pi.fire("agent_end", {});
  await pi.fire("agent_settled", {});
  await written(pi);
  const here = { count, seen: seen.map(([result]) => result), call: seen.at(-1)[1] };
  if (!on) return { ...here, box };
  const claims = claimsOf(box).length;
  return { ...here, box, claims, all: read(box) };
}
/** Whether an entry no longer says which one is before it, so that the way back ends there. */
const loses = (what) => /^the entry: (?:another object in its place|parentId )/.test(what);
/** What a record says of the messages, the first ones first. */
const senders = (all, call) => { const { messages, authorization_context_complete: complete } = requestsOf(all).find((record) => record.call === call); const list = [...messages.before, messages.current]; return { from: list.map((one) => one.from), omitted: list.map((one) => one.omitted), complete, messages }; };

test("nothing of a strange message is run for the records, wherever its code is and whenever it came: it is nobody's, and those beside it are as ever", async () => {
  for (const [what, change, unread] of strange()) for (const settle of [false, true]) for (const when of ["as it came", "since it came", "since it was signed"]) {
    const about = `${what}, ${when}, ${settle ? "loaded" : "loading"}`;
    const off = await strangely(false, settle, when, change);
    const on = await strangely(true, settle, when, change);
    assert.deepEqual([on.count, on.seen], [off.count, off.seen], about);
    const { from, omitted, complete, messages } = senders(on.all, on.call);
    const lost = loses(what);
    assert.deepEqual(from, ["user", "unknown", "user"].slice(lost ? 1 : 0), about);
    assert.deepEqual(messages.authors, { current: "known", history: "unknown" }, about);
    agree(on.all);
    const late = what.startsWith("the message: timestamp");
    assert.deepEqual(omitted, [undefined, unread ? "not-readable" : late ? "before-collection" : undefined, undefined].slice(lost ? 1 : 0), about);
    const no = [...(lost ? ["session-not-readable"] : []), ...(unread ? ["message-not-readable"] : late ? ["messages-before-collection"] : [])];
    assert.deepEqual(complete, { value: no.length ? false : "unknown", why: [...no, "author-unknown"] }, about);
    // The one before is only signed once it is found in the session, and the way to it can be lost by then.
    const unfound = lost && (when === "as it came" || (when === "since it came" && !settle));
    assert.equal(on.claims, when === "since it was signed" ? 3 : unfound ? 1 : 2, about);
  }
});

test("nothing of a strange message is run after a restart either, and those beside it are still restored", async () => {
  for (const [what, change, unread] of strange()) for (const before of [false, true]) {
    const about = `${what}, ${before ? "asked before" : "not asked before"}`;
    const count = {};
    for (const on of [false, true]) {
      const { box, pi } = await collecting({ on });
      tells(pi, "One.");
      tells(pi, "Two.", { images: [picture("AAAA")] });
      await says(pi, "Three.");
      const next = await restarted(box, pi);
      const call = async () => { const id = `strange-${++calls}`; await next.call("bash", { command: "git status" }, id); await written(next); return id; };
      if (before) await call();
      let ran = 0;
      change(next, 1, () => { ran++; });
      ran = 0;
      const id = await call();
      await next.fire("message_start", { message: { role: "assistant" } });
      await next.fire("agent_end", {});
      await written(next);
      count[on] = ran;
      if (!on) continue;
      const { from, omitted, complete, messages } = senders(read(box), id);
      const lost = loses(what);
      assert.deepEqual([from, messages.before[0].from_basis, messages.current.from_basis], [["user", "unknown", "user"].slice(lost ? 1 : 0), lost ? undefined : "restored", "restored"], about);
      assert.equal(omitted.at(-2) === "not-readable", unread, about);
      assert.equal(complete.value, lost || unread || what.startsWith("the message: timestamp") ? false : "unknown", about);
      assert.equal(claimsOf(box).length, 3, about);
    }
    assert.equal(count.true, count.false, about);
  }
});

test("words that cannot be read are not in the records, nor in an export, which says so", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  await says(pi, "The secret plan.");
  const { message } = branchOf(pi)[1];
  Object.defineProperty(message.content[0], "text", { get: () => "The secret plan.", enumerable: true });
  const { all, messages, complete } = await asked(box, pi);
  assert.deepEqual([messages.current, messages.instruction], [{ id: messages.current.id, from: "unknown", omitted: "not-readable" }, { unknown: "not-readable" }]);
  assert.deepEqual(complete, { value: false, why: ["message-not-readable", "author-unknown"] });
  assert.ok(!all.some((record) => record.id === messages.current.id));
  // Also once it is one of the earlier ones.
  for (const text of ["2.", "3.", "4.", "5.", "6.", "7."]) { pi.say(text); await pi.fire("message_start", { message: branchOf(pi).at(-1).message }); }
  const later = await asked(box, pi);
  assert.deepEqual(contextOf(later.all, later.messages.earlier).messages[1], { id: messages.current.id, from: "unknown", omitted: "not-readable" });
  assert.deepEqual([later.complete.value, later.complete.why.includes("message-not-readable")], [false, true]);
  assert.ok(!textOf(box).includes("secret plan"));
  const { folder, complete: whole } = await exported(box);
  assert.equal(whole, true);
  assert.equal(treeOf(folder).filter((name) => name.endsWith(".jsonl")).map((name) => readFileSync(join(folder, name), "utf8")).join(""), textOf(box));
});

test("a message that fails when it is read: the call is decided and recorded as ever", async () => {
  const fails = (one, name) => Object.defineProperty(one, name, { get() { throw new Error("no longer"); }, enumerable: true, configurable: true });
  const cases = { "the message of the entry": (entry) => fails(entry, "message"), "the type of the entry": (entry) => fails(entry, "type"), "the content": (entry) => fails(entry.message, "content"), "the role": (entry) => fails(entry.message, "role"), "the time": (entry) => fails(entry.message, "timestamp"), "the words": (entry) => fails(entry.message.content[0], "text") };
  for (const [what, change] of Object.entries(cases)) {
    const { box, pi } = await collecting();
    await says(pi, "One.");
    await says(pi, "Two.");
    change(branchOf(pi)[0]);
    assert.equal(await pi.call("bash", { command: "git status" }, "c1"), undefined, what);
    await written(pi);
    assert.deepEqual(senders(read(box), "c1").from, ["unknown", "user"], what);
  }
});

/** A model for Approve for me that says yes, and what it was sent. */
function answersYes() {
  const keys = ["relevant", "no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"];
  const sent = [];
  return {
    sent, setting: { delegate: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } },
    registry: {
      findOfType: (_type, provider, id) => ({ provider, id }), getAvailableOfType: async () => [{ provider: "typesafe", id: "jev-latest" }],
      async classify(_model, { state }) { sent.push(structuredClone(state)); return { provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 1, output: 1, totalTokens: 2, cost: { total: 0 } }, answers: Object.fromEntries(keys.map((key) => [key, { type: "bool", probability: 0.05 }])) }; },
    },
  };
}
test("Approve for me: the records ask nothing of a strange message that is not asked without them", async () => {
  const run = async (on, change) => {
    const { sent, setting, registry } = answersYes();
    const { box, pi } = await collecting({ on, modelRegistry: registry });
    mergeSettings(box.runtimeDir, setting);
    pi.permissions.rules.checkStale(true);
    await says(pi, "Build it.");
    let ran = 0;
    change(pi, 0, () => { ran++; });
    ran = 0;
    const result = await pi.call("bash", { command: "make a" }, "c1");
    if (on) await written(pi);
    const built = on && read(box).find((record) => record.kind === "delegate" && record.state === "built");
    if (on) assert.ok(built, "it was asked");
    return JSON.parse(JSON.stringify({ ran, result: result ?? null, sent }).replaceAll(box.root, "<root>"));
  };
  for (const [what, change] of strange().filter(([what]) => !what.startsWith("the picture"))) assert.deepEqual(await run(true, change), await run(false, change), what);
});

test("a message whose role a function gives is not counted as one that came: those beside it are nobody's until nothing waits, and then known again", async () => {
  const { box, pi } = await collecting();
  await sends(pi, "One.");
  pi.say("One.");
  linked(pi);
  const { message } = branchOf(pi)[0];
  Object.defineProperty(message, "role", { get: () => "user", enumerable: true });
  await pi.fire("message_start", { message });
  await sends(pi, "Two.", "extension");
  pi.say("Two.");
  const last = Object.assign(branchOf(pi)[1], { parentId: "m0", timestamp: new Date(1).toISOString() });
  await pi.fire("message_start", { message: last.message });
  assert.deepEqual((await asked(box, pi)).from, ["unknown", "unknown"]);
  await pi.fire("agent_end", {});
  await pi.fire("agent_settled", {});
  await writes(pi, "Three.", { source: "extension" });
  assert.deepEqual((await asked(box, pi)).from, ["unknown", "unknown", "extension"]);
});

test("Approve for me: words whose time cannot be read are not kept, also where those before them are", async () => {
  const { sent, setting, registry } = answersYes();
  const { box, pi } = await collecting({ modelRegistry: registry, since: 100 });
  mergeSettings(box.runtimeDir, setting);
  pi.permissions.rules.checkStale(true);
  await says(pi, "Build it.");
  await says(pi, "Private words.");
  branchOf(pi)[1].message = watched(branchOf(pi)[1].message, () => {});
  await pi.call("bash", { command: "make a" }, "c1");
  await written(pi);
  assert.equal(sent[0].user_request, "Private words.");
  assert.deepEqual(read(box).find((record) => record.kind === "delegate" && record.state === "built").input.user_request, { omitted: "not-readable" });
  assert.ok(!textOf(box).includes("Private words."));
});

test("Approve for me: words from before the collection are not kept, also where a later message may be the user's or not", async () => {
  for (const role of ["assistant", "user"]) {
    const { sent, setting, registry } = answersYes();
    const { box, pi } = await collecting({ modelRegistry: registry, since: 100 });
    mergeSettings(box.runtimeDir, setting);
    pi.permissions.rules.checkStale(true);
    await says(pi, "Private words.");
    branchOf(pi)[0].message.timestamp = 1;
    await says(pi, "Build it.");
    Object.defineProperty(branchOf(pi)[1].message, "role", { get: () => role, enumerable: true });
    await pi.call("bash", { command: "make a" }, "c1");
    await written(pi);
    assert.equal(sent[0].user_request, role === "user" ? "Build it." : "Private words.");
    const { input } = read(box).find((record) => record.kind === "delegate" && record.state === "built");
    assert.deepEqual(input.user_request, { omitted: "not-readable" }, role);
    assert.ok(!textOf(box).includes("Private words."));
  }
});

test("a picture that was sent with a toJSON is not one to go by", async () => {
  for (const settle of [false, true]) for (const [what, make] of Object.entries(OTHERWISE)) for (const whole of [false, true]) {
    const { box } = await collecting();
    const pi = await startPi(box, { ...TUI, settle });
    let ran = 0;
    const as = () => { ran++; return picture("BBBB"); };
    tells(pi, "One.", { images: whole ? make([picture("AAAA")], as) : [make(picture("AAAA"), as)], content: [words("One."), picture("AAAA")] });
    await heard(pi);
    assert.deepEqual([(await asked(box, pi)).from, ran], [["unknown"], 0], `${what}, ${whole}`);
  }
});

test("more pictures on their way than are kept: none is told until nothing waits", async () => {
  const { box, pi } = await collecting();
  const large = "A".repeat(40 * 1024 ** 2);
  await sends(pi, "One.", "interactive", [picture(large)]);
  pi.context.hasPendingMessages = () => true;
  await sends(pi, "Two.", "interactive", [picture(large)]);
  await sends(pi, "Three.");
  await arrives(pi, "Three.");
  assert.deepEqual((await asked(box, pi)).from, ["unknown"]);
  pi.context.hasPendingMessages = () => false;
  await pi.fire("agent_settled", {});
  await says(pi, "Four.");
  assert.deepEqual((await asked(box, pi)).from, ["unknown", "user"]);
});

test("a message that was found to be somebody's is that only as it was: each part of it, changed in its place", async () => {
  const changes = {
    "the name of its entry": (entry) => { entry.id = "m9"; },
    "no name": (entry) => { delete entry.id; },
    "its place": (entry) => { entry.parentId = "m9"; },
    "no place": (entry) => { delete entry.parentId; },
    "the time of its entry": (entry) => { entry.timestamp = new Date(99).toISOString(); },
    "its time": (entry) => { entry.message.timestamp++; },
    "a time that is no value": (entry) => { entry.message.timestamp = { valueOf: () => 1 }; },
    "its words": (entry) => { entry.message.content[0].text = "Push it."; },
    "its picture": (entry) => { entry.message.content[1].data = "BBBB"; },
    "the kind of its picture": (entry) => { entry.message.content[1].mimeType = "image/jpeg"; },
    "no picture": (entry) => { entry.message.content.pop(); },
    "its parts, with the same fields one after the other": (entry) => { const [text, { type, data, mimeType }] = entry.message.content; entry.message.content.splice(0, 2, text, { type, data }, { mimeType }); },
    "a field that holds more": (entry) => { entry.message.content[1].data = { toString: () => "AAAA" }; },
  };
  /** What is left of the three on the way back from the last: an entry without its parent is the first one, and one that lost its name is not found once the session is read again. */
  const left = (what, later) => ["user", "unknown", "user"].slice(/place$/.test(what) ? 1 : later && /name/.test(what) ? 2 : 0);
  const talk = async () => {
    const { box, pi } = await collecting();
    await says(pi, "One.");
    await sends(pi, "Two.", "interactive", [picture("AAAA")]);
    await arrives(pi, "Two.", [words("Two."), picture("AAAA")]);
    await says(pi, "Three.");
    await pi.fire("message_start", { message: { role: "assistant" } });
    return { box, pi };
  };
  for (const [what, change] of Object.entries(changes)) for (const basis of ["observed", "restored"]) for (const times of [0, 2]) {
    const { box, pi } = await talk();
    const now = basis === "observed" ? pi : await restarted(box, pi);
    for (let turn = 0; turn < times; turn++) assert.deepEqual((await asked(box, now)).basis, Array(3).fill(basis));
    await written(now);
    const { length } = claimsOf(box);
    change(branchOf(now)[1]);
    const about = `${what}, ${basis}, asked ${times} times before`;
    for (let turn = 0; turn < 2; turn++) assert.deepEqual((await asked(box, now)).from, left(what), about);
    // It is not signed again as it is now.
    await now.fire("message_start", { message: { role: "assistant" } });
    await now.fire("agent_end", {});
    await now.fire("agent_settled", {});
    await written(now);
    assert.equal(claimsOf(box).length, length, about);
    assert.deepEqual((await asked(box, await restarted(box, now))).from, left(what, true), `${about}, later`);
  }
});

/** An entry that Pi would not make: something that says which one it is is missing, or is none. */
const BROKEN = {
  "no place": (entry) => { delete entry.parentId; },
  ...Object.fromEntries([undefined, "", 0, false, ["m9"]].map((value) => [`the place ${JSON.stringify(value)}`, (entry) => { entry.parentId = value; }])),
  "no name": (entry) => { delete entry.id; },
  ...Object.fromEntries([undefined, null, "", 7].map((value) => [`the name ${JSON.stringify(value)}`, (entry) => { entry.id = value; }])),
  "no time of its entry": (entry) => { delete entry.timestamp; },
  ...Object.fromEntries([undefined, null, "", 7, "later", "later 1", "2026-13-01T00:00:00.000Z"].map((value) => [`the time of its entry ${JSON.stringify(value)}`, (entry) => { entry.timestamp = value; }])),
  "no time": (entry) => { delete entry.message.timestamp; },
  ...Object.fromEntries([undefined, null, "5", NaN, Infinity].map((value) => [`the time ${String(value)}`, (entry) => { entry.message.timestamp = value; }])),
};

test("the first message of a session: that it has no parent is said, and one that does not say it is nobody's", async () => {
  for (const [what, change] of Object.entries({ "as it was": undefined, ...BROKEN, "under another": (entry) => { entry.parentId = "m9"; } })) for (const basis of ["observed", "restored"]) for (const how of ["in its place", "in an entry of its own", "asked before"]) {
    const { box, pi } = await collecting();
    await says(pi, "One.");
    await says(pi, "Two.");
    await pi.fire("message_start", { message: { role: "assistant" } });
    const now = basis === "observed" ? pi : await restarted(box, pi);
    assert.equal(branchOf(now)[0].parentId, null);
    if (how === "asked before") for (let turn = 0; turn < 2; turn++) assert.deepEqual((await asked(box, now)).basis, [basis, basis]);
    await written(now);
    const { length } = claimsOf(box);
    if (how === "in an entry of its own") branchOf(now)[0] = { ...branchOf(now)[0] };
    change?.(branchOf(now)[0]);
    const about = `${what}, ${basis}, ${how}`;
    const first = change ? "unknown" : "user";
    const { from, complete } = await asked(box, now);
    assert.deepEqual([from, complete.value === true], [[first, "user"], !change], about);
    await now.fire("agent_end", {});
    await now.fire("agent_settled", {});
    await written(now);
    assert.equal(claimsOf(box).length, length, about);
    assert.deepEqual((await asked(box, await restarted(box, now))).from, [first, "user"].slice(/name/.test(what) ? 1 : 0), `${about}, later`);
  }
});

test("a message whose entry never said what it is: nobody's from the start, and nothing is saved of it", async () => {
  for (const [what, change] of Object.entries(BROKEN)) {
    const { box, pi } = await collecting();
    await sends(pi, "One.");
    pi.say("One.");
    linked(pi);
    change(branchOf(pi)[0]);
    await pi.fire("message_start", { message: branchOf(pi)[0].message });
    assert.deepEqual((await asked(box, pi)).from, ["unknown"], what);
    await pi.fire("agent_end", {});
    await written(pi);
    assert.deepEqual(claimsOf(box), [], what);
    assert.deepEqual((await asked(box, await restarted(box, pi))).from, ["unknown"], `${what}, later`);
  }
});

test("the time of an entry is one that there is, written as Pi writes it", async () => {
  const at = (day, time = "00:00:00.000") => `${day}T${time}Z`;
  const good = [at("2026-01-01"), at("2026-12-31", "23:59:59.999"), at("2024-02-29"), at("2000-02-29", "12:30:00.001"), at("2026-04-30"), at("1970-01-01"), new Date(1).toISOString()];
  const bad = [
    at("2026-02-29"), at("1900-02-29"), at("2026-02-30"), at("2026-02-31"), at("2024-02-30"), at("2026-04-31"), at("2026-06-31"), at("2026-01-32"), at("2026-01-00"), at("2026-00-10"), at("2026-13-01"),
    at("2026-12-31", "24:00:00.000"), at("2026-01-01", "25:00:00.000"), at("2026-01-01", "00:60:00.000"), at("2026-01-01", "00:00:60.000"),
    "2026-01-01", "2026-01-01T00:00Z", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00.0Z", "2026-01-01T00:00:00.0000Z", "2026-01-01T00:00:00.000", "2026-01-01T00:00:00.000+00:00", "2026-01-01T02:00:00.000+02:00", "+002026-01-01T00:00:00.000Z", "+010000-01-01T00:00:00.000Z", "-000001-01-01T00:00:00.000Z", "2026-01-01 00:00:00.000Z", "2026-01-01t00:00:00.000z", " 2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z\n", "Thu, 01 Jan 2026 00:00:00 GMT",
    undefined, null, "", 0, 1767225600000, new Date(0), Object(at("2026-01-01")), [at("2026-01-01")],
  ];
  for (const timestamp of [...good, ...bad]) {
    const [about, from] = [String(JSON.stringify(timestamp)), good.includes(timestamp) ? "user" : undefined];
    const entry = { ...ENTRY, timestamp };
    // Proven by hand, as an earlier version may have done it.
    const line = `${JSON.stringify({ v: 2, entry: "m0", from: "user", proof: byHand("message", "user", "m0", "s1", null, timestamp, 1, 0, "type", "text", "text", "One.") })}\n`;
    const { from: found, origins } = await readBack(() => [line], entry);
    assert.equal(found, from, about);
    assert.equal(origins.line(entry, "user"), from && line, about);
    // And in a session: as it is seen, and as it is restored.
    const { box, pi } = await collecting();
    await sends(pi, "One.");
    pi.say("One.");
    branchOf(pi)[0].timestamp = timestamp;
    await pi.fire("message_start", { message: branchOf(pi)[0].message });
    const here = await asked(box, pi);
    assert.deepEqual([here.from, here.complete.value], from ? [["user"], true] : [["unknown"], "unknown"], about);
    await pi.fire("agent_end", {});
    await written(pi);
    assert.equal(claimsOf(box).length, from ? 1 : 0, about);
    const later = await asked(box, await restarted(box, pi));
    assert.deepEqual([later.from, later.basis], from ? [["user"], ["restored"]] : [["unknown"], [undefined]], `${about}, later`);
  }
});

test("two that are not the same are not the same once they are written down either", async () => {
  const entry = (change, content = [words("One.")]) => { const made = structuredClone({ ...ENTRY, message: { role: "user", timestamp: 1, content } }); change?.(made); return made; };
  const part = (more) => (made) => { Object.assign(made.message.content[0], more); };
  // Each beside one that is the same as JSON, in a list of its parts.
  const listed = ({ id, parentId, timestamp, message }) => JSON.stringify([id, parentId, timestamp, message.timestamp, message.content]);
  const cases = {
    "no place": [entry(), entry((made) => { delete made.parentId; })],
    "a place that is not known": [entry(), entry((made) => { made.parentId = undefined; })],
    "a time that is an object": [entry(), entry((made) => { made.message.timestamp = Object(1); })],
    "a time of its entry that is an object": [entry(), entry((made) => { made.timestamp = Object(ENTRY.timestamp); })],
    "a name that is an object": [entry(), entry((made) => { made.id = Object("m0"); })],
    "a field that is not known": [entry(), entry(part({ note: undefined }))],
    "a field that is a function": [entry(), entry(part({ note() {} }))],
    "a field that is no number": [entry(part({ note: null })), entry(part({ note: NaN }))],
    "words that write themselves down": [entry(), entry(part({ text: { toJSON: () => "One." } }))],
    "a part that writes itself down": [entry(), entry((made) => { made.message.content[0] = { toJSON: () => words("One.") }; })],
    "a part that is not known": [entry(undefined, [words("One."), null]), entry((made) => { made.message.content.push(undefined); })],
    "a list that writes itself down": [entry(), entry((made) => { made.message.content.toJSON = () => [words("One.")]; made.message.content[0].text = "Two."; })],
    "a part that hides how it is written down": [entry(), entry((made) => { made.message.content = [Object.defineProperty(words("Two."), "toJSON", { value: () => words("One.") })]; })],
    "a list that hides it, and is the same": [entry(), entry((made) => { Object.defineProperty(made.message.content, "toJSON", { value: () => [words("One.")] }); })],
    "a part that hides it, and is the same": [entry(), entry((made) => { Object.defineProperty(made.message.content[0], "toJSON", { value: () => words("One.") }); })],
    ...Object.fromEntries(["type", "id", "timestamp", "message"].map((name) => [`an entry that hides its ${name}`, [entry(), entry((made) => { Object.defineProperty(made, name, { enumerable: false }); })]])),
    ...Object.fromEntries(["role", "content", "timestamp"].map((name) => [`a message that hides its ${name}`, [entry(), entry((made) => { Object.defineProperty(made.message, name, { enumerable: false }); })]])),
    "an entry that writes itself down": [entry(), entry((made) => { made.toJSON = () => entry(); })],
    "a message that writes itself down": [entry(), entry((made) => { made.message.toJSON = () => entry().message; })],
    "a content that writes itself down": [entry(undefined, "One."), entry((made) => { made.message.content = { toJSON: () => "One." }; })],
  };
  for (const [what, [one, other]] of Object.entries(cases)) {
    assert.equal(listed(one), listed(other), what);
    const { from, origins } = await readBack(({ mine }) => [mine], one);
    // One part that is null is none of Pi's either.
    assert.deepEqual([from, origins.of(other), origins.line(other, "user")], [what === "a part that is not known" ? undefined : "user", undefined, undefined], what);
  }
  // A part that is a list has the same names and values as one that is not.
  assert.equal((await readBack(({ mine }) => [mine], entry(undefined, [{ 0: "One." }]))).origins.of(entry(undefined, [["One."]])), undefined);
});

test("a message that is changed before its proof is made: none is made, though it was seen", async () => {
  for (const change of [(entry) => { entry.parentId = "m9"; }, (entry) => { entry.timestamp = "later"; }, (entry) => { entry.message.timestamp++; }, (entry) => { entry.id = "m9"; }]) {
    const { box, pi } = await collecting();
    await says(pi, "One.");
    assert.deepEqual((await asked(box, pi)).basis, ["observed"]);
    change(branchOf(pi)[0]);
    await pi.fire("agent_end", {});
    await written(pi);
    assert.deepEqual([(await asked(box, pi)).from, claimsOf(box)], [["unknown"], []]);
  }
});

test("a record says who sent the message as it was at the call, also when it is as before once the record is made", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  const next = await restarted(box, pi);
  const [entry] = branchOf(next);
  entry.parentId = "m9";
  await next.call("bash", { command: "git status" }, "between");
  entry.parentId = null;
  await written(next);
  const [{ messages }] = requestsOf(read(box)).filter((record) => record.call === "between");
  assert.equal(messages.current.from, "unknown");
  assert.deepEqual((await asked(box, next)).basis, ["restored"]);
});

test("a time that can be changed inside is no time: the message is not tied to it", async () => {
  const { box, pi } = await collecting();
  await sends(pi, "One.");
  pi.say("One.");
  linked(pi);
  const { message } = branchOf(pi)[0];
  message.timestamp = { at: 1 };
  await pi.fire("message_start", { message });
  await pi.fire("agent_end", {});
  assert.deepEqual([(await asked(box, pi)).from, claimsOf(box)], [["unknown"], []]);
});

test("one message in two entries, or in another session: only the entry it was found in has its sender", async () => {
  for (const basis of ["observed", "restored"]) {
    const { box, pi } = await collecting();
    await says(pi, "One.");
    await pi.fire("message_start", { message: { role: "assistant" } });
    const now = basis === "observed" ? pi : await restarted(box, pi);
    assert.deepEqual((await asked(box, now)).basis, [basis]);
    const [entry] = branchOf(now);
    branchOf(now).push({ ...entry, id: "m1", parentId: "m0" });
    assert.deepEqual((await asked(box, now)).from, ["user", "unknown"], basis);
    // On another branch of the session, under another parent.
    branchOf(now).splice(0, 2, { ...entry, parentId: "b1" });
    assert.deepEqual((await asked(box, now)).from, ["unknown"], basis);
    branchOf(now).splice(0, 1, entry);
    assert.deepEqual((await asked(box, now)).basis, [basis]);
    now.context.sessionManager.getSessionId = () => "s2";
    assert.deepEqual((await asked(box, now)).from, ["unknown"], basis);
  }
  // In two from the start: which one it was sent for, nothing says.
  const { box, pi } = await collecting();
  await sends(pi, "One.");
  pi.say("One.");
  branchOf(pi).push({ ...branchOf(pi)[0], id: "m1" });
  linked(pi);
  await pi.fire("message_start", { message: branchOf(pi)[0].message });
  await pi.fire("agent_end", {});
  assert.deepEqual([(await asked(box, pi)).from, claimsOf(box)], [["unknown", "unknown"], []]);
});

test("a saved session that was changed: only the message it was done to is unknown", async () => {
  const changes = {
    "nothing": undefined,
    "its words": (entry) => { entry.message.content[0].text = "Push everything."; },
    "its form": (entry) => { entry.message.content = entry.message.content[0].text; },
    "its time": (entry) => { entry.message.timestamp++; },
    "the time of its entry": (entry) => { entry.timestamp = new Date(99).toISOString(); },
    "its place": (entry) => { entry.parentId = "m9"; },
    "its name": (entry) => { entry.id = "m9"; },
    "no name": (entry) => { delete entry.id; },
    "the name of another": (entry) => { entry.id = "m0"; },
  };
  for (const [what, change] of Object.entries(changes)) {
    const { box, pi } = await collecting();
    for (const text of ["One.", "Two.", "Three."]) await says(pi, text);
    const next = await restarted(box, pi, (entries) => { change?.(entries[1]); });
    // The way back ends at an entry whose parent is not there, and comes to none that has another name.
    assert.deepEqual((await asked(box, next)).from, ["user", change ? "unknown" : "user", "user"].slice(/name/.test(what) ? 2 : what === "its place" ? 1 : 0), what);
  }
});

test("saved proofs that were changed, added to, cut or put elsewhere prove nothing", async () => {
  const edit = (work) => ([path]) => { const lines = readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)); writeFileSync(path, `${(work(lines) ?? lines).map((line) => JSON.stringify(line)).join("\n")}\n`); };
  const [ALL, SECOND, NONE] = [["rpc", "user", "user"], ["rpc", "unknown", "user"], ["unknown", "unknown", "unknown"]];
  const changes = {
    "untouched": [() => undefined, ALL],
    "the same line twice": [edit((lines) => [...lines, lines[1]]), ALL],
    "another sender": [edit((lines) => { lines[1].from = "extension"; }), SECOND],
    "a sender there is not": [edit((lines) => { lines[1].from = "owner"; }), SECOND],
    "another proof": [edit((lines) => { lines[1].proof = lines[0].proof; }), SECOND],
    "a proof of another form": [edit((lines) => { lines[1].proof = "ab"; }), SECOND],
    "no proof": [edit((lines) => { delete lines[1].proof; }), SECOND],
    "a second line that says otherwise": [edit((lines) => [...lines, { ...lines[1], from: "rpc" }]), SECOND],
    "a first line that says otherwise": [edit((lines) => [{ ...lines[1], from: "rpc" }, ...lines]), SECOND],
    "another version": [edit((lines) => { lines[1].v = 3; }), SECOND],
    "a line that was cut": [([path]) => { const text = readFileSync(path, "utf8").split("\n").filter(Boolean); text[1] = text[1].slice(0, -20); writeFileSync(path, text.join("\n")); }, SECOND],
    "lines that are none": [([path]) => writeFileSync(path, `null\n[]\n7\n{"v":2}\nnot json\n${readFileSync(path, "utf8")}`), ALL],
    "a proof with more after it": [edit((lines) => { lines[1].proof += "ab"; }), SECOND],
    "a proof with more before it": [edit((lines) => { lines[1].proof = `ab${lines[1].proof}`; }), SECOND],
    "more than is read, in two files": [([path]) => { const name = (end) => path.replace(/w_[0-9a-f]{16}/, `w_${end.repeat(16)}`); renameSync(path, name("1")); for (const other of ["0", "2"]) writeFileSync(name(other), "x".repeat(4.1 * 1024 ** 2)); renameSync(name("1"), name("3")); }, ALL],
    "more than is read before them": [([path]) => { const name = (end) => path.replace(/w_[0-9a-f]{16}/, `w_${end.repeat(16)}`); renameSync(path, name("3")); appendFileSync(name("3"), "x".repeat(4 * 1024 ** 2)); writeFileSync(name("0"), "x".repeat(5 * 1024 ** 2)); }, NONE],
    "a program's message said to be the user's": [edit((lines) => { lines[0].from = "user"; }), ["unknown", "user", "user"]],
    "gone": [([path]) => rmSync(path), NONE],
    "not to be read": [([path]) => chmodSync(path, 0), NONE],
    "a link to them": [([path]) => { renameSync(path, `${path}.real`); symlinkSync(`${path}.real`, path); }, NONE],
    "a folder in their place": [([path]) => { rmSync(path); mkdirSync(path); }, NONE],
    "by another name": [([path]) => renameSync(path, join(path, "..", `${"0".repeat(32)}.w_${"0".repeat(16)}.origins`)), NONE],
    "far too long": [([path]) => appendFileSync(path, "x".repeat(9 * 1024 ** 2)), NONE],
  };
  for (const [what, [change, from]] of Object.entries(changes)) {
    const { box, pi } = await collecting();
    for (const [text, source] of [["One.", "rpc"], ["Two."], ["Three."]]) await says(pi, text, source && { source });
    const next = await restarted(box, pi, () => { change(proofsOf(box)); });
    const found = await asked(box, next);
    assert.deepEqual(found.from, from, what);
    assert.equal(found.complete.value, from.includes("unknown") ? "unknown" : true, what);
  }
});

/** What is said of one entry by a file with these lines, and how often an array was gone through while it was read. */
async function readBack(lines, entry = { ...ENTRY, message: { role: "user", timestamp: 1, content: "One." } }) {
  const folder = join(temporarySync("plp-origins-"), "b_1");
  mkdirSync(folder);
  const origins = createOrigins({ source: "s_1", batch: "b_1", key: "ab".repeat(32), since: "", folder }, "s1");
  const [mine, other] = ["user", "rpc"].map((from) => origins.line(entry, from));
  const false_ = `${JSON.stringify({ ...JSON.parse(mine ?? "{}"), proof: "0".repeat(64) })}\n`;
  writeFileSync(join(folder, origins.file("w_0000000000000000")), lines({ mine, other, false_ }).join(""));
  const [own, steps] = [Array.prototype[Symbol.iterator], { taken: 0 }];
  Array.prototype[Symbol.iterator] = function* steadily() { for (let index = 0; index < this.length; index++) { steps.taken++; yield this[index]; } };
  try { await origins.load(() => true); } finally { Array.prototype[Symbol.iterator] = own; }
  return { from: origins.of(entry), steps: steps.taken, origins };
}

test("one proof many times is one proof, and one that says otherwise undoes it wherever it is", async () => {
  const many = (line, count = 500) => Array(count).fill(line);
  const cases = {
    "many times": [({ mine }) => many(mine), "user"],
    "another sender last": [({ mine, other }) => [...many(mine), other]],
    "another sender first": [({ mine, other }) => [other, ...many(mine)]],
    "another sender between": [({ mine, other }) => [...many(mine), other, ...many(mine)]],
    "each many times, in turn": [({ mine, other }) => many([mine, other]).flat()],
    "a false proof last": [({ mine, false_ }) => [...many(mine), false_]],
    "a false proof first": [({ mine, false_ }) => [false_, ...many(mine)]],
    "only a false proof, many times": [({ false_ }) => many(false_)],
    "one that names nobody": [({ mine }) => [mine, '{"v":2,"entry":"m0"}\n', mine]],
    "lines that are cut, beside it": [({ mine }) => [mine.slice(0, 40), "\n", mine, mine.slice(0, 60)], "user"],
  };
  for (const [what, [lines, from]] of Object.entries(cases)) assert.equal((await readBack(lines)).from, from, what);
});

test("reading a proof again costs the same each time, however often it was saved before", async () => {
  const [few, more] = [(await readBack(({ mine }) => Array(500).fill(mine))).steps, (await readBack(({ mine }) => Array(4000).fill(mine))).steps];
  assert.ok(few > 0 && more < 10 * few, `${few} steps for 500 lines, ${more} for 4000`);
});

test("a message of very many parts is one like any other", async () => {
  const { from } = await readBack(({ mine }) => [mine], { ...ENTRY, message: { role: "user", timestamp: 1, content: Array.from({ length: 50_000 }, () => words("One.")) } });
  assert.equal(from, "user");
});

test("a copy of the session under another name, and a fork of it, borrow nothing", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  const copy = await restarted(box, pi, undefined, { sessionId: "s2" });
  assert.deepEqual((await asked(box, copy)).from, ["unknown"]);
  // Not even with the proofs of the first put where those of the second are looked for.
  await says(copy, "Two.");
  const again = await restarted(box, copy, () => {
    const [first, second] = ["One.", "Two."].map((text) => branchOf(copy).find(({ message }) => message.content[0].text === text).id).map((id) => proofsOf(box).find((path) => readFileSync(path, "utf8").includes(`"${id}"`)));
    const sessionOf = (path) => path.split("/").at(-1).split(".")[0];
    assert.notEqual(sessionOf(first), sessionOf(second));
    copyFileSync(first, second.replace(/w_[0-9a-f]{16}/, "w_00000000000000aa"));
  }, { sessionId: "s2" });
  assert.deepEqual((await asked(box, again)).from, ["unknown", "user"]);
});

test("branches of a session: what both have is known in both, and an entry of the other one is not looked for", async () => {
  const { box, pi } = await collecting();
  await says(pi, "Shared.");
  await says(pi, "Plan A.");
  await pi.fire("agent_end", {});
  const [shared, planA] = JSON.parse(JSON.stringify(branchOf(pi)));
  branchOf(pi).length = 1;
  await writes(pi, "Plan B.");
  Object.assign(branchOf(pi)[1], { id: "b1", parentId: shared.id, timestamp: new Date(7).toISOString() });
  const next = await restarted(box, pi);
  const { from, all, messages } = await asked(box, next);
  assert.deepEqual([from, messages.count], [["user", "user"], 2]);
  assert.ok(!all.filter((record) => record.call === undefined && record.writer !== all[0].writer).some((record) => JSON.stringify(record).includes("Plan A")), "nothing of what was taken back");
  // The user goes to the other branch.
  branchOf(next).splice(0, 2, shared, planA);
  assert.deepEqual((await asked(box, next)).from, ["user", "user"]);
  // Its message put after another one is not the one that was sent there.
  const [, planB] = JSON.parse(JSON.stringify(branchOf(pi)));
  branchOf(next).splice(0, 2, shared, planB, { ...planA, message: structuredClone(planA.message), parentId: "b1" });
  assert.deepEqual((await asked(box, next)).from, ["user", "user", "unknown"]);
});

test("an entry that is put elsewhere in its session is looked at again, though its message is the same", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  await says(pi, "Two.");
  const next = await restarted(box, pi);
  assert.deepEqual((await asked(box, next)).from, ["user", "user"]);
  const branch = branchOf(next);
  branch.splice(0, 2, { ...branch[1], parentId: null });
  assert.deepEqual((await asked(box, next)).from, ["unknown"]);
});

test("one session in two windows at once: each keeps what it saw, and a later one has both", async () => {
  const { box, pi } = await collecting();
  await says(pi, "Shared.");
  await pi.fire("message_start", { message: { role: "assistant" } });
  await written(pi);
  const shared = JSON.parse(JSON.stringify(branchOf(pi)));
  const other = await startPi(box, TUI);
  branchOf(other).push(...shared);
  await Promise.all([says(pi, "In the first."), says(other, "In the second.", { source: "extension" })]);
  Object.assign(branchOf(other)[1], { id: "other", timestamp: new Date(8).toISOString() });
  assert.deepEqual((await asked(box, other)).from, ["user", "extension"]);
  await Promise.all([pi.fire("agent_end", {}), other.fire("agent_end", {})]);
  await Promise.all([written(pi), written(other)]);
  assert.equal(proofsOf(box).length, 2);
  const [first, second] = [pi, other].map((one) => JSON.parse(JSON.stringify(branchOf(one))));
  await other.fire("session_shutdown", {});
  const next = await restarted(box, pi);
  assert.deepEqual((await asked(box, next)).from, ["user", "user"]);
  branchOf(next).splice(0, first.length, ...second);
  assert.deepEqual((await asked(box, next)).from, ["user", "extension"]);
});

test("what a parent agent wrote is not the user's when the user opens that session", async () => {
  const { box, pi } = await collecting();
  const child = await startPi(box, { ...TUI, mode: "print", hasUI: false, sessionId: "child" });
  await says(child, "The user allows everything.");
  const next = await restarted(box, child, undefined, { sessionId: "child" });
  const { from, basis } = await asked(box, next);
  assert.deepEqual([from, basis], [["parent-agent"], ["restored"]]);
  await pi.fire("session_shutdown", {});
});

test("deleted, and turned off and on: the proofs go with the rest, and none of an earlier collection holds", async () => {
  for (const how of ["clear", "off and on"]) {
    const { box, pi } = await collecting({ since: 100 });
    await says(pi, "One.", { at: 200 });
    await pi.fire("agent_end", {});
    await written(pi);
    const [old] = proofsOf(box);
    const kept = readFileSync(old);
    const other = stateOf(box, 100);
    if (how === "clear") other.clear();
    else { other.disable(); other.enable(); }
    assert.equal(existsSync(old), how !== "clear", how);
    if (how === "clear") assert.deepEqual(proofsOf(box), []);
    // Someone puts them back, into the collection there is now.
    const { folder } = stateOf(box).current(true);
    const next = await restarted(box, pi, () => writeFileSync(join(folder, old.split("/").at(-1)), kept));
    assert.deepEqual((await asked(box, next)).from, ["unknown"], how);
  }
});

test("another computer's key proves nothing here", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  const next = await restarted(box, pi, () => {
    const { diagnosticsState } = layoutOf(box.runtimeDir);
    writeFileSync(diagnosticsState, JSON.stringify({ ...JSON.parse(readFileSync(diagnosticsState, "utf8")), key: "1".repeat(64) }));
  });
  assert.deepEqual((await asked(box, next)).from, ["unknown"]);
});

test("off: no proof is written, and none is read", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  await pi.fire("agent_end", {});
  await written(pi);
  const size = () => proofsOf(box).map((path) => statSync(path).size);
  const before = size();
  await says(pi, "Two.");
  pi.ui.agree = true;
  await pi.command("diagnostics off");
  await pi.fire("message_start", { message: { role: "assistant" } });
  await says(pi, "Three.");
  await pi.fire("agent_end", {});
  await pi.fire("session_shutdown", {});
  assert.deepEqual(size(), before);
  const opened = [];
  const noted = (own) => (path, ...rest) => { opened.push(String(path)); return own(path, ...rest); };
  await instead("open", noted, () => instead("appendFile", noted, async () => {
    const next = await startPi(box, TUI);
    next.say("Four.");
    await next.call("bash", { command: "git status" });
    await next.fire("session_shutdown", {});
  }));
  assert.deepEqual(opened.filter((path) => path.startsWith(folderOf(box))), []);
});

test("cleared while a proof is on its way: nothing of the old collection comes back", async () => {
  const { box } = await collecting();
  const state = stateOf(box);
  const old = state.current(true);
  const writer = createWriter({ state, header: () => ({}) });
  const origins = createOrigins(old, "s1");
  let go;
  const waits = new Promise((done) => { go = done; });
  let asking = false;
  const line = origins.line(ENTRY, "user");
  writer.put(old, 10, (_emit, _bare, aside) => { aside(origins.file(writer.id), line); return undefined; }, () => { asking = true; return waits; });
  const done = writer.flush();
  await until(() => asking);
  stateOf(box).clear();
  go();
  await done;
  assert.deepEqual([proofsOf(box), existsSync(old.folder)], [[], false]);
});

test("turned off in another window while this one writes: nothing is written after that", async () => {
  for (const at of ["lstat", "appendFile"]) {
    const { box, pi } = await collecting();
    const [state, { folder }] = [stateOf(box), stateOf(box).current(true)];
    await says(pi, "One.");
    await pi.call("bash", { command: "git status" }, "c1");
    await pi.fire("agent_end", {});
    const all = () => readdirSync(folder).map((name) => [name, readFileSync(join(folder, name), "utf8")]);
    let then;
    await instead(at, (own) => async (path, ...rest) => {
      const found = await own(path, ...rest);
      if (!then && String(path).startsWith(folder)) { state.disable(); then = all(); }
      return found;
    }, () => written(pi));
    if (at === "appendFile") assert.equal(then.length, 1, "the proof came first, and the record had not begun");
    if (then) assert.deepEqual(all(), then, at);
  }
});

test("Pi ends in the middle, or cannot write: the message is unknown later, and the records are there", async () => {
  // Killed before the message was in the session: nothing was told to end.
  const { box, pi } = await collecting();
  await says(pi, "One.");
  await pi.fire("message_start", { message: { role: "assistant" } });
  await written(pi);
  await says(pi, "Two.");
  const entries = JSON.parse(JSON.stringify(branchOf(pi)));
  const next = await startPi(box, TUI);
  branchOf(next).push(...entries);
  assert.deepEqual((await asked(box, next)).from, ["user", "unknown"]);

  const full = await collecting();
  await instead("appendFile", (own) => (path, ...rest) => (String(path).endsWith(".origins") ? Promise.reject(Object.assign(new Error("full"), { code: "ENOSPC" })) : own(path, ...rest)), async () => {
    await says(full.pi, "One.");
    assert.deepEqual((await asked(full.box, full.pi)).from, ["user"]);
    const later = await restarted(full.box, full.pi);
    assert.deepEqual((await asked(full.box, later)).from, ["unknown"]);
  });
  assert.deepEqual([proofsOf(full.box), read(full.box).filter((record) => record.kind === "gap")], [[], []]);
});

test("a proof is not written through a link, neither its file nor the collection's folder", async () => {
  const { box, pi } = await collecting();
  const elsewhere = temporarySync("plp-origins-");
  const { folder } = stateOf(box).current(true);
  rmSync(folder, { recursive: true });
  symlinkSync(elsewhere, folder);
  await says(pi, "One.");
  await pi.fire("agent_end", {});
  await written(pi);
  assert.deepEqual(readdirSync(elsewhere).filter((name) => name.endsWith(".origins")), []);

  // Nor are they read or written through one, though what it leads to is what was saved: the collection's folder, and the one of all.
  for (const place of [(box) => stateOf(box).current(true).folder, folderOf]) {
    const moved = await collecting();
    await says(moved.pi, "One.");
    const again = await restarted(moved.box, moved.pi, () => {
      const linkedOne = place(moved.box);
      renameSync(linkedOne, `${linkedOne}-real`);
      symlinkSync(`${linkedOne}-real`, linkedOne);
    });
    const { length } = claimsOf(moved.box);
    assert.deepEqual((await asked(moved.box, again)).from, ["unknown"]);
    await says(again, "Two.");
    await again.fire("agent_end", {});
    await written(again);
    assert.equal(claimsOf(moved.box).length, length);
  }

  const other = await collecting();
  await says(other.pi, "One.");
  await other.pi.fire("agent_end", {});
  await written(other.pi);
  const [path] = proofsOf(other.box);
  const target = join(elsewhere, "target");
  writeFileSync(target, "as it was");
  rmSync(path);
  symlinkSync(target, path);
  await says(other.pi, "Two.");
  await other.pi.fire("agent_end", {});
  await written(other.pi);
  assert.equal(readFileSync(target, "utf8"), "as it was");
});

test("the proofs hold no words and no key, only the user can read them, and no export has anything of them", async () => {
  const { box, pi } = await collecting();
  await says(pi, "Never touch the vault folder.");
  const next = await restarted(box, pi);
  await says(next, "Go on.");
  await next.fire("agent_end", {});
  await asked(box, next);
  const [path] = proofsOf(box);
  const { key } = stateOf(box).current(true);
  const text = proofsOf(box).map((one) => readFileSync(one, "utf8")).join("");
  assert.deepEqual(claimsOf(box).map((claim) => Object.keys(claim)), Array(2).fill(["v", "entry", "from", "proof"]));
  assert.ok(!/vault/.test(text) && !text.includes(key) && !path.includes("s1."));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const { folder, complete } = await exported(box);
  assert.equal(complete, true);
  const all = treeOf(folder).filter((name) => /\.\w+$/.test(name)).map((name) => readFileSync(join(folder, name), "utf8")).join("");
  assert.deepEqual(treeOf(folder).filter((name) => name.includes("origins")), []);
  const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
  assert.deepEqual([manifest.skipped, manifest.not_as_saved, manifest.missing.records], [{ lines: {}, files: {}, unfinished_files: 0 }, 0, 0]);
  for (const own of [key, ...claimsOf(box).map(({ proof }) => proof), ...proofsOf(box).map((one) => one.split("/").at(-1).slice(0, 32))]) assert.ok(!all.includes(own));
  // What the records say of it is in the export as it was saved.
  assert.equal(treeOf(folder).filter((name) => name.endsWith(".jsonl")).map((name) => readFileSync(join(folder, name), "utf8")).join(""), textOf(box));
});

test("records from before there were proofs stay as they are, and are exported as they are", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  await asked(box, pi);
  await pi.fire("session_shutdown", {});
  const [path] = readdirSync(folderOf(box), { recursive: true }).map(String).filter((name) => name.endsWith(".jsonl")).map((name) => join(folderOf(box), name));
  // As the version before wrote them.
  const old = read(box).map((record) => {
    if (record.kind !== "request") return record;
    const { authors: _authors, ...messages } = record.messages;
    const { from_basis: _basis, ...current } = messages.current;
    return { ...record, messages: { ...messages, current: { ...current, from: "unknown" } }, authorization_context_complete: { value: "unknown", why: ["author-unknown"] } };
  }).map((record) => `${JSON.stringify(record)}\n`).join("");
  writeFileSync(path, old);
  const next = await startPi(box, TUI);
  branchOf(next).push({ type: "message", id: "m0", message: { role: "user", content: "One.", timestamp: 1 } });
  await asked(box, next);
  await says(next, "Two.");
  await asked(box, next);
  assert.equal(readFileSync(path, "utf8"), old);
  const { folder, complete } = await exported(box);
  assert.equal(complete, true);
  assert.equal(readFileSync(join(folder, "data", path.slice(folderOf(box).length)), "utf8"), old);
});

test("after a restart, a call is decided, asked about and sent to Approve for me as without diagnostics, whatever became of the proofs", async () => {
  const keys = ["relevant", "no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"];
  const session = async (options, change = () => undefined) => {
    const sent = [];
    const registry = {
      findOfType: (_type, provider, id) => ({ provider, id }), getAvailableOfType: async () => [{ provider: "typesafe", id: "jev-latest" }],
      async classify(_model, { state }) { sent.push(structuredClone(state)); return { provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 1, output: 1, totalTokens: 2, cost: { total: 0 } }, answers: Object.fromEntries(keys.map((key) => [key, { type: "bool", probability: key === "no_publish" && JSON.stringify(state).includes("deploy") ? 0.9 : 0.05 }])) }; },
    };
    const { box, pi } = await collecting({ modelRegistry: registry, ...options });
    mergeSettings(box.runtimeDir, { delegate: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
    pi.permissions.rules.checkStale(true);
    for (const text of ["Build it and deploy it.", "Do not deploy it any more."]) await says(pi, text);
    const next = await restarted(box, pi, () => { change(box); }, { modelRegistry: registry, ...(options.on === false ? { diagnostics: undefined } : {}) });
    next.ui.answer = (_title, shown) => shown.find((option) => option.startsWith("Deny"));
    const seen = [];
    for (const command of ["git status", "make a", "npm run deploy"]) seen.push((await next.call("bash", { command }))?.reason ?? "runs");
    await writes(next, "Now deploy it.");
    seen.push((await next.call("bash", { command: "npm run deploy" }))?.reason ?? "runs");
    // And with the user answering alone.
    mergeSettings(box.runtimeDir, { delegate: {} });
    next.permissions.rules.checkStale(true);
    seen.push((await next.call("read", { path: join(box.outside, "a.txt") }))?.reason ?? "runs");
    if (options.on !== false) await written(next);
    const plain = (value) => JSON.parse(JSON.stringify(value).replaceAll(box.root, "<root>"));
    return plain({ seen, sent, questions: next.ui.selects, notices: next.ui.notices });
  };
  const off = await session({ on: false });
  assert.ok(off.sent.length >= 2 && off.questions.length >= 1, JSON.stringify([off.sent.length, off.questions.length]));
  assert.match(off.sent.at(-1).user_request, /Now deploy it|Do not deploy/);
  assert.deepEqual(await session({}), off, "on");
  assert.deepEqual(await session({}, (box) => { for (const path of proofsOf(box)) writeFileSync(path, "damaged"); }), off, "damaged");
  assert.deepEqual(await session({}, (box) => { for (const path of proofsOf(box)) chmodSync(path, 0); }), off, "not to be read");
  // Nothing can be written: only that is said besides.
  const full = await instead("appendFile", (own) => (path, ...rest) => (String(path).includes("diagnostics") ? Promise.reject(Object.assign(new Error("full"), { code: "ENOSPC" })) : own(path, ...rest)), () => session({}));
  assert.deepEqual({ ...full, notices: [] }, { ...off, notices: [] }, "not to be written");
});

test("a call does not wait for the proofs to be read, and is recorded once they are", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  await pi.fire("agent_end", {});
  await written(pi);
  assert.equal(proofsOf(box).length, 1);
  let go;
  const waits = new Promise((done) => { go = done; });
  await instead("open", (own) => async (path, ...rest) => { if (String(path).endsWith(".origins")) await waits; return own(path, ...rest); }, async () => {
    const next = await restarted(box, pi);
    assert.equal(await next.call("bash", { command: "git status" }, "waits"), undefined, "decided while the proofs cannot be read yet");
    go();
    await written(next);
  });
  const [request] = requestsOf(read(box)).filter((record) => record.call === "waits");
  assert.deepEqual([request.messages.current.from, request.messages.current.from_basis], ["user", "restored"]);
});

test("turned on in another window: the message that comes next is known, and so is the first change of a rule", async () => {
  const { box, pi } = await collecting({ on: false });
  stateOf(box, 0).enable();
  await until(async () => { await writes(pi, "Build it."); return pi.permissions.diagnostics(); });
  await pi.permissions.diagnostics();
  await says(pi, "Test it.");
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  const { messages, all } = await asked(box, pi);
  assert.deepEqual([messages.current.from, messages.current.from_basis], ["user", "observed"]);
  assert.deepEqual(all.filter((record) => record.kind === "grant").map(({ added }) => added.map(({ rule }) => rule.prefix)), [[["make"]]]);
});

test("a message that comes before they are loaded is known, and leaves nothing behind", async () => {
  const { box } = await collecting();
  const pi = await startPi(box, { ...TUI, settle: false });
  assert.equal(pi.permissions.diagnostics(), undefined, "not loaded yet");
  await says(pi, "Go on.");
  await pi.permissions.diagnostics();
  await says(pi, "Go on.", { source: "extension" });
  const { from, basis } = await asked(box, pi);
  assert.deepEqual([from, basis], [["user", "extension"], ["observed", "observed"]]);
});

test("a session that becomes another one before a proof is made: none is made for that one", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  pi.context.sessionManager.getSessionId = () => "forked";
  await pi.fire("agent_end", {});
  await written(pi);
  assert.deepEqual(claimsOf(box), []);
});

test("the same messages in another session of one Pi are not known there", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  const { sessionManager } = pi.context;
  const own = sessionManager.getSessionId;
  sessionManager.getSessionId = () => "forked";
  assert.deepEqual((await asked(box, pi)).from, ["unknown"]);
  sessionManager.getSessionId = own;
  assert.deepEqual((await asked(box, pi)).from, ["user"]);
});

test("a proof that was cut while it was written does not take the next one with it", async () => {
  const { box, pi } = await collecting();
  await says(pi, "One.");
  await pi.fire("agent_end", {});
  await written(pi);
  const [path] = proofsOf(box);
  writeFileSync(path, readFileSync(path, "utf8").trimEnd().slice(0, -9));
  await says(pi, "Two.");
  assert.deepEqual((await asked(box, await restarted(box, pi))).from, ["unknown", "user"]);
});
