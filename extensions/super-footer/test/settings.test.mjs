import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { words } from "../copy.ts";
import { createSettingsStore, DEFAULTS, newMemory, parseSettings, processMemory } from "../settings.ts";
import { startCustom } from "../presets.ts";
import { inBalanced, settingsText } from "./settings-text.mjs";

/** A store of its own, as a new Pi process has: the stores of one process share what they know of a file. */
const fresh = newMemory;

test("a good file is used; a key it does not know is reported, not fatal", () => {
  const parsed = parseSettings(settingsText({ rows: [{ left: ["cwd"], right: ["*"] }], hide: ["cost"], priority: { cwd: 70 }, color: "red" }), words);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.settings.rows, [{ left: ["cwd"], right: ["*"] }]);
  assert.deepEqual(parsed.unknown, ["color"]);
});

test("a module's color is one of the nine or any #rrggbb", () => {
  const parsed = parseSettings(settingsText({ styles: { cwd: { color: "#FF8800" }, model: { color: "pink" } } }), words);
  assert.equal(parsed.ok, true, parsed.why);
  assert.deepEqual(parsed.settings.styles, { cwd: { color: "#FF8800" }, model: { color: "pink" } });
  for (const color of ["#ff88", "ff8800", "#gg8800", "teal"]) {
    const bad = parseSettings(settingsText({ styles: { cwd: { color } } }), words);
    assert.equal(bad.ok, false, color);
  }
});

test("a wrong value rejects the whole file and says why", () => {
  const cases = [
    ["{", words.settings.notJson],
    ["[]", words.settings.notObject],
    [settingsText({ rows: [] }), inBalanced(words.settings.rows)],
    [settingsText({ rows: [{}, {}, {}, {}] }), inBalanced(words.settings.rows)],
    [settingsText({ rows: [{ left: "cwd" }] }), inBalanced(words.settings.row(0))],
    [settingsText({ rows: [{ left: ["nothing"] }] }), inBalanced(words.settings.unknownModule("nothing"))],
    [settingsText({ rows: [{ left: ["*"], right: ["*"] }] }), inBalanced(words.settings.allOnce)],
    [settingsText({ hide: ["x"] }), inBalanced(words.settings.unknownModule("x"))],
    [settingsText({ priority: { cwd: 101 } }), inBalanced(words.settings.priority)],
    [settingsText({ priority: { cwd: "high" } }), inBalanced(words.settings.priority)],
  ];
  for (const [text, why] of cases) assert.deepEqual(parseSettings(text, words), { ok: false, why }, text);
});

test("the store compares the file's text: the same text changes nothing, a bad file keeps the last good settings", () => {
  let text;
  const store = createSettingsStore("/x/super-footer.json", words, () => text, fresh());
  assert.deepEqual(store.refresh(), { changed: false, unknown: [] }, "no file: the defaults");
  assert.equal(store.current, DEFAULTS);

  text = settingsText({ hide: ["cost"] });
  assert.equal(store.refresh().changed, true);
  assert.deepEqual(store.current.hide, ["cost"]);
  assert.equal(store.refresh().changed, false, "read again, the same text");

  text = "{ broken";
  assert.deepEqual(store.refresh(), { changed: false, rejected: words.settings.notJson, kept: true, unknown: [] });
  assert.deepEqual(store.current.hide, ["cost"], "the last good settings stay");

  text = undefined;
  assert.equal(store.refresh().changed, true, "the file removed: back to the defaults");
  assert.equal(store.current, DEFAULTS);
});

test("a file that cannot be read is reported and keeps the good settings read before", () => {
  let readable = true;
  const store = createSettingsStore("/x/super-footer.json", words, () => {
    if (readable) return settingsText({ hide: ["cost"] });
    throw Object.assign(new Error("denied"), { code: "EACCES" });
  }, fresh());
  store.refresh();
  readable = false;
  assert.deepEqual(store.refresh(), { changed: false, rejected: words.settings.unreadable, kept: true, unknown: [] });
  assert.deepEqual(store.current.hide, ["cost"]);
});

test("a file bad from the start says the defaults are in use, not last good settings", () => {
  const store = createSettingsStore("/x/super-footer.json", words, () => "{ broken", fresh());
  assert.deepEqual(store.refresh(), { changed: false, rejected: words.settings.notJson, kept: false, unknown: [] });
  assert.equal(store.current, DEFAULTS);
});

test("stores of the same file in one process share the last good settings and the notices given", () => {
  let text = settingsText({ rows: [{ left: ["model"], right: [] }] });
  const memory = fresh();
  const first = createSettingsStore("/x/super-footer.json", words, () => text, memory);
  first.refresh();
  text = "{ broken";
  first.refresh();
  assert.equal(first.firstTime("notice"), true);
  // A session switch or /reload loads the extension anew, with a new store of the same file.
  const second = createSettingsStore("/x/super-footer.json", words, () => text, memory);
  assert.deepEqual(second.refresh(), { changed: false, unknown: [] }, "the same broken text: nothing new");
  assert.deepEqual(second.current.rows, [{ left: ["model"], right: [] }]);
  assert.equal(second.firstTime("notice"), false, "said once in this process");
});

test("a key that a row cannot have is told with its place, as one of a preset is, and the rest is used", () => {
  const parsed = parseSettings(settingsText({ rows: [{ left: ["cwd"] }, { lefft: ["model"], right: ["cost"] }] }), words);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.unknown, ["presets.balanced.rows[1].lefft"]);
  assert.deepEqual(parsed.settings.rows, [{ left: ["cwd"], right: [] }, { left: [], right: ["cost"] }]);
});

test("a name with a dot that is not built in is another extension's item; a bare unknown name is an error", () => {
  const parsed = parseSettings(settingsText({ rows: [{ left: ["todo.progress"], right: ["*"] }], hide: ["build.time"], priority: { "todo.progress": 90 } }), words);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parseSettings(settingsText({ rows: [{ left: ["todo"] }] }), words), { ok: false, why: inBalanced(words.settings.unknownModule("todo")) });
});

test("trusted is no setting: Pi's /trust decides, so the key is only an unknown one", () => {
  const parsed = parseSettings(settingsText({ trusted: ["~/Development"] }), words);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.settings.trusted, undefined);
  assert.deepEqual(parsed.unknown, ["trusted"]);
});

test("custom: a text or a command of words with every of 5 seconds or more; custom. names must be defined", () => {
  const parsed = parseSettings(settingsText({ custom: { note: { text: "prod", tone: "warning" }, k8s: { cmd: ["kubectl", "config", "current-context"], every: 30 } }, rows: [{ left: ["custom.note"], right: ["custom.k8s"] }] }), words);
  assert.ok(parsed.ok, parsed.why);
  assert.deepEqual(parsed.settings.custom, { note: { text: "prod", tone: "warning" }, k8s: { cmd: ["kubectl", "config", "current-context"], every: 30, tone: "muted" } });
  for (const entry of [{ cmd: "kubectl" }, { cmd: [] }, { cmd: ["x"], every: 4 }, { text: "a", cmd: ["x"] }, { text: "a", tone: "red" }, { text: "a", other: 1 }, { text: " " }]) {
    assert.deepEqual(parseSettings(settingsText({ custom: { a: entry } }), words), { ok: false, why: words.settings.customEntry("a") }, JSON.stringify(entry));
  }
  assert.equal(parseSettings(settingsText({ custom: { "Bad Name": { text: "a" } } }), words).ok, false);
  assert.deepEqual(parseSettings(settingsText({ rows: [{ left: ["custom.none"] }] }), words), { ok: false, why: inBalanced(words.settings.unknownModule("custom.none")) });
  assert.equal(parseSettings(settingsText({ custom: { a: { cmd: ["x"], every: 86_401 } } }), words).ok, false, "past a day: Node's timer would overflow");
  assert.equal(parseSettings(settingsText({ custom: { a: { cmd: ["x"], every: 86_400 } } }), words).ok, true);
  assert.deepEqual(parseSettings(settingsText({ customCommands: "notify" }), words).unknown, ["customCommands"], "the mode is not a setting: a settings write cannot switch it");
});

test("a known key given as null, or a row given as a list, makes the file unusable; the last good settings stay", () => {
  for (const wrong of [{ use: null }, { glyphs: null }, { presets: null }, { presets: { balanced: null } }, { presets: { balanced: { rowGap: null } } }, { presets: { balanced: { padding: null } } }, { presets: { balanced: { rows: [[]] } } }]) {
    assert.equal(parseSettings(JSON.stringify(wrong), words).ok, false, JSON.stringify(wrong));
  }
  let text = JSON.stringify({ use: "detailed" });
  const store = createSettingsStore("null-and-list", words, () => text, newMemory());
  store.refresh();
  const good = store.current.rows.length;
  text = JSON.stringify({ use: "detailed", presets: { detailed: { rows: [[]] } } });
  store.refresh();
  assert.equal(store.current.rows.length, good);
  assert.ok(store.state.problem);
});

test("every settings example in the README and the skill's reference is a usable file with no unknown key", () => {
  for (const file of ["../README.md", "../skills/super-footer/references/settings.md"]) {
    const text = readFileSync(join(import.meta.dirname, file), "utf8");
    const blocks = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((found) => found[1]);
    assert.ok(blocks.length, file);
    for (const block of blocks) {
      const read = parseSettings(block, words);
      assert.ok(read.ok, `${file}: ${read.why}\n${block}`);
      assert.deepEqual(read.unknown, [], `${file}:\n${block}`);
    }
  }
});

test("what Custom started with is read as its changes are: a wrong one makes the file unusable", () => {
  const custom = (start) => parseSettings(JSON.stringify({ use: "custom", presets: { custom: { from: "balanced", start } } }), words);
  assert.equal(custom({ palette: "nord", rows: [{ left: ["cwd"], right: ["*"] }] }).ok, true);
  assert.deepEqual(custom({ palette: "nord" }).unknown, []);
  for (const wrong of [null, [], { palette: "no such set" }, { rows: [[]] }]) assert.equal(custom(wrong).ok, false, JSON.stringify(wrong));
  // A key it does not know is told and kept, as in a preset's changes: started from such a preset, Custom still starts.
  assert.deepEqual(custom({ note: "mine" }).unknown, ["presets.custom.start.note"]);
  const document = { presets: { balanced: { padding: 2, note: "mine" } } };
  startCustom(document, "balanced");
  const read = parseSettings(JSON.stringify(document), words);
  assert.ok(read.ok, read.why);
  assert.deepEqual([read.settings.use, read.settings.padding], ["custom", 2]);
});

test("a save says what the file held before it and after; put back, the file is as it was, only while nothing changed it since", () => {
  let text;
  let writes = 0;
  const store = createSettingsStore("/x/super-footer.json", words, () => text, fresh(), (_file, next) => { text = next; writes += 1; });
  store.refresh();
  // No file before: putting it back leaves a file that reads as the defaults, through a link too.
  const first = store.save((document) => { document.glyphs = "nerd"; });
  assert.deepEqual([first.ok, first.before, first.after], [true, undefined, text]);
  assert.equal(store.text, text);
  assert.deepEqual(store.putBack(first), { ok: true });
  assert.equal(text, "{}\n");
  assert.deepEqual(store.current, parseSettings("{}\n", words).settings);
  assert.equal(store.current.glyphs, "auto");
  // Changed since, by hand, by another window or by the terminal page: nothing is put back.
  const second = store.save((document) => { document.glyphs = "unicode"; });
  text = settingsText({ hide: ["cost"] });
  store.refresh();
  const before = writes;
  assert.deepEqual(store.putBack(second), { ok: false, changedSince: true });
  assert.equal(writes, before);
  assert.deepEqual(store.current.hide, ["cost"]);
  // What was there before is put back only if it reads: a save never leaves a file out of use.
  text = JSON.stringify({ glyphs: 5 });
  store.refresh();
  const mended = store.save((document) => { document.glyphs = "nerd"; });
  assert.equal(mended.ok, true);
  const undone = store.putBack(mended);
  assert.equal(undone.ok, false);
  assert.equal(undone.changedSince, undefined);
  assert.equal(typeof undone.why, "string");
  assert.equal(JSON.parse(text).glyphs, "nerd", "the mended file stays");
});

// A put-back compared the text alone, and a text changed away and back by another page was
// taken for the file as the save left it. A save is put back only while the text the store last saw of the file is the
// one that save left, seen no other text since, whoever changed it (what the store saw, not a count).
test("a save is put back only while the store has seen no other text of the file since: away and back, read from outside, read by another save", () => {
  let text;
  const store = createSettingsStore("/x/super-footer.json", words, () => text, fresh(), (_file, next) => { text = next; });
  store.refresh();
  // The same text saved again is no change: the save before it can still be put back.
  const nord = store.save((document) => { document.presets = { balanced: { palette: "nord" } }; });
  store.save((document) => { document.presets = { balanced: { palette: "nord" } }; });
  assert.deepEqual(store.putBack(nord), { ok: true }, "the same text again is no change");
  // Changed away and back by saves: the text is as the save left it, but it is not the same file.
  const gruvbox = store.save((document) => { document.presets = { balanced: { palette: "nord" } }; });
  store.save((document) => { document.presets = { balanced: { palette: "gruvbox" } }; });
  store.save((document) => { document.presets = { balanced: { palette: "nord" } }; });
  assert.equal(text, gruvbox.after, "the same text as after that save");
  assert.deepEqual(store.putBack(gruvbox), { ok: false, changedSince: true }, "changed since, though back to the same text");
  // Changed by hand and back, read in between.
  const last = store.save((document) => { document.padding = 2; });
  text = settingsText({ hide: ["cost"] });
  store.refresh();
  text = last.after;
  store.refresh();
  assert.deepEqual(store.putBack(last), { ok: false, changedSince: true }, "changed by hand and back, read in between");
  // Changed outside and not read since: a save reads it before it writes, and that counts, though the text it writes is
  // the one an earlier save left.
  const first = store.save((document) => { document.padding = 1; });
  assert.match(first.after, /"padding": 1/);
  text = first.after.replace('"padding": 1', '"padding": 0');
  store.save((document) => { document.padding = 1; });
  assert.equal(text, first.after, "the same text as after the first save");
  assert.deepEqual(store.putBack(first), { ok: false, changedSince: true });
  // Changed outside, read by an undo that it ends, and changed back: another save of that text is not put back either.
  const earlier = store.save((document) => { document.padding = 2; });
  const later = store.save((document) => { document.padding = 0; });
  text = later.after.replace('"padding": 0', '"padding": 1');
  assert.deepEqual(store.putBack(earlier), { ok: false, changedSince: true }, "the undo read the text from outside");
  text = later.after;
  assert.deepEqual(store.putBack(later), { ok: false, changedSince: true }, "seen changed by that read, though back to the same text");
  // A put-back is a change too: what it undid cannot be put back twice.
  const again = store.save((document) => { document.padding = 2; });
  assert.deepEqual(store.putBack(again), { ok: true });
  assert.deepEqual(store.putBack(again), { ok: false, changedSince: true });
});

// The memory of a file is shared by every version of this code in one Pi, across /reload: what an earlier version left
// there, or anything else, stands at most for one sight of a text, and an undo needs the one its save took. A broken
// count once made every undo fail (a count of NaN never equals itself); with what was
// seen kept as an object, nothing can be miscounted.
test("whatever an earlier version left in the shared memory, a save can be undone, and a file changed away and back cannot", () => {
  const leftovers = [
    { version: NaN }, { version: undefined, observed: undefined }, { version: "bad", observed: null }, { observed: {} },
    { observed: "bad" }, { version: Number.POSITIVE_INFINITY, observed: { text: 5 } },
  ];
  for (const [at, leftover] of leftovers.entries()) {
    let text = settingsText({ padding: 1 });
    const file = `/x/left-${at}/super-footer.json`;
    const earlier = Object.assign(newMemory(), { seen: true, last: text, exists: true, good: true }, leftover);
    (globalThis[Symbol.for("super-footer.settings")] ??= new Map()).set(file, earlier);
    for (const memory of [processMemory(file), Object.assign(newMemory(), leftover)]) {
      const store = createSettingsStore(file, words, () => text, memory, (_file, next) => { text = next; });
      store.refresh();
      const saved = store.save((document) => { document.padding = 2; });
      assert.deepEqual(store.putBack(saved), { ok: true }, JSON.stringify(leftover));
      const first = store.save((document) => { document.padding = 2; });
      store.save((document) => { document.padding = 0; });
      store.save((document) => { document.padding = 2; });
      assert.deepEqual(store.putBack(first), { ok: false, changedSince: true }, JSON.stringify(leftover));
      text = settingsText({ padding: 1 });
    }
  }
  // A file seen missing is a text seen too: `{ text: undefined }`, not a broken one.
  let text;
  const store = createSettingsStore("/x/missing/super-footer.json", words, () => text, fresh(), (_file, next) => { text = next; });
  store.refresh();
  const saved = store.save((document) => { document.padding = 2; });
  assert.deepEqual(store.putBack(saved), { ok: true });
  assert.equal(text, "{}\n");
});

test("a change tried is read as a save reads it, and nothing is written", () => {
  let text = settingsText({ hide: ["cost"] });
  let writes = 0;
  const store = createSettingsStore("/x/super-footer.json", words, () => text, fresh(), () => { writes += 1; });
  store.refresh();
  const tried = store.tried((document) => { document.glyphs = "unicode"; });
  assert.equal(tried.ok, true);
  assert.equal(tried.settings.glyphs, "unicode");
  assert.deepEqual(tried.settings.hide, ["cost"], "the file's other keys stay");
  assert.equal(store.current.glyphs, "auto", "the settings in use stay");
  const wrong = store.tried((document) => { document.glyphs = 5; });
  assert.equal(wrong.ok, false);
  assert.equal(typeof wrong.why, "string");
  assert.equal(writes, 0);
});
