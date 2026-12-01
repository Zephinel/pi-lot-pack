// The notifier's sounds (scripts/notifier-sounds.mjs): the script makes the sounds the extension lists, and the files
// that come with it are what the script makes, so that a sound changed in the script is changed in the files too.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { SOUNDS as MADE, loudness, render, wav } from "../scripts/notifier-sounds.mjs";
import { DEFAULT_SOUND, SOUNDS } from "../extensions/pi-notifier/sounds.ts";
import { readsSource } from "./support/mutation.mjs";

/**
 * The same header, and each sample within one step: another build of Node may round a sine or an exponential one bit
 * otherwise, and a sample near half a step then rounds the other way. A sound made anew differs in far more.
 */
function sameSound(file, made) {
  if (file.length !== made.length || !file.subarray(0, 44).equals(made.subarray(0, 44))) return false;
  for (let at = 44; at < file.length; at += 2) if (Math.abs(file.readInt16LE(at) - made.readInt16LE(at)) > 1) return false;
  return true;
}

const folder = fileURLToPath(new URL("../extensions/pi-notifier/sounds/", import.meta.url));

test("the script makes the sounds the extension lists, for the same events, and each event's default is one of its own", () => {
  assert.deepEqual(Object.keys(MADE).sort(), Object.keys(SOUNDS).sort());
  for (const [event, names] of Object.entries(SOUNDS)) {
    assert.deepEqual(Object.keys(MADE[event].sounds), [...names], event);
    assert.ok(names.includes(DEFAULT_SOUND[event]), `${event}: its default is made for it`);
  }
  const all = Object.values(SOUNDS).flat();
  assert.equal(new Set(all).size, all.length, "a sound's name is its file's: no two alike");
});

test("the files that come with the notifier are the listed sounds, as the script makes them, as loud as their event", { skip: readsSource }, () => {
  // Not the folder notes macOS's Finder leaves, which no package holds.
  assert.deepEqual(readdirSync(folder).filter((name) => name !== ".DS_Store").sort(), Object.values(SOUNDS).flat().map((name) => `${name}.wav`).sort());
  for (const [event, names] of Object.entries(SOUNDS)) for (const name of names) {
    const made = render(event, name);
    assert.ok(sameSound(readFileSync(join(folder, `${name}.wav`)), wav(made)), `${name}.wav is what the script makes: run node scripts/notifier-sounds.mjs`);
    assert.ok(Math.abs(loudness(made) - MADE[event].level) < 1, `${name}: ${loudness(made).toFixed(1)} dBFS`);
  }
});
