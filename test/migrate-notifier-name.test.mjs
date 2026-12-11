// The one-off rename of the notifier's files (scripts/migrate-notifier-name.mjs), on folders made here, never the user's.
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { migrateNotifierName } from "../scripts/migrate-notifier-name.mjs";
import { temporarySync } from "./support/temporary.mjs";

/** A package folder as a machine has it before the rename: settings linked into a synced folder, the rest its own. */
function machine() {
  const agentDir = temporarySync("plp-notifier-name-");
  const folder = join(agentDir, "pi-lot-pack");
  const synced = join(agentDir, "synced");
  mkdirSync(join(synced, "pi-notifier-adapters"), { recursive: true });
  writeFileSync(join(synced, "pi-notifier.json"), "{\"enabled\":true}\n");
  mkdirSync(join(folder, "pi-notifier-sounds"), { recursive: true });
  symlinkSync(join(synced, "pi-notifier.json"), join(folder, "pi-notifier.json"));
  symlinkSync(join(synced, "pi-notifier-adapters"), join(folder, "pi-notifier-adapters"));
  writeFileSync(join(folder, "pi-notifier-local.json"), "{\"v\":1}\n");
  writeFileSync(join(folder, "pi-notifier-sounds", "mine.wav"), "wav");
  writeFileSync(join(folder, "pi-notifier.debug.log"), "now\n");
  writeFileSync(join(folder, "pi-notifier.debug.log.old-1-2"), "before\n");
  writeFileSync(join(folder, "super-footer.json"), "{}\n");
  return { agentDir, folder, synced };
}

test("renames every file of the notifier, keeps links links, and leaves the other extensions' files", () => {
  const { agentDir, folder, synced } = machine();
  const result = migrateNotifierName(agentDir);
  assert.equal(result.done, true, result.report.join("\n"));
  assert.deepEqual(readdirSync(folder).sort(), ["notifier-adapters", "notifier-local.json", "notifier-sounds", "notifier.debug.log", "notifier.debug.log.old-1-2", "notifier.json", "super-footer.json"]);
  assert.equal(readlinkSync(join(folder, "notifier.json")), join(synced, "pi-notifier.json"), "the synced copy keeps its name: the link points where it pointed");
  assert.ok(lstatSync(join(folder, "notifier-adapters")).isSymbolicLink());
  assert.equal(readFileSync(join(folder, "notifier-sounds", "mine.wav"), "utf8"), "wav", "imported sounds move with their folder");
  assert.equal(migrateNotifierName(agentDir).plan.length, 0, "a second run has nothing to do");
});

test("a link follows the synced copy that was renamed too, also when the link already points at nothing", () => {
  const { agentDir, folder, synced } = machine();
  renameSync(join(synced, "pi-notifier.json"), join(synced, "notifier.json"));
  renameSync(join(synced, "pi-notifier-adapters"), join(synced, "notifier-adapters"));
  migrateNotifierName(agentDir);
  assert.equal(readlinkSync(join(folder, "notifier.json")), join(synced, "notifier.json"));
  assert.equal(readlinkSync(join(folder, "notifier-adapters")), join(synced, "notifier-adapters"));
  assert.equal(readFileSync(join(folder, "notifier.json"), "utf8"), "{\"enabled\":true}\n");
});

test("never writes over a file the new version already made, and says so", () => {
  const { agentDir, folder } = machine();
  writeFileSync(join(folder, "notifier-local.json"), "{\"v\":1,\"new\":true}\n");
  const result = migrateNotifierName(agentDir);
  assert.equal(result.done, false);
  assert.deepEqual(result.left, ["pi-notifier-local.json"]);
  assert.match(result.report.join("\n"), /notifier-local\.json is there already/);
  assert.equal(readFileSync(join(folder, "notifier-local.json"), "utf8"), "{\"v\":1,\"new\":true}\n");
  assert.equal(readFileSync(join(folder, "pi-notifier-local.json"), "utf8"), "{\"v\":1}\n", "the old one stays");
});

test("a dry run changes nothing", () => {
  const { agentDir, folder } = machine();
  const before = readdirSync(folder).sort();
  const result = migrateNotifierName(agentDir, { dryRun: true });
  assert.equal(result.plan.length, 6);
  assert.deepEqual(readdirSync(folder).sort(), before);
});

test("a relative link stays relative, with the target's new name", () => {
  const { agentDir, folder, synced } = machine();
  renameSync(join(synced, "pi-notifier.json"), join(synced, "notifier.json"));
  rmSync(join(folder, "pi-notifier.json"));
  symlinkSync(join("..", "synced", "pi-notifier.json"), join(folder, "pi-notifier.json"));
  migrateNotifierName(agentDir);
  assert.equal(readlinkSync(join(folder, "notifier.json")), join("..", "synced", "notifier.json"));
  assert.equal(readFileSync(join(folder, "notifier.json"), "utf8"), "{\"enabled\":true}\n");
});

test("files still in the old folder are named, and nothing changes", () => {
  const agentDir = temporarySync("plp-notifier-name-");
  mkdirSync(join(agentDir, "pi-extensions"), { recursive: true });
  writeFileSync(join(agentDir, "pi-extensions", "pi-notifier.json"), "{}\n");
  const result = migrateNotifierName(agentDir);
  assert.equal(result.done, false);
  assert.deepEqual(result.left, ["pi-notifier.json"]);
  assert.match(result.report[0], /still in .*pi-extensions: move this package's files/);
  assert.deepEqual(readdirSync(join(agentDir, "pi-extensions")), ["pi-notifier.json"]);
});
