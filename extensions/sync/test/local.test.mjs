// This computer's side: the files of each item, read and hashed, and written back only where nothing changed them
// since they were read. Pi's settings.json is written as Pi writes it, under Pi's own lock.
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { test } from "node:test";

import { SettingsManager } from "@earendil-works/pi-coding-agent";
import lockfile from "proper-lockfile";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { removeLocal, scanItem, writeLocal } from "../local.ts";
import { TEMPLATES } from "../templates.ts";
import { pruneTrash, trashFolder } from "../trash.ts";

const bytes = (text) => new TextEncoder().encode(text);
const sha = (data) => createHash("sha256").update(data).digest("hex");
const agent = () => { const dir = temporarySync("sync-agent-"); return { dir, put: (path, text) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), text); } }; };
const settingsItem = { id: "settings", path: "settings.json", key: "settings.json", kind: "file", json: { mode: "omit", keys: ["deviceId"], keepLocalPackages: true } };
const agentsItem = { id: "agents", path: "agents", key: "agents", kind: "folder", include: ["**/*.md"] };

test("a folder item lists the files it includes, with a hash of each", async () => {
  const { dir, put } = agent();
  put("agents/a.md", "a");
  put("agents/sub/b.md", "b");
  put("agents/c.txt", "c");
  const scanned = await scanItem(dir, agentsItem);
  assert.deepEqual([...scanned.files.keys()].sort(), ["agents/a.md", "agents/sub/b.md"]);
  assert.match(scanned.files.get("agents/a.md").hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(scanned.problems, []);
});

test("extensions from the template: the code in their own folders and their settings sync, hidden files and node_modules do not and are not read", async () => {
  const { dir, put } = agent();
  const { caution: _caution, ...extensions } = TEMPLATES.flatMap((one) => one.items).find((item) => item.path === "extensions");
  for (const path of ["one.ts", "two/index.ts", "two/src/deep/a.js", "two/package.json", "two/config.json", "two/page.html"]) put(`extensions/${path}`, path);
  for (const path of ["two/.env", ".hidden.ts", "two/.git/config", "two/.cache/.state/session", "two/node_modules/.package-lock.json", "two/node_modules/x/index.js", "node_modules/y.js"]) put(`extensions/${path}`, "no");
  // Links to folders and to nothing, as package managers make them: no problem is said for what does not sync.
  symlinkSync(join(dir, "extensions/two/src"), join(dir, "extensions/two/node_modules/linked"));
  symlinkSync(join(dir, "gone"), join(dir, "extensions/two/node_modules/broken"));
  mkdirSync(join(dir, "elsewhere"));
  writeFileSync(join(dir, "elsewhere", "z.js"), "z");
  mkdirSync(join(dir, "extensions/three"));
  symlinkSync(join(dir, "elsewhere"), join(dir, "extensions/three/node_modules"));
  const scanned = await scanItem(dir, { ...extensions, key: extensions.path });
  assert.deepEqual([...scanned.files.keys()].sort(), ["one.ts", "two/config.json", "two/index.ts", "two/package.json", "two/page.html", "two/src/deep/a.js"].map((path) => `extensions/${path}`));
  assert.deepEqual(scanned.problems, []);
});

test("an item in the home folder (~/…) is read and written there; one that holds the Pi folder, or leads into it through a link, is said and not read", async () => {
  const before = [process.env.HOME, process.env.USERPROFILE];
  const home = temporarySync("sync-home-");
  process.env.HOME = process.env.USERPROFILE = home;
  try {
    const dir = join(home, ".pi", "agent");
    mkdirSync(join(dir, "pi-lot-pack"), { recursive: true });
    writeFileSync(join(dir, "pi-lot-pack", "sync.json"), "{}");
    mkdirSync(join(home, "notes"));
    writeFileSync(join(home, "notes", "a.md"), "a");
    const notes = { id: "notes", path: "~/notes", key: "~/notes", kind: "folder" };
    assert.deepEqual([...(await scanItem(dir, notes)).files.keys()], ["~/notes/a.md"]);
    assert.equal(await writeLocal(dir, "~/notes/b.md", bytes("b"), null, temporarySync("sync-trash-")), true);
    assert.equal(readFileSync(join(home, "notes", "b.md"), "utf8"), "b");
    // The folder that holds the Pi folder: the sync's own files would be in it.
    const holding = await scanItem(dir, { id: "pi", path: "~/.pi", key: "~/.pi", kind: "folder" });
    assert.deepEqual([...holding.files.keys()], []);
    assert.deepEqual(holding.problems, [{ path: "~/.pi", why: "pi-folder" }]);
    // A link inside an item that leads into the Pi folder.
    symlinkSync(dir, join(home, "notes", "agent"));
    const linked = await scanItem(dir, notes);
    assert.deepEqual([...linked.files.keys()].sort(), ["~/notes/a.md", "~/notes/b.md"]);
    assert.deepEqual(linked.problems, [{ path: "~/notes/agent", why: "pi-folder" }]);
  } finally {
    [process.env.HOME, process.env.USERPROFILE] = before;
  }
});

test("where a file really is decides, for reading and writing: not the sync's own files, Pi's settings only as settings.json, nothing of the Pi folder from the home folder, also not for an item not made yet", async () => {
  const before = [process.env.HOME, process.env.USERPROFILE];
  const home = temporarySync("sync-home-");
  process.env.HOME = process.env.USERPROFILE = home;
  try {
    const dir = join(home, ".pi", "agent");
    mkdirSync(join(dir, "pi-lot-pack", "sync"), { recursive: true });
    writeFileSync(join(dir, "pi-lot-pack", "sync.json"), "{}");
    writeFileSync(join(dir, "pi-lot-pack", "sync", "state.json"), "{}");
    writeFileSync(join(dir, "settings.json"), "{}");
    mkdirSync(join(dir, "agents"));
    writeFileSync(join(dir, "agents", "a.md"), "a");
    symlinkSync(join(dir, "pi-lot-pack"), join(dir, "agents", "own"));
    symlinkSync(join(dir, "pi-lot-pack", "sync.json"), join(dir, "agents", "sync.md"));
    symlinkSync(join(dir, "settings.json"), join(dir, "agents", "settings.md"));
    // Two links to one folder that is not synced: both for the same reason.
    symlinkSync(join(dir, "pi-lot-pack", "sync"), join(dir, "agents", "own-again"));
    const scanned = await scanItem(dir, agentsItem);
    assert.deepEqual([...scanned.files.keys()], ["agents/a.md"]);
    assert.deepEqual(scanned.problems.map((one) => [one.path, one.why]).sort(), [["agents/own-again", "own"], ["agents/own/sync", "own"], ["agents/settings.md", "settings"], ["agents/sync.md", "own"]]);
    const trash = temporarySync("sync-trash-");
    await assert.rejects(writeLocal(dir, "agents/own/sync/state.json", bytes("x"), "x", trash));
    await assert.rejects(writeLocal(dir, "agents/settings.md", bytes("x"), null, trash));
    assert.equal(readFileSync(join(dir, "settings.json"), "utf8"), "{}");
    // From the home folder, a path in the Pi folder that is not there yet: another computer may name one.
    const notYet = { id: "x", path: "~/.pi/agent/extensions/x.ts", key: "~/.pi/agent/extensions/x.ts", kind: "file" };
    assert.deepEqual(await scanItem(dir, notYet), { files: new Map(), problems: [{ path: notYet.path, why: "pi-folder" }] });
    await assert.rejects(writeLocal(dir, notYet.path, bytes("x"), null, trash));
    await assert.rejects(writeLocal(dir, "~/.pi/agent/agents/a.md", bytes("x"), sha(bytes("a")), trash));
    await assert.rejects(removeLocal(dir, "~/.pi/agent/agents/a.md", sha(bytes("a")), trash));
    assert.equal(existsSync(join(dir, "extensions")), false);
    assert.equal(readFileSync(join(dir, "agents", "a.md"), "utf8"), "a");
    // Pi's settings kept in another folder, through a link: reached there by another path, they are still Pi's.
    const kept = join(home, "keep");
    mkdirSync(kept);
    writeFileSync(join(kept, "settings.json"), "{}");
    rmSync(join(dir, "settings.json"));
    symlinkSync(join(kept, "settings.json"), join(dir, "settings.json"));
    symlinkSync(join(kept, "settings.json"), join(dir, "agents", "kept.md"));
    const keptScan = await scanItem(dir, agentsItem);
    assert.deepEqual(keptScan.problems.filter((one) => one.path === "agents/kept.md"), [{ path: "agents/kept.md", why: "settings" }]);
    await assert.rejects(writeLocal(dir, "agents/kept.md", bytes("x"), sha(bytes("{}")), trash));
    // A name in other letter case, not there yet, is not made beside them.
    rmSync(join(dir, "settings.json"));
    rmSync(join(dir, "agents", "kept.md"));
    await assert.rejects(writeLocal(dir, "Settings.json", bytes("x"), null, trash));
  } finally {
    [process.env.HOME, process.env.USERPROFILE] = before;
  }
});

test("an item that is not on this computer has no files, and says nothing is wrong", async () => {
  const { dir } = agent();
  assert.equal((await scanItem(dir, agentsItem)).files.size, 0);
  assert.equal((await scanItem(dir, settingsItem)).files.size, 0);
});

test("links are followed, inside a folder item and as the item itself; what is already read is said, not read twice, whatever the order; a write goes through a link", async () => {
  const { dir, put } = agent();
  const elsewhere = temporarySync("sync-elsewhere-");
  const other = temporarySync("sync-other-");
  writeFileSync(join(elsewhere, "secret.md"), "secret");
  writeFileSync(join(other, "note.md"), "note");
  mkdirSync(join(elsewhere, "agents"));
  writeFileSync(join(elsewhere, "agents", "kept.md"), "kept");
  put("agents/a.md", "a");
  put("agents/z/deep.md", "deep");
  symlinkSync(join(other, "note.md"), join(dir, "agents/link.md"));
  symlinkSync(elsewhere, join(dir, "agents/folder"));
  // To what the item already reads: a folder above it, a folder in it listed before it, a file in it, and a file that
  // a link to a folder listed later reads too.
  symlinkSync(join(dir, "agents"), join(dir, "agents/again"));
  symlinkSync(join(dir, "agents/z"), join(dir, "agents/0-first"));
  symlinkSync(join(dir, "agents/a.md"), join(dir, "agents/twin.md"));
  symlinkSync(join(elsewhere, "secret.md"), join(dir, "agents/0-secret.md"));
  symlinkSync(join(elsewhere, "nowhere"), join(dir, "agents/broken.md"));
  const scanned = await scanItem(dir, agentsItem);
  assert.deepEqual([...scanned.files.keys()].sort(), ["agents/0-secret.md", "agents/a.md", "agents/folder/agents/kept.md", "agents/link.md", "agents/z/deep.md"]);
  assert.deepEqual(scanned.problems.map((one) => [one.path, one.why]).sort(), [["agents/0-first", "link"], ["agents/again", "link"], ["agents/broken.md", "unreadable"], ["agents/folder/secret.md", "link"], ["agents/twin.md", "link"]]);
  // A write below a link writes where it leads, as the user's own link says.
  assert.equal(await writeLocal(dir, "agents/folder/new.md", bytes("x"), null, temporarySync("sync-trash-")), true);
  assert.equal(readFileSync(join(elsewhere, "new.md"), "utf8"), "x");

  const linked = agent();
  symlinkSync(join(elsewhere, "agents"), join(linked.dir, "agents"));
  assert.deepEqual([...(await scanItem(linked.dir, agentsItem)).files.keys()], ["agents/kept.md"]);
});

test("an item that is a link to nothing (its drive not connected) cannot be read: it is said, not taken as removed", async () => {
  const { dir } = agent();
  const gone = join(temporarySync("sync-gone-"), "not-there");
  symlinkSync(join(gone, "settings.json"), join(dir, "settings.json"));
  assert.deepEqual(await scanItem(dir, settingsItem), { files: new Map(), problems: [{ path: "settings.json", why: "unreadable" }] });
  symlinkSync(join(gone, "agents"), join(dir, "agents"));
  assert.deepEqual((await scanItem(dir, agentsItem)).problems, [{ path: "agents", why: "unreadable" }]);
  // A folder above the item that is a link to nothing is the same.
  const above = agent();
  symlinkSync(gone, join(above.dir, "pi-lot-pack"));
  const inside = { id: "x", path: "pi-lot-pack/x.json", key: "pi-lot-pack/x.json", kind: "file" };
  assert.deepEqual((await scanItem(above.dir, inside)).problems, [{ path: "pi-lot-pack/x.json", why: "unreadable" }]);
});

test("an item that cannot be looked at (a link to itself, a folder above it closed) is said, not taken as removed", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  const { dir, put } = agent();
  symlinkSync("loop.json", join(dir, "loop.json"));
  const loop = { id: "loop", path: "loop.json", key: "loop.json", kind: "file" };
  assert.deepEqual(await scanItem(dir, loop), { files: new Map(), problems: [{ path: "loop.json", why: "unreadable" }] });
  put("closed/x.json", "{}");
  chmodSync(join(dir, "closed"), 0o600);
  try {
    const inside = { id: "x", path: "closed/x.json", key: "closed/x.json", kind: "file" };
    assert.deepEqual((await scanItem(dir, inside)).problems, [{ path: "closed/x.json", why: "unreadable" }]);
  } finally { chmodSync(join(dir, "closed"), 0o755); }
});

test("a folder inside a folder item that cannot be read is said, and the rest is read", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  const { dir, put } = agent();
  put("agents/a.md", "a");
  put("agents/closed/b.md", "b");
  chmodSync(join(dir, "agents/closed"), 0o000);
  try {
    const scanned = await scanItem(dir, agentsItem);
    assert.deepEqual([...scanned.files.keys()], ["agents/a.md"]);
    assert.deepEqual(scanned.problems, [{ path: "agents/closed", why: "unreadable" }]);
  } finally { chmodSync(join(dir, "agents/closed"), 0o755); }
});

test("a JSON file synced by its fields is hashed by its synced fields, and one that is not JSON is never read as one", async () => {
  const { dir, put } = agent();
  put("settings.json", JSON.stringify({ deviceId: "one", theme: "dark" }));
  const first = (await scanItem(dir, settingsItem)).files.get("settings.json");
  put("settings.json", JSON.stringify({ theme: "dark", deviceId: "two" }, null, 2));
  assert.equal((await scanItem(dir, settingsItem)).files.get("settings.json").hash, first.hash, "only the synced fields count");
  assert.deepEqual(first.object, { deviceId: "one", theme: "dark" });
  assert.notEqual((await scanItem(dir, settingsItem)).files.get("settings.json").exact, first.exact, "a write back compares every byte");
  put("settings.json", "{ broken");
  const broken = await scanItem(dir, settingsItem);
  assert.equal(broken.files.size, 0);
  assert.deepEqual(broken.problems, [{ path: "settings.json", why: "not-json" }]);
});

test("a file is written only when it still has the content read before; the old content goes to the trash", async () => {
  const { dir, put } = agent();
  put("agents/a.md", "old");
  const seen = (await scanItem(dir, agentsItem)).files.get("agents/a.md").exact;
  const trash = join(dir, "pi-lot-pack/sync/trash/run-1");
  put("agents/a.md", "changed meanwhile");
  assert.equal(await writeLocal(dir, "agents/a.md", bytes("new"), seen, trash), false);
  assert.equal(readFileSync(join(dir, "agents/a.md"), "utf8"), "changed meanwhile");
  const now = (await scanItem(dir, agentsItem)).files.get("agents/a.md").exact;
  assert.equal(await writeLocal(dir, "agents/a.md", bytes("new"), now, trash), true);
  assert.equal(readFileSync(join(dir, "agents/a.md"), "utf8"), "new");
  assert.equal(readFileSync(join(trash, "agents/a.md"), "utf8"), "changed meanwhile");
  // A new file is written only where there is none.
  assert.equal(await writeLocal(dir, "agents/b/c.md", bytes("c"), null, trash), true);
  assert.equal(await writeLocal(dir, "agents/b/c.md", bytes("c2"), null, trash), false);
  assert.equal(readdirSync(join(dir, "agents")).filter((name) => name.includes(".sync-")).length, 0, "no unfinished file is left");
});

test("a file is deleted only when it still has the content read before, into the trash", async () => {
  const { dir, put } = agent();
  put("agents/a.md", "a");
  const seen = (await scanItem(dir, agentsItem)).files.get("agents/a.md").exact;
  const trash = join(dir, "pi-lot-pack/sync/trash/run-2");
  put("agents/a.md", "edited");
  assert.equal(await removeLocal(dir, "agents/a.md", seen, trash), false);
  assert.equal(existsSync(join(dir, "agents/a.md")), true);
  const now = (await scanItem(dir, agentsItem)).files.get("agents/a.md").exact;
  assert.equal(await removeLocal(dir, "agents/a.md", now, trash), true);
  assert.equal(existsSync(join(dir, "agents/a.md")), false);
  assert.equal(readFileSync(join(trash, "agents/a.md"), "utf8"), "edited");
});

test("settings.json is written in place under Pi's lock, through a link, and Pi's next save keeps what was synced", async () => {
  const { dir } = agent();
  const kept = temporarySync("sync-kept-");
  writeFileSync(join(kept, "settings.json"), JSON.stringify({ deviceId: "d", theme: "dark" }, null, 2));
  symlinkSync(join(kept, "settings.json"), join(dir, "settings.json"));
  const seen = (await scanItem(dir, settingsItem)).files.get("settings.json").exact;
  let lockedDuringWrite;
  const written = await writeLocal(dir, "settings.json", bytes(JSON.stringify({ deviceId: "d", theme: "light" }, null, 2)), seen, join(dir, "trash"), {
    beforeWrite: () => { lockedDuringWrite = lockfile.checkSync(join(dir, "settings.json"), { realpath: false }); },
  });
  assert.equal(written, true);
  assert.equal(lockedDuringWrite, true, "Pi's lock on the path Pi locks");
  assert.equal(lstatSync(join(dir, "settings.json")).isSymbolicLink(), true, "the link stays");
  assert.equal(JSON.parse(readFileSync(join(kept, "settings.json"), "utf8")).theme, "light");
  assert.equal(lockfile.checkSync(join(dir, "settings.json"), { realpath: false }), false, "the lock is released");

  // Pi's own save of another field merges onto the file as it is now.
  const pi = SettingsManager.create(temporarySync("sync-project-"), dir);
  pi.setQuietStartup(true);
  await pi.flush();
  const after = JSON.parse(readFileSync(join(kept, "settings.json"), "utf8"));
  assert.equal(after.theme, "light");
  assert.equal(after.quietStartup, true);
});

test("the trash keeps each sync's files for 30 days, by the time it is given", async () => {
  const { dir } = agent();
  const day = 24 * 60 * 60 * 1000;
  const start = Date.UTC(2026, 0, 1);
  for (const at of [start, start + 10 * day]) {
    const folder = trashFolder(dir, new Date(at), "x");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "f"), "f");
  }
  mkdirSync(join(dir, "pi-lot-pack/sync/trash/not-a-sync"), { recursive: true });
  await pruneTrash(dir, new Date(start + 30 * day));
  assert.equal(readdirSync(join(dir, "pi-lot-pack/sync/trash")).length, 3, "exactly 30 days is kept");
  await pruneTrash(dir, new Date(start + 30 * day + 1));
  assert.deepEqual(readdirSync(join(dir, "pi-lot-pack/sync/trash")).sort(), [trashFolder(dir, new Date(start + 10 * day), "x").split("/").at(-1), "not-a-sync"].sort());
});

test("Pi's settings are written in an agent folder that is not there yet", async () => {
  const dir = join(temporarySync("sync-agent-"), "new-agent");
  assert.equal(await writeLocal(dir, "settings.json", bytes("{}\n"), null, join(dir, "trash")), true);
  assert.equal(readFileSync(join(dir, "settings.json"), "utf8"), "{}\n");
});
