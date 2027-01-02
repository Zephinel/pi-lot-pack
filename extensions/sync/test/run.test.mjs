// Whole syncs, as the user meets them: two computers (two agent folders) and one target they share. The target is a
// folder here; the drivers' own tests hold both drivers to the same contract.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { atOnce, settled } from "../../../test/support/time.mjs";
import { fsDriver } from "../drivers/fs.ts";
import { SyncError } from "../driver.ts";
import { gitDriver } from "../drivers/git.ts";
import { joinKey } from "../paths.ts";
import { removeFromManifest, syncTarget, withRunLock } from "../run.ts";
import { addToList } from "./list.mjs";
import { holdRunLock } from "./lock.mjs";

const settingsItem = { id: "settings", path: "settings.json", kind: "file", json: { mode: "omit", keys: ["deviceId", "shellPath", "lastChangelogVersion"], keepLocalPackages: true } };
const agentsItem = { id: "agents", path: "agents", kind: "folder", include: ["**/*.md"] };
const NOW = new Date(Date.UTC(2026, 11, 4, 10));

/** A shared target, and computers that sync with it. */
function world() {
  const root = temporarySync("sync-run-");
  const target = join(root, "target");
  const computer = (name) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    const backend = fsDriver.create({ folder: target }, { folder: join(dir, "work") });
    const joined = new Set();
    const self = {
      dir, backend, joined,
      put: (path, text) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), text); },
      read: (path) => readFileSync(join(dir, path), "utf8"),
      json: (path) => JSON.parse(self.read(path)),
      has: (path) => existsSync(join(dir, path)),
      sync: (options = {}) => syncTarget({ agentDir: dir, targetId: "home", backend, joined, now: NOW, message: "sync", ...options }),
      add: async (item) => { assert.equal(await addToList(backend, item), "done"); joined.add(joinKey(item)); },
    };
    return self;
  };
  return { root, target, computer };
}

test("a first computer puts its files on the target; a second that joins gets them, and keeps its own settings", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("settings.json", JSON.stringify({ deviceId: "a", theme: "dark", packages: ["npm:x", "../local/a"] }, null, 2));
  a.put("agents/reviewer.md", "# reviewer");
  await a.add(settingsItem);
  await a.add(agentsItem);
  const first = await a.sync();
  assert.equal(first.error, undefined);
  assert.deepEqual(JSON.parse(readFileSync(join(target, "settings.json"), "utf8")), { theme: "dark", packages: ["npm:x"] }, "nothing of this computer's own goes");
  assert.equal(readFileSync(join(target, "agents/reviewer.md"), "utf8"), "# reviewer");

  const b = computer("b");
  b.put("settings.json", JSON.stringify({ deviceId: "b", quietStartup: true, packages: ["./mine"] }, null, 2));
  b.joined.add("settings").add("agents");
  const second = await b.sync();
  assert.equal(second.error, undefined);
  assert.deepEqual(second.waiting, []);
  assert.deepEqual(b.json("settings.json"), { deviceId: "b", quietStartup: true, packages: ["./mine", "npm:x"], theme: "dark" });
  assert.equal(b.read("agents/reviewer.md"), "# reviewer");
  assert.deepEqual(second.changedHere.sort(), ["agents/reviewer.md", "settings.json"]);
  // And back: the first computer gets the key the second added.
  await a.sync();
  assert.equal(a.json("settings.json").quietStartup, true);
  assert.equal(a.json("settings.json").deviceId, "a");
});

test("an item on the target does nothing on a computer until that computer joins it", async () => {
  const { computer } = world();
  const a = computer("a");
  a.put("agents/x.md", "x");
  await a.add(agentsItem);
  await a.sync();
  const b = computer("b");
  const before = await b.sync();
  assert.deepEqual(before.notJoined.map((item) => item.id), ["agents"]);
  assert.equal(b.has("agents/x.md"), false);
  b.joined.add("agents");
  await b.sync();
  assert.equal(b.read("agents/x.md"), "x");
});

test("an item in the home folder syncs between two homes; one whose path another computer changed is off until it is turned on again", async () => {
  const { root, computer } = world();
  const before = [process.env.HOME, process.env.USERPROFILE];
  const home = (name) => { const dir = join(root, `home-${name}`); mkdirSync(dir, { recursive: true }); process.env.HOME = process.env.USERPROFILE = dir; return dir; };
  try {
    const a = computer("a");
    const homeA = home("a");
    mkdirSync(join(homeA, "notes"));
    writeFileSync(join(homeA, "notes", "todo.md"), "t");
    const notes = { id: "notes", path: "~/notes", kind: "folder" };
    await a.add(notes);
    await a.sync();
    const b = computer("b");
    const homeB = home("b");
    // Turned on by id alone, as an item in the Pi folder is: not this item.
    b.joined.add("notes");
    assert.deepEqual((await b.sync()).notJoined.map((item) => item.id), ["notes"]);
    b.joined.add(joinKey(notes));
    await b.sync();
    assert.equal(readFileSync(join(homeB, "notes", "todo.md"), "utf8"), "t");
    // Another computer points the same id somewhere else.
    home("a");
    assert.equal(await removeFromManifest(a.backend, "notes"), "done");
    assert.equal(await addToList(a.backend, { id: "notes", path: "~/.ssh", kind: "folder" }), "done");
    home("b");
    assert.deepEqual((await b.sync()).notJoined.map((item) => item.path), ["~/.ssh"]);
    assert.equal(existsSync(join(homeB, ".ssh")), false);
  } finally {
    [process.env.HOME, process.env.USERPROFILE] = before;
  }
});

test("settings changed on two computers at once are both kept, field by field and package by package", async () => {
  const { computer } = world();
  const a = computer("a");
  a.put("settings.json", JSON.stringify({ theme: "dark", packages: ["npm:x"] }));
  await a.add(settingsItem);
  await a.sync();
  const b = computer("b");
  b.joined.add("settings");
  await b.sync();
  a.put("settings.json", JSON.stringify({ theme: "light", packages: ["npm:x", "npm:from-a"] }));
  b.put("settings.json", JSON.stringify({ theme: "dark", tuiMode: "fullscreen", packages: ["npm:x", "npm:from-b"] }));
  assert.deepEqual((await a.sync()).waiting, []);
  assert.deepEqual((await b.sync()).waiting, []);
  await a.sync();
  for (const one of [a, b]) {
    const settings = one.json("settings.json");
    assert.equal(settings.theme, "light");
    assert.equal(settings.tuiMode, "fullscreen");
    assert.deepEqual([...settings.packages].sort(), ["npm:from-a", "npm:from-b", "npm:x"]);
  }
});

test("the same packages in another order on two computers end in one order, and then a sync changes nothing", async () => {
  const { computer } = world();
  const a = computer("a");
  a.put("settings.json", JSON.stringify({ packages: ["npm:x", "npm:y"] }));
  await a.add(settingsItem);
  await a.sync();
  const b = computer("b");
  b.put("settings.json", JSON.stringify({ packages: ["npm:y", "npm:x"] }));
  b.joined.add("settings");
  await b.sync();
  await a.sync();
  assert.deepEqual(a.json("settings.json").packages, b.json("settings.json").packages);
  for (const one of [b, a, b]) assert.deepEqual((await one.sync()).planned.map((action) => action.do), ["nothing"]);
});

test("packages put in another order on one computer take that order on the other", async () => {
  const { computer } = world();
  const a = computer("a");
  a.put("settings.json", JSON.stringify({ packages: ["npm:x", "npm:y", "npm:z"] }));
  await a.add(settingsItem);
  await a.sync();
  const b = computer("b");
  b.joined.add("settings");
  await b.sync();
  b.put("settings.json", JSON.stringify({ packages: ["npm:z", "npm:x", "npm:y"] }));
  await b.sync();
  await a.sync();
  assert.deepEqual(a.json("settings.json").packages, ["npm:z", "npm:x", "npm:y"]);
  for (const one of [b, a]) assert.deepEqual((await one.sync()).planned.map((action) => action.do), ["nothing"]);
});

test("one setting changed differently on two computers waits for an answer, and the answer is kept", async () => {
  const { computer } = world();
  const a = computer("a");
  a.put("settings.json", JSON.stringify({ theme: "dark", quietStartup: false }));
  await a.add(settingsItem);
  await a.sync();
  const b = computer("b");
  b.joined.add("settings");
  await b.sync();
  a.put("settings.json", JSON.stringify({ theme: "light", quietStartup: false }));
  await a.sync();
  b.put("settings.json", JSON.stringify({ theme: "solarized", quietStartup: true }));
  const asked = await b.sync();
  assert.deepEqual(asked.waiting.map(({ key, do: what, fields }) => ({ key, do: what, fields })), [{ key: "settings.json", do: "merge", fields: ["theme"] }]);
  assert.equal(b.json("settings.json").theme, "solarized", "nothing is written while it waits");
  await b.sync({ answers: new Map([["settings.json", "remote"]]) });
  assert.deepEqual(b.json("settings.json"), { theme: "light", quietStartup: true });
  await a.sync();
  assert.deepEqual(a.json("settings.json"), { theme: "light", quietStartup: true });
});

test("a file deleted on one computer is deleted on the other, into its trash", async () => {
  const { computer } = world();
  const a = computer("a");
  for (const name of ["a", "b", "c"]) a.put(`agents/${name}.md`, name);
  await a.add(agentsItem);
  await a.sync();
  const b = computer("b");
  b.joined.add("agents");
  await b.sync();
  rmSync(join(a.dir, "agents/a.md"));
  await a.sync();
  const result = await b.sync();
  assert.equal(b.has("agents/a.md"), false);
  assert.deepEqual(result.changedHere, ["agents/a.md"]);
  const trash = join(b.dir, "pi-lot-pack/sync/trash");
  const [run] = readdirSync(trash);
  assert.equal(readFileSync(join(trash, run, "agents/a.md"), "utf8"), "a");
});

test("a target that lists none of the files deletes nothing here, and waits for a yes", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("agents/a.md", "a");
  a.put("agents/b.md", "b");
  await a.add(agentsItem);
  await a.sync();
  for (const name of ["a.md", "b.md"]) rmSync(join(target, "agents", name));
  const result = await a.sync();
  assert.equal(a.read("agents/a.md"), "a");
  assert.deepEqual(result.waiting.map((one) => [one.key, one.do, one.held]), [["agents/a.md", "delete-local", true], ["agents/b.md", "delete-local", true]]);
  // Told to keep them, they go back to the target: the answer for a deletion is the file of this computer.
  await a.sync({ answers: new Map([["agents/a.md", "local"], ["agents/b.md", "local"]]) });
  assert.equal(readFileSync(join(target, "agents/a.md"), "utf8"), "a");
});

test("a file that an exclude now leaves out is forgotten, and stays on both sides", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("agents/a.md", "a");
  a.put("agents/private.md", "p");
  await a.add(agentsItem);
  await a.sync();
  assert.equal(await removeFromManifest(a.backend, "agents"), "done");
  assert.equal(await addToList(a.backend, { ...agentsItem, exclude: ["private.md"] }), "done");
  rmSync(join(a.dir, "agents/private.md"));
  const result = await a.sync();
  assert.ok(existsSync(join(target, "agents/private.md")), "not deleted on the target");
  assert.deepEqual(result.done.filter((one) => one.key === "agents/private.md").map((one) => one.do), ["forget"]);
});

// `*` and `**` do not stand for a hidden name, so `build/**` never left out the hidden files of `build/`: they sync.
test("a hidden file in a folder whose other files an exclude leaves out keeps syncing, and is deleted nowhere", async () => {
  const { computer, target } = world();
  const [a, b] = [computer("a"), computer("b")];
  for (const path of ["agents/a.md", "agents/build/out.js", "agents/build/.env.local"]) a.put(path, path);
  await a.add({ id: "agents", path: "agents", kind: "folder", exclude: ["build/**"] });
  b.joined.add("agents");
  await a.sync();
  await b.sync();
  for (const one of [a, b, a]) assert.deepEqual((await one.sync()).done.filter((change) => change.key.startsWith("agents/build/")).map((change) => change.do), []);
  assert.ok(existsSync(join(target, "agents/build/.env.local")));
  assert.equal(existsSync(join(target, "agents/build/out.js")), false);
  assert.ok(existsSync(join(b.dir, "agents/build/.env.local")));
});

test("a file that is not JSON on one side is not synced, and says so; the others are", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("settings.json", "{ broken");
  a.put("agents/a.md", "a");
  await a.add(settingsItem);
  await a.add(agentsItem);
  const result = await a.sync();
  assert.equal(existsSync(join(target, "settings.json")), false);
  assert.equal(readFileSync(join(target, "agents/a.md"), "utf8"), "a");
  assert.deepEqual(result.problems, [{ side: "local", path: "settings.json", why: "not-json" }]);
});

test("a name on the target that could leave its item is not used, and is said", async () => {
  const { computer, target } = world();
  const a = computer("a");
  await a.add(agentsItem);
  mkdirSync(join(target, "agents"), { recursive: true });
  writeFileSync(join(target, "agents", "a\\b.md"), "x");
  const result = await a.sync();
  assert.deepEqual(result.problems, [{ side: "remote", path: "agents/a\\b.md", why: "name" }]);
  assert.deepEqual(readdirSync(join(a.dir)).filter((name) => name !== "work" && name !== "pi-lot-pack"), []);
});

test("another computer's write during a sync is not overwritten: the sync reads again once", async () => {
  const { computer } = world();
  const a = computer("a");
  const b = computer("b");
  a.put("agents/a.md", "one");
  await a.add(agentsItem);
  await a.sync();
  b.joined.add("agents");
  await b.sync();
  a.put("agents/a.md", "from a");
  let reads = 0;
  const result = await a.sync({
    beforeWrite: async () => {
      if (reads++) return;
      b.put("agents/a.md", "from b");
      await b.sync();
    },
  });
  assert.equal(reads, 2, "read again once");
  assert.equal(result.error, undefined);
  assert.deepEqual(result.waiting.map(({ key, do: what, why }) => ({ key, do: what, why })), [{ key: "agents/a.md", do: "conflict", why: "changed-both" }]);
  assert.equal(readFileSync(join(b.dir, "../target/agents/a.md"), "utf8"), "from b");
  assert.equal(a.read("agents/a.md"), "from a");
});

test("a sync that waits for another stops waiting as soon as it is stopped, and is busy; one still waiting runs once the other ends", async (t) => {
  const { computer } = world();
  const a = computer("a");
  const release = await holdRunLock(a.dir);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = new AbortController();
  let ran = 0;
  const stopped = withRunLock(a.dir, async () => { ran++; return "ran"; }, { signal: stop.signal });
  const waits = withRunLock(a.dir, async () => { ran++; return "ran"; }, {});
  await settled();
  stop.abort();
  assert.equal(await atOnce(stopped, "the stopped wait"), "busy");
  assert.equal(ran, 0);
  t.mock.timers.tick(100);
  await settled();
  await release();
  t.mock.timers.tick(100);
  assert.equal(await atOnce(waits, "the wait after the other ended"), "ran");
  assert.equal(ran, 1);
});

test("a sync stopped while it takes the lock does not run, and gives the lock back", async () => {
  const { computer } = world();
  const a = computer("a");
  const stop = new AbortController();
  let ran = 0;
  const stopped = withRunLock(a.dir, async () => { ran++; return "ran"; }, { signal: stop.signal });
  stop.abort();
  assert.equal(await stopped, "busy");
  await settled();
  assert.equal(ran, 0);
  assert.equal(await withRunLock(a.dir, async () => "ran"), "ran", "the lock is free");
});

test("only one sync runs at a time in an agent folder; another is told it is busy", async () => {
  const { computer } = world();
  const a = computer("a");
  const release = await holdRunLock(a.dir);
  assert.equal(await withRunLock(a.dir, async () => "ran"), "busy");
  await release();
  assert.equal(await withRunLock(a.dir, async () => "ran"), "ran");
});

test("items added on a computer go on the list with its next sync, in one change with their files; one another item has the same id or path as waits, and is said", async () => {
  const { computer, target } = world();
  const a = computer("a");
  const b = computer("b");
  a.put("agents/x.md", "x");
  a.put("settings.json", JSON.stringify({ theme: "dark" }));
  // On another computer, meanwhile: the list gets an item with the same id as one added here, at another path.
  b.put("other/y.md", "y");
  assert.equal(await addToList(b.backend, { id: "settings", path: "other", kind: "folder" }), "done");
  const commits = [];
  const backend = { ...a.backend, commitBatch: undefined, beginBatch: undefined };
  const written = (key) => commits.push(key);
  const put = backend.put.bind(backend);
  backend.put = async (key, bytes, options) => { written(key); return put(key, bytes, options); };
  const pending = [agentsItem, settingsItem, { id: "inner", path: "agents/x.md", kind: "file" }];
  const result = await syncTarget({ agentDir: a.dir, targetId: "home", backend, joined: a.joined, now: NOW, message: "sync", pending });
  // The list first, then the files of what it added.
  assert.equal(commits[0], "_sync/items.json");
  assert.deepEqual(commits.slice(1), ["agents/x.md"]);
  assert.deepEqual(result.settled, ["agents"]);
  assert.equal(result.added, 1);
  assert.deepEqual(result.held, [{ id: "settings", path: "settings.json", why: "id" }, { id: "inner", path: "agents/x.md", why: "path" }]);
  assert.equal(readFileSync(join(target, "agents/x.md"), "utf8"), "x");
  // The next sync with what is still pending: the one already on the list needs nothing more.
  const again = await syncTarget({ agentDir: a.dir, targetId: "home", backend: a.backend, joined: a.joined, now: NOW, message: "sync", pending: [agentsItem] });
  assert.deepEqual(again.settled, ["agents"]);
  assert.equal(again.added, undefined);
});

test("on a folder location, a list that another computer wrote over this one's is read back: what is not on it stays pending", async () => {
  const { computer } = world();
  const a = computer("a");
  a.put("agents/x.md", "x");
  const backend = { ...a.backend };
  const put = a.backend.put.bind(a.backend);
  // Another computer writes its own list just after this one: a folder cannot compare and write in one step.
  backend.put = async (key, bytes, options) => {
    const done = await put(key, bytes, options);
    if (key === "_sync/items.json") await put(key, new TextEncoder().encode(JSON.stringify({ v: 1, items: [{ id: "settings", path: "settings.json", kind: "file" }] })));
    return done;
  };
  const result = await syncTarget({ agentDir: a.dir, targetId: "home", backend, joined: a.joined, now: NOW, message: "sync", pending: [agentsItem] });
  assert.equal(result.settled, undefined);
  assert.equal(result.added, undefined);
});

test("an added item already on the list with its patterns in another order is the same item; one added twice by hand counts once", async () => {
  const { computer } = world();
  const a = computer("a");
  const b = computer("b");
  a.put("lib/l.md", "l");
  const lib = { id: "lib", path: "lib", kind: "folder", include: ["*.md", "*.txt"] };
  assert.equal(await addToList(b.backend, lib), "done");
  const result = await syncTarget({ agentDir: a.dir, targetId: "home", backend: a.backend, joined: a.joined, now: NOW, message: "sync", pending: [{ ...lib, include: ["*.txt", "*.md"] }, lib] });
  assert.equal(result.held, undefined);
  assert.deepEqual(result.settled, ["lib"]);
});

test("an added item that the list has with other settings waits; one added twice is added once; one the first try wrote is said as added after the retry", async () => {
  const { computer } = world();
  const a = computer("a");
  const b = computer("b");
  a.put("agents/x.md", "x");
  a.put("prompts/p.md", "p");
  // The same id and path on the list, but with other settings.
  assert.equal(await addToList(b.backend, { ...agentsItem, include: ["**/*.txt"] }), "done");
  const prompts = { id: "prompts", path: "prompts", kind: "folder" };
  const sync = (extra) => syncTarget({ agentDir: a.dir, targetId: "home", backend: a.backend, joined: a.joined, now: NOW, message: "sync", ...extra });
  const first = await sync({ pending: [agentsItem, prompts, prompts] });
  assert.deepEqual(first.held, [{ id: "agents", path: "agents", why: "different" }]);
  assert.deepEqual(first.settled, ["prompts"]);
  assert.equal(first.added, 1);
  assert.deepEqual(first.manifest.items.map((item) => item.id), ["agents", "prompts"]);
  // Another computer writes a file this sync pushes, after it read: the list was written, the file was refused.
  const c = computer("c");
  a.put("notes/n.md", "mine");
  const notes = { id: "notes", path: "notes", kind: "folder" };
  const retried = await sync({ pending: [notes], beforeWrite: async () => { await c.backend.put("notes/n.md", new TextEncoder().encode("theirs")); } });
  assert.deepEqual(retried.settled, ["notes"]);
  assert.equal(retried.added, 1);
});

test("a preview with items added here shows their files, and writes nothing, also not the list", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("agents/x.md", "x");
  const result = await a.sync({ preview: true, pending: [agentsItem] });
  assert.deepEqual(result.planned.map((action) => [action.do, action.key]), [["push", "agents/x.md"]]);
  assert.equal(existsSync(join(target, "_sync")), false);
});

test("with a Git target, a push refused because another computer pushed is read again, and both files are kept", async () => {
  const root = temporarySync("sync-run-git-");
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  const computer = (name) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    const backend = gitDriver.create({ url: remote, branch: "main" }, { folder: join(dir, "work") });
    return { dir, backend, joined: new Set(["agents"]), put: (path, text) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), text); } };
  };
  const [a, b] = [computer("a"), computer("b")];
  const sync = (one, extra = {}) => syncTarget({ agentDir: one.dir, targetId: "git", backend: one.backend, joined: one.joined, now: NOW, message: "sync", ...extra });
  assert.equal(await addToList(a.backend, agentsItem), "done");
  a.put("agents/from-a.md", "a");
  b.put("agents/from-b.md", "b");
  let pushedBetween = false;
  const result = await sync(a, { beforeWrite: async () => { if (!pushedBetween) { pushedBetween = true; await sync(b); } } });
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(a.dir, "agents/from-b.md"), "utf8"), "b", "read again, the other computer's file came");
  await sync(b);
  assert.equal(readFileSync(join(b.dir, "agents/from-a.md"), "utf8"), "a");
  const files = execFileSync("git", ["--git-dir", remote, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8" }).trim().split("\n").sort();
  assert.deepEqual(files, ["_sync/items.json", "agents/from-a.md", "agents/from-b.md"]);
});

test("a preview says what a sync would do and writes nothing, not even what it would remember", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("agents/a.md", "a");
  await a.add(agentsItem);
  const preview = await a.sync({ preview: true });
  assert.deepEqual(preview.planned.map((one) => [one.key, one.do]), [["agents/a.md", "push"]]);
  assert.equal(existsSync(join(target, "agents/a.md")), false);
  assert.equal(existsSync(join(a.dir, "pi-lot-pack/sync/state.json")), false);
});

test("settings written in their own style are not rewritten on this computer when only the location needs them", async () => {
  const { computer, target } = world();
  const a = computer("a");
  const compact = JSON.stringify({ deviceId: "a", theme: "dark" });
  a.put("settings.json", compact);
  await a.add(settingsItem);
  const pushed = await a.sync();
  assert.deepEqual(pushed.changedHere, []);
  assert.equal(a.read("settings.json"), compact);
  assert.deepEqual(JSON.parse(readFileSync(join(target, "settings.json"), "utf8")), { theme: "dark" });
  const b = computer("b");
  b.put("settings.json", JSON.stringify({ deviceId: "b", theme: "dark" }));
  b.joined.add(settingsItem.id);
  const same = await b.sync();
  assert.deepEqual(same.changedHere, []);
  assert.equal(b.read("settings.json"), JSON.stringify({ deviceId: "b", theme: "dark" }));
});

test("settings put back or restored after a removal are the whole file, not only what changed since the last sync", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("settings.json", JSON.stringify({ theme: "dark", model: "gpt" }, null, 2));
  await a.add(settingsItem);
  await a.sync();
  // Removed on the target: answered "Put it back".
  rmSync(join(target, "settings.json"));
  const back = await a.sync({ answers: new Map([["settings.json", "local"]]) });
  assert.deepEqual(back.waiting, []);
  assert.deepEqual(a.json("settings.json"), { theme: "dark", model: "gpt" });
  assert.deepEqual(JSON.parse(readFileSync(join(target, "settings.json"), "utf8")), { theme: "dark", model: "gpt" });
  // Removed here and changed on the target: answered "Restore it here".
  rmSync(join(a.dir, "settings.json"));
  writeFileSync(join(target, "settings.json"), JSON.stringify({ theme: "light", model: "gpt" }, null, 2));
  const restored = await a.sync({ answers: new Map([["settings.json", "remote"]]) });
  assert.deepEqual(restored.waiting, []);
  assert.deepEqual(a.json("settings.json"), { theme: "light", model: "gpt" });
  assert.deepEqual(JSON.parse(readFileSync(join(target, "settings.json"), "utf8")), { theme: "light", model: "gpt" });
});

test("a link in a folder item, to a file or to a folder, is followed both ways and stays a link", async () => {
  const { computer, target } = world();
  const a = computer("a");
  for (const name of ["a", "b"]) a.put(`agents/${name}.md`, name);
  await a.add(agentsItem);
  await a.sync();
  const elsewhere = join(a.dir, "..", "elsewhere");
  mkdirSync(join(elsewhere, "sub"), { recursive: true });
  writeFileSync(join(elsewhere, "a.md"), "linked");
  writeFileSync(join(elsewhere, "sub", "e.md"), "e");
  unlinkSync(join(a.dir, "agents/a.md"));
  symlinkSync(join(elsewhere, "a.md"), join(a.dir, "agents/a.md"));
  symlinkSync(join(elsewhere, "sub"), join(a.dir, "agents/sub"));
  const sent = await a.sync();
  assert.equal(sent.error, undefined);
  assert.deepEqual(sent.problems, []);
  assert.equal(readFileSync(join(target, "agents/a.md"), "utf8"), "linked");
  assert.equal(readFileSync(join(target, "agents/sub/e.md"), "utf8"), "e");
  // Changed on the target: written where the links lead, and the links stay.
  writeFileSync(join(target, "agents/a.md"), "remote");
  writeFileSync(join(target, "agents/sub/e.md"), "e2");
  const got = await a.sync();
  assert.equal(got.error, undefined);
  assert.equal(readFileSync(join(elsewhere, "a.md"), "utf8"), "remote");
  assert.equal(readFileSync(join(elsewhere, "sub", "e.md"), "utf8"), "e2");
  assert.ok(lstatSync(join(a.dir, "agents/a.md")).isSymbolicLink() && lstatSync(join(a.dir, "agents/sub")).isSymbolicLink());
});

test("a file on the target that cannot be read is not taken as removed there", async () => {
  const { computer } = world();
  const a = computer("a");
  for (const name of ["a", "b", "c"]) a.put(`agents/${name}.md`, name);
  await a.add(agentsItem);
  await a.sync();
  // Read each file (no revision to trust), and this one is gone by the time it is read.
  a.backend.reliableRev = false;
  const get = a.backend.get.bind(a.backend);
  a.backend.get = async (key, signal) => (key === "agents/a.md" ? null : get(key, signal));
  const result = await a.sync();
  assert.equal(a.read("agents/a.md"), "a");
  assert.deepEqual(result.problems, [{ side: "remote", path: "agents/a.md", why: "unreadable" }]);
});

test("a file on the target that fails when read is said, and the other files sync; a network failure still stops the sync", async () => {
  const { computer, target } = world();
  const a = computer("a");
  for (const name of ["a", "b", "c"]) a.put(`agents/${name}.md`, name);
  await a.add(agentsItem);
  await a.sync();
  a.put("agents/b.md", "b2");
  a.backend.reliableRev = false;
  const get = a.backend.get.bind(a.backend);
  a.backend.get = async (key, signal) => { if (key === "agents/a.md") throw new SyncError("BACKEND", "EACCES"); return get(key, signal); };
  const result = await a.sync();
  assert.equal(a.read("agents/a.md"), "a");
  assert.equal(readFileSync(join(target, "agents/b.md"), "utf8"), "b2");
  assert.deepEqual(result.problems, [{ side: "remote", path: "agents/a.md", why: "unreadable" }]);
  a.backend.get = async () => { throw new SyncError("NETWORK"); };
  await assert.rejects(a.sync(), (error) => error.code === "NETWORK");
});

test("a list of items that cannot be read stops the sync with that location, and keeps what it remembers", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("agents/a.md", "a");
  await a.add(agentsItem);
  await a.sync();
  const remembered = readFileSync(join(a.dir, "pi-lot-pack/sync/state.json"), "utf8");
  writeFileSync(join(target, "_sync/items.json"), "{ not json");
  a.put("agents/a.md", "changed");
  const result = await a.sync();
  assert.equal(result.listUnusable, true);
  assert.equal(readFileSync(join(target, "agents/a.md"), "utf8"), "a");
  assert.equal(readFileSync(join(a.dir, "pi-lot-pack/sync/state.json"), "utf8"), remembered);
});

test("a location whose list of items is gone, while this computer remembers files of it, syncs nothing and keeps what it remembers", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("agents/a.md", "a");
  await a.add(agentsItem);
  await a.sync();
  const remembered = readFileSync(join(a.dir, "pi-lot-pack/sync/state.json"), "utf8");
  // As a folder on a drive that is not there, or a mistyped branch.
  rmSync(target, { recursive: true });
  const result = await a.sync();
  assert.equal(result.listUnusable, true);
  assert.equal(readFileSync(join(a.dir, "pi-lot-pack/sync/state.json"), "utf8"), remembered);
  assert.equal(existsSync(join(target, "agents/a.md")), false);
});

test("a folder item that is a file on this computer is not taken as removed here", async () => {
  const { computer, target } = world();
  const a = computer("a");
  for (const name of ["a", "b", "c"]) a.put(`agents/${name}.md`, name);
  await a.add(agentsItem);
  await a.sync();
  rmSync(join(a.dir, "agents"), { recursive: true });
  a.put("agents", "not a folder");
  const result = await a.sync();
  assert.deepEqual(readdirSync(join(target, "agents")).sort(), ["a.md", "b.md", "c.md"]);
  assert.deepEqual(result.waiting, []);
  assert.deepEqual(result.problems, [{ side: "local", path: "agents", why: "unreadable" }]);
});

test("a file item that is a folder on this computer is not taken as removed here", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("settings.json", JSON.stringify({ theme: "dark" }));
  await a.add(settingsItem);
  await a.sync();
  rmSync(join(a.dir, "settings.json"));
  mkdirSync(join(a.dir, "settings.json"));
  const result = await a.sync();
  assert.ok(existsSync(join(target, "settings.json")));
  assert.deepEqual(result.problems, [{ side: "local", path: "settings.json", why: "unreadable" }]);
});

test("an item that is a link to a drive not connected is not taken as removed here, with many other files synced", async () => {
  const { computer, target } = world();
  const a = computer("a");
  const drive = join(temporarySync("sync-drive-"), "drive");
  mkdirSync(drive);
  writeFileSync(join(drive, "settings.json"), JSON.stringify({ theme: "dark" }));
  symlinkSync(join(drive, "settings.json"), join(a.dir, "settings.json"));
  for (const name of ["a", "b", "c"]) a.put(`agents/${name}.md`, name);
  await a.add(settingsItem);
  await a.add(agentsItem);
  await a.sync();
  rmSync(drive, { recursive: true });
  const result = await a.sync();
  assert.deepEqual(JSON.parse(readFileSync(join(target, "settings.json"), "utf8")), { theme: "dark" });
  assert.deepEqual(result.problems, [{ side: "local", path: "settings.json", why: "unreadable" }]);
});

test("a file being written, left by a sync that stopped, is not synced; a file of the user's with a name like one is", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("agents/a.md", "a");
  a.put("agents/.0b4c2a3e-5d6f-4a1b-9c8d-7e6f5a4b3c2d.sync-1234", "half");
  a.put("agents/.my.sync-notes.md", "notes");
  await a.add({ ...agentsItem, include: undefined });
  const first = await a.sync();
  assert.deepEqual(first.problems, []);
  assert.deepEqual(readdirSync(join(target, "agents")).sort(), [".my.sync-notes.md", "a.md"]);
  // The next sync finds the user's file on both sides: nothing is removed.
  await a.sync();
  assert.equal(a.read("agents/.my.sync-notes.md"), "notes");
});

test("the files a Mac makes by itself (.DS_Store, ._ files) are not synced, on either side", async () => {
  const { computer, target } = world();
  const a = computer("a");
  a.put("agents/reviewer.md", "# reviewer");
  a.put("agents/.DS_Store", "finder");
  a.put("agents/._reviewer.md", "extra data");
  await a.add({ id: "agents", path: "agents", kind: "folder" });
  assert.equal((await a.sync()).error, undefined);
  assert.deepEqual(readdirSync(join(target, "agents")), ["reviewer.md"]);
  // Made by a Mac on the share itself: not copied to the computer.
  writeFileSync(join(target, "agents", "._reviewer.md"), "share's own");
  writeFileSync(join(target, "agents", ".DS_Store"), "share's own");
  const b = computer("b");
  b.joined.add("agents");
  const second = await b.sync();
  assert.deepEqual(second.problems, []);
  assert.deepEqual(readdirSync(join(b.dir, "agents")), ["reviewer.md"]);
});
