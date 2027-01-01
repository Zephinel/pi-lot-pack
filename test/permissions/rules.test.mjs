// Rules and AuditLog at their interfaces, on temporary directories.
import assert from "node:assert/strict";
import fsPromises, { appendFile, mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { basename, join } from "node:path";
import { test } from "node:test";
import { quick } from "../support/pace.mjs";
import { askedWaits } from "../support/another-window.mjs";

import { ruleCounts } from "../../src/permissions/allowed-counts.ts";
import { createAuditLog } from "../../src/permissions/audit-log.ts";
import { directoryRisk, tooBroad } from "../../src/permissions/rules/directories.ts";
import { readSettings, writeSettings } from "./support/settings.mjs";
import { mergeToolRules } from "../../src/permissions/rules/model.ts";
import { createRulesStore, findProjectRoot } from "../../src/permissions/rules/store.ts";
import { temporary } from "../support/temporary.mjs";

const HOME = "/homes/u";
async function world() {
  const runtimeDir = await temporary("plp-rules-");
  let time = 1_000_000;
  const open = async (sessionId = "s1", projectRoot = "/work/project") => {
    const store = createRulesStore({ runtimeDir, home: HOME, now: () => time });
    await store.load({ cwd: projectRoot, projectRoot, sessionId });
    return store;
  };
  /** What the files alone tell: whether the first-run guide is due. */
  const load = (sessionId = "s1", projectRoot = "/work/project") => createRulesStore({ runtimeDir, home: HOME, now: () => time }).load({ cwd: projectRoot, projectRoot, sessionId });
  // The saved settings; `blocked`: their lock, held fresh by another window, so that a save of them is busy.
  const state = join(runtimeDir, "permissions", "state");
  await mkdir(state, { recursive: true });
  const decisions = join(state, "settings.json");
  return { runtimeDir, state, open, load, tick: (ms) => { time += ms; }, decisions, blocked: `${decisions}.lock`, grants: join(state, "grants.json") };
}
const allowNpm = { type: "command", prefix: ["npm", "test"], decision: "allow" };

test("no policy: the built-in baseline, and the first-run question is due", async () => {
  const { open, load } = await world();
  const snapshot = (await open()).current();
  assert.equal(snapshot.rules.level, "balanced");
  assert.deepEqual(snapshot.rules.directories, [{ path: "/work/project", access: "read-only", baseline: true }]);
  assert.ok(snapshot.rules.secrets.includes("**/.env"));
  assert.deepEqual(await load(), { guideDue: true });
  assert.equal(snapshot.paused, undefined);
});

test("saved settings that are not JSON pause, nothing of them used; saved settings are read as written", async () => {
  const { open, decisions, load, runtimeDir } = await world();
  await writeFile(decisions, "{ this is not json");
  let snapshot = (await open()).current();
  assert.equal(snapshot.paused, "unreadable");
  assert.equal(snapshot.rules.level, "balanced");
  assert.equal(snapshot.rules.directories.length, 1, "only the baseline");

  writeSettings(runtimeDir, {
    level: "relaxed",
    rules: {
      directories: [{ path: "/work/project", access: "read-and-change" }, { path: "/work/docs/api", access: "read-only" }, { path: "/work/old", access: "blocked" }],
      secrets: ["**/*.pem"],
      exceptions: [{ pattern: "**/old.pem", expiresAt: "1970-01-01T00:00:00Z" }, { pattern: "**/new.pem", expiresAt: "2999-01-01T00:00:00Z" }, "**/public.pem"],
    },
  });
  snapshot = (await open()).current();
  assert.equal(snapshot.paused, undefined);
  assert.equal(snapshot.rules.level, "relaxed");
  assert.deepEqual(snapshot.rules.directories.slice(0, 3), [
    { path: "/work/project", access: "read-and-change" }, { path: "/work/docs/api", access: "read-only" }, { path: "/work/old", access: "blocked" },
  ]);
  assert.ok(snapshot.rules.secrets.includes("**/*.pem") && snapshot.rules.secrets.includes("**/.env"));
  assert.ok(snapshot.rules.secretExceptions.includes("**/public.pem") && snapshot.rules.secretExceptions.includes("**/new.pem"));
  assert.ok(!snapshot.rules.secretExceptions.includes("**/old.pem"), "an expired exception does not count");
  assert.ok(snapshot.entries.some((entry) => entry.rule.type === "exception" && entry.rule.pattern === "**/old.pem" && entry.until === 0), "and is listed as ended");
  assert.deepEqual(await load(), { guideDue: false }, "the settings name folders");
});
test("rules in four scopes: who sees them and when they end", async () => {
  const { open, load } = await world();
  const store = await open("s1");
  const before = store.current().version;
  assert.deepEqual(await store.apply({ kind: "add", scope: "session", rule: { type: "directory", path: "/work/other", access: "read-only" } }), { saved: true });
  await store.apply({ kind: "add", scope: "project", rule: allowNpm });
  await store.apply({ kind: "add", scope: "global", rule: { type: "tool", tool: "web_search", decision: "allow", source: "pkg", schema: "h1" } });
  await store.apply({ kind: "add", scope: "global", rule: { type: "directory", path: `${HOME}/notes`, access: "read-and-change" } });
  assert.ok(store.current().version > before);

  const sameSession = (await open("s1")).current();
  assert.equal(sameSession.rules.directories.some((rule) => rule.path === "/work/other"), true, "survives a reload of the same session");
  assert.equal(sameSession.rules.commands.length, 1);
  assert.deepEqual(sameSession.tools, [{ tool: "web_search", decision: "allow", source: "pkg", schema: "h1" }]);
  assert.ok(sameSession.rules.directories.some((rule) => rule.path === "~/notes"), "home paths are stored with ~");
  // Asked once per project: a folder elsewhere does not settle it, one that holds the project does.
  assert.deepEqual(await load("s1"), { guideDue: true }, "a folder elsewhere");
  await store.apply({ kind: "add", scope: "global", rule: { type: "directory", path: "/work", access: "read-only" } });
  assert.deepEqual(await load("s1"), { guideDue: false }, "a folder around the project");

  const newSession = (await open("s2")).current();
  assert.equal(newSession.rules.directories.some((rule) => rule.path === "/work/other"), false, "a new session does not inherit");
  assert.equal(newSession.rules.commands.length, 1);
  const otherProject = (await open("s1", "/work/elsewhere")).current();
  assert.equal(otherProject.rules.commands.length, 0, "a project rule stays in its project");
  assert.equal(otherProject.tools.length, 1);

  await store.apply({ kind: "remove", scope: "project", rule: allowNpm });
  assert.equal((await open("s1")).current().rules.commands.length, 0);
});

test("levels: saved, session-only, and forget", async () => {
  const { open, runtimeDir } = await world();
  const store = await open("s1");
  await store.apply({ kind: "level", level: "strict", session: true });
  assert.equal(store.current().rules.level, "strict");
  assert.equal(store.current().savedLevel, "balanced");
  assert.equal((await open("s1")).current().rules.level, "strict", "survives a reload");
  assert.equal((await open("s2")).current().rules.level, "balanced", "a new session uses the saved level");

  await store.apply({ kind: "add", scope: "session", rule: allowNpm });
  await store.apply({ kind: "forget" });
  assert.equal(store.current().rules.level, "balanced");
  assert.equal(store.current().rules.commands.length, 0);
  assert.equal((await open("s1")).current().rules.level, "balanced");

  await store.apply({ kind: "level", level: "relaxed" });
  assert.deepEqual(readSettings(runtimeDir), { format: 1, level: "relaxed" });
  const reopened = (await open("s3")).current();
  assert.equal(reopened.rules.level, "relaxed");
  assert.deepEqual(reopened.rules.directories, [{ path: "/work/project", access: "read-only", baseline: true }], "settings without folders keep the baseline");

  // You Shall Pass is saved as a level like the others.
  await store.apply({ kind: "level", level: "pass" });
  assert.deepEqual(readSettings(runtimeDir), { format: 1, level: "pass" });
  assert.equal((await open("s4")).current().rules.level, "pass");
});

test("another process: its rule is seen without an error, and ours is not lost", async () => {
  const { open, tick } = await world();
  const first = await open("s1");
  const second = await open("s2");
  let notified = 0;
  first.onChange(() => { notified++; });
  await second.apply({ kind: "add", scope: "global", rule: allowNpm });
  tick(300);
  first.checkStale();
  assert.equal(first.current().rules.commands.length, 1);
  assert.ok(notified >= 1);
  await first.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  assert.equal((await open("s3")).current().rules.commands.length, 2, "both writers' rules are in the file");
});

test("a failed save still holds for the session and is reported", async () => {
  const { open, blocked } = await world();
  const store = await open("s1");
  // Another window holds the saved settings' lock.
  await mkdir(blocked);
  const result = await store.apply({ kind: "add", scope: "global", rule: allowNpm });
  assert.equal(result.saved, false);
  assert.equal(store.current().rules.commands.length, 1);
  assert.ok(store.current().saveError);
});

test("a failed save is replaced by a later answer and does not follow into another session", async () => {
  const { runtimeDir, open, tick, blocked: decisions } = await world();
  const store = await open("s1");
  const { rm, rmdir } = await import("node:fs/promises");
  await mkdir(decisions);
  assert.equal((await store.apply({ kind: "add", scope: "global", rule: allowNpm })).saved, false);
  await rmdir(decisions);
  assert.equal((await store.apply({ kind: "add", scope: "global", rule: { ...allowNpm, decision: "deny" } })).saved, true);
  // Another process touches the file; the reload must not bring the old allow back.
  await (await open("other")).apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  tick(300);
  await store.checkStale();
  assert.deepEqual(store.current().rules.commands.find((rule) => rule.prefix?.[0] === "npm")?.decision, "deny");

  // A failure that is never repaired holds for its session only.
  await rm(decisions, { recursive: true, force: true });
  await mkdir(decisions);
  await store.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["cargo"], decision: "allow" } });
  await rmdir(decisions);
  await store.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s2" });
  assert.equal(store.current().rules.commands.some((rule) => rule.prefix?.[0] === "cargo"), false);
  assert.ok(runtimeDir);
});

test("where scopes disagree about a tool, the more careful rule applies", async () => {
  const { open } = await world();
  const store = await open("s1");
  await store.apply({ kind: "add", scope: "global", rule: { type: "tool", tool: "deploy", decision: "allow", pathFields: ["where"] } });
  await store.apply({ kind: "add", scope: "session", rule: { type: "tool", tool: "deploy", decision: "deny" } });
  assert.deepEqual(store.current().rules.tools, [{ tool: "deploy", decision: "deny", pathFields: ["where"] }]);
  assert.deepEqual(mergeToolRules([{ tool: "t", decision: "allow", pathFields: ["a"], readFields: ["a"] }, { tool: "t", decision: "allow", pathFields: ["b"] }]), [{ tool: "t", decision: "allow", pathFields: ["b"] }], "which are read goes with the paths it was said of");
  assert.deepEqual(mergeToolRules([{ tool: "t", decision: "allow", pathFields: ["a"], readFields: ["a"] }, { tool: "t", decision: "deny" }])[0].readFields, ["a"]);
  assert.equal(store.current().tools.length, 2, "both are still listed where they are kept");
});

test("an exception with an end date stops counting when the date passes, without the file changing", async () => {
  const { open, runtimeDir, tick } = await world();
  writeSettings(runtimeDir, { rules: { exceptions: [{ pattern: "**/.env.test", expiresAt: new Date(1_000_000 + 1000).toISOString() }, { pattern: "**/gone", expiresAt: "1970-01-01T00:00:00Z" }] } });
  const store = await open("s1");
  assert.ok(store.current().rules.secretExceptions.includes("**/.env.test"));
  assert.ok(!store.current().rules.secretExceptions.includes("**/gone"));
  tick(2000);
  store.checkStale();
  assert.ok(!store.current().rules.secretExceptions.includes("**/.env.test"));
});

test("rules saved by several writers at once are all kept", async () => {
  const { open, state } = await world();
  const stores = await Promise.all(Array.from({ length: 8 }, (_, index) => open(`s${index}`)));
  const results = await Promise.all(stores.map((store, index) => store.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: [`tool${index}`], decision: "allow" } })));
  assert.ok(results.every((result) => result.saved));
  assert.equal((await open("after")).current().rules.commands.length, 8);
  const { readdir: list } = await import("node:fs/promises");
  assert.deepEqual((await list(state)).filter((name) => name.endsWith(".lock") || name.endsWith(".tmp")), [], "no lock or temporary file is left where the race happened");
});

test("resuming a session counts as using it", async () => {
  const { open, tick } = await world();
  const DAY = 24 * 60 * 60 * 1000;
  await (await open("old")).apply({ kind: "add", scope: "session", rule: allowNpm });
  tick(29 * DAY);
  assert.equal((await open("old")).current().rules.commands.length, 1);
  tick(2 * DAY);
  await (await open("other")).apply({ kind: "add", scope: "session", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  assert.equal((await open("old")).current().rules.commands.length, 1, "used two days ago, so kept");
  tick(31 * DAY);
  await (await open("other")).apply({ kind: "forget" });
  assert.equal((await open("old")).current().rules.commands.length, 0, "idle for a month, so cleared");
});

test("overlapping answers; the later one is the last word, also when the earlier save fails late", async () => {
  const { open, blocked: decisions, tick } = await world();
  const { rmdir } = await import("node:fs/promises");
  const store = await open("s1");
  await mkdir(decisions);
  // Both are applied before either save has run; the first save fails, then the path is repaired.
  const first = store.apply({ kind: "add", scope: "global", rule: allowNpm });
  const second = first.then(async () => { await rmdir(decisions); });
  const third = store.apply({ kind: "add", scope: "global", rule: { ...allowNpm, decision: "deny" } });
  assert.equal((await first).saved, false);
  await second;
  await third;
  await (await open("other")).apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  tick(300);
  await store.checkStale();
  assert.equal(store.current().rules.commands.find((rule) => rule.prefix?.[0] === "npm")?.decision, "deny");

  // An answer whose save fails after another session was loaded stays with the session it was given in.
  const late = await world();
  const moving = await late.open("s1");
  await mkdir(late.blocked);
  const pending = moving.apply({ kind: "add", scope: "global", rule: allowNpm });
  await moving.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s2" });
  assert.equal((await pending).saved, false);
  await rmdir(late.blocked);
  await (await late.open("other")).apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  late.tick(300);
  await moving.checkStale();
  assert.equal(moving.current().rules.commands.some((rule) => rule.prefix?.[0] === "npm"), false);
});

test("a project rule is saved for the project it was given in", async () => {
  const { open } = await world();
  const store = await open("s1", "/work/first");
  const pending = store.apply({ kind: "add", scope: "project", rule: allowNpm });
  await store.load({ cwd: "/work/second", projectRoot: "/work/second", sessionId: "s1" });
  assert.equal((await pending).saved, true);
  assert.equal((await open("s2", "/work/first")).current().rules.commands.length, 1);
  assert.equal((await open("s2", "/work/second")).current().rules.commands.length, 0);
});

test("without the lock nothing is written and the answer holds for the session", async (t) => {
  const { default: lockfile } = await import("proper-lockfile");
  const { utimes } = await import("node:fs/promises");
  const { open, state, decisions } = await world();
  const store = await open("s1");
  // Another writer holds the lock, the way this store and Pi itself take it, and does not let go.
  const release = await lockfile.lock(decisions, { realpath: false, lockfilePath: `${decisions}.lock` });
  const waits = askedWaits(t);
  const result = await store.apply({ kind: "add", scope: "global", rule: allowNpm });
  assert.deepEqual([result.saved, result.error], [false, "busy"]);
  // As Pi waits for its settings' lock: ten tries, twenty milliseconds apart. The waits it asked for, added up.
  assert.equal(waits.ms(), 180, "it waited for the lock first");
  waits.restore();
  assert.equal(store.current().rules.commands.length, 1, "the answer holds for the session");
  assert.deepEqual((await open("s2")).current().rules.commands, [], "nothing was written");
  await release();
  assert.equal((await store.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } })).saved, true);

  // A lock nobody has refreshed for a minute is abandoned and taken over.
  await mkdir(`${decisions}.lock`);
  const old = new Date(Date.now() - 60_000);
  await utimes(`${decisions}.lock`, old, old);
  assert.equal((await store.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["cargo"], decision: "allow" } })).saved, true);
  assert.deepEqual((await readdir(state)).filter((name) => name.endsWith(".lock")), []);
});

test("a decision that is still waiting to be saved is not undone by an earlier save, nor by its own failure", async () => {
  const { default: lockfile } = await import("proper-lockfile");
  const grantsFile = (runtimeDir) => join(runtimeDir, "permissions", "state", "grants.json");
  const has = (store, word) => store.current().rules.commands.some((rule) => rule.prefix?.[0] === word);

  // A grant is taken back while an unrelated save is in front of it, and then cannot be saved.
  const taken = await world();
  await (await taken.open("s1")).apply({ kind: "add", scope: "session", rule: allowNpm });
  const store = await taken.open("s1");
  assert.equal(has(store, "npm"), true);
  const release = await lockfile.lock(grantsFile(taken.runtimeDir), { realpath: false, lockfilePath: `${grantsFile(taken.runtimeDir)}.lock` });
  const first = store.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  const second = store.apply({ kind: "remove", scope: "session", rule: allowNpm });
  assert.deepEqual([has(store, "make"), has(store, "npm")], [true, false], "at once");
  assert.equal((await first).saved, true);
  assert.deepEqual([has(store, "make"), has(store, "npm")], [true, false], "after the first save re-read the files");
  assert.deepEqual([(await second).saved, (await second).error], [false, "busy"]);
  assert.equal(has(store, "npm"), false, "after its own save failed");
  taken.tick(300);
  await store.checkStale();
  assert.equal(has(store, "npm"), false, "after the next look at the files");
  await release();

  // The other way round: a new grant must not vanish.
  const given = await world();
  const giving = await given.open("s1");
  const hold = await lockfile.lock(grantsFile(given.runtimeDir), { realpath: false, lockfilePath: `${grantsFile(given.runtimeDir)}.lock` });
  const one = giving.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  const two = giving.apply({ kind: "add", scope: "session", rule: { type: "command", prefix: ["cargo"], decision: "allow" } });
  await one;
  assert.equal(has(giving, "cargo"), true, "after the first save");
  assert.equal((await two).saved, false);
  given.tick(300);
  await giving.checkStale();
  assert.equal(has(giving, "cargo"), true, "it holds for the session, as the user was told");
  await hold();
});

test("a finished save removes itself only, and a late failure does not bring a replaced answer back", async () => {
  const { open } = await world();
  const { rmdir } = await import("node:fs/promises");
  const store = await open("s1");
  // Two answers about the same command are queued; the first is saved while the second waits.
  const allow = store.apply({ kind: "add", scope: "global", rule: allowNpm });
  const deny = store.apply({ kind: "add", scope: "global", rule: { ...allowNpm, decision: "deny" } });
  await allow;
  assert.equal(store.current().rules.commands[0].decision, "deny", "the later answer is still the one in memory");
  assert.equal((await deny).saved, true);
  assert.equal((await open("s2")).current().rules.commands[0].decision, "deny");

  // The first fails late, after the second was applied: the first must not come back.
  const again = await world();
  const other = await again.open("s1");
  await mkdir(again.blocked);
  const failing = other.apply({ kind: "add", scope: "global", rule: allowNpm });
  const later = failing.then(() => rmdir(again.blocked));
  const replaced = other.apply({ kind: "add", scope: "global", rule: { ...allowNpm, decision: "deny" } });
  assert.equal((await failing).saved, false);
  await later;
  await replaced;
  again.tick(300);
  await other.checkStale();
  assert.equal(other.current().rules.commands.find((rule) => rule.prefix?.[0] === "npm")?.decision, "deny");
});

test("what this session decided is replayed in the order it was decided, whatever was saved", async () => {
  const { chmod } = await import("node:fs/promises");
  const commandsOf = (store) => store.current().rules.commands.map((rule) => rule.prefix[0]).sort();
  const session = (word) => ({ kind: "add", scope: "session", rule: { type: "command", prefix: [word], decision: "allow" } });
  // Saving session and project decisions fails while their directory cannot be written to.
  const setup = async (prepare) => {
    const box = await world();
    const { state } = box;
    if (prepare) await prepare(await box.open("s1"));
    const store = await box.open("s1");
    const settle = async () => { box.tick(300); await store.checkStale(); };
    return { ...box, store, settle, block: () => chmod(state, 0o555), unblock: () => chmod(state, 0o755) };
  };

  // A grant that could not be saved, then forget: the grant must not come back.
  let t = await setup();
  await t.block();
  assert.equal((await t.store.apply(session("npm"))).saved, false);
  await t.unblock();
  assert.equal((await t.store.apply({ kind: "forget" })).saved, true);
  assert.deepEqual(commandsOf(t.store), []);
  await t.settle();
  assert.deepEqual(commandsOf(t.store), [], "also after the next look at the files");

  // A session-only level that could not be saved, then back to the saved one: both directions.
  for (const level of ["relaxed", "strict"]) {
    t = await setup();
    await t.block();
    assert.equal((await t.store.apply({ kind: "level", level, session: true })).saved, false);
    await t.unblock();
    assert.equal((await t.store.apply({ kind: "reset-level" })).saved, true);
    await t.settle();
    assert.deepEqual([t.store.current().sessionLevel, t.store.current().rules.level], [undefined, "balanced"], level);
  }

  // The other order: forget could not be saved, then a new grant is saved. Only the new one counts.
  t = await setup((store) => store.apply(session("old")));
  assert.deepEqual(commandsOf(t.store), ["old"]);
  await t.block();
  assert.equal((await t.store.apply({ kind: "forget" })).saved, false);
  assert.deepEqual(commandsOf(t.store), []);
  await t.unblock();
  assert.equal((await t.store.apply(session("new"))).saved, true);
  assert.deepEqual(commandsOf(t.store), ["new"], "the new grant is kept and the old one stays forgotten");
  await t.settle();
  assert.deepEqual(commandsOf(t.store), ["new"]);

  // Back to the saved level could not be saved, then a new session-only level is saved.
  t = await setup((store) => store.apply({ kind: "level", level: "strict", session: true }));
  await t.block();
  assert.equal((await t.store.apply({ kind: "reset-level" })).saved, false);
  await t.unblock();
  assert.equal((await t.store.apply({ kind: "level", level: "relaxed", session: true })).saved, true);
  await t.settle();
  assert.equal(t.store.current().sessionLevel, "relaxed");

  // A grant still waiting to be saved when forget is given, and whose save then fails.
  t = await setup();
  await t.block();
  const waiting = t.store.apply(session("cargo"));
  const forgotten = waiting.then(() => t.unblock());
  const forget = t.store.apply({ kind: "forget" });
  assert.equal((await waiting).saved, false);
  await forgotten;
  await forget;
  await t.settle();
  assert.deepEqual(commandsOf(t.store), []);

  // What forget does not cover stays: global and project decisions made before it, and session grants made after it.
  t = await setup();
  await t.block();
  assert.equal((await t.store.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["everywhere"], decision: "allow" } })).saved, false);
  assert.equal((await t.store.apply({ kind: "add", scope: "project", rule: { type: "command", prefix: ["here"], decision: "allow" } })).saved, false);
  assert.equal((await t.store.apply(session("gone"))).saved, false);
  await t.unblock();
  assert.equal((await t.store.apply({ kind: "forget" })).saved, true);
  assert.equal((await t.store.apply(session("after"))).saved, true);
  await t.settle();
  assert.deepEqual(commandsOf(t.store), ["after", "everywhere", "here"]);
});

test("every file this extension keeps is changed by storage only", async () => {
  // Every file this extension keeps is changed by `storage/` only: no other code writes, renames or appends to one,
  // or takes a file's lock. The log and permission diagnostics, only ever appended to, and what the user exports into a folder of their own are the exceptions.
  const { readdir: list } = await import("node:fs/promises");
  const root = new URL("../../", import.meta.url);
  const writes = [];
  const locks = [];
  for (const folder of ["src/permissions", "extensions/permissions"]) {
    for (const name of await list(new URL(folder, root), { recursive: true })) {
      const where = `${folder}/${name}`;
      if (!name.endsWith(".ts") || where.startsWith("src/permissions/storage/")) continue;
      const source = await readFile(new URL(where, root), "utf8");
      for (const call of source.match(/\b(?:writeFile|rename|appendFile)(?:Sync)?\(/g) ?? []) writes.push(`${where} ${call}`);
      for (const used of source.match(/\b(?:locked|lockedSync|replaceSync|lockfile)\b/g) ?? []) locks.push(`${where} ${used}`);
    }
  }
  assert.deepEqual(writes.sort(), ["extensions/permissions/transfer.ts writeFile(", "src/permissions/audit-log.ts appendFile(", ...["rename(", "writeFile(", "writeFile("].map((call) => `src/permissions/diagnostics/export.ts ${call}`), "src/permissions/diagnostics/origins.ts appendFile(", "src/permissions/diagnostics/writer.ts appendFile("]);
  assert.deepEqual(locks, [], "the files' lock is storage's own");
});

test("saving stays quick: twenty decisions in a row", async () => {
  const { open } = await world();
  const store = await open("s1");
  await quick(2000, async () => { for (let index = 0; index < 20; index++) await store.apply({ kind: "add", scope: index % 2 ? "global" : "session", rule: { type: "command", prefix: [`tool${index}`], decision: "allow" } }); }, "20 saves");
  assert.equal((await open("s1")).current().rules.commands.length, 20);
});

test("two Pi with the same session open do not undo each other", async () => {
  const { open, tick } = await world();
  const first = await open("shared");
  const second = await open("shared");
  await first.apply({ kind: "add", scope: "session", rule: { type: "command", prefix: ["one"], decision: "allow" } });
  await second.apply({ kind: "add", scope: "session", rule: { type: "command", prefix: ["two"], decision: "allow" } });
  const prefixes = (store) => store.current().rules.commands.map((rule) => rule.prefix[0]).sort();
  assert.deepEqual(prefixes(await open("shared")), ["one", "two"]);

  // One of them takes a grant back; the other saves something unrelated. The grant stays gone.
  await first.apply({ kind: "remove", scope: "session", rule: { type: "command", prefix: ["one"], decision: "allow" } });
  await second.apply({ kind: "add", scope: "session", rule: { type: "command", prefix: ["three"], decision: "allow" } });
  assert.deepEqual(prefixes(await open("shared")), ["three", "two"]);
  await second.apply({ kind: "level", level: "strict", session: true });
  await first.apply({ kind: "add", scope: "session", rule: { type: "command", prefix: ["four"], decision: "allow" } });
  assert.equal((await open("shared")).current().sessionLevel, "strict", "a level set by one is not dropped by the other");

  // Each sees the other's changes at its next look at the files.
  tick(300);
  await first.checkStale();
  assert.deepEqual(prefixes(first), ["four", "three", "two"]);
  assert.equal(first.current().sessionLevel, "strict");
  await first.apply({ kind: "forget" });
  assert.deepEqual(prefixes(await open("shared")), []);
});

test("an end date is honoured at once, not after the next throttled look", async () => {
  const { open, runtimeDir, tick } = await world();
  writeSettings(runtimeDir, { rules: { exceptions: [{ pattern: "**/.env.test", expiresAt: new Date(1_000_000 + 1000).toISOString() }] } });
  const store = await open("s1");
  tick(950);
  store.checkStale();
  tick(100);
  store.checkStale();
  assert.ok(!store.current().rules.secretExceptions.includes("**/.env.test"));
});

test("which directories may be trusted", () => {
  const temporary = ["/tmp", "/private/tmp"];
  for (const path of ["/", "/homes", HOME, `${HOME}/.ssh`, `${HOME}/.aws/x`]) {
    assert.equal(directoryRisk(path, HOME, temporary), "refuse", path);
    assert.equal(tooBroad(path, HOME), true, path);
  }
  for (const path of ["/tmp", "/private/tmp/x", `${HOME}/Downloads`, `${HOME}/Desktop/a`, `${HOME}/.pi/agent`, "/work/p/node_modules"]) assert.equal(directoryRisk(path, HOME, temporary), "confirm", path);
  for (const path of ["/work/project", `${HOME}/Development/x`]) assert.equal(directoryRisk(path, HOME, temporary), "ok", path);
  for (const path of ["/tmp", `${HOME}/Downloads`, "/work/project"]) assert.equal(tooBroad(path, HOME), false, path);
});

test("the temporary directories are the ones this computer uses, the same as for removals", () => {
  const temporary = ["/var/folders/xy/T", "/private/tmp"];
  for (const path of ["/var/folders/xy/T", "/var/folders/xy/T/a", "/private/tmp/x", "/var/tmp/x"]) assert.equal(directoryRisk(path, HOME, temporary), "confirm", path);
  // A project in a folder that is not temporary here is an ordinary one, wherever that folder is.
  assert.equal(directoryRisk("/tmp/run/work/project", HOME, ["/tmp/run/tmp"]), "ok");
  assert.equal(directoryRisk("/tmp/run/tmp/x", HOME, ["/tmp/run/tmp"]), "confirm");
});

test("findProjectRoot: the nearest .git, else the directory itself", async () => {
  const root = await temporary("plp-root-");
  await mkdir(join(root, ".git"));
  await mkdir(join(root, "a", "b"), { recursive: true });
  assert.equal(await findProjectRoot(join(root, "a", "b")), root);
});

// One file per day, by each entry's own time; no file is ever renamed (after Codex's daily log files).
const logEntry = (time, summary, extra = {}) => ({ time, tool: "bash", outcome: "allow", decision: "allow", reason: "readonly-command", by: "default", summary, ...extra });
const dayAt = (day, second = 0) => new Date(Date.UTC(2026, 9, day, 12, 0, second)).toISOString();
const summaries = (entries) => entries.map((item) => item.summary.split(" ")[0]);

test("audit log: batches, trims paths, writes each entry to the file of its day, and survives an unwritable directory", async () => {
  const directory = join(await temporary("plp-log-"), "permission-runtime");
  const log = createAuditLog({ directory, flushAfterMs: 5, now: () => Date.parse(dayAt(21)) });
  log.record(logEntry(dayAt(21), "a", { paths: Array.from({ length: 30 }, (_, i) => `/p/${i}`) }));
  assert.equal(log.summary().written, 0, "record only queues");
  await log.flush();
  assert.equal(log.summary().written, 1);
  const line = JSON.parse((await readFile(join(directory, "log.2026-10-21.jsonl"), "utf8")).trim());
  assert.equal(line.paths.length, 21);
  // A batch that comes late holds an entry of the day before: it goes to that day's file, not today's.
  log.record(logEntry(dayAt(20), "late"));
  log.record(logEntry(dayAt(21, 1), "b"));
  await log.flush();
  assert.deepEqual((await readdir(directory)).sort(), ["log.2026-10-20.jsonl", "log.2026-10-21.jsonl"]);
  assert.deepEqual(summaries(await log.latest(10)), ["late", "a", "b"]);

  const blocked = join(await temporary("plp-log-"), "file");
  await writeFile(blocked, "x");
  const broken = createAuditLog({ directory: join(blocked, "sub") });
  broken.record(logEntry(dayAt(21), "c"));
  await broken.flush();
  assert.deepEqual([broken.summary().written, broken.summary().lost], [0, 1]);
  assert.ok(broken.summary().lastError);
  assert.equal(broken.recent().length, 1);
});

test("audit log: above the limit the oldest days go; today's stays", async () => {
  const directory = join(await temporary("plp-log-"), "permission-runtime");
  await mkdir(directory, { recursive: true });
  const big = (day, name) => `${JSON.stringify(logEntry(dayAt(day), `${name} ${"x".repeat(900)}`))}\n`;
  for (const day of [16, 17, 18]) await writeFile(join(directory, `log.2026-10-${day}.jsonl`), big(day, `day${day}`));
  const log = createAuditLog({ directory, maxTotalBytes: 3300, flushAfterMs: 5, now: () => Date.parse(dayAt(20)) });
  log.record(logEntry(dayAt(20), `today ${"x".repeat(900)}`));
  await log.flush();
  assert.deepEqual((await readdir(directory)).sort(), ["log.2026-10-17.jsonl", "log.2026-10-18.jsonl", "log.2026-10-20.jsonl"]);
  // Today's file is kept even when it alone is above the limit.
  const small = createAuditLog({ directory, maxTotalBytes: 10, flushAfterMs: 5, now: () => Date.parse(dayAt(20)) });
  small.record(logEntry(dayAt(20, 1), "more"));
  await small.flush();
  assert.deepEqual(await readdir(directory), ["log.2026-10-20.jsonl"]);
  assert.deepEqual(summaries(await small.latest(5)), ["today", "more"]);
});

// Two Pi processes writing at once lost history or counted their own
// entries as lost. With nothing renamed, both only append.
test("audit log: two logs on one folder writing at once keep every entry, and neither counts one as lost", async () => {
  const directory = join(await temporary("plp-log-"), "permission-runtime");
  const options = { directory, maxTotalBytes: 200000, flushAfterMs: 1000, now: () => Date.parse(dayAt(21)) };
  const [a, b] = [createAuditLog(options), createAuditLog(options)];
  for (let n = 0; n < 20; n++) { (n % 2 ? b : a).record(logEntry(dayAt(n % 3 ? 21 : 20, n), `e${n} ${"x".repeat(300)}`)); if (n % 5 === 4) await Promise.all([a.flush(), b.flush()]); }
  await Promise.all([a.flush(), b.flush()]);
  assert.deepEqual([a.summary().lost, b.summary().lost], [0, 0]);
  const all = summaries(await createAuditLog(options).latest(100));
  assert.equal(all.length, 20);
  assert.deepEqual([...all].sort(), Array.from({ length: 20 }, (_, n) => `e${n}`).sort());
});

test("audit log: the latest entries and a count since a time read across days, and keep what could not be written", async () => {
  const directory = join(await temporary("plp-log-"), "permission-runtime");
  await mkdir(directory, { recursive: true });
  const line = (day, name) => `${JSON.stringify(logEntry(dayAt(day), name))}\n`;
  for (const day of [12, 18]) await writeFile(join(directory, `log.2026-10-${day}.jsonl`), line(day, `day${day}`));
  const log = createAuditLog({ directory, flushAfterMs: 5, now: () => Date.parse(dayAt(20)) });
  log.record(logEntry(dayAt(20), "today"));
  await log.flush();
  assert.deepEqual(summaries(await log.latest(2)), ["day18", "today"]);
  assert.deepEqual(summaries(await log.latest(10)), ["day12", "day18", "today"]);
  assert.equal(await log.countSince(dayAt(18)), 2);

  const blocked = join(await temporary("plp-log-"), "file");
  await writeFile(blocked, "x");
  const broken = createAuditLog({ directory: join(blocked, "sub") });
  broken.record(logEntry(dayAt(20), "unwritten"));
  await broken.flush();
  assert.deepEqual(summaries(await broken.latest(10)), ["unwritten"], "not written, still shown");
  assert.equal(await broken.countSince(dayAt(19)), 1);

  // One not written, then the folder can be written again and the next one is.
  const healing = join(await temporary("plp-log-"), "permission-runtime");
  await writeFile(healing, "x");
  const healed = createAuditLog({ directory: healing });
  healed.record(logEntry(dayAt(20, 1), "first"));
  await healed.flush();
  await rm(healing);
  healed.record(logEntry(dayAt(20, 2), "second"));
  await healed.flush();
  assert.deepEqual(summaries(await healed.latest(10)), ["first", "second"]);
  assert.equal(await healed.countSince(dayAt(19)), 2);
});

/** The log as another process finds it now, for what the kept counts are compared with. */
const countsOf = async (log) => [await log.countSince(dayAt(1)), (await log.forCounts()).map((entry) => entry.id)];
const answered = (day, id, extra = {}) => logEntry(dayAt(day), `command ${id}`, { id, by: "user", answer: "once", ...extra });
async function logFolder() {
  const directory = join(await temporary("plp-log-"), "permission-runtime");
  await mkdir(directory, { recursive: true });
  const file = (day) => join(directory, `log.2026-10-${day}.jsonl`);
  const line = (day, id, extra) => `${JSON.stringify(answered(day, id, extra))}\n`;
  const log = createAuditLog({ directory, now: () => Date.parse(dayAt(20)) });
  /** The same answer as a process that has read nothing yet gives. */
  const right = async (why) => {
    const counts = await countsOf(log);
    assert.deepEqual(counts, await countsOf(createAuditLog({ directory })), why);
    return counts;
  };
  return { directory, file, line, log, right };
}
/** The bytes read from each file from now on. */
function readBytes(t, opens = () => {}) {
  const read = [];
  const real = fsPromises.open;
  t.mock.method(fsPromises, "open", async (path, ...rest) => {
    await opens(path);
    const handle = await real(path, ...rest);
    const reads = handle.read.bind(handle);
    handle.read = async (...args) => { const got = await reads(...args); read.push([basename(String(path)), got.bytesRead]); return got; };
    return handle;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return read;
}

// The main page counts a week of decisions each time it is shown, and the habits all of them after each answer: read
// whole each time, that made every page change late and held Pi up.
test("audit log: the counts read a line once, and nothing while nothing changed, whoever wrote it", async (t) => {
  const { file, line, log } = await logFolder();
  for (const day of [18, 19, 20]) await writeFile(file(day), line(day, `day${day}`));
  const read = readBytes(t);
  assert.equal(await log.countSince(dayAt(19)), 2);
  assert.deepEqual(read.map(([name]) => name), ["log.2026-10-20.jsonl", "log.2026-10-19.jsonl"], "only the days asked for, the newest first");
  assert.deepEqual((await log.forCounts()).map((entry) => entry.id), ["day18", "day19", "day20"]);
  read.length = 0;
  assert.equal(await log.countSince(dayAt(18)), 3);
  assert.equal((await log.forCounts()).length, 3);
  assert.deepEqual(read, [], "nothing changed, nothing read");
  // Another Pi adds a decision, and this one another: those lines only.
  const theirs = line(20, "theirs");
  await appendFile(file(20), theirs);
  assert.equal(await log.countSince(dayAt(19)), 3);
  assert.deepEqual(read, [["log.2026-10-20.jsonl", Buffer.byteLength(theirs)]]);
  log.record(logEntry(dayAt(20), "ours"));
  assert.equal(await log.countSince(dayAt(19)), 4);
  assert.equal(await log.countSince(dayAt(20)), 3, "by the time of each, not by its file");
});

test("audit log: the counts are those of a new reading, whatever happened to the files", async () => {
  const { file, line, right } = await logFolder();
  assert.deepEqual(await right("no file yet"), [0, []]);
  await writeFile(file(19), line(19, "a") + line(19, "b"));
  assert.deepEqual(await right(), [2, ["a", "b"]]);
  // A line another Pi is still writing, cut inside a letter of more than one byte.
  const half = Buffer.from(line(20, "é中"));
  const cut = half.indexOf(Buffer.from("中")) + 1;
  await writeFile(file(20), Buffer.concat([Buffer.from(line(20, "c")), half.subarray(0, cut)]));
  assert.deepEqual(await right("half a line"), [3, ["a", "b", "c"]]);
  await appendFile(file(20), half.subarray(cut));
  assert.deepEqual(await right("its other half"), [4, ["a", "b", "c", "é中"]]);
  await appendFile(file(20), `not a line of the log\n${line(20, "d")}`);
  assert.deepEqual(await right("a line that cannot be read"), [5, ["a", "b", "c", "é中", "d"]]);
  await writeFile(file(19), line(19, "e"));
  assert.deepEqual(await right("shorter"), [4, ["e", "c", "é中", "d"]]);
  // Another file in its place that is longer: its first lines are not those read.
  await writeFile(`${file(19)}.new`, line(19, "f") + line(19, "g") + line(19, "h"));
  await rename(`${file(19)}.new`, file(19));
  assert.deepEqual(await right("replaced"), [6, ["f", "g", "h", "c", "é中", "d"]]);
  // The same length, written over.
  const { mtimeMs } = await stat(file(19));
  await writeFile(file(19), line(19, "f") + line(19, "x") + line(19, "h"));
  await utimes(file(19), new Date(mtimeMs + 5000), new Date(mtimeMs + 5000));
  assert.deepEqual(await right("written over"), [6, ["f", "x", "h", "c", "é中", "d"]]);
  // Each of what tells a file from itself, alone: another file of the same length and time, and the same one grown at the same time.
  const before = await stat(file(19));
  const again = () => utimes(file(19), before.atime, before.mtime);
  await again();
  await right();
  await writeFile(`${file(19)}.new`, line(19, "f") + line(19, "y") + line(19, "h"));
  await rename(`${file(19)}.new`, file(19));
  await again();
  assert.deepEqual(await right("another file, as long and as old"), [6, ["f", "y", "h", "c", "é中", "d"]]);
  await appendFile(file(19), line(19, "j"));
  await again();
  assert.deepEqual(await right("grown, as old"), [7, ["f", "y", "h", "j", "c", "é中", "d"]]);
  await rm(file(19));
  assert.deepEqual(await right("a day taken away"), [3, ["c", "é中", "d"]]);
  await writeFile(file(19), line(19, "i"));
  assert.deepEqual(await right("and back"), [4, ["i", "c", "é中", "d"]]);
});

test("audit log: counts asked for at once read a file once; one that cannot be read gives what it gave, and is tried again", async (t) => {
  const { file, line, log } = await logFolder();
  await writeFile(file(20), line(20, "a"));
  let fails = false;
  const read = readBytes(t, () => { if (fails) throw Object.assign(new Error("too many open files"), { code: "EMFILE" }); });
  assert.deepEqual(await Promise.all([log.countSince(dayAt(20)), log.countSince(dayAt(19)), log.forCounts().then((entries) => entries.length)]), [1, 1, 1]);
  assert.equal(read.length, 1);
  await appendFile(file(20), line(20, "b"));
  fails = true;
  assert.equal(await log.countSince(dayAt(20)), 1);
  fails = false;
  assert.equal(await log.countSince(dayAt(20)), 2);
  // A day never read yet that cannot be read counts nothing, and does not stop the others.
  await writeFile(file(19), line(19, "c"));
  fails = true;
  assert.equal(await log.countSince(dayAt(19)), 2);
  fails = false;
  assert.equal(await log.countSince(dayAt(19)), 3);
});

test("audit log: the habits get the answers of the user and the calls a rule of theirs let through, the hidden rule of an answer included", async () => {
  const { log } = await logFolder();
  log.record(logEntry(dayAt(20), "default"));
  // The file keeps no rule that holds an argument; the answer still counts as read, or it would be counted apart for ever.
  const offered = [{ kind: "command", prefix: ["./deploy", "--token", "x"] }];
  const answer = log.record(logEntry(dayAt(20, 1), "once", { by: "user", answer: "once", offered }));
  const through = log.record(logEntry(dayAt(20, 2), "through", { by: "rule", allowedBy: ["r1"] }));
  const overruled = log.record(logEntry(dayAt(20, 3), "asked", { by: "user", answer: "deny", outcome: "deny", overruled: ["r1"] }));
  const entries = await log.forCounts();
  assert.deepEqual(entries.map((entry) => entry.id), [answer.id, through.id, overruled.id]);
  assert.deepEqual([...ruleCounts(entries)], [["r1", { allowed: 1, asked: 1, last: "asked", lastTime: dayAt(20, 3) }]]);
});

test("audit log: a file that comes in pieces is read whole; one whose reading fails halfway gives what it gave, and is closed", async (t) => {
  const { file, line, right, log } = await logFolder();
  await writeFile(file(20), line(20, "a"));
  let fails = false, left = 0;
  const real = fsPromises.open;
  t.mock.method(fsPromises, "open", async (...args) => {
    const handle = await real(...args);
    left++;
    const [read, close] = [handle.read.bind(handle), handle.close.bind(handle)];
    handle.read = (bytes, offset, length, position) => { if (fails && position > 0) throw new Error("EIO"); assert.ok(offset + length <= bytes.length); return read(bytes, offset, Math.min(length, 50), position); };
    handle.close = () => { left--; return close(); };
    return handle;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.deepEqual(await right(), [1, ["a"]]);
  await appendFile(file(20), line(20, "b") + line(20, "c"));
  fails = true;
  assert.deepEqual(await countsOf(log), [1, ["a"]]);
  fails = false;
  assert.deepEqual(await right(), [3, ["a", "b", "c"]]);
  assert.equal(left, 0, "every file opened is closed");
});

test("audit log: of what could not be written, the decisions since the time count, once", async () => {
  const directory = join(await temporary("plp-log-"), "permission-runtime");
  await writeFile(directory, "x");
  const log = createAuditLog({ directory });
  log.record(logEntry(dayAt(18), "before"));
  const lost = log.record(logEntry(dayAt(20), "lost"));
  log.record({ kind: "session", time: dayAt(20), session: "s", commit: "abc" });
  await log.flush();
  assert.equal(log.summary().lost, 3);
  assert.equal(await log.countSince(dayAt(19)), 1);
  // A write can fail after some of it reached the file: the line is there, and lost too.
  await rm(directory);
  await mkdir(directory);
  await writeFile(join(directory, "log.2026-10-20.jsonl"), `${JSON.stringify(lost)}\n`);
  assert.equal(await log.countSince(dayAt(19)), 1);
});

// A day's file may grow large; reading it must not pass its entries as one call's arguments.
test("audit log: a day with 130,000 entries is read for the latest entries and for the counts", async () => {
  const directory = join(await temporary("plp-log-"), "permission-runtime");
  await mkdir(directory, { recursive: true });
  const line = (n) => `${JSON.stringify(logEntry(dayAt(20, n % 60), `e${n}`, { by: "user", answer: "once" }))}\n`;
  await writeFile(join(directory, "log.2026-10-20.jsonl"), Array.from({ length: 130000 }, (_, n) => line(n)).join(""));
  const log = createAuditLog({ directory, now: () => Date.parse(dayAt(20)) });
  assert.equal((await log.latest(30)).length, 30);
  assert.equal(await log.countSince(dayAt(19)), 130000);
  assert.equal((await log.forCounts()).length, 130000);
});

test("an allow counted while the count file is still being read is kept, with the file's counts", async () => {
  const { createAssignableCounts } = await import("../../src/permissions/assignable-counts.ts");
  const { writeFile: write, readFile: read } = await import("node:fs/promises");
  const { join: joinPath } = await import("node:path");
  const file = joinPath(await temporary("plp-counts-"), "variables.json");
  await write(file, JSON.stringify({ counts: { FOO: 1, BAR: 2 } }));
  const counts = createAssignableCounts(file);
  counts.add(["FOO"]);
  counts.reset("BAR");
  assert.deepEqual(JSON.parse(await read(file, "utf8")).counts, { FOO: 2 });
  assert.equal(counts.count("FOO"), 2);
  counts.add(["FOO"]);
  assert.equal(counts.count("FOO"), 3, "once read, counted at once");
});

test("a saved rule this version cannot read is left out, never read as an allow", async () => {
  const { readBucket } = await import("../../src/permissions/rules/model.ts");
  const bucket = readBucket({
    commands: [{ prefix: ["make"], decision: "allow" }, { prefix: ["rtk"], decision: "allow", runs: true }, { prefix: ["curl"], decision: "maybe" }, { prefix: ["git"] }],
    tools: [{ tool: "fetcher", decision: "deny" }, { tool: "web", decision: "yes" }, { tool: "other", decision: "allow", wildcard: true }],
    directories: [{ path: "/a", access: "read-only" }, { path: "/b", access: "ro" }],
  }).bucket;
  assert.deepEqual(bucket.commands, [{ prefix: ["make"], decision: "allow" }]);
  assert.deepEqual(bucket.tools, [{ tool: "fetcher", decision: "deny" }]);
  assert.deepEqual(bucket.directories, [{ path: "/a", access: "read-only" }, { path: "/b", access: "blocked" }]);
});

// A field whose value is not of its kind left the rest of the rule, and the rest was wider
// (`git` for `git 42`, no path fields for `[42]`, so a tool's path went unchecked). Such a rule is left out whole.
test("a saved rule with a field of the wrong kind is left out whole, never read wider", async () => {
  const { readBucket } = await import("../../src/permissions/rules/model.ts");
  const { evaluateCorpusCase } = await import("./support/corpus-fixture.mjs");
  const bucket = readBucket({
    commands: [{ prefix: ["make"], decision: "allow" }, { prefix: ["git", 42], decision: "allow" }, { prefix: "git", decision: "allow" },
      { exact: 42, decision: "allow" }, { exact: "ls", scripts: 7, decision: "allow" }, { scripts: "relative/*", decision: "allow" }],
    tools: [{ tool: "fetcher", decision: "deny" }, { tool: "exporter", decision: "allow", pathFields: [42] }, { tool: "writer", decision: "allow", pathFields: "output" },
      { tool: "lister", decision: "allow", params: [1] }, { tool: "reader", decision: "allow", source: 5 }, { tool: 5, decision: "allow" }],
  }).bucket;
  assert.deepEqual(bucket.commands, [{ prefix: ["make"], decision: "allow" }]);
  assert.deepEqual(bucket.tools, [{ tool: "fetcher", decision: "deny" }]);
  // As the review found it: `git push` was allowed by `["git", 42]`.
  const push = (rules) => evaluateCorpusCase({ id: "push", dir: "read-and-change", rules, tool: "bash", input: { command: "git push" } }, "balanced").kind;
  assert.equal(push([{ prefix: ["git"], decision: "allow" }]), "allow", "as it was read before");
  assert.equal(push(bucket.commands), "ask");
});

// A limit that cannot be read was dropped and the rest read without it: an exception whose
// end is not a date became one for ever, and a folder with a field this version does not know kept its access.
test("a limit that cannot be read is never read as no limit: exceptions and folders", async () => {
  const { readBucket } = await import("../../src/permissions/rules/model.ts");
  const exceptions = readBucket({ exceptions: ["**/kept", { pattern: "**/id_rsa", expiresAt: 123 }, { pattern: "**/id_ed25519", expiresAt: "soon" }, { pattern: "**/until", until: "2030-01-01" }, { pattern: "**/later", expiresAt: "2030-01-01T00:00:00Z" }] }).bucket;
  assert.deepEqual(exceptions.exceptions, ["**/kept"]);
  assert.deepEqual(exceptions.expiring.map((item) => item.pattern), ["**/later"]);
  const bucket = readBucket({ directories: [{ path: "/a", access: "read-only" }, { path: "/b", access: "read-and-change", expiresAt: 1 }] }).bucket;
  assert.deepEqual(bucket.directories, [{ path: "/a", access: "read-only" }, { path: "/b", access: "blocked" }]);
});
// The list of variables a command may set was saved whole, made outside the lock from
// what a window showed, so a name taken back in another window came back. A change adds and takes away names.
test("two windows taking names off the variable list both stay off; a name added in one keeps the other's removal", async () => {
  const { open, decisions } = await world();
  await writeFile(decisions, JSON.stringify({ format: 1, assignable: ["FOO", "BAR"] }));
  const first = await open("s1");
  const second = await open("s2");
  assert.equal((await first.apply({ kind: "assignable", remove: ["FOO"] })).saved, true);
  assert.equal((await second.apply({ kind: "assignable", remove: ["BAR"] })).saved, true);
  assert.deepEqual(JSON.parse(await readFile(decisions, "utf8")).assignable, []);
  await writeFile(decisions, JSON.stringify({ format: 1, assignable: ["FOO", "BAR"] }));
  await first.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s1" });
  await second.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s2" });
  await first.apply({ kind: "assignable", remove: ["FOO"] });
  await second.apply({ kind: "assignable", add: ["BAZ"] });
  assert.deepEqual(JSON.parse(await readFile(decisions, "utf8")).assignable, ["BAR", "BAZ"]);
  assert.deepEqual(second.current().assignable, ["BAR", "BAZ"]);
});

// Three ways a save went wrong in the one storage.
test("a session without an id keeps its grants to itself, also when another one is loaded while its save waits", async () => {
  const { runtimeDir } = await world();
  const store = createRulesStore({ runtimeDir, home: HOME });
  await store.load({ cwd: "/work/a", projectRoot: "/work/a" });
  const saving = store.apply({ kind: "add", scope: "session", rule: { type: "command", prefix: ["make"], decision: "allow" } });
  const switching = store.load({ cwd: "/work/b", projectRoot: "/work/b" });
  await Promise.all([saving, switching]);
  assert.deepEqual(store.current().session.commands, [], "the other session's grant is not this one's");
});

test("saved settings that fail their check are not written over; a choice made meanwhile is not saved and the file stays", async () => {
  const { open, decisions } = await world();
  for (const broken of [JSON.stringify({ format: 1, rules: { commands: "broken" } }), '{ "level": "balanced", BROKEN }']) {
    await writeFile(decisions, broken);
    const store = await open();
    assert.equal(store.current().paused, "unreadable");
    const result = await store.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["git"], decision: "deny" } });
    assert.deepEqual([result.saved, result.error], [false, "paused"]);
    assert.equal((await store.apply({ kind: "level", level: "strict" })).saved, false);
    assert.equal(await readFile(decisions, "utf8"), broken);
  }
});

// With two entries of one rule in the file, an unsaved decision was compared with the
// first only, and put back over both: a refusal added to the file since was undone. Every entry with its id counts.
test("an unsaved allow gives way to a refusal added to the file beside the rule it was about", async () => {
  const { chmod } = await import("node:fs/promises");
  const { open, state, decisions } = await world();
  for (const [list, kept, chosen, added, refused] of [
    ["commands", { prefix: ["make"], decision: "ask" }, { type: "command", prefix: ["make"], decision: "allow" }, { prefix: ["make"], decision: "deny" }, (snapshot) => snapshot.rules.commands.some((rule) => rule.decision === "deny")],
    ["directories", { path: "/work/project", access: "read-only" }, { type: "directory", path: "/work/project", access: "read-and-change" }, { path: "/work/project", access: "blocked" }, (snapshot) => snapshot.rules.directories.some((rule) => rule.path === "/work/project" && rule.access === "blocked")],
  ]) {
    await writeFile(decisions, JSON.stringify({ format: 1, rules: { [list]: [kept] } }));
    const store = await open();
    await chmod(state, 0o500);
    try { assert.equal((await store.apply({ kind: "add", scope: "global", rule: chosen })).saved, false); } finally { await chmod(state, 0o755); }
    // Another window saves a refusal in the rule's place (saved settings hold one entry for each rule).
    await writeFile(decisions, JSON.stringify({ format: 1, rules: { [list]: [added] } }));
    await store.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s1" });
    assert.ok(refused(store.current()), `${list}: ${JSON.stringify(store.current().rules[list])}`);
  }
});

// A problem in the settings showed the value written in full, cut at sixty characters, so a key
// pasted where a name belongs was on the screen. An object or a list is named by its kind and size; a text that looks
// secret is not shown; a command rule is named by its place, as its text may hold a token.
test("review B: a problem in the settings shows no value that looks secret, and no command's text", async () => {
  const { problemText } = await import("../../extensions/permissions/copy.ts");
  const file = "/homes/u/.pi/agent/pi-lot-pack/permission-runtime/sandbox.json";
  const object = problemText({ file, at: ["keep", 0], why: "wrong", value: { API_KEY: "synthetic-secret-123" }, then: "left-out" }, "/homes/u");
  assert.doesNotMatch(object, /synthetic|API_KEY/, object);
  assert.match(object, /an object/, object);
  const list = problemText({ file, at: ["keep"], why: "wrong", value: ["a", 2, "ghp_abcdefghijklmnop"], then: "default" }, "/homes/u");
  assert.match(list, /\["a",2,…\]/, list);
  const nested = problemText({ file, at: ["keep"], why: "wrong", value: [{ API_KEY: "synthetic-secret-123" }, "b"], then: "default" }, "/homes/u");
  assert.match(nested, /a list of 2/, nested);
  const token = problemText({ file, at: ["domains", 0], why: "wrong", field: "token", value: "sk-shortsecretvalue", then: "left-out" }, "/homes/u");
  assert.doesNotMatch(token, /sk-short/, token);
  const plain = problemText({ file, at: ["enabled"], why: "wrong", value: "yes", then: "default" }, "/homes/u");
  assert.match(plain, /"yes"/, plain);
  const command = problemText({ file: "/d.json", at: ["commands", 1], why: "unknown", field: "color", named: { kind: "command", key: "exact", name: "curl -H 'Authorization: Bearer sk-short'" }, then: "ignored" }, "/homes/u");
  assert.doesNotMatch(command, /curl|Bearer/, command);
  assert.match(command, /entry 2/, command);
});

// The settings file's folders and exceptions were read as written when one was listed twice, so
// a folder written read-and-change and read-only could be changed; and a problem still showed a name, a field or a
// parse error that held a key.
// Folders are grants: blocked refuses, else the widest grant holds, whichever entry, scope or spelling gives
// it; an exception holds while any of its entries does. A thing listed twice reads as evaluation takes it, one row.

test("a problem shows no name, field or parse error that looks secret", async () => {
  const { problemText } = await import("../../extensions/permissions/copy.ts");
  const secret = "ghp_syntheticsecret1234";
  const named = problemText({ file: "/d.json", at: ["tools", 0], why: "wrong", field: "decision", named: { kind: "tool", key: "tool", name: secret }, value: "maybe", then: "left-out" }, "/homes/u");
  assert.doesNotMatch(named, /ghp_/, named);
  assert.match(named, /entry 1/, named);
  const exception = problemText({ file: "/p.jsonc", at: ["sensitiveExceptions", 0], why: "wrong", field: "expiresAt", named: { kind: "exception", key: "pattern", name: secret }, value: 1, then: "protected" }, "/homes/u");
  assert.doesNotMatch(exception, /ghp_/, exception);
  const folder = "/private/var/folders/78/z10bb9_518n7wwshmy7y32sh0000gn/T/work";
  const path = problemText({ file: "/p.jsonc", at: ["directories", 0], why: "unknown", field: "color", named: { kind: "folder", key: "path", name: folder }, then: "blocked" }, "/homes/u");
  assert.match(path, /folder \/private\/var\/folders/, "a folder with a long random run in its path is named all the same");
  const padded = problemText({ file: "/d.json", at: ["tools", 0], why: "wrong", field: "decision", named: { kind: "tool", key: "tool", name: ` ${secret}` }, value: " https://alice:password@example.com", then: "left-out" }, "/homes/u");
  assert.doesNotMatch(padded, /ghp_|password/, `pasted with a space before: ${padded}`);
  const field = problemText({ file: "/d.json", at: [secret], why: "unknown", field: secret, then: "ignored" }, "/homes/u");
  assert.doesNotMatch(field, /ghp_/, field);
});

test("an asked record that is not one is replaced on the answer, so the question does not come back at every start", async () => {
  const { writeFile } = await import("node:fs/promises");
  for (const broken of ['"yes"', "[]", "null"]) {
    const runtimeDir = await temporary("plp-asked-");
    await mkdir(join(runtimeDir, "permissions", "state"), { recursive: true });
    await writeFile(join(runtimeDir, "permissions", "state", "grants.json"), `{ "version": 1, "asked": ${broken} }`);
    const store = createRulesStore({ runtimeDir, home: HOME });
    assert.deepEqual(await store.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s1" }), { guideDue: true }, broken);
    assert.equal((await store.apply({ kind: "asked", project: "/work/project" })).saved, true, broken);
    assert.deepEqual(await createRulesStore({ runtimeDir, home: HOME }).load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s2" }), { guideDue: false }, broken);
  }
});

test("the shared folders are added after the user's rules, /tmp not at strict; a rule of the user's takes their place; a file cannot set the mark", async () => {
  const runtimeDir = await temporary("plp-shared-");
  const shared = { change: ["/work/shared"], read: ["/work/system"] };
  const open = async () => { const store = createRulesStore({ runtimeDir, home: HOME, shared }); await store.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s1" }); return store; };
  const built = (store) => store.current().rules.directories.filter((directory) => directory.shared);
  const store = await open();
  assert.deepEqual(built(store), [{ path: "/work/shared", access: "read-and-change", shared: true }, { path: "/work/system", access: "read-only", shared: true }]);
  await store.apply({ kind: "level", level: "strict" });
  assert.deepEqual(built(store), [{ path: "/work/system", access: "read-only", shared: true }]);
  await store.apply({ kind: "level", level: "balanced" });
  await store.apply({ kind: "add", scope: "global", rule: { type: "directory", path: "/work/shared", access: "blocked" } });
  assert.deepEqual(built(store), [{ path: "/work/system", access: "read-only", shared: true }]);
  writeSettings(runtimeDir, { rules: { directories: [{ path: "/work/mine", access: "read-and-change", shared: true }] } });
  const reopened = (await open()).current();
  assert.equal(reopened.paused, "unreadable", "a field the settings do not know makes them unusable as a whole");
  assert.notEqual(reopened.rules.directories.find((directory) => directory.path === "/work/mine")?.shared, true);
});
