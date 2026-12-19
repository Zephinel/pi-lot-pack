// A JSON file synced by its fields, such as Pi's settings.json: some keys belong to this computer only, and the local
// package paths in `packages` work only here. Each side's copy is reduced to the fields that are synced, the three
// copies (the last synced one, this computer's, the target's) are merged field by field, and the result goes back into
// each side without touching what that side keeps for itself.
import assert from "node:assert/strict";
import { test } from "node:test";

import { applyLocal, applyRemote, isLocalPackage, merge, parseObject, project, render, viewText } from "../transform.ts";

const settingsFields = { mode: "omit", keys: ["deviceId", "shellPath", "lastChangelogVersion", "extensionChangelogVersions"], keepLocalPackages: true };
const view = (object) => project(settingsFields, object);

test("a package is a local path when it does not start with a source Pi installs from", () => {
  for (const local of ["../../.local/share/ryugi/plugin", "./x", "/abs/x", "~/x", "file:/abs/x", "pkgs/foo", "  ./x  "]) {
    assert.equal(isLocalPackage(local), true, local);
    assert.equal(isLocalPackage({ source: local, extensions: [] }), true, `object ${local}`);
  }
  for (const shared of ["npm:pi-web-access", "git:git@host:me/pack.git", "github:me/pack", "https://example.com/x.tgz", "http://x", "ssh://git@x/y", "builtin:x"]) {
    assert.equal(isLocalPackage(shared), false, shared);
    assert.equal(isLocalPackage({ source: shared }), false, `object ${shared}`);
  }
});

test("the synced view leaves out the keys of this computer and the local package paths", () => {
  const settings = {
    defaultModel: "m", deviceId: "d1", shellPath: "/bin/zsh",
    packages: ["npm:a", "../../local/plugin", { source: "npm:b", extensions: [] }, { source: "./mine" }, "npm:a"],
  };
  assert.deepEqual(view(settings), { defaultModel: "m", packages: ["npm:a", { source: "npm:b", extensions: [] }] });
  assert.deepEqual(project({ mode: "pick", keys: ["theme"], keepLocalPackages: false }, { theme: "dark", deviceId: "d" }), { theme: "dark" });
});

test("the view's text does not change with the order of the keys, only with their values", () => {
  assert.equal(viewText({ a: 1, b: { c: 2, d: 3 } }), viewText({ b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(viewText({ a: [1, 2] }), viewText({ a: [2, 1] }));
});

test("changes to different keys on the two sides are both kept", () => {
  const base = { theme: "dark", defaultModel: "a" };
  const result = merge(base, { theme: "light", defaultModel: "a" }, { theme: "dark", defaultModel: "b" });
  assert.deepEqual(result, { merged: { theme: "light", defaultModel: "b" } });
});

test("one key changed to different values on the two sides is a conflict until a side is preferred", () => {
  const base = { theme: "dark", quietStartup: true };
  const local = { theme: "light", quietStartup: false };
  const remote = { theme: "solarized", quietStartup: true };
  assert.deepEqual(merge(base, local, remote), { conflicts: ["theme"] });
  assert.deepEqual(merge(base, local, remote, "local"), { merged: { theme: "light", quietStartup: false } });
  assert.deepEqual(merge(base, local, remote, "remote"), { merged: { theme: "solarized", quietStartup: false } });
});

test("a key removed on one side is removed; a key added on one side is added", () => {
  const base = { theme: "dark", hideThinkingBlock: false };
  assert.deepEqual(merge(base, { theme: "dark", hideThinkingBlock: false, tuiMode: "fullscreen" }, { theme: "dark" }),
    { merged: { theme: "dark", tuiMode: "fullscreen" } });
});

test("with no last synced copy, keys of one side are taken and different values of one key are a conflict", () => {
  assert.deepEqual(merge(undefined, { a: 1, b: 2 }, { b: 2, c: 3 }), { merged: { a: 1, b: 2, c: 3 } });
  assert.deepEqual(merge(undefined, { a: 1 }, { a: 2 }), { conflicts: ["a"] });
  assert.deepEqual(merge(undefined, { a: 1 }, { a: 2 }, "remote"), { merged: { a: 2 } });
});

test("a key this computer leaves out keeps its value on the target: leaving it out removes it nowhere", () => {
  // The last synced copy still has theme; theme is now left out, so it is in no view and nobody removes it.
  const fields = { ...settingsFields, keys: [...settingsFields.keys, "theme"] };
  const base = project(fields, { theme: "dark", defaultModel: "a" });
  const local = { theme: "light", defaultModel: "b", deviceId: "d1" };
  const remote = { theme: "dark", defaultModel: "a", deviceId: "d0" };
  const result = merge(base, project(fields, local), project(fields, remote));
  assert.deepEqual(result, { merged: { defaultModel: "b" } });
  assert.deepEqual(applyRemote(fields, remote, result.merged), { theme: "dark", defaultModel: "b", deviceId: "d0" });
  assert.deepEqual(applyLocal(fields, local, result.merged), { theme: "light", defaultModel: "b", deviceId: "d1" });
});

test("packages installed on two computers at once are both kept, and one removed on a side is removed", () => {
  const base = { packages: ["npm:a", "npm:z"] };
  const local = { packages: ["npm:a", "npm:z", "npm:x"] };
  const remote = { packages: ["npm:a", "npm:y"] };
  assert.deepEqual(merge(base, local, remote), { merged: { packages: ["npm:a", "npm:y", "npm:x"] } });
});

test("the side that moved packages gives their order, on both computers alike", () => {
  const base = { packages: ["npm:a", "npm:b", "npm:c"] };
  const moved = { packages: ["npm:c", "npm:a", "npm:b"] };
  assert.deepEqual(merge(base, base, moved), { merged: moved }, "moved on the target");
  assert.deepEqual(merge(base, moved, base), { merged: moved }, "moved here");
  const added = { packages: ["npm:a", "npm:x", "npm:b", "npm:c"] };
  assert.deepEqual(merge(base, added, moved), { merged: { packages: ["npm:c", "npm:a", "npm:x", "npm:b"] } }, "one added here comes after the package it follows here");
  assert.deepEqual(merge(base, { packages: ["npm:a", "npm:b"] }, moved), { merged: { packages: ["npm:a", "npm:b"] } }, "one removed here and none moved: the order of what is left is the same");
  const other = { packages: ["npm:b", "npm:c", "npm:a"] };
  assert.deepEqual(merge(base, other, moved), { merged: other }, "moved on both sides: this computer's order");
  assert.deepEqual(merge(base, other, moved, "remote"), { merged: moved }, "moved on both sides: the side the user chose");
  assert.deepEqual(merge(base, base, moved, "local"), { merged: moved }, "moved on one side only: that side, whichever the user chose");
  assert.deepEqual(merge(undefined, other, moved), { merged: other }, "never synced: this computer's order");
  assert.deepEqual(merge(undefined, other, moved, "remote"), { merged: moved }, "never synced: the side the user chose");
});

test("a package's filters changed differently on the two sides are a conflict on packages", () => {
  const base = { packages: [{ source: "npm:b", extensions: [] }] };
  const local = { packages: [{ source: "npm:b", extensions: ["one"] }] };
  const remote = { packages: [{ source: "npm:b", extensions: ["two"] }] };
  assert.deepEqual(merge(base, local, remote), { conflicts: ["packages"] });
  const preferred = merge(base, local, remote, "remote");
  assert.deepEqual(preferred, { merged: { packages: [{ source: "npm:b", extensions: ["two"] }] } });
});

test("this computer's local packages stay where they were among the others", () => {
  const local = { packages: ["npm:a", "../plugin", "npm:b", "./other", "npm:c"] };
  const merged = { packages: ["npm:a", "npm:new", "npm:c"] };
  // A new package goes before the package it comes before on the target; a local one stays after the one it followed.
  assert.deepEqual(applyLocal(settingsFields, local, merged), { packages: ["npm:a", "../plugin", "./other", "npm:new", "npm:c"] });
  assert.deepEqual(applyLocal(settingsFields, { packages: ["../plugin"] }, {}), { packages: ["../plugin"] }, "local packages stay when no package is synced");
});

test("written back, a file keeps its own keys and their order, and new keys come after them", () => {
  const local = { deviceId: "d1", theme: "dark", packages: ["../plugin"] };
  assert.deepEqual(Object.keys(applyLocal(settingsFields, local, { theme: "light", packages: [], tuiMode: "x" })), ["deviceId", "theme", "packages", "tuiMode"]);
  assert.deepEqual(applyLocal(settingsFields, { theme: "dark" }, {}), {}, "a key removed on the target is removed here");
});

test("a file is written as Pi writes settings, and keeps a final newline only when it had one", () => {
  assert.equal(render({ a: [], b: { c: 1 } }), '{\n  "a": [],\n  "b": {\n    "c": 1\n  }\n}');
  assert.equal(render({ a: 1 }, '{"a":0}\n'), '{\n  "a": 1\n}\n');
});

test("only a JSON object is a file synced by its fields", () => {
  assert.deepEqual(parseObject('{"a":1}'), { a: 1 });
  for (const text of ["[1]", "1", "null", "{", "", '{"a":1} x']) assert.equal(parseObject(text), undefined, text);
  assert.deepEqual(parseObject('﻿{"a":1}'), { a: 1 }, "a byte order mark is not part of the text");
});

test("a package written as text and the same package written with filters are one package", () => {
  const filtered = { source: "npm:foo", extensions: ["a.ts"] };
  assert.deepEqual(merge(undefined, { packages: ["npm:foo"] }, { packages: [filtered] }, "remote"), { merged: { packages: [filtered] } });
  assert.deepEqual(merge({ packages: ["npm:foo"] }, { packages: ["npm:foo"] }, { packages: [filtered] }), { merged: { packages: [filtered] } });
});
