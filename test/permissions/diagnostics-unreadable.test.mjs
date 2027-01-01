// What permission diagnostics do with what they cannot read without running somebody's code: a message that may be the
// user's or not, a session that cannot be followed to its start, words that are no words. All over Pi's own session
// manager, in memory. What is missing is said, nothing of it is kept, and nothing is taken for known by it.
import assert from "node:assert/strict";
import { test } from "node:test";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import { contextOf, exported, folderOf, inMemory, read, requestsOf, written } from "./support/diagnostics.mjs";
import { startPi } from "./support/fake-pi.mjs";
import { allOf, answersYes, comes, ends, fails, gives, picture, says, sends, start, TUI, user, watched, words } from "./support/messages.mjs";
import { sessionOf } from "./support/session.mjs";
import { mergeSettings } from "./support/settings.mjs";
import { settled } from "../support/time.mjs";

// ---- Messages that others changed.

/** A message whose role cannot be told: what stands in its place. */
const ROLES = {
  "a function gives its role": (message, ran) => gives(message, "role", ran),
  "a function above gives its role": ({ role, ...message }, ran) => Object.setPrototypeOf(message, gives({}, "role", ran, role)),
  "its role is asked for and fails": (message, ran) => fails(message, "role", ran),
  "another object answers for it": (message, ran) => watched(message, ran),
  // In the session it is saved as what the function gives.
  "its role writes itself down": (message, ran) => { const { role } = message; return Object.assign(message, { role: { toJSON: () => { ran(); return role; } } }); },
};

// ---- A window on Pi's own session.

/** Pi is started again on the session as it was saved. */
async function again(box, pi, change = () => undefined) {
  const { sessionManager } = pi.context;
  const saved = JSON.parse(JSON.stringify([sessionManager.getHeader(), ...sessionManager.getEntries()]));
  await pi.fire("session_shutdown", { reason: "quit" });
  change(saved);
  return startPi(box, { ...TUI, sessionManager: SessionManager.inMemory(box.project, undefined, saved) });
}
let calls = 0;
const call = async (pi) => { const id = `call-of-${++calls}`; await pi.call("bash", { command: "git status" }, id); return id; };
/** What the record of a new call says of the messages. */
async function asked(box, pi) {
  await pi.permissions.diagnostics();
  await settled();
  const id = await call(pi);
  await written(pi);
  const all = read(box);
  const [{ messages, authorization_context_complete: complete }] = requestsOf(all).filter((record) => record.call === id);
  const list = [...(messages.earlier ? contextOf(all, messages.earlier).messages : []), ...messages.before, ...(messages.current ? [messages.current] : [])];
  return { all, messages, complete, list, from: list.map((one) => one.from), basis: list.map((one) => one.from_basis) };
}
const proofs = (box) => allOf(folderOf(box)).split("\n").filter((line) => line.includes('"proof"')).length;

// ---- Who sent a message, when another one may have been one of those on their way.

test("a message that may be the user's or not, between two of the same words from two senders: neither is anybody's, now or after a restart", async () => {
  for (const settle of [true, false]) for (const role of ["assistant", "toolResult"]) for (const [what, change] of Object.entries({ "as it is": (one) => one, ...ROLES })) for (const [first, second] of [["extension", "interactive"], ["interactive", "extension"]]) for (const same of [true, false]) {
    const about = `${role}, ${what}, ${first} first, ${same ? "the same" : "other"} words, ${settle ? "loaded" : "loading"}`;
    const { box, pi } = await start({ settle });
    const [one, two] = same ? ["Same.", "Same."] : ["Same.", "Another."];
    await sends(pi, one, first);
    await comes(pi, { role, content: [words("Between.")] }, (message) => change(message, () => {}));
    await sends(pi, two, second);
    await comes(pi, user(one));
    const sure = what === "as it is";
    const between = sure ? [] : ["unknown"];
    const here = await asked(box, pi);
    assert.deepEqual([here.from, here.messages.authors.current, here.complete.value === true], [[...between, "unknown"], "unknown", false], about);
    await comes(pi, user(two));
    assert.deepEqual((await asked(box, pi)).from, [...between, "unknown", "unknown"], about);
    // Pi says that nothing waits: from here on it is as ever.
    await ends(pi);
    await says(pi, "Go on.");
    assert.deepEqual((await asked(box, pi)).basis, [...between.map(() => undefined), undefined, undefined, "observed"], about);
    await ends(pi);
    await written(pi);
    assert.equal(proofs(box), 1, about);
    if (what === "its role is asked for and fails") continue;
    assert.deepEqual((await asked(box, await again(box, pi))).basis, [undefined, undefined, "restored"], `${about}, later`);
  }
});

test("a message that may be the user's or not takes none of those on their way, and ends no doubt: only Pi's word that nothing waits does", async () => {
  for (const [what, change] of Object.entries(ROLES)) for (const times of [1, 3]) {
    const about = `${what}, ${times} times`;
    const { box, pi } = await start();
    const strange = async () => { for (let time = 0; time < times; time++) await comes(pi, { role: "toolResult", content: [words("Between.")] }, (message) => change(message, () => {})); };
    // All of one sender: each is still seen, in whatever order, as nothing else can be on its way.
    for (const text of ["One.", "Two.", "Three."]) await sends(pi, text);
    await comes(pi, user("Two."));
    await strange();
    await comes(pi, user("One.")); await comes(pi, user("Three."));
    const none = Array(times).fill(undefined);
    assert.deepEqual((await asked(box, pi)).basis.filter(Boolean).length, 3, about);
    await ends(pi);
    // Of two: none is, until nothing waits. A stopped run that leaves some says nothing yet.
    await sends(pi, "/template", "extension");
    await strange();
    await ends(pi, true);
    await says(pi, "Same.");
    const { from } = await asked(box, pi);
    assert.equal(from.at(-1), "unknown", about);
    await ends(pi);
    await says(pi, "Same.");
    await says(pi, "Report.", "extension");
    const last = await asked(box, pi);
    assert.deepEqual([last.from.slice(-2), last.basis.slice(-2)], [["user", "extension"], ["observed", "observed"]], about);
    assert.equal(last.basis.filter((basis) => basis === undefined).length, 2 * none.length + 1, about);
  }
});

test("in every order of what is sent and what arrives, with one between that may be any of them or none: who is said to have been seen is who it was", async () => {
  const sent = ["interactive", "extension"].flatMap((source) => ["A", "/a", "B"].map((text) => ({ source, text, arrives: text.replace("/", "").toUpperCase() })));
  /** Every order in which `left` are sent and arrive or not. */
  const orders = (next, waiting) => [
    ...(next < 3 ? orders(next + 1, [...waiting, next]).map((rest) => [{ send: next }, ...rest]) : []),
    ...waiting.flatMap((one) => orders(next, waiting.filter((other) => other !== one)).map((rest) => [{ arrive: one }, ...rest])),
    ...(next === 3 ? [[]] : []),
  ];
  // One that is told of without its role: something else, at every place; or one of the three itself.
  const all = orders(0, []).flatMap((order) => [
    ...order.map((_, at) => order.toSpliced(at, 0, { other: true })),
    ...order.flatMap((step, at) => (step.arrive === undefined ? [] : [order.with(at, { ...step, untold: true })])),
  ]);
  const said = new Map();
  const wrong = [];
  let session, seen = 0;
  // The first is the user's: with the two senders in each other's place it is the same.
  for (const first of sent.filter(({ source }) => source === "interactive")) for (const second of sent) for (const third of sent) {
    const three = [first, second, third];
    const { diagnostics, records } = inMemory({ session: () => session });
    const turns = [];
    for (const order of all) {
      const [branch, id] = [[], `c${said.size}`];
      const manager = { getSessionId: () => id, ...sessionOf(branch) };
      session = { cwd: "/work", project: "/work", run: { kind: "main", mode: "tui", screen: true }, manager };
      const arrived = [];
      for (const { send, arrive, untold, other } of order) {
        if (send !== undefined) { diagnostics.input(three[send], false); continue; }
        const message = { role: "user", content: [words(other ? "Between." : three[arrive].arrives)], timestamp: branch.length + 1 };
        const unsure = other || untold;
        if (unsure) gives(message, "role", () => { throw new Error("run"); });
        diagnostics.reached(message, unsure ? { role: "unknown" } : { ...message, manager, session: id });
        branch.push({ type: "message", id: `m${branch.length}`, parentId: branch.at(-1)?.id ?? null, timestamp: new Date(1).toISOString(), message });
        arrived.push(unsure ? undefined : three[arrive].source === "extension" ? "extension" : "user");
      }
      if (!arrived.some(Boolean)) continue;
      diagnostics.refused({ toolName: "bash", input: { command: "ls" }, toolCallId: id }, "/work", "closed");
      said.set(id, { three, order, arrived });
      turns.push(id);
      diagnostics.runEnded();
      diagnostics.settled(false);
      if (turns.length % 50 === 0) await diagnostics.flush();
    }
    const found = requestsOf(await records());
    assert.equal(found.length, turns.length);
    for (const { call: id, messages } of found) {
      const { order, arrived } = said.get(id);
      for (const [index, one] of [...messages.before, messages.current].entries()) {
        if (one.from_basis === undefined) continue;
        seen++;
        if (one.from !== arrived[index]) wrong.push(JSON.stringify({ three, order, index, from: one.from }));
      }
    }
  }
  assert.deepEqual([wrong.length, wrong.slice(0, 3)], [0, []]);
  assert.ok(seen > 1000, `${seen} were seen: the rule is not that nothing ever is`);
});

// ---- What is kept of a message that may not be the user's.

const DETAIL = "Synthetic tool response detail.";
/** What an entry can be, and whether it is the user's: `true`, `false`, or `undefined` where nothing says it. */
const ENTRIES = {
  "the user's": [user(DETAIL), true],
  "the model's": [{ role: "assistant", content: [words(DETAIL)] }, false],
  "a tool's": [{ role: "toolResult", toolCallId: "t", toolName: "bash", content: [words(DETAIL)] }, false],
  ...Object.fromEntries(["user", "assistant", "toolResult"].flatMap((role) => [
    ...Object.entries(ROLES).map(([what, change]) => [`${role}, ${what}`, [{ role, content: [words(DETAIL)] }, undefined, { message: change }]]),
    // Another role that is said says enough: it is not the user's, whatever the entry is.
    [`${role}, a function gives the type of its entry`, [{ role, content: DETAIL }, role === "user" ? undefined : false, { entry: (entry, ran) => { gives(entry, "type", ran); } }]],
    [`${role}, the type of its entry is asked for and fails`, [{ role, content: DETAIL }, role === "user" ? undefined : false, { entry: (entry, ran) => { fails(entry, "type", ran); } }]],
    [`${role}, the type of its entry writes itself down`, [{ role, content: DETAIL }, role === "user" ? undefined : false, { entry: (entry, ran) => { entry.type = { toJSON: () => { ran(); return "message"; } }; } }]],
    [`${role}, a function gives the message of its entry`, [{ role, content: DETAIL }, undefined, { entry: (entry, ran) => { gives(entry, "message", ran); } }]],
  ])),
};

test("only of a message that is the user's are the words kept, in the records and in an export, wherever it is in the session", async () => {
  for (const [what, [message, own, { message: change, entry: within } = {}]] of Object.entries(ENTRIES)) for (const after of [0, 1, 7]) {
    const about = `${what}, ${after} after it`;
    const count = {};
    for (const on of [false, true]) {
      const { box, pi } = await start({ on });
      await says(pi, "Before it.");
      let ran = 0;
      const id = await comes(pi, message, change && ((one) => change(one, () => { ran++; })));
      within?.(pi.context.sessionManager.getEntry(id), () => { ran++; });
      for (let index = 0; index < after; index++) await says(pi, `After it ${index}.`);
      if (!on) { await call(pi); await call(pi); await ends(pi); count.off = ran; continue; }
      await asked(box, pi);
      const { list, complete, messages } = await asked(box, pi);
      await ends(pi);
      await written(pi);
      count.on = ran;
      const { folder } = await exported(box);
      for (const [where, text] of [["saved", allOf(folderOf(box))], ["exported", allOf(folder)]]) {
        assert.equal(text.includes(DETAIL), own === true && after < 6, `${about}, ${where}`);
        for (let index = Math.max(0, after - 6); index < after; index++) assert.ok(text.includes(`After it ${index}.`), `${about}, ${where}: the others are as ever`);
      }
      assert.equal(list.length, after + (own === false ? 1 : 2), about);
      assert.deepEqual([list[0].from, ...list.slice(own === false ? 1 : 2).map((one) => one.from)], Array(after + 1).fill("user"), about);
      if (own === undefined) {
        // That there is something, and nothing of what it is: not how long it is either.
        assert.deepEqual(list[1], { id: list[1].id, from: "unknown", role: "unknown", omitted: "not-readable" }, about);
        assert.deepEqual([complete.value, complete.why.includes("message-not-readable"), complete.why.includes("author-unknown")], [false, true, true], about);
        assert.equal(messages.authors[after ? "history" : "current"], "unknown", about);
        if (!after) assert.deepEqual(messages.instruction, { unknown: "not-readable" }, about);
      } else assert.ok(!complete.why.includes("message-not-readable") && list.every((one) => !("role" in one)), about);
    }
    assert.equal(count.on, count.off, `${about}: run`);
  }
});

test("a message of the user's whose sender is not known is kept as ever", async () => {
  const { box, pi } = await start();
  await comes(pi, user("Nobody saw this one."));
  const { list, complete, all } = await asked(box, pi);
  assert.deepEqual([list.map(({ from, omitted, role }) => [from, omitted, role]), complete], [[["unknown", undefined, undefined]], { value: "unknown", why: ["author-unknown"] }]);
  assert.equal(contextOf(all, list[0].id).text, "Nobody saw this one.");
});

test("after a message that may not be the user's, no call is kept that would have been left to chance", async () => {
  for (const [what, change] of Object.entries({ "as it is": (one) => one, ...ROLES })) for (const role of ["user", "assistant"]) {
    if (what === "as it is" && role === "assistant") continue;
    const { box, pi } = await start({ diagnostics: { random: () => 1 } });
    await says(pi, "Go on.");
    await call(pi); await call(pi);
    await comes(pi, { role, content: [words("Between.")] }, (message) => change(message, () => {}));
    await call(pi);
    await written(pi);
    assert.equal(requestsOf(read(box)).length, what === "as it is" ? 2 : 1, `${role}, ${what}`);
  }
});

test("Approve for me is sent what it is without diagnostics, and the record has the message only where it is surely the user's", async () => {
  const cases = {
    "the user's": [user(DETAIL), undefined, DETAIL],
    "a tool's after it": [user(DETAIL), { role: "toolResult", content: [words("Tool words.")] }, DETAIL],
    ...Object.fromEntries(Object.entries(ROLES).map(([what, change]) => [`the user's, ${what}`, [user(DETAIL), undefined, undefined, change]])),
    ...Object.fromEntries(Object.entries(ROLES).map(([what, change]) => [`a tool's after it, ${what}`, [user("Build it."), { role: "toolResult", content: [words(DETAIL)] }, undefined, change]])),
    ...Object.fromEntries(Object.entries(ROLES).map(([what, change]) => [`one that says it is the user's after it, ${what}`, [user("Build it."), user(DETAIL), undefined, change]])),
  };
  for (const [what, [message, then, saved, change]] of Object.entries(cases)) {
    const seen = {};
    for (const on of [false, true]) {
      const { sent, setting, registry } = answersYes();
      const { box, pi } = await start({ on, modelRegistry: registry });
      mergeSettings(box.runtimeDir, setting);
      pi.permissions.rules.checkStale(true);
      let ran = 0;
      const strange = change && ((one) => change(one, () => { ran++; }));
      await comes(pi, message, then ? undefined : strange);
      if (then) await comes(pi, then, strange);
      const result = await pi.call("bash", { command: "make a" }, "c1");
      if (on) await written(pi);
      seen[on] = JSON.parse(JSON.stringify({ ran, result: result ?? null, sent }).replaceAll(box.root, "<root>"));
      if (!on) continue;
      const all = read(box);
      const built = all.find((record) => record.kind === "delegate" && record.state === "built");
      const after = all.find((record) => record.kind === "delegate" && record.state === "sent");
      if (saved !== undefined) { assert.equal(built.input.user_request, saved, what); assert.equal(after.delegate_input_complete.value, true, what); continue; }
      // Where it fails for Approve for me too, there is no message to send.
      if (sent.length) assert.deepEqual([built.input.user_request, after.delegate_input_complete], [{ omitted: "not-readable" }, { value: false, why: ["message-not-readable"] }], what);
      else assert.ok(/fails|writes itself/.test(what) && built?.input.user_request === undefined, what);
      const { folder } = await exported(box);
      assert.ok(![allOf(folderOf(box)), allOf(folder)].some((text) => text.includes(DETAIL)), what);
    }
    assert.deepEqual(seen.true, seen.false, what);
  }
});

// ---- The session, followed from its last entry to its first.

/** What became of an entry in the middle, and whether the way to those before it is lost. */
const WAYS = {
  "nothing": [() => undefined, false],
  "a function gives its parent": [(entry, _manager, ran) => { gives(entry, "parentId", ran); }],
  "its parent is asked for and fails": [(entry, _manager, ran) => { fails(entry, "parentId", ran); }],
  "a function above gives its parent": [(entry, _manager, ran) => { const { parentId } = entry; delete entry.parentId; Object.setPrototypeOf(entry, gives({}, "parentId", ran, parentId)); }],
  "it does not say its parent": [(entry) => { delete entry.parentId; }],
  "its parent has no name": [(entry) => { entry.parentId = ""; }],
  "its parent is no name": [(entry, _manager, ran) => { entry.parentId = { toString: () => { ran(); return "x"; }, toJSON: () => { ran(); return "x"; } }; }],
  "its parent is not there": [(entry) => { entry.parentId = "gone"; }],
  "its parent is itself": [(entry) => { entry.parentId = entry.id; }],
  "its parent is one after it": [(entry, manager) => { entry.parentId = manager.getLeafId(); }],
};

test("Pi's own session: the way back is taken without running anything, and where it ends too early the record says so", async () => {
  for (const [what, [change, lost = true]] of Object.entries(WAYS)) for (const restart of [false, true]) {
    // Pi itself does not come to an end where the parents go round, so nothing but diagnostics can be asked there.
    const round = what === "its parent is itself" || what === "its parent is one after it";
    const about = `${what}, ${restart ? "after a restart" : "here"}`;
    const count = {};
    for (const on of round ? [true] : [false, true]) {
      const { box, pi: first } = await start({ on });
      const ids = [];
      for (const text of ["One.", "Two."]) { ids.push(await says(first, text)); await comes(first, { role: "assistant", content: [words("Done.")] }); }
      ids.push(await says(first, "Three."));
      await ends(first);
      const pi = restart ? await again(box, first) : first;
      const manager = pi.context.sessionManager;
      let ran = 0;
      change(manager.getEntry(ids[1]), manager, () => { ran++; });
      if (!on) { await call(pi); await call(pi); await pi.fire("message_start", { message: { role: "assistant" } }); await ends(pi); count.off = ran; continue; }
      const { from, basis, list, messages, complete } = await asked(box, pi);
      const known = restart ? "restored" : "observed";
      if (!lost) { assert.deepEqual([basis, complete], [Array(3).fill(known), { value: true, why: [] }], about); }
      else {
        assert.deepEqual([from, basis], [["unknown", "user"], [undefined, known]], about);
        assert.deepEqual(messages.authors, { current: "known", history: "unknown" }, about);
        assert.deepEqual(complete, { value: false, why: ["session-not-readable", "author-unknown"] }, about);
        assert.ok(list.every((one) => one.omitted === undefined), about);
      }
      await asked(box, pi);
      await pi.fire("message_start", { message: { role: "assistant" } });
      await ends(pi);
      count.on = ran;
    }
    if (!round) assert.equal(count.on, count.off, `${about}: run`);
  }
});

test("an entry of Pi's session that another object answers for: nothing asks it, and nothing before it is taken for known", async () => {
  const count = {};
  for (const on of [false, true]) {
    const { box, pi } = await start({ on });
    let ran = 0;
    const { sessionManager } = pi.context;
    await says(pi, "One.");
    const id = await says(pi, "Two.");
    await says(pi, "Three.");
    // Pi's session gives another object under that name.
    const { getEntry } = sessionManager;
    const entries = new Map([[id, watched(getEntry.call(sessionManager, id), () => { ran++; })]]);
    sessionManager.getEntry = (name) => entries.get(name) ?? getEntry.call(sessionManager, name);
    if (!on) { await call(pi); count.off = ran; continue; }
    const { list, messages, complete } = await asked(box, pi);
    count.on = ran;
    assert.deepEqual(list.map(({ from, omitted, role }) => [from, omitted, role]), [["unknown", "not-readable", "unknown"], ["user", undefined, undefined]]);
    assert.deepEqual([messages.authors, complete], [{ current: "known", history: "unknown" }, { value: false, why: ["session-not-readable", "message-not-readable", "author-unknown"] }]);
    assert.ok(!allOf(folderOf(box)).includes("Two."), "not in the only record");
  }
  assert.deepEqual(count, { off: 0, on: 0 });
});

test("the way back is lost before any message: it is not said that there is none", async () => {
  for (const [what, change] of Object.entries({ "an entry that says nothing": (manager) => { const id = manager.appendCustomEntry("mark", {}); fails(manager.getEntry(id), "parentId", () => {}); return id; }, "a last entry that is not there": (manager) => { manager.getLeafId = () => "gone"; } })) {
    const { box, pi } = await start();
    await says(pi, "One.");
    change(pi.context.sessionManager);
    const { messages, complete } = await asked(box, pi);
    assert.deepEqual([messages.current, messages.authors, messages.instruction], [null, { current: "unknown", history: "unknown" }, { unknown: "session-not-readable" }], what);
    assert.deepEqual(complete, { value: false, why: ["session-not-readable", "author-unknown"] }, what);
  }
  const { box, pi } = await start();
  const { messages, complete } = await asked(box, pi);
  assert.deepEqual([messages.current, messages.authors, messages.instruction, complete], [null, { current: "none", history: "none" }, "none", { value: false, why: ["no-message"] }], "a session with none");
});

test("Pi's own session, long and with branches: what the model has now, all of it, and nothing of another branch", async () => {
  const { box, pi } = await start();
  const { sessionManager } = pi.context;
  await says(pi, "Shared.");
  const fork = sessionManager.getLeafId();
  await says(pi, "Only in plan A.");
  await ends(pi);
  sessionManager.branch(fork);
  for (let index = 0; index < 3000; index++) sessionManager.appendMessage({ role: "assistant", content: [words(`${index}`)], timestamp: 1 });
  await says(pi, "Only in plan B.");
  await ends(pi);
  assert.equal(sessionManager.getBranch().length, 3002);
  for (const now of [pi, await again(box, pi)]) {
    const { basis, messages, complete, all } = await asked(box, now);
    assert.deepEqual([basis, messages.count, complete], [Array(2).fill(now === pi ? "observed" : "restored"), 2, { value: true, why: [] }]);
    assert.deepEqual(basis.length && [...messages.before, messages.current].map((one) => contextOf(all, one.id).text), ["Shared.", "Only in plan B."]);
    assert.ok(!allOf(folderOf(box)).includes("Only in plan A."));
  }
  // The user goes back to the other one.
  sessionManager.branch(sessionManager.getEntries().find((entry) => entry.message?.content?.[0]?.text === "Only in plan A.").id);
  assert.deepEqual((await asked(box, pi)).basis, ["observed", "observed"]);
});

// ---- Words that are no words.

test("a message with a part of words that is no text is not readable at all: what is left of it is not said to be all", async () => {
  const good = { "words": [[words("Original.")], "Original."], "an empty text": [[words("")], ""], "none": [[], ""], "only a picture": [[picture("AAAA")], ""], "two and a picture": [[words("Original."), picture("AAAA"), words(""), words("More.")], "Original.\n\nMore."], "without a list": ["Original.", "Original."] };
  const no = { "an object that writes itself down": (ran) => ({ toJSON: () => { ran(); return "Hidden words."; }, toString: () => { ran(); return "Hidden words."; }, [Symbol.toPrimitive]: () => { ran(); return "Hidden words."; } }), "another object that answers": (ran) => watched({ a: "Hidden words." }, ran), "a list": () => ["Hidden words."], "a string that is an object": () => new String("Hidden words."), "null": () => null, "undefined": () => undefined, "a number": () => 7 };
  const bad = Object.entries(no).flatMap(([what, make]) => [
    [`only ${what}`, (ran) => [{ type: "text", text: make(ran) }]],
    [`${what} after words`, (ran) => [words("Original."), { type: "text", text: make(ran) }]],
    [`${what} between words and a picture`, (ran) => [words("Original."), { type: "text", text: make(ran) }, picture("AAAA"), words("More.")]],
  ]);
  bad.push(["a part without its text", () => [words("Original."), { type: "text" }]], ["a part whose kind is no text", (ran) => [words("Original."), { type: { toJSON: () => { ran(); return "text"; } }, text: "Hidden words." }]], ["a part that is none", () => [words("Original."), null]], ["neither words nor a list", (ran) => ({ toJSON: () => { ran(); return "Hidden words."; } })]);
  for (const [what, make, text] of [...Object.entries(good).map(([what, [content, text]]) => [what, () => structuredClone(content), text]), ...bad]) for (const restart of [false, true]) {
    const about = `${what}, ${restart ? "after a restart" : "here"}`;
    const count = {};
    for (const on of [false, true]) {
      const { box, pi: first } = await start({ on });
      let ran = 0;
      await says(first, "Before it.");
      const content = make(() => { ran++; });
      const id = await comes(first, { role: "user", content: restart ? "Original." : content });
      await says(first, "After it.");
      await ends(first);
      const pi = restart ? await again(box, first) : first;
      if (restart) pi.context.sessionManager.getEntry(id).message.content = content;
      if (!on) { await call(pi); count.off = ran; continue; }
      const { list, complete, all } = await asked(box, pi);
      count.on = ran;
      assert.deepEqual([list[0].from, list[1].from, list[2].from], ["user", "unknown", "user"], about);
      if (text !== undefined) { assert.deepEqual([contextOf(all, list[1].id).text, complete], [text, { value: "unknown", why: ["author-unknown"] }], about); continue; }
      assert.deepEqual([list[1], complete], [{ id: list[1].id, from: "unknown", omitted: "not-readable" }, { value: false, why: ["message-not-readable", "author-unknown"] }], about);
      const { folder } = await exported(box);
      for (const saved of [allOf(folderOf(box)), allOf(folder)]) assert.ok(!/Original\.|Hidden words\.|More\./.test(saved), about);
    }
    assert.equal(count.on, count.off, `${about}: run`);
  }
});
