// Pi's session files as sync reads and merges them: the union of two copies' lines, never one dropped, in an order the
// lines alone decide, ending at the entry Pi continues from. What Pi makes of a merged file is asked of Pi itself.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import { canonicalText, describeSession, folderOf, keyOf, mergeSessions, readAt, readSession, sessionKey, timeOfFile } from "../sessions.ts";
import { temporarySync } from "../../../test/support/temporary.mjs";

const at = (second) => Date.UTC(2026, 11, 1, 0, 0, second);
const T = (second) => new Date(at(second)).toISOString();
const ID = "01a2c0de-0000-7000-8000-000000000001";
const header = { type: "session", version: 3, id: ID, timestamp: T(0), cwd: "/work/project" };
const msg = (id, parentId, second, role = "user") => ({ type: "message", id, parentId, timestamp: T(second), message: { role, content: [{ type: "text", text: id }], timestamp: at(second) } });
const label = (id, parentId, second, targetId, name) => ({ type: "label", id, parentId, timestamp: T(second), targetId, label: name });
const summary = (id, parentId, second, fromId) => ({ type: "branch_summary", id, parentId, timestamp: T(second), fromId, summary: `left ${fromId}` });
const compaction = (id, parentId, second, firstKeptEntryId) => ({ type: "compaction", id, parentId, timestamp: T(second), summary: "earlier", firstKeptEntryId, tokensBefore: 1000 });
const text = (...entries) => [header, ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
const read = (fileText) => { const got = readSession(fileText); assert.ok(got.ok, got.why); return got.session; };
const merge = (a, b) => mergeSessions(read(a), read(b));
const order = (merged) => merged.session.entries.map((entry) => entry.id);
/** Whether a merge brings nothing to the first copy: the same lines, or lines only the second lacks. */
const nothingNew = (merged) => merged.do === "same" || (merged.do === "merge" && !merged.newHere);

/** What Pi makes of a session file: the entry it continues from, its labels, the messages it sends. */
function inPi(fileText, id = ID) {
  const dir = temporarySync("sessions-");
  const file = join(dir, `2026-12-01T00-00-00-000Z_${id}.jsonl`);
  writeFileSync(file, fileText);
  const session = SessionManager.open(file, dir);
  return { leaf: session.getLeafId(), label: (id) => session.getLabel(id), said: session.buildSessionContext().messages.map((one) => (Array.isArray(one.content) ? one.content[0].text : one.summary ?? one.role)) };
}

/** Both ways round, the same bytes; and merged again with either side, the same bytes again and nothing new for it. */
function settled(a, b) {
  const one = merge(a, b);
  const other = merge(b, a);
  assert.equal(one.do, "merge");
  assert.equal(other.text, one.text);
  for (const side of [a, b]) {
    // A side that has every line already is the same copy; one that lacks some gets these bytes again.
    const again = mergeSessions(one.session, read(side));
    assert.ok(nothingNew(again));
    if (again.do === "merge") assert.equal(again.text, one.text);
  }
  assert.equal(mergeSessions(one.session, read(one.text)).do, "same");
  assert.deepEqual(read(one.text), one.session);
  return one;
}

const a1 = msg("a1", null, 1), a2 = msg("a2", "a1", 2, "assistant"), a3 = msg("a3", "a2", 3), a4 = msg("a4", "a3", 4, "assistant");

test("a copy that has more lines than the other gives them to it, either way round, and Pi continues from its end", () => {
  const short = text(a1, a2), long = text(a1, a2, a3, a4);
  const pushed = merge(long, short);
  assert.deepEqual([pushed.newHere, pushed.newThere], [false, true]);
  const pulled = merge(short, long);
  assert.deepEqual([pulled.newHere, pulled.newThere], [true, false]);
  assert.equal(pulled.text, long);
  assert.equal(pushed.text, long);
  assert.equal(inPi(pulled.text).leaf, "a4");
  // A copy of only the header, and one with the first entry.
  assert.equal(settled(text(), text(a1)).text, text(a1));
});

test("the same lines in another order are the same copy: nothing is written", () => {
  assert.equal(merge(text(a1, a2, a3), text(a1, a2, a3)).do, "same");
  // Two labels set on two computers, written in the other order on each.
  const red = label("l1", "a2", 3, "a1", "red"), blue = label("l2", "a2", 4, "a1", "blue");
  assert.equal(merge(text(a1, a2, red, blue), text(a1, a2, blue, red)).do, "same");
});

test("two computers that went on from one entry keep both branches, and Pi continues from the one written last", () => {
  const here = text(a1, a2, msg("b3", "a2", 5), msg("b4", "b3", 6, "assistant"));
  const there = text(a1, a2, a3, a4);
  const merged = settled(here, there);
  assert.deepEqual(order(merged), ["a1", "a2", "a3", "a4", "b3", "b4"]);
  const pi = inPi(merged.text);
  assert.equal(pi.leaf, "b4");
  assert.deepEqual(pi.said, ["a1", "a2", "b3", "b4"]);
});

test("entries written at one time come in the order of their ids, whichever side they came from", () => {
  const merged = settled(text(a1, a2, msg("y", "a2", 3)), text(a1, a2, msg("x", "a2", 3)));
  // Two ends written at one time: the one with the smaller id is the end, on both computers.
  assert.deepEqual(order(merged), ["a1", "a2", "y", "x"]);
  // Two entries at one time before the end: the smaller id first.
  const before = settled(text(a1, a2, msg("y", "a2", 3), msg("z", "y", 9)), text(a1, a2, msg("x", "a2", 3)));
  assert.deepEqual(order(before), ["a1", "a2", "x", "y", "z"]);
  // An earlier entry comes first, whatever its id; roots too.
  assert.deepEqual(order(settled(text(msg("r", null, 5)), text(msg("s", null, 1), msg("t", "s", 9)))), ["s", "r", "t"]);
  assert.deepEqual(order(settled(text(a1, a2, msg("b", "a2", 4), msg("e", "b", 9)), text(a1, a2, msg("c", "a2", 3)))), ["a1", "a2", "c", "b", "e"]);
});

test("where the entry written last has a child, as when two computers' clocks disagree, the leaf written last is the end", () => {
  // On this computer a2 was written with a clock ahead, then a3 after it; the other computer went on from a1 later.
  const here = text(a1, msg("a2", "a1", 50), msg("a3", "a2", 3));
  const merged = settled(here, text(a1, msg("b", "a1", 10)));
  assert.deepEqual(order(merged), ["a1", "a2", "a3", "b"]);
  assert.equal(inPi(merged.text).leaf, "b");
  assert.equal(inPi(settled(here, text(a1, msg("b", "a1", 2))).text).leaf, "a3");
});

test("entries that do not make a tree are never merged into a file with lines left out", () => {
  const entry = (id, parentId) => ({ text: JSON.stringify(msg(id, parentId, 1)), id, parentId, time: at(1) });
  const session = (entries) => ({ header: JSON.stringify(header), id: ID, cwd: "/work/project", latest: at(1), entries });
  assert.throws(() => mergeSessions(session([entry("a", null)]), session([entry("a", null), entry("b", "gone"), entry("c", "b")])), /do not make a tree/);
});

test("a branch that ends in a label is continued when the label is the entry written last", () => {
  const here = text(a1, a2, a3, a4);
  const there = text(a1, a2, msg("b3", "a2", 5), label("l1", "b3", 9, "a1", "start"));
  const merged = settled(here, there);
  const pi = inPi(merged.text);
  assert.equal(pi.leaf, "l1");
  assert.deepEqual(pi.said, ["a1", "a2", "b3"]);
  assert.equal(pi.label("a1"), "start");
});

test("a summary written by /tree on one computer is where the other one continues", () => {
  // A went back to a1 with /tree and made a summary of the path it left; B has A's earlier copy and went on from a4.
  const base = [a1, a2, a3, a4];
  const here = text(...base, summary("s1", "a1", 9, "a4"));
  const there = text(...base, msg("b5", "a4", 7), msg("b6", "b5", 8, "assistant"));
  const pi = inPi(settled(here, there).text);
  assert.equal(pi.leaf, "s1");
  // What Pi sends from there: the path to a1 and the summary, not the branch it left.
  assert.ok(!pi.said.includes("b6"));
});

// What Pi and its extensions write into a session that no one continued.
const kept = {
  "another thinking level": (id, parentId, second) => ({ type: "thinking_level_change", id, parentId, timestamp: T(second), thinkingLevel: "high" }),
  "another model": (id, parentId, second) => ({ type: "model_change", id, parentId, timestamp: T(second), provider: "p", modelId: "m" }),
  "the system prompt Pi starts with": (id, parentId, second) => msg(id, parentId, second, "system"),
  "what an extension keeps": (id, parentId, second) => ({ type: "custom", id, parentId, timestamp: T(second), customType: "x", data: {} }),
  "a name": (id, parentId, second) => ({ type: "session_info", id, parentId, timestamp: T(second), name: "n" }),
  "what a model call used": (id, parentId, second) => ({ type: "usage", id, parentId, timestamp: T(second) }),
};
for (const [what, entry] of Object.entries(kept)) {
  test(`an earlier copy opened later, where only ${what} was written, does not take Pi back to its end`, () => {
    const merged = settled(text(a1, a2, entry("k1", "a2", 8), entry("k2", "k1", 9)), text(a1, a2, a3, a4));
    assert.equal(inPi(merged.text).leaf, "a4");
    // On the branch that went on, it is the end: what it set holds.
    assert.equal(inPi(settled(text(a1, a2, a3, a4, entry("k3", "a4", 9)), text(a1, a2, entry("k1", "a2", 10))).text).leaf, "k3");
  });
}

test("with clocks that disagree, the copy that went on from the other's end is the one Pi continues, whatever its times", () => {
  const merged = settled(text(a1, msg("a2", "a1", 50), kept["another model"]("k1", "a2", 60)), text(a1, msg("a2", "a1", 50), a3, a4));
  assert.equal(inPi(merged.text).leaf, "a4");
});

test("a session in which nothing was said yet ends at the entry written last", () => {
  const merged = settled(text(kept["another model"]("k1", null, 1)), text(kept["another model"]("k1", null, 1), kept["a name"]("k2", "k1", 2)));
  assert.equal(order(merged).at(-1), "k2");
});

test("of two labels on one entry, the one set later is the one Pi shows, whichever side has the newer messages", () => {
  // A has the newer messages, then labels a1 "draft"; B has older messages, and labels a1 "final" after that.
  const here = text(a1, a2, msg("a5", "a2", 20), label("d", "a5", 30, "a1", "draft"));
  const there = text(a1, a2, msg("b5", "a2", 10), label("f", "b5", 40, "a1", "final"));
  for (const [x, y] of [[here, there], [there, here]]) assert.equal(inPi(merge(x, y).text).label("a1"), "final");
});

test("merged again and again, through other computers and two targets, every line stays once and the copies agree", () => {
  const b = msg("b", null, 5);
  const ab = text(a1, b), cb = text(msg("c", null, 3), b);
  const three = settled(ab, cb);
  assert.deepEqual(order(three).sort(), ["a1", "b", "c"]);
  // B pushed [b] to GitHub and to the NAS. A merged with GitHub first ([a1, b]), then took its own [a1, a2] to the NAS.
  const first = msg("a1", null, 1), second = msg("a2", "a1", 7);
  const github = merge(text(first), text(b)).text;
  const nas = merge(text(first, second), text(b)).text;
  const both = settled(github, nas);
  assert.deepEqual(order(both), ["a1", "b", "a2"]);
  const pi = inPi(both.text);
  assert.equal(pi.leaf, "a2");
  assert.deepEqual(pi.said, ["a1", "a2"]);
  // A third merge of the result with either target changes nothing.
  assert.ok(nothingNew(merge(both.text, github)));
  assert.ok(nothingNew(merge(both.text, nas)));
});

test("a session with several roots, a compaction and a summary in a branch merges and opens in Pi", () => {
  const here = text(a1, a2, compaction("k", "a2", 3, "a2"), msg("a4", "k", 4));
  const there = text(a1, a2, msg("r", null, 5), summary("s", "r", 6, "root"), msg("r2", "s", 7, "assistant"));
  const merged = settled(here, there);
  const pi = inPi(merged.text);
  assert.equal(pi.leaf, "r2");
  assert.deepEqual(pi.said.slice(-1), ["r2"]);
});

test("an id with two different lines is a conflict, in the shared part and in a branch alike, and a header too", () => {
  const changed = { ...a2, message: { ...a2.message, content: [{ type: "text", text: "other" }] } };
  assert.deepEqual(merge(text(a1, a2, a3), text(a1, changed, a3)), { do: "conflict", ids: ["a2"] });
  assert.deepEqual(merge(text(a1, a2, msg("z", "a2", 3)), text(a1, a2, msg("z", "a2", 4))), { do: "conflict", ids: ["z"] });
  assert.deepEqual(merge(text(a1, msg("z", "a1", 3), msg("y", "a1", 3)), text(a1, msg("z", "a1", 4), msg("y", "a1", 4))), { do: "conflict", ids: ["y", "z"] });
  const moved = [{ ...header, cwd: "/elsewhere" }, a1].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
  assert.deepEqual(merge(text(a1), moved), { do: "conflict", ids: ["session"] });
});

test("a file is not used when its last line is not finished, it is of another format, or an entry is not one Pi wrote", () => {
  const unread = (fileText) => { const got = readSession(fileText); assert.equal(got.ok, false); return got.why; };
  assert.equal(unread(text(a1, a2).slice(0, -1)), "unfinished");
  assert.equal(unread(text(a1, a2) + JSON.stringify(a3).slice(0, 20)), "unfinished");
  assert.equal(unread(""), "no-header");
  assert.equal(unread(JSON.stringify(a1) + "\n"), "no-header");
  const headed = (first) => [first, a1].map((e) => JSON.stringify(e)).join("\n") + "\n";
  assert.equal(unread(headed({ ...header, id: 7 })), "no-header");
  assert.equal(unread(headed({ ...header, cwd: undefined })), "broken");
  assert.equal(unread(headed({ ...header, timestamp: "soon" })), "broken");
  assert.equal(unread([{ ...header, version: 2 }, a1].map((e) => JSON.stringify(e)).join("\n") + "\n"), "version");
  for (const broken of [
    text(a1, msg("x", "gone", 2)), // a parent that is not there
    text(msg("x", "y", 1), msg("y", "x", 2)), // a loop
    text(msg("x", "x", 1)), // its own parent
    text(a2, a1), // a parent later in the file
    text(a1, a1), // one id twice
    text(a1, { ...a2, id: 7 }),
    text(a1, { ...a2, timestamp: "soon" }),
    text(a1, { ...a2, timestamp: 5 }), // Date.parse would take a number
    text(a1, { ...a2, type: undefined }),
    text(a1, { ...header, parentId: null }), // a second header, as an entry would be
    text(a1, { ...a2, parentId: 5 }),
    text(a1, { ...a2, parentId: undefined }),
    text(a1, header), // a second header
    text(a1, label("l", "a1", 2, "gone", "x")),
    text(a1, compaction("k", "a1", 2, "gone")),
    text(a1, { ...summary("s", "a1", 2, "a1"), fromId: 3 }),
    text(a1) + "[1]\n",
    text(a1) + "1\n",
  ]) assert.equal(unread(broken), "broken", broken);
  // Lines Pi passes over are passed over: a line not JSON, as a crash leaves it once Pi has ended it, an empty one, and
  // the values Pi takes for no line.
  assert.deepEqual(read(text(a1) + '{"type":"mess\n\n  \nnull\n0\nfalse\n""\n' + JSON.stringify(a2) + "\n").entries.map((e) => e.id), ["a1", "a2"]);
});

test("Pi's own branch file, whose summary points out of it and whose labels come last with their old times, is read and kept as Pi wrote it", () => {
  const dir = temporarySync("pi-made-");
  const pi = SessionManager.create("/work/project", dir);
  const one = pi.appendMessage({ role: "user", content: [{ type: "text", text: "one" }], timestamp: at(1) });
  const two = pi.appendMessage({ role: "user", content: [{ type: "text", text: "two" }], timestamp: at(2) });
  pi.appendMessage({ role: "user", content: [{ type: "text", text: "three" }], timestamp: at(3) });
  pi.appendLabelChange(one, "start");
  pi.branchWithSummary(two, "left three");
  const file = pi.createBranchedSession(pi.getLeafId());
  const made = readFileSync(file, "utf8");
  const session = read(made);
  // Its own lines, merged with a copy that is a line short, come back as Pi wrote them, ending at Pi's end.
  const shorter = [session.header, ...session.entries.slice(0, -1).map((entry) => entry.text)].join("\n") + "\n";
  const merged = mergeSessions(read(shorter), session);
  assert.equal(merged.text, made);
  assert.equal(inPi(merged.text, session.id).leaf, SessionManager.open(file, dir).getLeafId());
});

test("a session as a target holds it is in the canonical order, whatever order it was read in", () => {
  const x = msg("x", "a2", 9), y = msg("y", "a2", 5);
  assert.equal(canonicalText(read(text(a1, a2, x, y))), text(a1, a2, y, x));
  assert.equal(canonicalText(read(text())), text());
});

test("the latest time of a session is the latest of its header and every entry, labels included", () => {
  assert.equal(read(text(a1, a2, label("l", "a2", 9, "a1", "x"))).latest, at(9));
  assert.equal(read(text(a1, msg("a2", "a1", 9), label("l", "a2", 4, "a1", "x"))).latest, at(9));
  assert.equal(read(text()).latest, at(0));
});

test("a key a target lists is a session's only in Pi's own shape, one folder deep", () => {
  const folder = folderOf("/work/project");
  assert.equal(folder, "--work-project--");
  assert.equal(folderOf("C:\\Users\\me\\x"), "--C--Users-me-x--");
  const file = `2026-12-01T00-00-00-000Z_${ID}.jsonl`;
  assert.deepEqual(sessionKey(keyOf(folder, file)), { folder, file, id: ID });
  assert.deepEqual(sessionKey(keyOf("----", "2026-12-01T00-00-00-000Z_a.jsonl")), { folder: "----", file: "2026-12-01T00-00-00-000Z_a.jsonl", id: "a" });
  assert.equal(keyOf(folder, file), `_sync/sessions/${folder}/${file}`);
  for (const key of [
    "_sync/sessions/../../x", "_sync/sessions/./x", "_sync/sessions/.", "_sync/sessions/", "_sync/sessions", "",
    `_sync/sessions/${folder}`, `_sync/sessions/${folder}/sub/${file}`, `_sync/sessions/${folder}/${file}/x`, `_sync/${folder}/${file}`,
    `sessions/${folder}/${file}`, `_sync/sessions/Users-me/${file}`, `_sync/sessions/${folder}/${ID}.jsonl`, `_sync/sessions/${folder}/2026-12-01_${ID}.jsonl`,
    `_sync/sessions/${folder}/2026-12-01T00-00-00-000Z_.jsonl`, `_sync/sessions/${folder}/2026-12-01T00-00-00-000Z_-x.jsonl`, `_sync/sessions/${folder}/${file}.tmp`,
    `_sync/sessions/--a\\b--/${file}`, `_sync/sessions/--C:-x--/${file}`, `_sync/sessionz/${folder}/${file}`,
    `_sync/sessions/x${folder}/${file}`, `_sync/sessions/${folder}x/${file}`, `_sync/sessions/${folder}/x${file}`,
  ]) {
    assert.equal(sessionKey(key), undefined, key);
    assert.deepEqual(readAt(key, text(a1)), { ok: false, why: "name" }, key);
  }
  // A file whose header is another session than its name says is not used either.
  assert.deepEqual(readAt(keyOf(folder, `2026-12-01T00-00-00-000Z_other.jsonl`), text(a1)), { ok: false, why: "name" });
  assert.equal(readAt(keyOf(folder, file), text(a1)).ok, true);
  // Nor one of a session of another working folder.
  assert.deepEqual(readAt(keyOf("--work-other--", file), text(a1)), { ok: false, why: "name" });
  assert.equal(readAt(keyOf(folder, file), text(a1).slice(0, -1)).why, "unfinished");
});

test("what the list of sessions shows of one is what Pi's own list shows: its name, else its first message from the user, and its folder", async () => {
  const dir = temporarySync("pi-listed-");
  const pi = SessionManager.create("/work/project", dir);
  pi.appendMessage({ role: "assistant", content: [{ type: "text", text: "not this" }], timestamp: at(1) });
  pi.appendMessage({ role: "user", content: [{ type: "text", text: "  first\nmessage " }], timestamp: at(2) });
  pi.appendMessage({ role: "user", content: "second", timestamp: at(3) });
  const file = pi.getSessionFile();
  const ofPi = async () => (await SessionManager.list("/work/project", dir)).find((one) => one.path === file);
  const shown = (text) => text.replace(/\s+/g, " ").trim();
  let described = describeSession(readFileSync(file, "utf8"));
  assert.deepEqual([described.cwd, described.title], ["/work/project", shown((await ofPi()).firstMessage)]);
  pi.appendSessionInfo("named");
  described = describeSession(readFileSync(file, "utf8"));
  assert.deepEqual([described.title, described.title], [(await ofPi()).name, "named"]);
  // A name cleared: the first message again.
  pi.appendSessionInfo("");
  assert.equal(describeSession(readFileSync(file, "utf8")).title, shown((await ofPi()).firstMessage));
  assert.equal(describeSession('{"type":"message"}\n').title, undefined, "not a session");
  assert.equal(describeSession('{"type":"session","version":3,"id":"a","timestamp":"2026-12-01T00:00:00Z","cwd":"   "}\n').cwd, undefined, "blank cwd is omitted");
  assert.equal(describeSession('{"type":"session","version":3,"id":"a","timestamp":"2026-12-01T00:00:00Z","cwd":" /work/app "}\n').cwd, "/work/app");
});

test("the time a session's file name starts with, as Pi names it", () => {
  assert.equal(timeOfFile("2026-12-01T10-20-30-400Z_01a2c0de-0000-7000-8000-000000000001.jsonl"), Date.UTC(2026, 11, 1, 10, 20, 30, 400));
  assert.equal(timeOfFile("notes.jsonl"), undefined);
});
