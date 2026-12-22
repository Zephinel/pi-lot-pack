// A branch that was deleted from the repository while this computer still syncs with it: nothing this computer does makes
// it again. Made again by a push of the sessions alone, it would have no list of items, and look like the branch it was.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { updateConfig } from "../config.ts";
import { gitDriver } from "../drivers/git.ts";
import { fetchManifest, removeFromManifest } from "../run.ts";
import { exchangeSessions, syncAll } from "../service.ts";
import { folderOf } from "../sessions.ts";

const FOLDER = folderOf("/work/project");
const ID = "01a2c0de-0000-7000-8000-000000000001";
const PATH = `${FOLDER}/2026-12-01T00-00-00-000Z_${ID}.jsonl`;
const NOW = new Date(Date.UTC(2026, 11, 1, 0, 1, 0));
const time = new Date(Date.UTC(2026, 11, 1)).toISOString();
const SESSION = [
  { type: "session", version: 3, id: ID, timestamp: time, cwd: "/work/project" },
  { type: "message", id: "a1", parentId: null, timestamp: time, message: { role: "user", content: [{ type: "text", text: "hello" }], timestamp: 1 } },
].map((entry) => `${JSON.stringify(entry)}\n`).join("");
const KEYS = { id: "keys", path: "keybindings.json", kind: "file" };

/** A repository whose branch `work` the computer `a` made, with an item and, with `sessions`, a session. */
async function world({ sessions = false } = {}) {
  const root = temporarySync("sync-branch-gone-");
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  const computer = (name, target) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    updateConfig(dir, (config) => ({ ...config, targets: { home: { type: "git", label: "Home", options: { url: remote, branch: "work" }, joined: [], ...target } } }));
    return {
      write: (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); },
      sync: () => syncAll(dir, { now: NOW, message: "sync" }),
      push: () => exchangeSessions(dir, [FOLDER], { message: "sync" }),
    };
  };
  const a = computer("a", { pending: [KEYS], ...(sessions ? { sessions: true } : {}) });
  a.write("keybindings.json", "{}");
  if (sessions) a.write(`sessions/${PATH}`, SESSION);
  await a.sync();
  const there = () => execFileSync("git", ["--git-dir", remote, "for-each-ref", "--format=%(refname)"], { encoding: "utf8" }).includes("refs/heads/work\n");
  assert.ok(there(), "the first sync made the branch");
  const drop = () => execFileSync("git", ["--git-dir", remote, "update-ref", "-d", "refs/heads/work"]);
  return { a, computer, there, drop, backend: () => gitDriver.create({ url: remote, branch: "work" }, { folder: join(root, "page") }) };
}

test("a sync of items with a branch that was deleted says so, and does not make the branch again", async () => {
  const { a, there, drop } = await world();
  drop();
  a.write("keybindings.json", '{"changed":1}');
  const [outcome] = await a.sync();
  assert.ok(outcome.error);
  assert.equal(there(), false);
});

test("the push of sessions after a turn does not make a deleted branch again, and says that it did not sync", async () => {
  const { a, there, drop } = await world({ sessions: true });
  drop();
  const [exchanged] = await a.push();
  assert.equal(there(), false);
  assert.ok(exchanged.error);
});

test("a whole sync with sessions does not make a deleted branch again", async () => {
  const { a, there, drop } = await world({ sessions: true });
  drop();
  const [outcome] = await a.sync();
  assert.ok(outcome.error);
  assert.equal(there(), false);
});

test("a computer that read the branch and synced nothing of it, with an item to add, does not make it again", async () => {
  const { computer, there, drop } = await world();
  const b = computer("b", {});
  await b.sync();
  drop();
  const c = computer("b", { pending: [{ id: "prompt", path: "APPEND_SYSTEM.md", kind: "file" }] });
  c.write("APPEND_SYSTEM.md", "x");
  const [outcome] = await c.sync();
  assert.equal(there(), false);
  assert.ok(outcome.error);
});

test("an item removed on a page that was open when the branch was deleted does not make it again", async () => {
  const { backend, there, drop } = await world();
  const page = backend();
  await fetchManifest(page);
  drop();
  const removed = await removeFromManifest(page, "keys").catch((error) => error.code);
  assert.notEqual(removed, "done");
  assert.equal(there(), false);
});

test("a write to a branch that was deleted after it was read is refused", async () => {
  const { backend, there, drop } = await world();
  const reading = backend();
  await reading.list();
  drop();
  await assert.rejects(reading.put("new.txt", new TextEncoder().encode("x"), { expected: null }));
  assert.equal(there(), false);
});
