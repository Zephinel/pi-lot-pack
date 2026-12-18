// What other extensions say on the bus about the files they read again: read strictly, anything wrong dropped.
import assert from "node:assert/strict";
import { test } from "node:test";

const { createHandled, MAX_PATHS, MAX_SOURCES, readHandles } = await import("../protocol.ts");

test("a message that says which files an extension reads again is read; one that is not one is dropped", () => {
  assert.deepEqual(readHandles({ v: 1, source: "super-footer", paths: ["pi-lot-pack/super-footer.json", "~/.zshrc"] }), { source: "super-footer", paths: ["pi-lot-pack/super-footer.json", "~/.zshrc"] });
  for (const wrong of [null, "x", { v: 2, source: "a", paths: [] }, { v: 1, source: "Bad Name", paths: [] }, { v: 1, source: "a".repeat(33), paths: [] }, { v: 1, source: "a", paths: "x" }, { v: 1, paths: [] }]) {
    assert.equal(readHandles(wrong), undefined, JSON.stringify(wrong));
  }
  // A path that is not clean is no path of an item: dropped, the others kept.
  assert.deepEqual(readHandles({ v: 1, source: "a", paths: ["../x", "/abs", "a//b", "a\\b", 3, "ok.json"] }).paths, ["ok.json"]);
  assert.equal(readHandles({ v: 1, source: "a", paths: Array.from({ length: MAX_PATHS + 5 }, (_, i) => `f${i}`) }).paths.length, MAX_PATHS);
});

test("each extension's last message counts, for as many extensions as the limit", () => {
  const handled = createHandled();
  handled.receive({ v: 1, source: "a", paths: ["one.json"] });
  assert.equal(handled.has("one.json"), true);
  handled.receive({ v: 1, source: "a", paths: ["two.json"] });
  assert.deepEqual([handled.has("one.json"), handled.has("two.json")], [false, true]);
  handled.receive({ v: 1, source: "b", paths: ["one.json"] });
  assert.equal(handled.has("one.json"), true);
  for (let i = 0; i < MAX_SOURCES; i++) handled.receive({ v: 1, source: `s${i}`, paths: [`s${i}.json`] });
  assert.equal(handled.has(`s${MAX_SOURCES - 1}.json`), false, "past the limit");
  handled.receive({ v: 1, source: "a", paths: ["three.json"] });
  assert.equal(handled.has("three.json"), true, "one already heard can still change what it says");
  handled.receive(undefined);
  assert.equal(handled.has("nothing"), false);
});
