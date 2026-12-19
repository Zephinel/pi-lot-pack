// Settings written in an earlier format are read as they read now, in memory only: reading never writes the file, so a
// file that syncs between computers changes only when the user changes a setting; a save writes it in the current format.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { words } from "../copy.ts";
import { convertOldFormats } from "../old-formats.ts";
import { createSettingsStore, newMemory, parseSettings } from "../settings.ts";

const OLD_FOOTER = { use: "detailed", presets: { detailed: { skin: "powerline", rows: [{ left: ["cwd"] }] }, custom: { skin: "capsule", join: { bracket: "dot" }, fill: "soft", start: { join: { plain: "fade" } } }, balanced: { skin: "plain", join: { plain: "flame" }, ends: "fade" }, minimal: { skin: "bracket", join: { bracket: "dot" }, ends: "wave" }, dashboard: { join: { plain: "pill" } } } };

/** The document in the current format, and checks that it reads. */
function converted(document) {
  const copy = structuredClone(document);
  convertOldFormats(copy);
  assert.equal(parseSettings(JSON.stringify(copy), words).ok, true, JSON.stringify(copy));
  return copy;
}

/** Reading the old text gives the same settings as reading the text in the current format. */
function readsAsNow(document) {
  const old = parseSettings(JSON.stringify(document), words);
  assert.equal(old.ok, true, old.why);
  assert.deepEqual(old, parseSettings(JSON.stringify(converted(document)), words));
}

test("old looks become joins, keeping what else each preset had", () => {
  const { presets } = converted(OLD_FOOTER);
  assert.deepEqual(presets.detailed, { rows: [{ left: ["cwd"] }], join: "arrow", ends: { outer: "flat", inner: "arrow" }, fill: "solid" });
  assert.deepEqual(presets.custom, { fill: "soft", start: { join: "flat", ends: { outer: "fade", inner: "fade" } } }, "a fill set stays; what Custom started with is changed too");
  assert.deepEqual(presets.balanced, { join: "flame", ends: { outer: "fade", inner: "fade" } });
  assert.deepEqual(presets.minimal, {}, "what has no shape today is left out");
  assert.deepEqual(presets.dashboard, {}, "blocks with a space between, as the preset comes now");
  readsAsNow(OLD_FOOTER);
});

test("the old join of blocks in one color becomes connected blocks in one gray", () => {
  const old = { use: "detailed", presets: { detailed: { join: { plain: "one-color" }, ends: "fade" } } };
  assert.deepEqual(converted(old).presets.detailed, { join: "flat", ends: { outer: "fade", inner: "fade" }, fillColor: { color: "gray" } });
  readsAsNow(old);
});

test("joins from when one gave a block: each look is kept, and what is in the current format is not touched", () => {
  const now = converted({ presets: {
    detailed: { join: "merged", fill: "soft", merged: { color: "gray", divider: "line" } },
    dashboard: { join: "space-2" },
    balanced: { join: "apart", merged: { color: "blue" } },
    minimal: { join: "slant-down", merged: { color: "red" } },
    custom: { from: "detailed", join: "space-3", start: { join: "apart" } },
  } }).presets;
  assert.deepEqual(now.detailed, { join: "flat", fill: "soft", fillColor: { color: "gray" } });
  assert.deepEqual(now.dashboard, { fill: "default" }, "texts stay texts, where the preset has blocks");
  assert.deepEqual(now.balanced, { fill: "soft" }, "the color was merged blocks' only");
  assert.deepEqual(now.minimal, { join: "slant" });
  assert.deepEqual(now.custom, { from: "detailed", fill: "default", start: {} });
  assert.deepEqual(converted({ presets: now }).presets, now, "converting again changes nothing");
  const old = converted({ presets: { detailed: { join: "line" }, dashboard: { join: "dot", fill: "soft" }, custom: { from: "dashboard", join: "bar" }, balanced: { join: "space-1" } } }).presets;
  assert.deepEqual(old, { detailed: { join: "line", fill: "default" }, dashboard: { join: "dot", fill: "soft" }, custom: { from: "dashboard", join: "bar", fill: "default" }, balanced: {} }, "one old setting says that the whole file is old: a sign stood between texts");
  const current = { presets: { detailed: { join: "line" }, dashboard: { join: "arrow", fill: "default" }, minimal: { join: "space" }, balanced: { fill: "solid", fillColor: { color: "red" } } } };
  assert.deepEqual(convertOldFormats(structuredClone(current)), [], "a file in the current format has nothing to change");
});

test("an old file is read without being written; a save writes the whole file in the current format", () => {
  const file = join(temporarySync("super-footer-old-"), "super-footer.json");
  const old = { use: "detailed", presets: { detailed: { join: { plain: "pixel" }, ends: "fade", fill: "soft" } } };
  const text = `${JSON.stringify(old, null, 2)}\n`;
  writeFileSync(file, text);
  let writes = 0;
  const store = createSettingsStore(file, words, undefined, newMemory(), (path, next) => { writes++; writeFileSync(path, next); });
  assert.equal(store.refresh().changed, true);
  assert.equal(store.current.join, "pixel");
  assert.deepEqual(store.current.ends, { outer: "fade", inner: "fade" });
  assert.equal(readFileSync(file, "utf8"), text);
  assert.equal(store.choose((document) => { document.presets.detailed.join = "pixel"; }, "settings").same, true, "a choice already in use writes nothing");
  assert.equal(store.choose((document) => { document.presets.detailed.fill = "soft"; }, "file").same, true, "a change that leaves the file as it reads now writes nothing either");
  assert.equal(writes, 0);
  assert.equal(store.tried((document) => { document.glyphs = "nerd"; }).settings.join, "pixel", "a change tried is made as a save makes it");
  assert.equal(store.save((document) => { document.glyphs = "nerd"; }).ok, true);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { use: "detailed", glyphs: "nerd", presets: { detailed: { join: "pixel", ends: { outer: "fade", inner: "fade" }, fill: "soft" } } });
});
