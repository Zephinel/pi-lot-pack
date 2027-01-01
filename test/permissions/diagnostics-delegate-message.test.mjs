// The message that Approve for me is given, in the records of permission diagnostics: Approve for me reads it in its own way
// and is sent the same as ever, and what cannot be read in full for the records is in none of them. Over Pi's own session
// manager, in memory, with a model that is made up.
import assert from "node:assert/strict";
import { test } from "node:test";

import { contextOf, exported, folderOf, read, requestsOf, written } from "./support/diagnostics.mjs";
import { allOf, answersYes, comes, fails, gives, picture, sends, start, TUI, user, watched, words } from "./support/messages.mjs";
import { mergeSettings } from "./support/settings.mjs";

/** Words that are nowhere else: one in what can be read of a message, one in what cannot. */
const [MARK, HIDDEN] = ["Vermilion lantern build.", "Ochre tide words."];
const text = (value) => ({ type: "text", text: value });
/** A part of words that is not one that can be read as it is. */
const PARTS = {
  "a number": () => text(7),
  "null": () => text(null),
  "undefined": () => text(undefined),
  "no text": () => ({ type: "text" }),
  "a list": () => text([HIDDEN]),
  "an object that writes itself down": (ran) => text({ toJSON: () => { ran(); return HIDDEN; } }),
  "another object that answers": (ran) => text(watched({ a: HIDDEN }, ran)),
  "a function that gives words": (ran) => gives(text(HIDDEN), "text", ran),
  "a function that fails": (ran) => fails(text(HIDDEN), "text", ran),
  "a part that another object answers for": (ran) => watched(text(HIDDEN), ran),
};
const PLACES = {
  "first": (part) => [part, words(MARK)],
  "in the middle": (part) => [words(MARK), part, picture("AAAA"), words(`${MARK} More.`)],
  "last": (part) => [words(MARK), part],
};

/** A window with Approve for me on. `mode`: diagnostics are off, on, or on and cannot write. */
async function window(mode, how, options = {}) {
  const { sent, setting, registry } = answersYes(how);
  const { box, pi } = await start({ on: mode !== "off", modelRegistry: registry, ...(mode === "unwritable" ? { diagnostics: { ...TUI.diagnostics, writer: { append: async () => { throw new Error("no room"); } } } } : {}), ...options });
  mergeSettings(box.runtimeDir, setting);
  pi.permissions.rules.checkStale(true);
  pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Allow once"));
  return { box, pi, sent };
}
const steps = (all, state) => all.filter((record) => record.kind === "delegate" && record.state === state);
/** What the records and an export have, as text. */
const kept = async (box) => { const { folder } = await exported(box); return { saved: allOf(folderOf(box)), exported: allOf(folder) }; };

test("a message that cannot be read in full: Approve for me is sent the same and answers the same, and no record and no export has any of it", async () => {
  let turn = 0;
  for (const [what, part] of Object.entries(PARTS)) for (const [where, content] of Object.entries(PLACES)) {
    const how = ["approves", "refuses", "fails"][turn++ % 3];
    const about = `${what}, ${where}, the model ${how}`;
    const seen = {};
    for (const mode of ["off", "on", "unwritable"]) {
      const { box, pi, sent } = await window(mode, how);
      let ran = 0;
      await sends(pi, "Look around.");
      await comes(pi, user("Look around."));
      await comes(pi, { role: "user", content: content(part(() => { ran++; })) });
      const results = [];
      // Twice the same: the second time it has an answer already.
      for (const id of ["c1", "c2"]) results.push((await pi.call("bash", { command: "make a" }, id)) ?? null);
      if (mode !== "off") await written(pi);
      seen[mode] = JSON.parse(JSON.stringify({ sent, results, ran, asked: pi.ui.selects.length, confirmed: pi.ui.confirms.length }).replaceAll(box.root, "<root>"));
      if (mode !== "on") continue;
      const all = read(box);
      for (const { messages, authorization_context_complete: complete } of requestsOf(all)) {
        assert.deepEqual([messages.before.length, messages.current], [1, { id: messages.current.id, from: "unknown", omitted: "not-readable" }], about);
        assert.ok(!all.some((record) => record.kind === "context" && record.id === messages.current.id), about);
        assert.equal(contextOf(all, messages.before[0].id).text, "Look around.", about);
        assert.deepEqual(complete, { value: false, why: ["message-not-readable", "author-unknown"] }, about);
      }
      const [built, given, reused] = ["built", "sent", "reused"].map((state) => steps(all, state));
      assert.equal(built.length, 2, about);
      // What fails for Approve for me too leaves it without a message, and then nothing is sent.
      const nothing = what === "a function that fails";
      for (const { input, differs } of built) {
        assert.deepEqual(input.user_request, nothing ? undefined : { omitted: "not-readable" }, about);
        assert.equal(input.tool_call.command, "make a", about);
        assert.ok(nothing || !differs.some(({ at }) => at.startsWith("user_request")), about);
      }
      assert.deepEqual([given.length, reused.length], nothing ? [0, 0] : how === "fails" ? [2, 0] : [1, 1], about);
      for (const one of given) assert.deepEqual(one.delegate_input_complete, { value: false, why: ["message-not-readable"] }, about);
      for (const one of reused) assert.deepEqual([one.message_changed, one.delegate_input_complete], [false, { value: "unknown", why: ["reused"] }], about);
      for (const [which, found] of Object.entries(await kept(box))) for (const mark of [MARK, "Vermilion", HIDDEN, "Ochre"]) assert.ok(!found.includes(mark), `${about}, ${which}: ${mark}`);
    }
    // It is what it is about: the words that could be read were sent, and are nowhere in the records.
    if (what !== "a function that fails") assert.ok(seen.off.sent[0].user_request.includes(MARK), about);
    assert.deepEqual(seen.on, seen.off, about);
    assert.deepEqual(seen.unwritable, seen.off, `${about}, not writable`);
  }
});

/** The records of one call after these messages. Each: what it is, who is seen to send it, and whether it is sent at all. */
async function after(messages, { command = "make a", ...options } = {}) {
  const seen = {};
  for (const mode of ["off", "on"]) {
    const { box, pi, sent } = await window(mode, "approves", options);
    let ran = 0;
    for (const [index, { say, source, content, at = 1000 + index, change }] of messages.entries()) {
      if (say !== undefined) await sends(pi, say, source);
      await comes(pi, { role: "user", content: typeof content === "function" ? content(() => { ran++; }) : structuredClone(content), timestamp: at }, change && ((one) => change(one, () => { ran++; })));
    }
    const result = (await pi.call("bash", { command }, "c1")) ?? null;
    if (mode === "on") await written(pi);
    seen[mode] = JSON.parse(JSON.stringify({ sent, result, ran }).replaceAll(box.root, "<root>"));
    if (mode === "off") continue;
    const all = read(box);
    const [request] = requestsOf(all);
    seen.records = { all, sent, request, built: steps(all, "built")[0], given: steps(all, "sent")[0], ...await kept(box) };
  }
  assert.deepEqual(seen.on, seen.off);
  return seen.records;
}
const YES = { value: true, why: [] };
const NOT_READABLE = { value: false, why: ["message-not-readable"] };
const broken = [words(MARK), text(7)];

test("a message that can be read is kept as it was sent, whoever sent it", async () => {
  const cases = {
    "one part": [[words(MARK)], MARK],
    "without a list": [MARK, MARK],
    "several parts": [[words(MARK), words("And test it."), words("Then stop.")], `${MARK}\nAnd test it.\nThen stop.`],
    "words and pictures": [[words(MARK), picture("AAAA"), words("As in this.")], `${MARK}\nAs in this.`],
    "an empty part": [[words(""), words(MARK), words("")], MARK],
    "a part of another kind": [[words(MARK), { type: "other", text: 7 }], MARK],
  };
  for (const [what, [content, whole]] of Object.entries(cases)) for (const say of [undefined, MARK]) {
    const about = `${what}, ${say ? "seen" : "not seen"} as it was sent`;
    const { sent, all, request, built, given, saved, exported: out } = await after([{ say, content }]);
    assert.equal(sent[0].user_request, whole, about);
    assert.deepEqual([built.input, given.delegate_input_complete], [sent[0], YES], about);
    assert.equal(request.messages.current.omitted, undefined, about);
    if (!say) assert.deepEqual([request.messages.current.from, request.authorization_context_complete], ["unknown", { value: "unknown", why: ["author-unknown"] }], about);
    assert.ok(contextOf(all, request.messages.current.id).text.includes(MARK) && saved.includes(MARK) && out.includes(MARK), about);
  }
  // Only an empty text: there is nothing to send, and nothing is said to be missing of it.
  const { sent, request, built, given } = await after([{ content: [words("")] }]);
  assert.deepEqual([sent, built.input.user_request, given, request.messages.current.omitted], [[], undefined, undefined, undefined]);
});

test("only the message that Approve for me was given counts: one that cannot be read before it, or an extension's beside it, takes nothing away", async () => {
  const good = { say: "Paint it.", content: [words("Paint it.")] };
  const extension = { say: MARK, source: "extension", content: broken };
  for (const [what, messages] of Object.entries({
    "before it": [{ content: broken }, good],
    "an extension's before it": [extension, good],
    "an extension's after it": [good, extension],
    "on both sides": [{ content: broken }, extension, good, extension],
  })) {
    const { sent, request, built, given, saved, exported: out } = await after(messages);
    assert.equal(sent[0].user_request, "Paint it.", what);
    assert.deepEqual([built.input, given.delegate_input_complete], [sent[0], YES], what);
    // Of the messages themselves one is missing, and it says so.
    assert.deepEqual([request.authorization_context_complete.value, request.authorization_context_complete.why.includes("message-not-readable")], [false, true], what);
    assert.ok(![saved, out].some((found) => found.includes(MARK)), what);
  }
  // The other way round: the one it was given is the one that cannot be read.
  for (const messages of [[good, { content: broken }], [{ content: broken }, { say: "Report.", source: "extension", content: [words("Report.")] }]]) {
    const { sent, built, given, saved, exported: out } = await after(messages);
    assert.equal(sent[0].user_request, MARK);
    assert.deepEqual([built.input.user_request, given.delegate_input_complete], [{ omitted: "not-readable" }, NOT_READABLE]);
    assert.ok(![saved, out].some((found) => found.includes(MARK)));
  }
});

test("where it is not sure whether the last message is an extension's, the one before it may be the one that was given", async () => {
  const last = { say: "Report.", source: "extension", content: [words("Report.")], change: (one, ran) => gives(one, "timestamp", ran) };
  const { sent, built, given, saved, exported: out } = await after([{ content: broken }, last]);
  assert.equal(sent[0].user_request, MARK);
  assert.deepEqual(built.input.user_request, { omitted: "not-readable" });
  assert.ok(given.delegate_input_complete.value === false && given.delegate_input_complete.why.includes("message-not-readable"));
  assert.ok(![saved, out].some((found) => found.includes(MARK)));
});

test("the way back in the session is lost before the message that was given: nothing of it is kept, whether it could be read or not", async () => {
  for (const content of [broken, [words(MARK)]]) {
    const { box, pi, sent } = await window("on", "approves");
    await comes(pi, { role: "user", content });
    const { sessionManager } = pi.context;
    const id = sessionManager.appendMessage({ role: "assistant", content: [words("Fine.")], timestamp: 2000 });
    // Approve for me follows it as Pi does; the records do not run it.
    gives(sessionManager.getEntry(id), "parentId", () => {});
    await pi.call("bash", { command: "make a" }, "c1");
    await written(pi);
    const all = read(box);
    assert.equal(sent[0].user_request, MARK);
    assert.deepEqual([steps(all, "built")[0].input.user_request, steps(all, "sent")[0].delegate_input_complete], [{ omitted: "not-readable" }, NOT_READABLE]);
    for (const found of Object.values(await kept(box))) assert.ok(!found.includes(MARK));
  }
});

test("what else is missing of what was sent is still said", async () => {
  // Written before the collection began: also then not how long it was.
  const { built, given } = await after([{ content: broken, at: 50 }], { since: 100 });
  assert.deepEqual([built.input.user_request, given.delegate_input_complete], [{ omitted: "not-readable" }, { value: false, why: ["message-not-readable", "message-before-collection"] }]);
  const before = await after([{ content: [words(MARK)], at: 50 }], { since: 100 });
  assert.deepEqual([before.built.input.user_request, before.given.delegate_input_complete], [{ omitted: "before-collection", length: MARK.length }, { value: false, why: ["message-before-collection"] }]);
  // Words that Approve for me was sent cut: how long they were is said only of a message that can be read.
  for (const part of [[], [text(7)]]) {
    const long = await after([{ content: [words(`${MARK} ${"and so on ".repeat(1200)}`), ...part] }]);
    assert.match(long.sent[0].user_request, /<cut:/);
    assert.equal(long.built.differs.some(({ at }) => at === "user_request"), !part.length);
    assert.equal(long.saved.includes(MARK), !part.length);
  }
  // A value that the records hide and Approve for me was sent.
  const command = `python3 -c 'connect(password="hunter2-lake")'`;
  const readable = await after([{ content: [words("Build it.")] }], { command });
  assert.deepEqual(readable.given.delegate_input_complete, { value: false, why: ["hidden-again"] });
  const hidden = await after([{ content: broken }], { command });
  assert.deepEqual([hidden.built.input.user_request, hidden.given.delegate_input_complete], [{ omitted: "not-readable" }, { value: false, why: ["message-not-readable", "hidden-again"] }]);
});
