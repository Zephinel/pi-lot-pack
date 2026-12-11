// What a file is called on both sides: a key on a target, a path in Pi's agent folder. A name that came from a target
// is less trusted than this computer's settings, so every name is checked here, once, before anything reads or writes it.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { below, cleanPath, clashes, isOwn, joinPath, MANIFEST_KEY, matches, overlap, relativeTo, reservedKey, within } from "../paths.ts";

test("a clean path is relative, with / between its parts, in Unicode's composed form", () => {
  assert.equal(cleanPath("settings.json"), "settings.json");
  assert.equal(cleanPath("pi-lot-pack/notifier-adapters/todo.json"), "pi-lot-pack/notifier-adapters/todo.json");
  // The decomposed é of a Mac file name and the composed é of another computer are one name.
  assert.equal(cleanPath("cafe\u0301.json"), "caf\u00e9.json");
});

test("a name that could leave its folder, or is not one name on every system, is not a path", () => {
  for (const raw of [
    "", "/settings.json", "../settings.json", "a/../../b", "a/./b", "./a", "a//b", "a/", "a\\b", "C:/x", "c:x",
    "a\u0000b", "a\nb", "a\u007fb", ".", "..", 42, null, undefined, {},
    // Names that Windows cannot store: its reserved characters, a dot or space at the end, a device name.
    // Characters that change how the name reads on a screen: C1 controls, and marks that change the direction of text.
    "a\u0085b", "a\u009bb", "agents/\u202eevil.md", "a\u200eb", "a\u200fb", "a\u2066b", "a\u2069b", "a\u061cb",
    "notes:2024.md", "a*.md", "a?.md", 'a".md', "a<b", "a>b", "a|b", "a.", "a /b", "con", "NUL.txt", "agents/com1.md", "Lpt9",
  ]) assert.equal(cleanPath(raw), undefined, JSON.stringify(raw));
  for (const raw of [".hidden", "a.b.c", "console.md", "nul-x.md", "com10.md", "a b.md"]) assert.equal(cleanPath(raw), raw);
});

test("a path is within itself and the folders above it, never within a name that only starts the same", () => {
  assert.equal(within("agents", "agents"), true);
  assert.equal(within("agents", "agents/reviewer.md"), true);
  assert.equal(within("agents", "agents-old/reviewer.md"), false);
  assert.equal(within("agents/reviewer.md", "agents"), false);
  assert.equal(relativeTo("agents", "agents/a/b.md"), "a/b.md");
  assert.equal(relativeTo("settings.json", "settings.json"), "");
  assert.equal(joinPath("agents", "a/b.md"), "agents/a/b.md");
  assert.equal(joinPath("settings.json", ""), "settings.json");
});

test("two paths overlap when one is within the other", () => {
  assert.equal(overlap("pi-lot-pack", "pi-lot-pack/notifier.json"), true);
  assert.equal(overlap("pi-lot-pack/notifier.json", "pi-lot-pack"), true);
  assert.equal(overlap("agents", "agents"), true);
  assert.equal(overlap("agents", "agents2"), false);
});

test("the sync extension's own files are never synced: not as an item, not inside one", () => {
  for (const own of ["pi-lot-pack/sync.json", "pi-lot-pack/sync", "pi-lot-pack/sync/state.json", "pi-lot-pack/sync/trash/1/settings.json"]) {
    assert.equal(isOwn(own), true, own);
  }
  // A folder that holds them can be an item: they are left out of it.
  assert.equal(isOwn("pi-lot-pack"), false);
  for (const other of ["pi-lot-pack/sync-notes.json", "pi-lot-pack/syncing/x.json", "settings.json"]) assert.equal(isOwn(other), false, other);
  // In any letter case: on a Mac or on Windows, PI-LOT-PACK/Sync.json is the same file.
  for (const own of ["PI-LOT-PACK/Sync.json", "Pi-Lot-Pack/SYNC", "pi-lot-pack/Sync/state.json"]) assert.equal(isOwn(own), true, own);
});

test("the list of items on a target has a key of its own that no item can use", () => {
  assert.equal(reservedKey(MANIFEST_KEY), true);
  assert.equal(reservedKey("_sync"), true);
  assert.equal(reservedKey("_sync/other.json"), true);
  assert.equal(reservedKey("_syncs/x.json"), false);
  assert.equal(reservedKey("settings.json"), false);
  for (const key of ["_SYNC/items.json", "_Sync"]) assert.equal(reservedKey(key), true, key);
});

test("a file is in a folder item when an include matches it, or there is none, and no exclude does", () => {
  assert.equal(matches("a.json", undefined, undefined), true);
  assert.equal(matches("a.json", ["*.json"], undefined), true);
  // One star stays in one folder; two cross folders.
  assert.equal(matches("sub/a.json", ["*.json"], undefined), false);
  assert.equal(matches("sub/a.json", ["**/*.json"], undefined), true);
  assert.equal(matches("a.json", ["**/*.json"], undefined), true);
  assert.equal(matches("a.log", ["*.json"], undefined), false);
  assert.equal(matches("permissions/rules.json", ["**/*.json"], ["permissions/**"]), false);
  assert.equal(matches("a.json", ["*.json"], ["a.json"]), false);
  assert.equal(matches("a.json", [], undefined), false, "an empty include takes nothing");
});

test("names that differ only in case, or only in how a letter is written, clash on some systems", () => {
  assert.deepEqual(clashes(["a.json", "b.json"]), []);
  assert.deepEqual(clashes(["Settings.json", "settings.json", "x.json"]), [["Settings.json", "settings.json"]]);
  assert.deepEqual(clashes(["caf\u00e9.json", "CAF\u00c9.json"]), [["CAF\u00c9.json", "caf\u00e9.json"]]);
  assert.deepEqual(clashes(["a.json", "a.json"]), [], "the same name twice is one name");
});

test("a path on this computer is below a folder when it is in it, also with a name that starts with two dots", () => {
  const root = join("/", "home", "me");
  assert.equal(below(root, root), "");
  assert.equal(below(root, join(root, "..notes", "a.md")), join("..notes", "a.md"));
  assert.equal(below(root, join("/", "home")), undefined);
  assert.equal(below(root, join("/", "home", "other")), undefined);
});
