// The saved settings are one document only the extension writes (`state/settings.json`); `settings.json` is a copy made
// from it after every save. One case per promise of storage/settings.ts and of the rules store that reads it.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { createRulesStore } from "../../src/permissions/rules/store.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { checkSettings, createSettingsStore, FORMAT, settingsText } from "../../src/permissions/storage/settings.ts";
import { notSavedOf } from "../../src/permissions/storage/document.ts";
import { temporarySync } from "../support/temporary.mjs";

function place() {
  const root = temporarySync("plp-settings-");
  const runtimeDir = join(root, "pi-lot-pack");
  const told = [];
  const layout = layoutOf(runtimeDir);
  return { root, runtimeDir, layout, told, store: createSettingsStore(layout, (notice) => told.push(notice)) };
}
const write = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const failure = (work) => { try { work(); } catch (error) { return notSavedOf(error); } return "none"; };

test("the extension's files are in one folder: settings.json, state/, logs/, diagnostics/", () => {
  const layout = layoutOf("/a/pi-lot-pack");
  assert.deepEqual(layout, {
    root: "/a/pi-lot-pack/permissions", copy: "/a/pi-lot-pack/permissions/settings.json", state: "/a/pi-lot-pack/permissions/state",
    snapshot: "/a/pi-lot-pack/permissions/state/settings.json", backup: "/a/pi-lot-pack/permissions/state/settings.backup.json",
    grants: "/a/pi-lot-pack/permissions/state/grants.json", variables: "/a/pi-lot-pack/permissions/state/variables.json",
    investigations: "/a/pi-lot-pack/permissions/state/investigations.json", logs: "/a/pi-lot-pack/permissions/logs",
    diagnostics: "/a/pi-lot-pack/permissions/diagnostics", diagnosticsState: "/a/pi-lot-pack/permissions/state/diagnostics.json",
  });
});

test("a save is one step: applied to what is saved, checked whole, then the copy and the backup are made from it", () => {
  const { layout, store } = place();
  const saved = store.commit([{ path: ["level"], value: "strict" }, { path: ["rules", "commands"], entry: JSON.stringify([null, ["npm", "test"]]), value: { prefix: ["npm", "test"], decision: "allow" } }]);
  assert.deepEqual(saved, { format: FORMAT, level: "strict", rules: { commands: [{ prefix: ["npm", "test"], decision: "allow" }] } });
  assert.equal(readFileSync(layout.snapshot, "utf8"), settingsText(saved));
  assert.equal(readFileSync(layout.copy, "utf8"), settingsText(saved), "the copy is the saved settings");
  assert.equal(readFileSync(layout.backup, "utf8"), settingsText(saved));
  // Another window's save stays: only this change's writes are applied.
  store.commit([{ path: ["level"], value: "relaxed" }]);
  assert.deepEqual(json(layout.snapshot), { ...saved, level: "relaxed" });
});

test("a change that would make the settings fail their check is not saved, and nothing changes", () => {
  const { layout, store } = place();
  store.commit([{ path: ["level"], value: "balanced" }]);
  const before = readFileSync(layout.snapshot, "utf8");
  assert.equal(failure(() => store.commit([{ path: ["level"], value: "wide open" }])), "unwritable");
  assert.equal(failure(() => store.commit([{ path: ["rules", "commands"], entry: "x", value: { prefix: ["git", 42], decision: "allow" } }])), "unwritable");
  assert.equal(readFileSync(layout.snapshot, "utf8"), before);
});

test("nothing decides by the copy. One that differs is put aside under a name of its own, made again, and the user told once", () => {
  const { layout, store, told } = place();
  store.commit([{ path: ["level"], value: "strict" }]);
  write(layout.copy, JSON.stringify({ format: 1, level: "pass" }));
  assert.equal(store.read().document.level, "strict", "the copy is not read");
  store.matchCopy();
  assert.equal(json(layout.copy).level, "strict", "made again from the saved settings");
  assert.equal(told.length, 1);
  assert.equal(told[0].kind, "restored");
  assert.match(told[0].aside, /\/permissions\/settings\.rejected\.[\d-TZ]+\.[0-9a-f]{6}\.json$/);
  assert.equal(json(told[0].aside).level, "pass", "what was written there is kept");
  store.matchCopy();
  assert.equal(told.length, 1, "told once");
  // A copy that is gone is made again without a word.
  rmSync(layout.copy);
  store.matchCopy();
  assert.equal(json(layout.copy).level, "strict");
  assert.equal(told.length, 1);
});

test("a save puts aside a copy changed by hand before it makes the new one", () => {
  const { layout, store, told } = place();
  store.commit([{ path: ["level"], value: "strict" }]);
  write(layout.copy, "{ \"edited\": true }");
  store.commit([{ path: ["level"], value: "relaxed" }]);
  assert.equal(json(layout.copy).level, "relaxed");
  assert.equal(told.map((notice) => notice.kind).join(), "restored");
});

test("a copy that cannot be made is not a save that failed: saved, and the user told the copy was not updated", () => {
  const { layout, store, told } = place();
  store.commit([{ path: ["level"], value: "strict" }]);
  // A folder where the copy goes: it cannot be replaced.
  rmSync(layout.copy);
  mkdirSync(join(layout.copy, "x"), { recursive: true });
  const saved = store.commit([{ path: ["level"], value: "relaxed" }]);
  assert.equal(saved.level, "relaxed");
  assert.equal(json(layout.snapshot).level, "relaxed");
  assert.ok(told.some((notice) => notice.kind === "copy-not-updated"));
});

test("settings of a newer storage format are not written, mended or taken back", () => {
  const { layout, store } = place();
  const newer = JSON.stringify({ format: FORMAT + 1, level: "strict", something: "new" });
  write(layout.snapshot, newer);
  write(layout.backup, settingsText({ format: FORMAT }));
  assert.equal(store.read().health, "newer");
  assert.equal(failure(() => store.commit([{ path: ["level"], value: "pass" }])), "newer");
  assert.equal(store.restore(), false);
  assert.equal(store.startAgain(), false);
  assert.equal(readFileSync(layout.snapshot, "utf8"), newer);
  assert.equal(checkSettings(JSON.parse(newer)), "newer");
});

test("no saved settings and no sign of any: the defaults, and the first save makes them", () => {
  const { store } = place();
  assert.deepEqual(store.read(), { document: {}, health: "ok" });
});

test("saved settings that cannot be used are not replaced by the copy or by the defaults", () => {
  for (const [name, text, health] of [["not JSON", "{ level: strict", "unreadable"], ["a value it does not know", JSON.stringify({ format: 1, level: "wide" }), "unreadable"], ["a key it does not know", JSON.stringify({ format: 1, policy: {} }), "unreadable"], ["no format", JSON.stringify({ level: "strict" }), "unreadable"], ["one bad rule", JSON.stringify({ format: 1, rules: { commands: [{ prefix: ["git", 42], decision: "allow" }] } }), "unreadable"]]) {
    const { layout, store } = place();
    write(layout.snapshot, text);
    write(layout.copy, settingsText({ format: 1, level: "pass" }));
    assert.equal(store.read().health, health, name);
    assert.deepEqual(store.read().document, {}, `${name}: nothing of it is used, in part or from the copy`);
    assert.equal(failure(() => store.commit([{ path: ["level"], value: "balanced" }])), "paused", name);
    assert.equal(readFileSync(layout.snapshot, "utf8"), text, `${name}: left as it is`);
  }
});

test("saved settings gone while the copy or the backup shows there were some: not the defaults", () => {
  const { layout, store } = place();
  store.commit([{ path: ["rules", "secrets"], entry: "~/vault/**", value: "~/vault/**" }]);
  rmSync(layout.snapshot);
  assert.equal(store.read().health, "lost");
  assert.equal(failure(() => store.commit([{ path: ["level"], value: "pass" }])), "paused");
});

test("recovery: the backup is put in place, or the defaults; the file that could not be used is kept", () => {
  const { layout, store } = place();
  store.commit([{ path: ["level"], value: "strict" }]);
  write(layout.snapshot, "broken");
  assert.equal(store.backupUsable(), true);
  assert.equal(store.restore(), true);
  assert.equal(store.read().health, "ok");
  assert.equal(store.read().document.level, "strict");
  assert.ok(readdirSync(layout.state).some((name) => /^settings\.unusable\..+\.json$/.test(name)), "the old file is kept");
  write(layout.snapshot, "broken again");
  rmSync(layout.backup);
  assert.equal(store.backupUsable(), false);
  assert.equal(store.restore(), false);
  assert.equal(store.startAgain(), true);
  assert.deepEqual(store.read(), { document: { format: FORMAT }, health: "ok", text: settingsText({ format: FORMAT }) });
});

test("an exception keeps its end date; one without and one with are the same entry", () => {
  const { store } = place();
  const id = "~/notes/public.txt";
  store.commit([{ path: ["rules", "exceptions"], entry: id, value: id }]);
  const saved = store.commit([{ path: ["rules", "exceptions"], entry: id, value: { pattern: id, expiresAt: "2030-01-01T00:00:00.000Z" } }]);
  assert.deepEqual(saved.rules.exceptions, [{ pattern: id, expiresAt: "2030-01-01T00:00:00.000Z" }]);
  assert.equal(failure(() => store.commit([{ path: ["rules", "exceptions"], entry: "x", value: { pattern: "x", expiresAt: "soon" } }])), "unwritable");
});

test("the rules store reads only the saved settings; the level and the rules of an import are saved in one step", async () => {
  const { runtimeDir, layout } = place();
  let commits = 0;
  const settings = createSettingsStore(layout);
  const counted = { ...settings, commit: (writes) => { commits++; return settings.commit(writes); } };
  const rules = createRulesStore({ runtimeDir, home: "/homes/u", settings: counted });
  await rules.load({ cwd: "/work/p", projectRoot: "/work/p", sessionId: "s1" });
  const result = await rules.apply([
    { kind: "level", level: "strict" },
    { kind: "add", scope: "global", rule: { type: "command", prefix: ["npm", "test"], decision: "allow" } },
    { kind: "remove", scope: "global", rule: { type: "secret", pattern: "~/x" } },
  ]);
  assert.deepEqual(result, { saved: true });
  assert.equal(commits, 1, "one business action, one save");
  write(layout.copy, settingsText({ format: 1, level: "pass" }));
  rules.checkStale(true);
  assert.equal(rules.current().rules.level, "strict", "the copy decides nothing");
});

test("the rules store pauses on saved settings that cannot be used, and recovers from the backup", async () => {
  const { runtimeDir, layout } = place();
  const rules = createRulesStore({ runtimeDir, home: "/homes/u" });
  await rules.load({ cwd: "/work/p", projectRoot: "/work/p", sessionId: "s1" });
  await rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["rm"], decision: "deny" } });
  write(layout.snapshot, "{");
  rules.checkStale(true);
  assert.equal(rules.current().paused, "unreadable");
  assert.deepEqual(rules.current().rules.commands, [], "nothing of the settings is used meanwhile");
  assert.equal((await rules.apply({ kind: "level", level: "pass" })).error, "paused");
  assert.equal(rules.backupUsable(), true);
  assert.equal(rules.recover("backup"), true);
  assert.equal(rules.current().paused, undefined);
  assert.deepEqual(rules.current().rules.commands.map(({ id: _id, ...rule }) => rule), [{ prefix: ["rm"], decision: "deny" }]);
});

test("whether the first-run question was asked in a project is kept with the grants", async () => {
  const { runtimeDir, layout } = place();
  const rules = createRulesStore({ runtimeDir, home: "/homes/u" });
  await rules.load({ cwd: "/work/p", projectRoot: "/work/p", sessionId: "s1" });
  await rules.apply({ kind: "asked", project: "/work/p" });
  assert.deepEqual(json(layout.grants).asked, { "/work/p": true });
  assert.equal(existsSync(layout.snapshot), false, "the settings are not written for it");
});

test("a rule's id is the same for the same rule where it applies, and differs between projects and between sessions, also sessions without an id", async () => {
  const { runtimeDir } = place();
  const rules = createRulesStore({ runtimeDir, home: "/homes/u" });
  const rule = { type: "command", prefix: ["make"], decision: "allow" };
  const ids = () => Object.fromEntries(rules.current().entries.filter((entry) => entry.rule.type === "command").map((entry) => [entry.scope, entry.id]));
  await rules.load({ cwd: "/work/p", projectRoot: "/work/p", sessionId: "s1" });
  await rules.apply([{ kind: "add", scope: "global", rule }, { kind: "add", scope: "project", rule }, { kind: "add", scope: "session", rule }]);
  const first = ids();
  assert.equal(new Set(Object.values(first)).size, 3, "each place its own id");
  await rules.load({ cwd: "/work/q", projectRoot: "/work/q", sessionId: "s2" });
  await rules.apply([{ kind: "add", scope: "project", rule }, { kind: "add", scope: "session", rule }]);
  const second = ids();
  assert.equal(second.global, first.global);
  assert.notEqual(second.project, first.project);
  assert.notEqual(second.session, first.session);
  const unnamed = [];
  for (const cwd of ["/work/r", "/work/s"]) {
    await rules.load({ cwd, projectRoot: "/work/p" });
    await rules.apply({ kind: "add", scope: "session", rule });
    unnamed.push(ids().session);
  }
  assert.notEqual(unnamed[0], unnamed[1]);
  assert.ok(!unnamed.includes(first.session));
});
