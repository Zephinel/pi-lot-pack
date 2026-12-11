// The list of a target's items, kept on the target, so that another computer that connects finds them. An item is read
// from the target, which is less trusted than this computer: each is checked here, and one that is not usable is left
// out with the reason, the others still sync.
import assert from "node:assert/strict";
import { test } from "node:test";

import { addItem, readManifest, removeItem, renderManifest } from "../manifest.ts";

const settings = { id: "settings", path: "settings.json", kind: "file", json: { mode: "omit", keys: ["deviceId"], keepLocalPackages: true } };
const agents = { id: "agents", path: "agents", kind: "folder", include: ["**/*.md"] };
const text = (items) => JSON.stringify({ v: 1, items });

test("a list of usable items is read as written, with each key the same as its path", () => {
  const read = readManifest(text([settings, agents]));
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.items, [{ ...settings, key: "settings.json" }, { ...agents, key: "agents" }]);
});

test("a file that is not a list of items says so, and gives no items", () => {
  for (const bad of ["", "[]", '{"v":2,"items":[]}', '{"v":1}', '{"v":1,"items":{}}']) {
    const read = readManifest(bad);
    assert.equal(read.items.length, 0, bad);
    assert.equal(read.unusable, true, bad);
  }
});

test("an item that is not usable is left out with the reason, and the others stay", () => {
  const bad = [
    { id: "Bad Id", path: "a.json", kind: "file" },
    { id: "up", path: "../outside", kind: "file" },
    { id: "abs", path: "/etc/hosts", kind: "file" },
    { id: "home", path: "~", kind: "folder" },
    { id: "home-up", path: "~/../x", kind: "file" },
    { id: "own", path: "pi-lot-pack/sync.json", kind: "file" },
    { id: "own-folder", path: "pi-lot-pack/sync/trash", kind: "folder" },
    { id: "reserved", path: "_sync/x.json", kind: "file" },
    { id: "own-case", path: "PI-LOT-PACK/Sync.json", kind: "file" },
    { id: "reserved-case", path: "_SYNC/items.json", kind: "file" },
    { id: "kind", path: "b.json", kind: "link" },
    { id: "jsonc", path: "c.jsonc", kind: "file", json: { mode: "omit", keys: [], keepLocalPackages: false } },
    { id: "json-folder", path: "d", kind: "folder", json: { mode: "omit", keys: [], keepLocalPackages: false } },
    { id: "mode", path: "e.json", kind: "file", json: { mode: "drop", keys: [], keepLocalPackages: false } },
    { id: "globs", path: "f", kind: "folder", include: "*.json" },
  ];
  const read = readManifest(text([settings, ...bad]));
  assert.deepEqual(read.items.map((item) => item.id), ["settings"]);
  assert.deepEqual(read.problems.map((problem) => problem.id), bad.map((item) => item.id));
  assert.ok(read.problems.every((problem) => typeof problem.why === "string" && problem.why.length > 0));
});

test("an item in the home folder, after ~/, is usable as written", () => {
  const read = readManifest(text([settings, { id: "zshrc", path: "~/.zshrc", kind: "file" }]));
  assert.deepEqual(read.items.map((item) => [item.id, item.path, item.key]), [["settings", "settings.json", "settings.json"], ["zshrc", "~/.zshrc", "~/.zshrc"]]);
});

test("two items with one id are both left out: neither is known to be the right one", () => {
  const read = readManifest(text([settings, { id: "settings", path: "other.json", kind: "file" }, agents]));
  assert.deepEqual(read.items.map((item) => item.id), ["agents"]);
  assert.deepEqual(read.problems, [{ id: "settings", why: "taken-id" }, { id: "settings", why: "taken-id" }]);
});

test("two items where one path is within the other are both left out: no file belongs to two items", () => {
  const read = readManifest(text([{ id: "pack", path: "pi-lot-pack", kind: "folder" }, { id: "notifier", path: "pi-lot-pack/notifier.json", kind: "file" }, agents]));
  assert.deepEqual(read.items.map((item) => item.id), ["agents"]);
  assert.deepEqual(read.problems.map((problem) => problem.id), ["pack", "notifier"]);
});

test("an item is added to the latest list and removed from it, and the list is written back the same way", () => {
  const latest = readManifest(text([agents]));
  const added = addItem(latest, settings);
  assert.deepEqual(added.items?.map((item) => item.id), ["agents", "settings"]);
  assert.equal(addItem(added, { ...settings, path: "x.json" }).taken, "id", "an id that is there");
  assert.equal(addItem(added, { id: "more", path: "agents/x.md", kind: "file" }).taken, "path", "a path within another item's");
  const removed = removeItem(added, "agents");
  assert.deepEqual(removed.items.map((item) => item.id), ["settings"]);
  assert.deepEqual(readManifest(renderManifest(removed)).items, removed.items);
  // An item left out keeps its place in the file: removing another does not lose it.
  const kept = readManifest(text([agents, { id: "Bad Id", path: "a", kind: "file" }]));
  assert.match(renderManifest(removeItem(kept, "agents")), /Bad Id/);
});

test("two items whose paths differ only in letter case are both left out, and such an item is not added", () => {
  const manifest = readManifest(JSON.stringify({ v: 1, items: [{ id: "a", path: "Agents", kind: "folder" }, { id: "b", path: "agents/x.md", kind: "file" }] }));
  assert.deepEqual(manifest.items, []);
  assert.deepEqual(manifest.problems.map((one) => one.why), ["overlap", "overlap"]);
  const one = readManifest(JSON.stringify({ v: 1, items: [{ id: "a", path: "Agents", kind: "folder" }] }));
  assert.deepEqual(addItem(one, { id: "b", path: "agents", kind: "folder" }), { taken: "path" });
});

test("several items are added to the list in one step", () => {
  const manifest = readManifest(JSON.stringify({ v: 1, items: [] }));
  const added = addItem(manifest, [{ id: "a", path: "a.json", kind: "file" }, { id: "b", path: "b.json", kind: "file" }]);
  assert.deepEqual(added.items.map((item) => item.id), ["a", "b"]);
});

test("an item is not added over items already left out for overlapping, and an empty include list is not usable", () => {
  const left = readManifest(JSON.stringify({ v: 1, items: [{ id: "a", path: "Agents", kind: "folder" }, { id: "b", path: "agents/x.md", kind: "file" }] }));
  assert.deepEqual(addItem(left, { id: "c", path: "agents/y.md", kind: "file" }), { taken: "path" });
  const empty = readManifest(JSON.stringify({ v: 1, items: [{ id: "a", path: "agents", kind: "folder", include: [] }] }));
  assert.deepEqual(empty.problems, [{ id: "a", why: "globs" }]);
});
