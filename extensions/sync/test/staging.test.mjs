// Sessions on their way into Pi's sessions folder: what a pass inside Pi stages, the batch the fetch before Pi starts
// publishes, and the install before Pi starts, which goes in only where this computer's file is as it was merged.
// Two computers are two agent folders; the locations are Git repositories here.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { atOnce, stays } from "../../../test/support/time.mjs";
import { updateConfig } from "../config.ts";
import { gitDriver } from "../drivers/git.ts";
import { sha256 } from "../local.ts";
import { fetchSessions, pushSessions, syncAll } from "../service.ts";
import { syncSessions } from "../session-run.ts";
import { folderOf } from "../sessions.ts";
import { installSessions, publishBatch, stageForPi } from "../staging.ts";
import { holdRunLock } from "./lock.mjs";

const at = (second) => Date.UTC(2026, 11, 1, 0, 0, second);
const T = (second) => new Date(at(second)).toISOString();
const NOW = new Date(at(100));
const CWD = "/work/project";
const FOLDER = folderOf(CWD);
const ID = "01a2c0de-0000-7000-8000-000000000001";
const PATH = `${FOLDER}/2026-12-01T00-00-00-000Z_${ID}.jsonl`;
const header = () => ({ type: "session", version: 3, id: ID, timestamp: T(0), cwd: CWD });
const msg = (id, parentId, second) => ({ type: "message", id, parentId, timestamp: T(second), message: { role: "user", content: [{ type: "text", text: id }], timestamp: at(second) } });
const text = (...entries) => [header(), ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
const a1 = msg("a1", null, 1), a2 = msg("a2", "a1", 2), a3 = msg("a3", "a2", 3), c2 = msg("c2", "a1", 4), b2 = msg("b2", "a1", 5);
const HOUR = 60 * 60 * 1000;

/** Git repositories here, and computers that sync their sessions with them. */
function world(repositories = ["home"]) {
  const root = temporarySync("sync-staging-");
  const urls = Object.fromEntries(repositories.map((id) => {
    const url = join(root, `${id}.git`);
    execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", url]);
    return [id, url];
  }));
  const computer = (name, only = repositories) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    const targets = Object.fromEntries(only.map((id) => [id, { type: "git", label: id, options: { url: urls[id], branch: "main" }, joined: [], sessions: true }]));
    updateConfig(dir, (config) => ({ ...config, targets }));
    const self = {
      dir,
      session: (path = PATH) => join(dir, "sessions", ...path.split("/")),
      write: (fileText, path = PATH) => { mkdirSync(dirname(self.session(path)), { recursive: true }); writeFileSync(self.session(path), fileText); },
      read: (path = PATH) => readFileSync(self.session(path), "utf8"),
      has: (path = PATH) => existsSync(self.session(path)),
      /** Every file under its sessions folder, with what is in it. */
      folder: () => {
        const sessions = join(dir, "sessions");
        if (!existsSync(sessions)) return {};
        return Object.fromEntries(readdirSync(sessions, { recursive: true }).map(String).filter((name) => statSync(join(sessions, name)).isFile()).map((name) => [name, readFileSync(join(sessions, name), "utf8")]));
      },
      /** The pass of one location, as a pass inside Pi runs it (`stage`) or as the fetch before Pi starts does. */
      pass: (id = only[0], extra = {}) => syncSessions({ choice: true, agentDir: dir, targetId: id, backend: counted(gitDriver.create({ url: urls[id], branch: "main" }, { folder: join(dir, "work", id) }), self.gets), message: "sessions", ...extra }),
      gets: { count: 0 },
      push: () => pushSessions(dir, [FOLDER], { message: "sessions" }),
      fetch: () => fetchSessions(dir, [FOLDER], { message: "sessions" }),
      install: (batch, options) => installSessions(dir, batch, options),
      staged: () => {
        const pi = join(dir, "pi-lot-pack/sync/staging/pi");
        return existsSync(pi) ? readdirSync(pi, { recursive: true }).map(String).filter((name) => name.endsWith(".json")).sort() : [];
      },
      batches: () => { const folder = join(dir, "pi-lot-pack/sync/staging/batches"); return existsSync(folder) ? readdirSync(folder).sort() : []; },
    };
    return self;
  };
  return { root, urls, computer };
}

/** A backend that counts what it gives. */
const counted = (backend, gets) => ({ ...backend, get: (...args) => { gets.count++; return backend.get(...args); } });

test("a pass inside Pi never writes Pi's sessions folder: what a location has more of waits in Pi's staging", async () => {
  const { computer } = world();
  const a = computer("a"), b = computer("b");
  a.write(text(a1, a2));
  await a.push();
  b.write(text(a1), `${folderOf("/work/other")}/2026-12-01T00-00-00-000Z_x.jsonl`);
  const before = b.folder();
  const [outcome] = await syncAll(b.dir, { now: NOW, message: "sync" });
  assert.deepEqual(outcome.sessions.fetched.map((one) => one.path), [PATH]);
  assert.equal(await b.push(), "done");
  assert.deepEqual(b.folder(), before);
  assert.deepEqual(b.staged(), [`home/${PATH}.json`]);
});

test("the install before Pi starts puts a staged session in, with the latest time in it, and Pi continues it", async () => {
  const { computer } = world();
  const a = computer("a"), b = computer("b");
  a.write(text(a1, a2));
  await a.push();
  // An older session of the same project, written later here.
  const older = `${FOLDER}/2026-11-30T00-00-00-000Z_01a2c0de-0000-7000-8000-000000000002.jsonl`;
  b.write(text(a1).replace(ID, "01a2c0de-0000-7000-8000-000000000002"), older);
  utimesSync(b.session(older), new Date(at(1)), new Date(at(1)));
  await b.pass(undefined, { stage: true });
  const done = await b.install();
  assert.deepEqual(done, { installed: [PATH], skipped: [] });
  assert.equal(b.read(), text(a1, a2));
  assert.equal(statSync(b.session()).mtimeMs, at(2));
  assert.deepEqual(b.staged(), [], "it left the staging");
  const continued = SessionManager.continueRecent(CWD, join(b.dir, "sessions", FOLDER));
  assert.equal(continued.getSessionId(), ID);
  assert.equal(continued.getLeafId(), "a2");
});

test("a session staged while Pi ran goes in when Pi starts again, and is not then taken for deleted", async () => {
  const { computer } = world();
  const a = computer("a"), b = computer("b");
  a.write(text(a1));
  await a.push();
  assert.equal(await b.push(), "done");
  await b.install();
  assert.equal(b.read(), text(a1));
  const next = await b.pass(undefined, { stage: true });
  assert.deepEqual({ pushed: next.pushed, fetched: next.fetched }, { pushed: [], fetched: [] });
  a.write(text(a1, a2));
  await a.push();
  const later = await b.pass(undefined, { stage: true });
  assert.deepEqual(later.fetched.map((one) => one.path), [PATH], "still fetched: not deleted");
});

test("a session changed here after it was staged does not go in; the staged copy goes, and the next pass stages it again", async () => {
  const { computer } = world();
  const a = computer("a"), b = computer("b");
  a.write(text(a1, a2));
  await a.push();
  b.write(text(a1));
  await b.pass(undefined, { stage: true });
  b.write(text(a1, b2));
  assert.deepEqual(await b.install(), { installed: [], skipped: [{ path: PATH, why: "changed" }] });
  assert.equal(b.read(), text(a1, b2));
  assert.deepEqual(b.staged(), []);
  await b.pass(undefined, { stage: true });
  assert.deepEqual((await b.install()).installed, [PATH]);
  assert.equal(b.read(), text(a1, a2, b2));
});

test("a session staged as not here never goes over a file that came meanwhile; of two installs, the second leaves the first's", async () => {
  const { computer } = world();
  const b = computer("b");
  const first = await publishBatch(b.dir, [{ targetId: "home", staged: [{ path: PATH, text: text(a1, a2), against: null }] }]);
  const second = await publishBatch(b.dir, [{ targetId: "home", staged: [{ path: PATH, text: text(a1, c2), against: null }] }]);
  const [one, two] = await Promise.all([b.install(first), b.install(second)]);
  assert.deepEqual([...one.installed, ...two.installed], [PATH], "one goes in");
  assert.deepEqual([...one.skipped, ...two.skipped], [{ path: PATH, why: "changed" }]);
  assert.ok([text(a1, a2), text(a1, c2)].includes(b.read()));
  // Pi's own new file, made meanwhile.
  const c = computer("c");
  await stageForPi(c.dir, { targetId: "home", staged: [{ path: PATH, text: text(a1, a2), against: null }] });
  c.write(text(a1, b2));
  assert.deepEqual((await c.install()).skipped, [{ path: PATH, why: "changed" }]);
  assert.equal(c.read(), text(a1, b2));
  // Made in the moment between the look and the install, as Pi makes a new session's file; and a line Pi adds then.
  const d = computer("d");
  await stageForPi(d.dir, { targetId: "home", staged: [{ path: PATH, text: text(a1, a2), against: null }] });
  assert.deepEqual((await d.install(undefined, { beforePlace: (file) => writeFileSync(file, text(a1, b2), { flag: "wx" }) })).skipped, [{ path: PATH, why: "changed" }]);
  assert.equal(d.read(), text(a1, b2));
  assert.deepEqual(d.staged(), []);
  d.write(text(a1));
  await stageForPi(d.dir, { targetId: "home", staged: [{ path: PATH, text: text(a1, a2), against: sha256(readFileSync(d.session())) }] });
  assert.deepEqual((await d.install(undefined, { beforePlace: (file) => appendFileSync(file, `${JSON.stringify(b2)}\n`) })).skipped, [{ path: PATH, why: "changed" }]);
  assert.equal(d.read(), text(a1, b2));
  assert.deepEqual(readdirSync(dirname(d.session())), [PATH.split("/")[1]], "nothing left beside it");
});

test("with nothing staged, the install makes no sessions folder, even where it cannot be made", async () => {
  const { computer, root } = world();
  const b = computer("b");
  symlinkSync(join(root, "nowhere"), join(b.dir, "sessions"));
  assert.deepEqual(await b.install(), { installed: [], skipped: [] });
});

test("only the batch whose id is given goes in: an older fetch that published later, and a batch of a fetch given up on, do not", async () => {
  const { computer } = world();
  const b = computer("b");
  const newer = await publishBatch(b.dir, [{ targetId: "home", staged: [{ path: PATH, text: text(a1, a2, a3), against: null }] }]);
  const older = await publishBatch(b.dir, [{ targetId: "home", staged: [{ path: PATH, text: text(a1, a2), against: null }] }]);
  assert.deepEqual((await b.install(newer)).installed, [PATH]);
  assert.equal(b.read(), text(a1, a2, a3));
  // `pi` without -c: Pi's staging only.
  const c = computer("c");
  const late = await publishBatch(c.dir, [{ targetId: "home", staged: [{ path: PATH, text: text(a1), against: null }] }]);
  assert.deepEqual(await c.install(), { installed: [], skipped: [] });
  assert.equal(c.has(), false);
  assert.deepEqual(b.batches(), [older], "the batch that went in is gone; the late one waits");
  assert.deepEqual(c.batches(), [late]);
  // Given up on: gone an hour after it was published, not before.
  const made = statSync(join(b.dir, "pi-lot-pack/sync/staging/batches", older)).mtimeMs;
  await b.install(undefined, { now: made + HOUR - 1 });
  assert.deepEqual(b.batches(), [older]);
  await b.install(undefined, { now: made + HOUR });
  assert.deepEqual(b.batches(), []);
  // Pi's staging stays, however old; a folder left unpublished goes.
  await stageForPi(b.dir, { targetId: "home", staged: [{ path: PATH, text: text(a1), against: "not this file" }] });
  const unpublished = join(b.dir, "pi-lot-pack/sync/staging/tmp-01a2c0de-0000-4000-8000-000000000000");
  mkdirSync(unpublished);
  await stageForPi(b.dir, { targetId: "home", staged: [] });
  const left = statSync(unpublished).mtimeMs;
  await b.install(undefined, { now: left + HOUR - 1, beforePlace: () => assert.fail("nothing fits") });
  assert.equal(existsSync(unpublished), true);
  await b.install(undefined, { now: left + 10 * HOUR, beforePlace: () => assert.fail("nothing fits") });
  assert.equal(existsSync(unpublished), false);
  assert.ok(existsSync(join(b.dir, "pi-lot-pack/sync/staging/batches")));
  for (const id of ["../../sessions", `${late}/..`, `../batches/${late}`, `x${late}`]) {
    assert.deepEqual(await c.install(id), { installed: [], skipped: [] }, `an id that is not a batch's names none: ${id}`);
    assert.deepEqual(c.batches(), [late]);
  }
  assert.equal(c.has(), false);
  // The id of a fetch that never published.
  assert.deepEqual(await c.install("01a2c0de-0000-4000-8000-00000000beef"), { installed: [], skipped: [] });
});

test("a session from two locations goes in with the lines of both", async () => {
  const { computer } = world(["github", "nas"]);
  const a = computer("a", ["github"]), c = computer("c", ["nas"]), b = computer("b");
  a.write(text(a1, a2));
  c.write(text(a1, c2));
  await a.push();
  await c.push();
  const batch = await b.fetch();
  assert.deepEqual(b.staged(), [], "the fetch before Pi starts stages nothing of Pi's");
  assert.deepEqual(await b.install(batch), { installed: [PATH], skipped: [] });
  assert.equal(b.read(), text(a1, a2, c2));
  // The same session from both: goes in as it is.
  const d = computer("d");
  for (const targetId of ["github", "nas"]) await stageForPi(d.dir, { targetId, staged: [{ path: PATH, text: text(a1, a2), against: null }] });
  assert.deepEqual((await d.install()).installed, [PATH]);
  assert.equal(d.read(), text(a1, a2));
});

test("offline at the start, the sessions Pi staged while it ran still go in, and the fetch's late batch does not", async () => {
  const { computer, urls } = world();
  const a = computer("a"), b = computer("b");
  a.write(text(a1, a2));
  await a.push();
  await b.push();
  rmSync(urls.home, { recursive: true });
  const late = await b.fetch();
  assert.equal(typeof late, "string", "published, but after the time the start waits");
  assert.deepEqual((await b.install()).installed, [PATH]);
  assert.equal(b.read(), text(a1, a2));
  assert.deepEqual(b.batches(), [late]);
});

test("a session only on the location is read once by passes inside Pi while it waits staged, and once more after it went in", async () => {
  const { computer } = world();
  const a = computer("a"), b = computer("b");
  a.write(text(a1, a2));
  await a.push();
  await b.pass(undefined, { stage: true });
  await b.pass(undefined, { stage: true });
  assert.equal(b.gets.count, 1);
  // The fetch before Pi starts reads it again: it stages nothing of its own to wait.
  await b.pass();
  assert.equal(b.gets.count, 2);
  await b.install();
  await b.pass(undefined, { stage: true });
  await b.pass(undefined, { stage: true });
  assert.equal(b.gets.count, 3);
  // Both went on: what this computer lacks waits staged, what the location lacks is pushed; then neither is read.
  a.write(text(a1, a2, a3));
  await a.push();
  b.write(text(a1, a2, c2));
  const both = await b.pass(undefined, { stage: true });
  assert.deepEqual(both.pushed, [PATH]);
  await b.pass(undefined, { stage: true });
  assert.equal(b.gets.count, 4);
  await b.pass();
  assert.equal(b.gets.count, 5, "the fetch before Pi starts reads what waits staged");
  // The location changes again: read again.
  a.write(text(a1, a2, a3, msg("a4", "a3", 6)));
  await a.push();
  await b.pass(undefined, { stage: true });
  assert.equal(b.gets.count, 6);
  // Here a part of what the location has: staged, and read again only where it is not staged.
  await b.install();
  await b.pass(undefined, { stage: true });
  a.write(text(a1, a2, a3, msg("a4", "a3", 6), msg("a5", "a4", 7)));
  await a.push();
  await b.pass(undefined, { stage: true });
  const count = b.gets.count;
  await b.pass(undefined, { stage: true });
  assert.equal(b.gets.count, count);
  await b.pass();
  assert.equal(b.gets.count, count + 1);
});

test("a session that could not be staged is read again at the next pass", async () => {
  const { computer } = world();
  const a = computer("a"), b = computer("b");
  a.write(text(a1, a2));
  await a.push();
  mkdirSync(join(b.dir, "pi-lot-pack/sync"), { recursive: true });
  writeFileSync(join(b.dir, "pi-lot-pack/sync/staging"), "a file where the folder goes");
  await b.pass(undefined, { stage: true });
  await b.pass(undefined, { stage: true });
  assert.equal(b.gets.count, 2);
  // Both went on: what the location lacked is pushed, and what this computer lacks is read again.
  a.write(text(a1, a2, a3));
  await a.push();
  b.write(text(a1, c2));
  assert.deepEqual((await b.pass(undefined, { stage: true })).pushed, [PATH]);
  await b.pass(undefined, { stage: true });
  assert.equal(b.gets.count, 4);
});

test("a folder that is a link takes nothing in, and two staged copies with a line of one id that differs are left staged", async () => {
  const { computer, root } = world();
  const b = computer("b");
  const elsewhere = join(root, "elsewhere");
  mkdirSync(elsewhere);
  mkdirSync(join(b.dir, "sessions"), { recursive: true });
  symlinkSync(elsewhere, join(b.dir, "sessions", FOLDER));
  await stageForPi(b.dir, { targetId: "home", staged: [{ path: PATH, text: text(a1), against: null }] });
  assert.deepEqual((await b.install()).skipped, [{ path: PATH, why: "link" }]);
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.equal(b.staged().length, 1, "it waits");

  const c = computer("c");
  const other = { ...a2, message: { ...a2.message, content: [{ type: "text", text: "else" }] } };
  await stageForPi(c.dir, { targetId: "github", staged: [{ path: PATH, text: text(a1, a2), against: null }] });
  await stageForPi(c.dir, { targetId: "nas", staged: [{ path: PATH, text: text(a1, other), against: null }] });
  assert.deepEqual((await c.install()).skipped, [{ path: PATH, why: "conflict" }]);
  assert.equal(c.has(), false);
  assert.equal(c.staged().length, 2);
});

test("a staged copy that is not what was written is dropped, and a session file that is a link is left alone", async () => {
  const { computer, root } = world();
  const b = computer("b");
  await stageForPi(b.dir, { targetId: "home", staged: [{ path: PATH, text: text(a1), against: null }] });
  const entry = join(b.dir, "pi-lot-pack/sync/staging/pi/home", `${PATH}.json`);
  for (const broken of ["{", JSON.stringify({ against: null, text: "no session" }), JSON.stringify({ against: 7, text: text(a1) }), JSON.stringify({ against: null })]) {
    mkdirSync(dirname(entry), { recursive: true });
    writeFileSync(entry, broken);
    assert.deepEqual(await b.install(), { installed: [], skipped: [{ path: PATH, why: "changed" }] }, broken);
    assert.equal(existsSync(entry), false);
  }
  // A name that is no session's, or no staged session's, is not taken up.
  for (const name of ["notes.txt.json", `${PATH.split("/")[1]}.old1`]) writeFileSync(join(b.dir, "pi-lot-pack/sync/staging/pi/home", FOLDER, name), JSON.stringify({ against: null, text: text(a1) }));
  assert.deepEqual(await b.install(), { installed: [], skipped: [] });
  // A session file that is a folder cannot be read: what is staged for it waits.
  mkdirSync(b.session(), { recursive: true });
  await stageForPi(b.dir, { targetId: "home", staged: [{ path: PATH, text: text(a1), against: null }] });
  assert.deepEqual((await b.install()).skipped, [{ path: PATH, why: "unreadable" }]);
  assert.ok(b.staged().includes(`home/${PATH}.json`), "it waits");
  rmSync(b.session(), { recursive: true });
  rmSync(join(b.dir, "pi-lot-pack/sync/staging/pi"), { recursive: true });
  const target = join(root, "target.jsonl");
  writeFileSync(target, text(a1));
  mkdirSync(join(b.dir, "sessions", FOLDER), { recursive: true });
  symlinkSync(target, b.session());
  await stageForPi(b.dir, { targetId: "home", staged: [{ path: PATH, text: text(a1, a2), against: sha256(readFileSync(target)) }] });
  assert.deepEqual((await b.install()).skipped, [{ path: PATH, why: "link" }]);
  assert.equal(readFileSync(target, "utf8"), text(a1));
});

test("a batch that cannot be published leaves nothing behind", async () => {
  const { computer } = world();
  const b = computer("b");
  mkdirSync(join(b.dir, "pi-lot-pack/sync/staging"), { recursive: true });
  writeFileSync(join(b.dir, "pi-lot-pack/sync/staging/batches"), "a file where the folder goes");
  await assert.rejects(publishBatch(b.dir, [{ targetId: "home", staged: [{ path: PATH, text: text(a1), against: null }] }]));
  assert.deepEqual(readdirSync(join(b.dir, "pi-lot-pack/sync/staging")), ["batches"]);
});

test("a push inside Pi does not wait for another sync: it is busy at once", async (t) => {
  const { computer } = world();
  const b = computer("b");
  b.write(text(a1));
  const release = await holdRunLock(b.dir);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(await atOnce(b.push(), "the push"), "busy");
  t.mock.timers.reset();
  await release();
});

test("the fetch before Pi starts waits for another sync to end, and gives no batch where no location syncs sessions", async () => {
  const { computer, root } = world(["home", "spare"]);
  const a = computer("a", ["home"]), b = computer("b");
  a.write(text(a1));
  await a.push();
  // A repository that syncs no sessions, and a folder here, which cannot.
  const drive = join(root, "drive");
  mkdirSync(drive);
  updateConfig(b.dir, (config) => ({ ...config, targets: { ...config.targets, spare: { ...config.targets.spare, sessions: undefined }, drive: { type: "fs", label: "Drive", options: { folder: drive }, joined: [], sessions: true } } }));
  // A session of B's own, which the fetch pushes where it syncs sessions, and only there.
  const own = `${FOLDER}/2026-11-30T00-00-00-000Z_01a2c0de-0000-7000-8000-000000000002.jsonl`;
  b.write(text(a1).replace(ID, "01a2c0de-0000-7000-8000-000000000002"), own);
  const release = await holdRunLock(b.dir);
  let done = false;
  const fetched = b.fetch().then((batch) => { done = true; return batch; });
  await stays(() => !done, "the fetch waits");
  await release();
  const batch = await fetched;
  assert.notEqual(batch, "busy");
  assert.deepEqual((await b.install(batch)).installed, [PATH]);
  assert.deepEqual(readdirSync(drive), []);
  assert.throws(() => execFileSync("git", ["--git-dir", join(root, "spare.git"), "rev-parse", "--verify", "main"], { stdio: "ignore" }), "nothing in the repository that syncs no sessions");
  updateConfig(b.dir, (config) => ({ ...config, targets: { home: { ...config.targets.home, sessions: undefined }, spare: config.targets.spare } }));
  assert.equal(await b.fetch(), undefined);
});
