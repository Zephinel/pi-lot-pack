// The slots two extensions of one session share without importing each other: what one puts there, the other finds,
// in that session only, and what is taken back is only what was put.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { capability, lend, provide, removeAtEnd, removeFolders } from "../extensions/shared/capabilities.ts";
import { requireInSubagents } from "../extensions/shared/subagents.ts";
import { temporarySync } from "./support/temporary.mjs";

test("a session nothing was put in has nothing, and no session has nothing", () => {
  assert.equal(capability({}, "toolFilter"), undefined);
  assert.equal(capability(undefined, "toolFilter"), undefined);
});

test("a copy of this file, as each package installed alone has, finds the same slots", async () => {
  const copy = await import("../extensions/shared/capabilities.ts?another-package");
  const session = {};
  const release = copy.provide(session, "internalTools", () => ["x"]);
  assert.deepEqual(capability(session, "internalTools")(), ["x"]);
  assert.equal(globalThis[Symbol.for("pi-lot-pack.capabilities.v1")]?.version, 1, "the name every version of the file looks under");
  release();
});

test("what another version left there in another shape is neither read nor changed: the extension works as if alone", () => {
  const key = Symbol.for("pi-lot-pack.capabilities.v1");
  const saved = globalThis[key];
  const other = Object.freeze({ version: 2, slots: "another shape" });
  globalThis[key] = other;
  try {
    const session = {};
    const release = provide(session, "sandboxed", () => true);
    assert.equal(capability(session, "sandboxed")(), true, "its own slots still work");
    release();
    assert.equal(capability(session, "sandboxed"), undefined);
    assert.equal(globalThis[key], other);
  } finally { globalThis[key] = saved; }
});

test("lent to one session, then to another: the first has nothing left; lent to none, nothing happens", () => {
  const first = {};
  const second = {};
  const lent = lend({ internalTools: () => ["a"] });
  lent.bind(undefined);
  lent.bind(first);
  lent.bind(second);
  assert.equal(capability(first, "internalTools"), undefined);
  assert.deepEqual(capability(second, "internalTools")(), ["a"]);
  lent.release();
  assert.equal(capability(second, "internalTools"), undefined);
  lent.bind(first);
  assert.deepEqual(capability(first, "internalTools")(), ["a"], "lent again after it was taken back");
  lent.release();
});

test("the same session again does not take back what a newer instance put there since", () => {
  const session = {};
  const old = lend({ internalTools: () => ["old"] });
  const fresh = lend({ internalTools: () => ["new"] });
  old.bind(session);
  fresh.bind(session);
  old.bind(session);
  assert.deepEqual(capability(session, "internalTools")(), ["new"]);
  old.release();
  assert.deepEqual(capability(session, "internalTools")(), ["new"], "the old one takes back only its own");
  fresh.release();
  assert.equal(provide(session, "internalTools", () => ["x"])(), undefined);
});

test("a folder to remove at the end goes when asked, also from another copy of the file; the exit is waited for once", async () => {
  const copy = await import("../extensions/shared/capabilities.ts?loaded-again");
  const dir = temporarySync("removed-");
  const at = join(dir, "x");
  const make = () => { mkdirSync(at); writeFileSync(join(at, "f"), ""); };
  make();
  removeAtEnd(at);
  const listeners = process.listenerCount("exit");
  for (let i = 0; i < 12; i++) { removeAtEnd(at); copy.removeAtEnd(at); }
  assert.equal(process.listenerCount("exit"), listeners);
  removeFolders();
  assert.equal(existsSync(at), false);
  make();
  removeFolders();
  assert.equal(existsSync(at), true, "asked once, removed once");
  copy.removeAtEnd(at);
  removeFolders();
  assert.equal(existsSync(at), false);
});

test("a process that ends removes them by itself", () => {
  const at = join(temporarySync("removed-at-exit-"), "x");
  mkdirSync(at);
  const module = new URL("../extensions/shared/capabilities.ts", import.meta.url).href;
  const ran = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `(await import(${JSON.stringify(module)})).removeAtEnd(${JSON.stringify(at)})`], { encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(existsSync(at), false);
});

// Children of pi-subagents: the registry holds one request per session, so the extensions of this package share one.
const REGISTRY = Symbol.for("pi-subagents.required-child-extensions.v1");
const entryOf = (name) => new URL(`file:///nowhere/${name}.ts`);
const asked = (session) => globalThis[REGISTRY]?.bySession.get(session);

test("two extensions ask for one session's children, also from two copies of the file: both are asked for, each takes back its own", async () => {
  const copy = await import("../extensions/shared/subagents.ts?another-package");
  const first = requireInSubagents("ask-two", "a", entryOf("a"));
  const second = copy.requireInSubagents("ask-two", "b", entryOf("b"));
  assert.deepEqual(asked("ask-two"), [{ id: "a", path: "/nowhere/a.ts" }, { id: "b", path: "/nowhere/b.ts" }]);
  assert.ok(Object.isFrozen(asked("ask-two")) && asked("ask-two").every(Object.isFrozen), "frozen, as pi-subagents keeps it");
  first();
  assert.deepEqual(asked("ask-two").map((one) => one.id), ["b"]);
  second();
  assert.equal(globalThis[REGISTRY].bySession.has("ask-two"), false);
});

test("the same extension again, as after /reload: one entry, and the old instance takes nothing of the new one's", () => {
  const old = requireInSubagents("ask-again", "a", entryOf("a"));
  const fresh = requireInSubagents("ask-again", "a", entryOf("a"));
  assert.equal(asked("ask-again").length, 1);
  old();
  assert.equal(asked("ask-again").length, 1);
  fresh();
  assert.equal(globalThis[REGISTRY].bySession.has("ask-again"), false);
});

test("a session that cannot be named is not asked for", () => {
  for (const session of [undefined, "", " x", "x\0", "x".repeat(257)]) {
    const release = requireInSubagents(session, "a", entryOf("a"));
    assert.equal(asked(session), undefined, String(session).slice(0, 9));
    release();
  }
  const longest = "x".repeat(256);
  const release = requireInSubagents(longest, "a", entryOf("a"));
  assert.equal(asked(longest).length, 1);
  release();
});

test("a registry of a version not known is left as it is, also one that looks alike", () => {
  const saved = globalThis[REGISTRY];
  for (const other of [{ version: 2, bySession: new Map() }, { version: 1, bySession: {} }]) {
    globalThis[REGISTRY] = other;
    try {
      requireInSubagents("ask-other", "a", entryOf("a"));
      assert.equal(other.bySession instanceof Map ? other.bySession.size : Object.keys(other.bySession).length, 0);
    } finally { globalThis[REGISTRY] = saved; }
  }
});

test("taken back twice, or after another extension put its own there: nothing of anyone else's goes", () => {
  const first = requireInSubagents("ask-late", "a", entryOf("a"));
  const second = requireInSubagents("ask-late", "b", entryOf("b"));
  first();
  first();
  assert.deepEqual(asked("ask-late").map((one) => one.id), ["b"]);
  const theirs = Object.freeze([...asked("ask-late")]);
  globalThis[REGISTRY].bySession.set("ask-late", theirs);
  second();
  assert.equal(asked("ask-late"), theirs);
  globalThis[REGISTRY].bySession.delete("ask-late");
  second();
  assert.equal(asked("ask-late"), undefined);
});

test("what is asked for is the file itself, where a link leads, as pi-subagents keeps it", async () => {
  const dir = realpathSync(temporarySync("asked-"));
  writeFileSync(join(dir, "real.ts"), "");
  symlinkSync(join(dir, "real.ts"), join(dir, "link.ts"));
  const release = requireInSubagents("ask-link", "a", pathToFileURL(join(dir, "link.ts")));
  assert.equal(asked("ask-link")[0].path, join(dir, "real.ts"));
  release();
});
