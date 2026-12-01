// The store's memory under failed saves and other writers: every sequence the reviews found, kept
// together. One store is "mine"; another store on the same files is another Pi. A save is made to
// fail by another window holding its lock, or by failing the n-th temporary write. The saved settings and the grants
// share one folder, so a lock, not the folder, tells one from the other.
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp, { chmod, mkdir, rmdir } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";

import { createRulesStore } from "../../src/permissions/rules/store.ts";
import { temporary } from "../support/temporary.mjs";

const HOME = "/homes/u";
async function world() {
  const runtimeDir = await temporary("plp-seq-");
  const state = join(runtimeDir, "permissions", "state"); await mkdir(state, { recursive: true });
  const decisions = join(state, "settings.json");
  const grants = join(state, "grants.json");
  let time = 1_000_000;
  const open = async (sessionId = "s1", projectRoot = "/work/project") => { const store = createRulesStore({ runtimeDir, home: HOME, now: () => time }); await store.load({ cwd: projectRoot, projectRoot, sessionId }); return store; };
  const look = async (store) => { time += 300; await store.checkStale(); };
  return { runtimeDir, state, decisions, lockOut: () => chmod(state, 0o000), letIn: () => chmod(state, 0o755), open, look, blockGrants: () => mkdir(`${grants}.lock`), unblockGrants: () => rmdir(`${grants}.lock`), blockGlobal: () => mkdir(`${decisions}.lock`), unblockGlobal: () => rmdir(`${decisions}.lock`) };
}
/** Fails the temporary writes that `which(n)` picks, counting from one. */
async function failingWrites(which, body) {
  const original = fs.writeFileSync; let count = 0;
  fs.writeFileSync = (...args) => { if (String(args[0]).endsWith(".tmp") && which(++count)) throw Object.assign(new Error("injected write failure"), { code: "EIO" }); return original(...args); };
  syncBuiltinESMExports();
  try { return await body(); } finally { fs.writeFileSync = original; syncBuiltinESMExports(); }
}
const sequence = (name, body) => test(name, body);

const rule = (word, decision = "allow") => ({ type: "command", prefix: [word], decision });
const add = (scope, word, decision) => ({ kind: "add", scope, rule: rule(word, decision) });
const remove = (scope, word) => ({ kind: "remove", scope, rule: rule(word) });
const view = (store) => Object.fromEntries(store.current().rules.commands.map((item) => [item.prefix[0], item.decision]));
const block = (w, scope) => (scope === "global" ? w.blockGlobal() : w.blockGrants());
const unblock = (w, scope) => (scope === "global" ? w.unblockGlobal() : w.unblockGrants());

sequence("failed allow, then saved deny, then another writer: deny", async () => {
  const w = await world(); const a = await w.open(); await w.blockGlobal();
  assert.equal((await a.apply(add("global", "npm"))).saved, false); await w.unblockGlobal();
  assert.equal((await a.apply(add("global", "npm", "deny"))).saved, true);
  await (await w.open("b")).apply(add("global", "make")); await w.look(a);
  assert.deepEqual(view(a), { npm: "deny", make: "allow" });
});
sequence("a queued revocation survives an earlier save and its own failure", async () => {
  const w = await world(); await (await w.open()).apply(add("session", "npm")); const a = await w.open();
  await w.blockGrants();
  const first = a.apply(add("global", "make")); const second = a.apply(remove("session", "npm"));
  await first; assert.deepEqual(view(a), { make: "allow" });
  assert.equal((await second).saved, false); await w.unblockGrants(); await w.look(a);
  assert.deepEqual(view(a), { make: "allow" });
});
sequence("a queued grant survives an earlier save and its own failure", async () => {
  const w = await world(); const a = await w.open(); await w.blockGrants();
  const first = a.apply(add("global", "make")); const second = a.apply(add("session", "cargo"));
  await first; assert.equal((await second).saved, false); await w.unblockGrants(); await w.look(a);
  assert.deepEqual(view(a), { make: "allow", cargo: "allow" });
});
sequence("failed grant, then forget: gone", async () => {
  const w = await world(); const a = await w.open(); await w.blockGrants();
  assert.equal((await a.apply(add("session", "npm"))).saved, false); await w.unblockGrants();
  assert.equal((await a.apply({ kind: "forget" })).saved, true); await w.look(a);
  assert.deepEqual(view(a), {});
});
for (const level of ["relaxed", "strict"]) sequence(`failed session level ${level}, then reset: saved level`, async () => {
  const w = await world(); const a = await w.open(); await w.blockGrants();
  assert.equal((await a.apply({ kind: "level", level, session: true })).saved, false); await w.unblockGrants();
  assert.equal((await a.apply({ kind: "reset-level" })).saved, true); await w.look(a);
  assert.equal(a.current().rules.level, "balanced");
});
sequence("reverse: failed forget, then saved new grant: only the new one", async () => {
  const w = await world(); await (await w.open()).apply(add("session", "old")); const a = await w.open(); await w.blockGrants();
  assert.equal((await a.apply({ kind: "forget" })).saved, false); assert.deepEqual(view(a), {}); await w.unblockGrants();
  assert.equal((await a.apply(add("session", "new"))).saved, true); await w.look(a);
  assert.deepEqual(view(a), { new: "allow" });
});
sequence("reverse: failed reset, then saved session level: the new level", async () => {
  const w = await world(); await (await w.open()).apply({ kind: "level", level: "strict", session: true }); const a = await w.open(); await w.blockGrants();
  assert.equal((await a.apply({ kind: "reset-level" })).saved, false); await w.unblockGrants();
  assert.equal((await a.apply({ kind: "level", level: "relaxed", session: true })).saved, true); await w.look(a);
  assert.equal(a.current().sessionLevel, "relaxed");
});
sequence("a queued grant that fails after forget was given: gone", async () => {
  const w = await world(); const a = await w.open(); await w.blockGrants();
  const waiting = a.apply(add("session", "cargo")); const then = waiting.then(() => w.unblockGrants());
  const forget = a.apply({ kind: "forget" }); assert.equal((await waiting).saved, false); await then; await forget; await w.look(a);
  assert.deepEqual(view(a), {});
});
sequence("forget leaves failed global and project decisions and later session grants", async () => {
  const w = await world(); const a = await w.open(); await w.blockGrants(); await w.blockGlobal();
  await a.apply(add("global", "everywhere")); await a.apply(add("project", "here")); await a.apply(add("session", "gone")); await w.unblockGrants();
  assert.equal((await a.apply({ kind: "forget" })).saved, true); assert.equal((await a.apply(add("session", "after"))).saved, true); await w.look(a);
  assert.deepEqual(view(a), { everywhere: "allow", here: "allow", after: "allow" });
});
for (const scope of ["global", "project", "session"]) for (const [mine, theirs] of [["allow", "deny"], ["deny", "allow"]]) {
  sequence(`${scope}: an unrelated failure, then my saved ${mine}, then their ${theirs}: theirs`, async () => {
    const w = await world(); const a = await w.open(); const other = scope === "global" ? "session" : "global";
    await block(w, other); assert.equal((await a.apply(add(other, "unrelated"))).saved, false); await unblock(w, other);
    assert.equal((await a.apply(add(scope, "npm", mine))).saved, true);
    assert.equal((await (await w.open("s1")).apply(add(scope, "npm", theirs))).saved, true); await w.look(a);
    assert.equal(view(a).npm, theirs); assert.equal(view(a).unrelated, "allow", "my unsaved decision still holds here");
  });
}
for (const scope of ["global", "project", "session"]) sequence(`${scope}: my failed allow, then their saved deny, then I save something else: their deny stays, on disk and here`, async () => {
  const w = await world(); const a = await w.open(); await block(w, scope);
  assert.equal((await a.apply(add(scope, "x"))).saved, false); await unblock(w, scope);
  const b = await w.open("s1"); assert.equal((await b.apply(add(scope, "x", "deny"))).saved, true);
  assert.equal((await a.apply(add(scope, "y"))).saved, true); await w.look(a);
  assert.equal(view(a).x, "deny"); assert.equal(view(await w.open("s1")).x, "deny", "on disk");
});
sequence("my failed forget, then their grant in the same session, then I save something else: their grant stays", async () => {
  const w = await world(); await (await w.open()).apply(add("session", "old")); const a = await w.open(); await w.blockGrants();
  assert.equal((await a.apply({ kind: "forget" })).saved, false); await w.unblockGrants();
  assert.equal((await (await w.open("s1")).apply(add("session", "z"))).saved, true);
  assert.equal((await a.apply(add("global", "y"))).saved, true); await w.look(a);
  assert.deepEqual(view(a), { z: "allow", y: "allow" }); assert.deepEqual(view(await w.open("s1")), { old: "allow", z: "allow", y: "allow" });
});
sequence("an unsaved session decision does not hold up a project decision in the same file", async () => {
  const w = await world(); const a = await w.open(); await w.blockGrants();
  assert.equal((await a.apply(add("session", "s"))).saved, false); await w.unblockGrants();
  assert.equal((await a.apply(add("project", "p"))).saved, true); await w.look(a);
  assert.deepEqual(view(a), { s: "allow", p: "allow" }); assert.deepEqual(view(await w.open("s2")), { p: "allow" });
});
sequence("failed forget, then I grant the same thing again and it is saved: it stays", async () => {
  const w = await world(); await (await w.open()).apply(add("session", "same")); const a = await w.open(); await w.blockGrants();
  assert.equal((await a.apply({ kind: "forget" })).saved, false); await w.unblockGrants();
  assert.equal((await a.apply(add("session", "same"))).saved, true); await w.look(a);
  assert.deepEqual(view(a), { same: "allow" });
});
sequence("my failed allow, their deny, then they remove it again: my old allow does not return", async () => {
  const w = await world(); const a = await w.open(); await w.blockGlobal();
  assert.equal((await a.apply(add("global", "x"))).saved, false); await w.unblockGlobal();
  const b = await w.open("b"); await b.apply(add("global", "x", "deny")); await w.look(a); assert.equal(view(a).x, "deny");
  await b.apply(remove("global", "x")); await w.look(a);
  assert.equal(view(a).x, undefined);
});
for (const scope of ["session", "project", "global"]) sequence(`${scope}: grant saved, then the taking back fails: gone`, async () => {
  const w = await world(); const a = await w.open();
  assert.equal((await a.apply(add(scope, "x"))).saved, true);
  await failingWrites(() => true, async () => { assert.equal((await a.apply(remove(scope, "x"))).saved, false); });
  assert.deepEqual(view(a), {}); await w.look(a); assert.deepEqual(view(a), {});
});
// Answers waiting for their turn are written as one, each place as it is by then.
for (const scope of ["session", "project", "global"]) sequence(`${scope}: grant then take back, both queued: written as one, gone`, async () => {
  const w = await world(); const a = await w.open();
  const first = a.apply(add(scope, "x")); const second = a.apply(remove(scope, "x"));
  assert.equal((await first).saved, true); assert.equal((await second).saved, true);
  assert.deepEqual(view(a), {}); assert.deepEqual(view(await w.open("s1")), {});
});
sequence("allow, deny, remove all queued; allow saved, deny and remove fail: gone", async () => {
  const w = await world(); const a = await w.open();
  await failingWrites((n) => n >= 2, async () => { const all = [a.apply(add("global", "x")), a.apply(add("global", "x", "deny")), a.apply(remove("global", "x"))]; for (const one of all) await one; });
  await w.look(a); assert.deepEqual(view(a), {});
});
sequence("seeded allow; deny then remove queued; deny fails, remove fails: gone, not the seeded allow", async () => {
  const w = await world(); await (await w.open()).apply(add("global", "x")); const a = await w.open();
  await failingWrites(() => true, async () => { const all = [a.apply(add("global", "x", "deny")), a.apply(remove("global", "x"))]; for (const one of all) await one; });
  await w.look(a); assert.deepEqual(view(a), {});
});
sequence("session level then reset, both queued; the level is saved, the reset fails: saved level", async () => {
  const w = await world(); const a = await w.open();
  await failingWrites((n) => n === 2, async () => { const first = a.apply({ kind: "level", level: "strict", session: true }); const second = a.apply({ kind: "reset-level" }); await first; await second; });
  await w.look(a); assert.equal(a.current().sessionLevel, undefined);
});
sequence("grant then forget, both queued; the grant is saved, forget fails: gone", async () => {
  const w = await world(); const a = await w.open();
  await failingWrites((n) => n === 2, async () => { const first = a.apply(add("session", "x")); const second = a.apply({ kind: "forget" }); await first; await second; });
  await w.look(a); assert.deepEqual(view(a), {});
});
sequence("failed forget of x and y; they change x to deny, then back to allow: x follows them, y stays forgotten", async () => {
  const w = await world(); const seed = await w.open(); await seed.apply(add("session", "x")); await seed.apply(add("session", "y")); const a = await w.open();
  await failingWrites(() => true, async () => assert.equal((await a.apply({ kind: "forget" })).saved, false));
  const b = await w.open("s1"); await b.apply(add("session", "x", "deny")); await w.look(a); assert.deepEqual(view(a), { x: "deny" });
  await b.apply(add("session", "x", "allow")); await w.look(a); assert.deepEqual(view(a), { x: "allow" });
  await b.apply(remove("session", "x")); await w.look(a); assert.deepEqual(view(a), {});
});
sequence("failed forget with a session level; they set another level, then the old one again: theirs", async () => {
  const w = await world(); await (await w.open()).apply({ kind: "level", level: "strict", session: true }); const a = await w.open();
  await failingWrites(() => true, async () => { await a.apply({ kind: "forget" }); });
  assert.equal(a.current().sessionLevel, undefined);
  const b = await w.open("s1"); await b.apply({ kind: "level", level: "relaxed", session: true }); await w.look(a); assert.equal(a.current().sessionLevel, "relaxed");
  await b.apply({ kind: "level", level: "strict", session: true }); await w.look(a); assert.equal(a.current().sessionLevel, "strict");
});
sequence("failed reset; they set another level, then the old one again: theirs", async () => {
  const w = await world(); await (await w.open()).apply({ kind: "level", level: "strict", session: true }); const a = await w.open();
  await failingWrites(() => true, async () => { await a.apply({ kind: "reset-level" }); });
  const b = await w.open("s1"); await b.apply({ kind: "level", level: "relaxed", session: true }); await w.look(a);
  await b.apply({ kind: "level", level: "strict", session: true }); await w.look(a); assert.equal(a.current().sessionLevel, "strict");
});
for (const scope of ["global", "project", "session"]) sequence(`${scope}: deny saved, then allow fails; they remove the deny, later write it again: theirs each time`, async () => {
  const w = await world(); const a = await w.open();
  assert.equal((await a.apply(add(scope, "x", "deny"))).saved, true);
  await failingWrites(() => true, async () => { assert.equal((await a.apply(add(scope, "x"))).saved, false); });
  assert.equal(view(a).x, "allow", "my unsaved allow holds while nobody decided anew");
  const b = await w.open("s1"); await b.apply(remove(scope, "x")); await w.look(a); assert.equal(view(a).x, undefined);
  await b.apply(add(scope, "x", "deny")); await w.look(a); assert.equal(view(a).x, "deny");
});
// What could not be saved holds for this session only; a later save of the same file does not take it along.
for (const scope of ["global", "project", "session"]) sequence(`${scope}: an allow that could not be saved is not written with a later save of its file, and still holds here`, async () => {
  const w = await world(); const a = await w.open();
  await failingWrites(() => true, async () => { assert.equal((await a.apply(add(scope, "x"))).saved, false); });
  assert.equal((await a.apply(add(scope, "y"))).saved, true);
  assert.equal(view(a).x, "allow", "it holds for this session");
  const b = await w.open("s1");
  assert.equal(view(b).x, undefined, "never written");
  assert.equal(view(b).y, "allow");
});
for (const scope of ["global", "project", "session"]) sequence(`${scope}: an allow that could not be saved is not written over another window's later deny`, async () => {
  const w = await world(); const a = await w.open();
  await failingWrites(() => true, async () => { assert.equal((await a.apply(add(scope, "x"))).saved, false); });
  const b = await w.open("s1"); await b.apply(add(scope, "x", "deny"));
  // This window has not read theirs yet: the next save finds it under the lock.
  assert.equal((await a.apply(add(scope, "y"))).saved, true);
  const c = await w.open("s1");
  assert.equal(view(c).x, "deny", "theirs stands");
  await w.look(a); assert.equal(view(a).x, "deny", "and mine gave way");
});
sequence("level strict then relaxed for the session, both queued; strict saved, relaxed fails; they reset, later set strict: theirs each time", async () => {
  const w = await world(); const a = await w.open();
  await failingWrites((n) => n === 2, async () => { const first = a.apply({ kind: "level", level: "strict", session: true }); const second = a.apply({ kind: "level", level: "relaxed", session: true }); await first; await second; });
  assert.equal(a.current().sessionLevel, "relaxed");
  const b = await w.open("s1"); await b.apply({ kind: "reset-level" }); await w.look(a); assert.equal(a.current().sessionLevel, undefined);
  await b.apply({ kind: "level", level: "strict", session: true }); await w.look(a); assert.equal(a.current().sessionLevel, "strict");
});
sequence("grant x, then forget, both queued; the grant is saved, forget fails; they take x away and grant it again: theirs", async () => {
  const w = await world(); const a = await w.open();
  await failingWrites((n) => n === 2, async () => { const first = a.apply(add("session", "x")); const second = a.apply({ kind: "forget" }); await first; await second; });
  assert.deepEqual(view(a), {});
  const b = await w.open("s1"); await b.apply(remove("session", "x")); await w.look(a); await b.apply(add("session", "x")); await w.look(a);
  assert.deepEqual(view(a), { x: "allow" });
});

// W1: a file that cannot be read is not a file that says nothing.
for (const [name, change, check] of [
  ["forget", { kind: "forget" }, (store) => assert.deepEqual(view(store), {})],
  ["taking one grant back", remove("session", "npm"), (store) => assert.deepEqual(view(store), {})],
]) sequence(`the folder cannot be read or written while ${name} is given; afterwards it still holds`, async () => {
  const w = await world(); await (await w.open()).apply(add("session", "npm")); const a = await w.open();
  await w.lockOut();
  assert.equal((await a.apply(change)).saved, false); check(a);
  await w.look(a); check(a);
  await w.letIn(); await w.look(a); check(a);
  assert.deepEqual(view(await w.open("s1")), { npm: "allow" }, "the disk was never changed");
});
sequence("a session level is reset while the folder cannot be read or written; afterwards the saved level still applies", async () => {
  const w = await world(); await (await w.open()).apply({ kind: "level", level: "strict", session: true }); const a = await w.open();
  await w.lockOut();
  assert.equal((await a.apply({ kind: "reset-level" })).saved, false);
  await w.look(a); await w.letIn(); await w.look(a);
  assert.deepEqual([a.current().sessionLevel, a.current().rules.level], [undefined, "balanced"]);
});
sequence("reading and writing both fail because a directory sits where the file should be: failed forget, then a saved grant", async () => {
  const w = await world(); await (await w.open()).apply(add("session", "old")); const a = await w.open();
  const { rename } = await import("node:fs/promises");
  const file = join(w.state, "grants.json");
  await rename(file, `${file}.aside`); await mkdir(file);
  assert.equal((await a.apply({ kind: "forget" })).saved, false); await w.look(a); assert.deepEqual(view(a), {});
  await rmdir(file); await rename(`${file}.aside`, file);
  assert.equal((await a.apply(add("session", "new"))).saved, true); await w.look(a);
  assert.deepEqual(view(a), { new: "allow" });
});
sequence("saved settings with broken content pause, are not written over, and are read again once mended", async () => {
  const w = await world(); const a = await w.open(); await a.apply(add("global", "kept")); await a.apply(add("session", "mine"));
  const file = w.decisions;
  const good = await fsp.readFile(file, "utf8");
  await fsp.writeFile(file, "{ this is not json");
  await w.look(a); assert.equal(a.current().paused, "unreadable");
  assert.deepEqual(view(a), { mine: "allow" }, "nothing of the saved settings is used, neither from before nor from the copy");
  assert.equal((await a.apply(add("global", "more"))).saved, false, "a file that cannot be understood is not written over");
  assert.equal(await fsp.readFile(file, "utf8"), "{ this is not json");
  await fsp.writeFile(file, good); await w.look(a);
  assert.equal(a.current().paused, undefined);
  assert.deepEqual(view(a), { kept: "allow", mine: "allow", more: "allow" }, "the choice not saved still holds for this session");
});
sequence("saved settings that cannot be read for a while pause, then apply again", async () => {
  const w = await world();
  await fsp.writeFile(w.decisions, JSON.stringify({ format: 1, level: "relaxed", rules: { directories: [{ path: "/work/project", access: "read-and-change" }] } }));
  const a = await w.open();
  assert.deepEqual(a.current().rules.directories[0], { path: "/work/project", access: "read-and-change" });
  // A change chosen from a page reads the files again first.
  await chmod(w.decisions, 0o000); await a.apply(add("session", "one"), a.seen());
  assert.deepEqual([a.current().paused, a.current().rules.level], ["unreadable", "balanced"]);
  await chmod(w.decisions, 0o644); await a.apply(add("session", "two"), a.seen());
  assert.deepEqual([a.current().paused, a.current().rules.level], [undefined, "relaxed"]);
});
sequence("files that do not exist are simply empty, and the first-run guide is due", async () => {
  const w = await world(); const a = createRulesStore({ runtimeDir: w.runtimeDir, home: HOME });
  assert.deepEqual(await a.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s1" }), { guideDue: true });
  assert.deepEqual([view(a), a.current().readError], [{}, undefined]);
});

// X1: once a file can be read again, the next look reads it, also when its time and size did not change.
for (const [mine, theirs] of [["allow", "deny"], ["deny", "allow"]]) sequence(`I hold ${mine}; they save ${theirs}; my read fails once; when the file can be read again I see ${theirs}`, async () => {
  const w = await world(); const a = await w.open(); await a.apply(add("global", "npm", mine));
  await (await w.open("b")).apply(add("global", "npm", theirs));
  await chmod(w.decisions, 0o000); await w.look(a);
  assert.equal(view(a).npm, undefined, "nothing is used while the saved settings cannot be read");
  assert.equal(a.current().paused, "unreadable");
  await chmod(w.decisions, 0o644); await w.look(a);
  assert.equal(view(a).npm, theirs); assert.equal(a.current().paused, undefined);
});
sequence("saved settings removed while their copy shows there were some: paused, not the defaults", async () => {
  const w = await world(); const a = await w.open(); await a.apply(add("global", "npm"));
  await fsp.rm(w.decisions); await w.look(a);
  assert.deepEqual([view(a), a.current().paused], [{}, "lost"]);
});

// A level chosen while the saved settings cannot be read is not saved and holds for this session
// only; the file is not written over.
sequence("a level chosen while the saved settings cannot be read is not saved, and the file is never changed", async () => {
  const w = await world();
  await fsp.writeFile(w.decisions, JSON.stringify({ format: 1, level: "relaxed" }));
  const a = await w.open(); assert.equal(a.current().rules.level, "relaxed");
  await chmod(w.decisions, 0o000);
  assert.deepEqual(await a.apply({ kind: "level", level: "pass" }), { saved: false, error: "paused" });
  await chmod(w.decisions, 0o644);
  await w.look(a);
  assert.equal(JSON.parse(await fsp.readFile(w.decisions, "utf8")).level, "relaxed", "the file itself was never changed");
  assert.equal(a.current().rules.level, "pass", "not saved, it holds for this session, as any choice that is not saved");
  assert.equal((await w.open("s2")).current().rules.level, "relaxed", "a new session has what is saved");
});

// Structural review 15.6-3: every kind of change, saved, is what a new store reads back; not saved, it holds all the same.
sequence("every kind of change: memory, the disk read back, and a failed save agree", async () => {
  const { ONE_OF_EACH } = await import("../types/one-of-each.ts");
  const seenOf = (store) => { const now = store.current(); return { entries: now.entries.filter((entry) => entry.scope !== "built-in"), level: now.savedLevel, session: now.sessionLevel, delegate: now.delegate, assignable: now.assignable }; };
  for (const [kind, changes] of Object.entries(ONE_OF_EACH)) {
    const w = await world(); const a = await w.open();
    for (const change of changes) assert.deepEqual(await a.apply(change), { saved: true }, `${kind}: saved`);
    const b = createRulesStore({ runtimeDir: w.runtimeDir, home: HOME });
    const read = await b.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s1" });
    assert.deepEqual(seenOf(b), seenOf(a), `${kind}: read back as it was decided`);
    // Asked once per project: only asking here settles it; a folder elsewhere (/work/notes) does not.
    assert.equal(read.guideDue, kind !== "asked", `${kind}: the guide`);
    const failed = await world(); const c = await failed.open();
    await failingWrites(() => true, async () => { for (const change of changes) assert.equal((await c.apply(change)).saved, false, `${kind}: not saved`); });
    assert.deepEqual(seenOf(c), seenOf(a), `${kind}: holds for this session though not saved`);
  }
});

// A change chosen from what a page showed held at once, as an answer to a question does, and was
// taken back only once the file was found changed under its lock. Meanwhile a call could be decided by it.
sequence("a change chosen from what was shown does not hold for a moment when another window changed it meanwhile", async () => {
  const w = await world();
  const mine = await w.open();
  const other = await w.open("s2");
  const rule = (decision) => ({ type: "tool", tool: "fetcher", decision });
  await mine.apply({ kind: "add", scope: "global", rule: rule("ask") });
  await w.look(other);
  const seen = mine.seen();
  await other.apply({ kind: "add", scope: "global", rule: rule("deny") });
  const saving = mine.apply({ kind: "add", scope: "global", rule: rule("allow") }, seen);
  assert.notEqual(mine.current().tools.find((item) => item.tool === "fetcher")?.decision, "allow", "not while it is being saved");
  assert.deepEqual(await saving, { saved: false, changed: true });
  await w.look(mine);
  assert.equal(mine.current().tools.find((item) => item.tool === "fetcher")?.decision, "deny", "the other window's choice stands");
});

// A decision across two files was checked whole, but the files were then written one after the
// other, and one that could not be written left the first changed.
// Each file is written on its own, as Pi writes its settings; a decision across two files whose second cannot be
// written keeps the first written, and the second holds for this session, which the user is told.
sequence("a decision across two files that cannot write the second: the first is written, the second holds for this session", async () => {
  const w = await world();
  const mine = await w.open();
  // The saved settings take three writes (the settings, their backup, their copy); the fourth is the grants.
  const result = await failingWrites((n) => n === 4, () => mine.apply([
    { kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } },
    { kind: "add", scope: "project", rule: { type: "command", prefix: ["npm", "test"], decision: "allow" } },
  ], mine.seen()));
  assert.equal(result.saved, false);
  assert.match(await fsp.readFile(w.decisions, "utf8"), /"make"/, "the first file is written");
  assert.equal(mine.current().entries.filter((entry) => entry.rule.type === "command").length, 2, "both hold here");
  assert.ok(mine.current().saveError !== undefined, "and the page says something is not saved");
  assert.deepEqual(view(await w.open("s2")), { make: "allow" }, "a new session has only what was saved");
});

// A grant that could not be saved held for the session; a page took it back, saved, and the
// session still allowed it, the old unsaved grant put back over what was written. One state per file has no copy
// to put back.
for (const scope of ["session", "project", "global"]) sequence(`${scope}: a grant that could not be saved, taken back from a page: gone here and on disk`, async () => {
  const w = await world(); const a = await w.open();
  await failingWrites(() => true, async () => { assert.equal((await a.apply(add(scope, "x"))).saved, false); });
  assert.equal(view(a).x, "allow", "it holds for this session");
  assert.deepEqual(await a.apply(remove(scope, "x"), a.seen()), { saved: true });
  assert.equal(view(a).x, undefined, "taken back here");
  await w.look(a); assert.equal(view(a).x, undefined);
  assert.equal(view(await w.open("s1")).x, undefined, "and on disk");
});

// A page change was bound to the session only when its turn came. A session-only mode chosen
// in one project, followed at once by another project, took effect there.
sequence("a session-only mode chosen on a page, then another project at once: it does not hold there", async () => {
  const w = await world();
  const mine = createRulesStore({ runtimeDir: w.runtimeDir, home: HOME });
  await mine.load({ cwd: "/work/a", projectRoot: "/work/a" });
  const choosing = mine.apply({ kind: "level", level: "pass", session: true }, mine.seen());
  await mine.load({ cwd: "/work/b", projectRoot: "/work/b" });
  await choosing;
  assert.equal(mine.current().sessionLevel, undefined, "not in the project opened after it");
  assert.equal(mine.current().rules.level, "balanced");
});

// A save took the file's time and size after it let go of the lock; another window that saved in
// between had its file taken for one this window knew, and its deny was never read. The same held for a read that took
// the time and size after reading.
for (const when of ["right after this window's save", "while this window reads it"]) sequence(`another window's deny written ${when} is read at the next look`, async () => {
  const w = await world(); const a = await w.open();
  assert.equal((await a.apply(add("global", "npm"))).saved, true);
  // Another window's save, at that very moment: npm denied, written as that window writes it.
  const theirs = () => {
    const document = JSON.parse(fs.readFileSync(w.decisions, "utf8"));
    document.rules.commands = document.rules.commands.map((item) => (item.prefix?.[0] === "npm" ? { ...item, decision: "deny" } : item));
    fs.writeFileSync(w.decisions, `${JSON.stringify(document, null, 2)}\n`);
  };
  const hooked = when.startsWith("right after") ? "renameSync" : "readFileSync";
  const original = fs[hooked]; let armed = true;
  fs[hooked] = (...args) => {
    const result = original(...args);
    if (armed && String(args[hooked === "renameSync" ? 1 : 0]) === w.decisions) { armed = false; fs[hooked] = original; syncBuiltinESMExports(); theirs(); }
    return result;
  };
  syncBuiltinESMExports();
  try {
    if (hooked === "renameSync") await a.apply(add("global", "make")); else await a.apply(add("session", "x"), a.seen());
  } finally { fs[hooked] = original; syncBuiltinESMExports(); }
  await w.look(a);
  assert.equal(view(a).npm, "deny", "the other window's deny holds here");
});

// A session without a file has no id; two of them in a row in one folder counted as the same, and
// the second kept what the first allowed for itself. Each starts empty again, as at 2561b268; one with an id loaded
// again keeps its grants.
sequence("a session without a file starts without the grants of the one before it", async () => {
  const w = await world();
  const store = createRulesStore({ runtimeDir: w.runtimeDir, home: HOME, now: () => 1_000_000 });
  const context = { cwd: "/work/project", projectRoot: "/work/project" };
  await store.load(context);
  await store.apply({ kind: "add", scope: "session", rule: { type: "tool", tool: "deployment", decision: "allow" } });
  await store.apply({ kind: "level", level: "pass", session: true });
  assert.equal(store.current().rules.level, "pass");
  await store.load({ ...context });
  assert.deepEqual([store.current().rules.tools, store.current().rules.level], [[], "balanced"]);
});
sequence("a session with an id loaded again keeps its grants", async () => {
  const w = await world(); const a = await w.open("s1");
  await a.apply(add("session", "npm"));
  await a.load({ cwd: "/work/project", projectRoot: "/work/project", sessionId: "s1" });
  assert.deepEqual(view(a), { npm: "allow" });
});

// A file edited by hand held one folder twice in one list, read-only and blocked; the page showed
// two rows of one identity and opened the other one. Entries of one id in one list are one thing, as the file's writes
// already treat them: equal ones fold; differing ones keep the most careful, and the page names them.
sequence("saved settings that list one thing twice are not used; such a file is not one the extension writes", async () => {
  const w = await world();
  await fsp.writeFile(w.decisions, JSON.stringify({ format: 1, rules: {
    directories: [{ path: "/work/data", access: "read-only" }, { path: "/work/data", access: "blocked" }],
    commands: [{ prefix: ["npm"], decision: "allow" }, { prefix: ["npm"], decision: "deny" }],
  } }));
  const a = await w.open();
  assert.equal(a.current().paused, "unreadable");
  assert.deepEqual(a.current().entries.filter((entry) => entry.scope === "global"), []);
});
sequence("review A: a repeated ask that cannot be told apart in one place still asks, whatever another place allows", async () => {
  const w = await world();
  await fsp.writeFile(w.decisions, JSON.stringify({ format: 1, rules: { tools: [{ tool: "frob", decision: "allow" }] } }));
  await fsp.writeFile(join(w.state, "grants.json"), JSON.stringify({ version: 1, projects: { "/work/project": { tools: [{ tool: "frob", decision: "ask", pathFields: ["a"] }, { tool: "frob", decision: "ask", pathFields: ["b"] }] } } }));
  const a = await w.open();
  assert.equal(a.current().rules.tools.find((rule) => rule.tool === "frob")?.decision, "ask");
});

// A save to a rules file that is not valid JSON said why in the parser's own words, which quote
// the file's text; a key written there was shown with them.
sequence("a save to a file that is not valid JSON says so without the file's text", async () => {
  const { text } = await import("../../extensions/permissions/copy.ts");
  const w = await world(); const a = await w.open();
  await fsp.writeFile(w.decisions, '{"commands": ghp_syntheticsecret1234}');
  await w.look(a);
  assert.equal((await a.apply(add("global", "npm"))).saved, false);
  const said = text.page.saveError(a.current().saveError);
  assert.doesNotMatch(said, /ghp_/, said);
});
