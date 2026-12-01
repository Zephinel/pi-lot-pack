// Storage/kept.ts keeps what this window knows of each file and the places whose save failed, as Pi keeps its
// settings: a choice holds and is written at once, in one synchronous step, so nothing in this window comes between.
// One case per rule; the files are in memory, and a save fails or another window writes when a case says so.
import assert from "node:assert/strict";
import { test } from "node:test";

import { changeOf } from "../../src/permissions/storage/document.ts";
import { createKept } from "../../src/permissions/storage/kept.ts";

const FILES = { d: "/kept/decisions.json", g: "/kept/grants.json" };

/** Two files and a document in memory only (`m`, a session without a file of its own); `failing` makes saves of a file fail. */
function world() {
  const files = new Map();
  const failing = new Set();
  const save = (part) => {
    if (failing.has(part.file)) throw new Error("EIO");
    const change = changeOf(part, files.get(part.file));
    if (change.next !== undefined) files.set(part.file, change.next);
    return change.after;
  };
  const kept = createKept({ d: { file: FILES.d }, g: { file: FILES.g }, m: {} }, { save });
  const doc = (name = "d") => (files.has(FILES[name]) ? JSON.parse(files.get(FILES[name])) : {});
  return {
    kept, failing,
    file: doc,
    view: (name = "d") => kept.current().view(name),
    /** This window reads the file again, as the stores do before a page is shown. */
    read: (name = "d") => kept.refresh(name, doc(name)),
    /** Another window writes a place of a file. */
    other(place, value, name = "d") { const document = doc(name); if (value === null) delete document[place]; else document[place] = value; files.set(FILES[name], JSON.stringify(document)); },
    fail: (name = "d") => failing.add(FILES[name]),
    mend: (name = "d") => failing.delete(FILES[name]),
  };
}
const write = (place, value, document = "d") => ({ document, write: { path: [place], ...(value === null ? {} : { value }) } });

test("a choice holds and is written at once, only its own writes, to what the file holds then", () => {
  const w = world();
  w.other("theirs", "deny");
  const result = w.kept.apply([write("npm", "allow")]);
  assert.deepEqual(result, { outcome: "saved", saved: ["d"] });
  assert.deepEqual(w.file(), { theirs: "deny", npm: "allow" }, "another window's choice stays");
  assert.deepEqual(w.view(), { theirs: "deny", npm: "allow" }, "and this window knows it now");
});

test("two windows that change the same place: the later one stands", () => {
  const w = world();
  w.kept.apply([write("npm", "allow")]);
  w.other("npm", "deny");
  w.read();
  assert.equal(w.view().npm, "deny");
  w.kept.apply([write("npm", "allow")]);
  assert.equal(w.file().npm, "allow");
});

test("a choice not saved holds for this session only, is never written later, and says so", () => {
  const w = world();
  w.fail();
  const result = w.kept.apply([write("npm", "allow")]);
  assert.deepEqual([result.outcome, result.error], ["not-saved", "other"], "an I/O error is said as one of the reasons");
  assert.equal(w.view().npm, "allow", "it holds here");
  assert.equal(w.kept.current().notSaved, "other", "and is said not to be saved");
  w.mend();
  assert.equal(w.kept.apply([write("bar", "low")]).outcome, "saved");
  assert.equal(w.file().npm, undefined, "a later save of the same file does not write it");
  assert.equal(w.view().npm, "allow", "it still holds");
  assert.equal(w.kept.current().notSaved, "other", "a save of something else does not make it saved");
  w.read();
  assert.equal(w.view().npm, "allow", "a read that finds the file as before keeps it");
});

test("a choice not saved gives way when this window learns another window decided there, by a read or by its own save", () => {
  for (const learns of ["a read", "a save of another place"]) {
    const w = world();
    w.fail();
    w.kept.apply([write("npm", "allow")]);
    w.mend();
    w.other("npm", "deny");
    if (learns === "a read") w.read(); else w.kept.apply([write("bar", "low")]);
    assert.equal(w.view().npm, "deny", `${learns}: another window's choice stands`);
    assert.equal(w.kept.current().notSaved, undefined, `${learns}: nothing of this session is left unsaved`);
  }
});

test("compared with what this window knew before that save, its own earlier write is not another window deciding", () => {
  const w = world();
  w.kept.apply([write("npm", "allow")]);
  w.fail();
  w.kept.apply([write("npm", "deny")]);
  w.mend();
  w.read();
  assert.equal(w.view().npm, "deny");
});

test("a later choice at a place that failed is written, and the failed one is over", () => {
  const w = world();
  w.fail();
  w.kept.apply([write("npm", "allow")]);
  w.mend();
  assert.equal(w.kept.apply([write("npm", null)]).outcome, "saved");
  assert.equal(w.view().npm, undefined);
  assert.equal(w.kept.current().notSaved, undefined);
});

test("chosen from a page: done when this window holds at its places what the page showed, else none of it", () => {
  const w = world();
  const shown = w.kept.current().shown;
  w.other("npm", "deny");
  w.read();
  assert.deepEqual(w.kept.apply([write("npm", "allow"), write("bar", "low")], shown), { outcome: "changed", saved: [] });
  assert.deepEqual(w.file(), { npm: "deny" }, "nothing written");
  assert.equal(w.view().bar, undefined, "nothing holds");
  assert.equal(w.kept.apply([write("npm", "allow")], w.kept.current().shown).outcome, "saved", "shown as it is now, it is done");
});

test("something taken away that is gone already is as good as taken away", () => {
  const w = world();
  w.kept.apply([write("npm", "allow")]);
  const shown = w.kept.current().shown;
  w.other("npm", null);
  w.read();
  assert.equal(w.kept.apply([write("npm", null)], shown).outcome, "saved");
});

test("a page shows a choice not saved as it holds, and a change chosen from it is compared with that", () => {
  const w = world();
  w.fail();
  w.kept.apply([write("npm", "allow")]);
  w.mend();
  const shown = w.kept.current().shown;
  assert.equal(shown.d.npm, "allow");
  assert.equal(w.kept.apply([write("npm", "deny")], shown).outcome, "saved");
  assert.equal(w.file().npm, "deny");
});

test("a change of two files whose second cannot be written: the first is written, the second holds for this session", () => {
  const w = world();
  w.fail("g");
  const result = w.kept.apply([write("npm", "allow"), write("make", "allow", "g")]);
  assert.deepEqual([result.outcome, result.saved], ["not-saved", ["d"]]);
  assert.equal(w.file().npm, "allow");
  assert.equal(w.file("g").make, undefined);
  assert.equal(w.view("g").make, "allow");
});

test("a document without a file holds at once, for its session only", () => {
  const w = world();
  assert.equal(w.kept.apply([write("level", "strict", "m")]).outcome, "saved");
  assert.equal(w.view("m").level, "strict");
  w.kept.enterSession();
  assert.equal(w.view("m").level, undefined);
});

test("in another session, what failed in the one before no longer holds, and is not said", () => {
  const w = world();
  w.fail();
  w.kept.apply([write("npm", "allow")]);
  w.mend();
  w.kept.enterSession();
  assert.equal(w.view().npm, undefined);
  assert.equal(w.kept.current().notSaved, undefined);
});

// A save's failure reached the screen as the raw error (a system message with a path, "not a JSON object").
// What fails is now one of a closed set of reasons, each worded in copy.ts; nothing else can be shown.
test("a failed save is one of a closed set of reasons, never the raw error", async () => {
  const { notSavedOf } = await import("../../src/permissions/storage/document.ts");
  const { text } = await import("../../extensions/permissions/copy.ts");
  const denied = Object.assign(new Error("EACCES: permission denied, open '/Users/kim/.pi/agent/secret.json'"), { code: "EACCES" });
  const cases = [[new Error("busy"), "busy"], [new Error("unwritable"), "unwritable"], [new Error("not-json"), "not-json"], [denied, "denied"],
    [new Error("not a JSON object"), "other"], [new Error("Unexpected token } in JSON at position 3: {\"key\": \"sk-abc\"}"), "other"], ["thrown text", "other"]];
  for (const [caught, code] of cases) assert.equal(notSavedOf(caught), code, String(caught));
  for (const code of ["busy", "unwritable", "not-json", "denied", "other"]) {
    const said = text.page.saveError(code);
    assert.doesNotMatch(said, /undefined|EACCES|\/Users|sk-abc|JSON object/, said);
  }
  // Through the kept layer: what the snapshot carries is the reason, not the message.
  const kept = createKept({ d: { file: "/kept/denied.json" } }, { save: () => { throw denied; } });
  const result = kept.apply([{ document: "d", write: { path: ["level"], value: "strict" } }]);
  assert.deepEqual([result.outcome, result.error, kept.current().notSaved], ["not-saved", "denied", "denied"]);
});
