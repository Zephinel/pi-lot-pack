// What one sync does with each file, from three copies: the one last synced (base), this computer's (local) and the
// target's (remote), each known by its hash. Pure: what was read is given, nothing is read or written here.
import assert from "node:assert/strict";
import { test } from "node:test";

import { decide, plan } from "../plan.ts";

const settings = { id: "settings", path: "settings.json", key: "settings.json", kind: "file", json: true };
const adapters = { id: "adapters", path: "pi-lot-pack/notifier-adapters", key: "adapters", kind: "folder", include: ["*.json"], json: false };
const agents = { id: "agents", path: "agents", key: "agents", kind: "folder", json: false };

/** One target's observation: maps from key (remote, base) or path (local) to hash. */
const seen = ({ local = {}, remote = {}, base = {} }) => ({
  local: new Map(Object.entries(local)),
  remote: new Map(Object.entries(remote)),
  base: new Map(Object.entries(base)),
});
const byKey = (actions) => Object.fromEntries(actions.map((one) => [one.key, one.do]));

test("each case of the three copies has one action", () => {
  const cases = [
    // [base, local, remote, action]
    ["h0", "h0", "h0", "nothing"],
    [undefined, "h1", undefined, "push"],
    ["h0", "h1", "h0", "push"],
    [undefined, undefined, "h2", "pull"],
    ["h0", "h0", "h2", "pull"],
    ["h0", undefined, "h0", "delete-remote"],
    ["h0", "h0", undefined, "delete-local"],
    [undefined, "h1", "h1", "same"],
    ["h0", "h1", "h1", "same"],
    ["h0", undefined, undefined, "forget"],
    [undefined, "h1", "h2", "conflict"],
    ["h0", "h1", "h2", "conflict"],
    ["h0", undefined, "h2", "conflict"],
    ["h0", "h1", undefined, "conflict"],
  ];
  for (const [base, local, remote, action] of cases) {
    assert.equal(decide({ base, local, remote, json: false }), action, JSON.stringify({ base, local, remote }));
  }
});

test("a JSON file synced by its fields and changed on both sides is merged, not a conflict yet", () => {
  assert.equal(decide({ base: "h0", local: "h1", remote: "h2", json: true }), "merge");
  assert.equal(decide({ base: undefined, local: "h1", remote: "h2", json: true }), "merge");
  // Deleted on one side and changed on the other stays a conflict: there are no fields to merge.
  assert.equal(decide({ base: "h0", local: undefined, remote: "h2", json: true }), "conflict");
});

test("a conflict says which way: changed on both sides, or deleted on one", () => {
  const actions = plan([settings, agents], seen({
    base: { "settings.json": "h0", "agents/a.md": "h0", "agents/b.md": "h0" },
    local: { "settings.json": "h1", "agents/b.md": "h1" },
    remote: { "settings.json": "h0", "agents/a.md": "h2" },
  }));
  const conflicts = Object.fromEntries(actions.filter((one) => one.do === "conflict").map((one) => [one.key, one.why]));
  assert.deepEqual(conflicts, { "agents/a.md": "deleted-here", "agents/b.md": "deleted-there" });
});

test("a key maps to a path through its item, and a folder item takes only the files it includes", () => {
  const actions = plan([settings, adapters], seen({
    local: { "settings.json": "a", "pi-lot-pack/notifier-adapters/todo.json": "b", "pi-lot-pack/notifier-adapters/notes.txt": "c", "keybindings.json": "d" },
    remote: { "adapters/sub.json": "e", "adapters/x.log": "f", "other/y.json": "g" },
  }));
  assert.deepEqual(actions.map(({ item, key, path, do: what }) => ({ item, key, path, do: what })), [
    { item: "settings", key: "settings.json", path: "settings.json", do: "push" },
    { item: "adapters", key: "adapters/sub.json", path: "pi-lot-pack/notifier-adapters/sub.json", do: "pull" },
    { item: "adapters", key: "adapters/todo.json", path: "pi-lot-pack/notifier-adapters/todo.json", do: "push" },
  ]);
});

test("a file that leaves every item's scope is forgotten, never deleted on either side", () => {
  // The last sync had agents/a.md and an item that is gone; now agents/ excludes *.md and the other item is removed.
  const narrowed = { ...agents, exclude: ["*.md"] };
  const actions = plan([narrowed], seen({
    base: { "agents/a.md": "h0", "keybindings.json": "h0" },
    local: { "agents/a.md": "h0" },
    remote: { "agents/a.md": "h0", "keybindings.json": "h0" },
  }));
  assert.deepEqual(byKey(actions), { "agents/a.md": "forget", "keybindings.json": "forget" });
});

test("the sync extension's own files and the target's list of items are never in an item", () => {
  const whole = { id: "pack", path: "pi-lot-pack", key: "pi-lot-pack", kind: "folder", json: false };
  const root = { id: "all", path: "x", key: "_sync", kind: "folder", json: false };
  const actions = plan([whole, root], seen({
    local: { "pi-lot-pack/sync.json": "a", "pi-lot-pack/sync/state.json": "b", "pi-lot-pack/notifier.json": "c" },
    remote: { "_sync/items.json": "d" },
  }));
  assert.deepEqual(byKey(actions), { "pi-lot-pack/notifier.json": "push" });
});

test("more than half of the files deleted on one side waits for a yes; fewer do not", () => {
  const base = { "agents/a.md": "h", "agents/b.md": "h", "agents/c.md": "h", "agents/d.md": "h" };
  const two = plan([agents], seen({ base, local: { "agents/c.md": "h", "agents/d.md": "h" }, remote: base }));
  assert.deepEqual(two.filter((one) => one.held).map((one) => one.key), [], "half is not more than half");
  const three = plan([agents], seen({ base, local: { "agents/d.md": "h" }, remote: base }));
  assert.deepEqual(three.filter((one) => one.held).map((one) => one.key), ["agents/a.md", "agents/b.md", "agents/c.md"]);
  assert.ok(three.filter((one) => one.held).every((one) => one.do === "delete-remote"));
  // An empty side, such as a folder that is gone or a target that lists nothing, is all deleted: it waits too.
  const empty = plan([agents], seen({ base, local: base, remote: {} }));
  assert.equal(empty.filter((one) => one.held).length, 4);
  // The other side's deletions are counted apart.
  const each = plan([agents], seen({ base, local: { "agents/b.md": "h", "agents/c.md": "h", "agents/d.md": "h" }, remote: { "agents/a.md": "h", "agents/c.md": "h", "agents/d.md": "h" } }));
  assert.deepEqual(each.filter((one) => one.held), []);
});

test("names that are one name on a system that ignores case are not synced, and say so", () => {
  const actions = plan([agents], seen({ local: { "agents/Notes.md": "a" }, remote: { "agents/notes.md": "b" } }));
  assert.deepEqual(actions.map(({ key, do: what }) => ({ key, do: what })), [
    { key: "agents/Notes.md", do: "clash" },
    { key: "agents/notes.md", do: "clash" },
  ]);
});

test("a file item takes its one key, not files beside it", () => {
  const actions = plan([settings], seen({ remote: { "settings.json": "a", "settings.json.bak": "b" }, local: { "settings.json/x": "c" } }));
  assert.deepEqual(byKey(actions), { "settings.json": "pull" });
});

test("nothing to do is said for each file, so the state can be kept for files that are the same", () => {
  const actions = plan([settings], seen({ base: { "settings.json": "h0" }, local: { "settings.json": "h0" }, remote: { "settings.json": "h0" } }));
  assert.deepEqual(actions, [{ item: "settings", key: "settings.json", path: "settings.json", json: true, do: "nothing", base: "h0", local: "h0", remote: "h0" }]);
});
