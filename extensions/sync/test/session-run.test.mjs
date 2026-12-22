// Pi's sessions with a location, as two computers (two agent folders) meet them: a pass of its own, after the items'.
// Each location is a folder here, and a Git repository where the driver decides; both drivers list sessions by folder.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { updateConfig } from "../config.ts";
import { fsDriver } from "../drivers/fs.ts";
import { gitDriver } from "../drivers/git.ts";
import { scanItem } from "../local.ts";
import { removeTarget, syncAll } from "../service.ts";
import { arrivedIn, opened } from "../place.ts";
import { forgetSessionTarget, holdsSessions, sessionsOffered, syncSessions } from "../session-run.ts";
import { onStop } from "../../shared/stop.ts";
import { folderOf } from "../sessions.ts";
import { SyncError } from "../driver.ts";
import { sha256 } from "../local.ts";

/** The message Pi goes on from in a computer's copy of the session. */
const inPi = (computer) => SessionManager.open(computer.session(PATH)).buildSessionContext().messages.at(-1).content[0].text;

const at = (second) => Date.UTC(2026, 11, 1, 0, 0, second);
const T = (second) => new Date(at(second)).toISOString();
const NOW = new Date(at(100));
const CWD = "/work/project";
const FOLDER = folderOf(CWD);
const ID = "01a2c0de-0000-7000-8000-000000000001";
const FILE = `2026-12-01T00-00-00-000Z_${ID}.jsonl`;
const PATH = `${FOLDER}/${FILE}`;
const SESSIONS = "_sync/sessions";
const KEY = `${SESSIONS}/${PATH}`;

const header = (id = ID, cwd = CWD) => ({ type: "session", version: 3, id, timestamp: T(0), cwd });
const msg = (id, parentId, second) => ({ type: "message", id, parentId, timestamp: T(second), message: { role: "user", content: [{ type: "text", text: id }], timestamp: at(second) } });
const text = (...entries) => [header(), ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
const a1 = msg("a1", null, 1), a2 = msg("a2", "a1", 2), a3 = msg("a3", "a2", 3);

/** A location, and computers that sync their sessions with it. */
function world(kind = "fs") {
  const root = temporarySync("sync-sessions-");
  const remote = join(root, kind === "git" ? "remote.git" : "target");
  if (kind === "git") execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  const options = kind === "git" ? { url: remote, branch: "main" } : { folder: remote };
  const computer = (name) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    const driven = (kind === "git" ? gitDriver : fsDriver).create(options, { folder: join(dir, "work") });
    // What the pass reads of the location, and a write that fails, for a test to ask for.
    const counts = { gets: 0, failPut: undefined, failGet: undefined };
    const backend = {
      ...driven,
      get: (...args) => {
        counts.gets++;
        if (counts.failGet === undefined) return driven.get(...args);
        return counts.failGet === null ? Promise.resolve(null) : Promise.reject(counts.failGet);
      },
      put: (...args) => (counts.failPut ? Promise.reject(counts.failPut) : driven.put(...args)),
    };
    const self = {
      dir, backend, counts,
      session: (path) => join(dir, "sessions", ...path.split("/")),
      write: (fileText, path = PATH) => { mkdirSync(dirname(self.session(path)), { recursive: true }); writeFileSync(self.session(path), fileText); },
      read: (path = PATH) => readFileSync(self.session(path), "utf8"),
      sync: (extra = {}) => syncSessions({ choice: true, agentDir: dir, targetId: "home", backend, message: "sessions", ...extra }),
    };
    return self;
  };
  const held = (key = KEY) => (kind === "git"
    ? execFileSync("git", ["--git-dir", remote, "show", `main:${key}`], { encoding: "utf8" })
    : readFileSync(join(remote, ...key.split("/")), "utf8"));
  const keys = () => (kind === "git"
    ? execFileSync("git", ["--git-dir", remote, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8" }).trim().split("\n").filter(Boolean)
    : readdirSync(remote, { recursive: true }).map(String).filter((name) => statSync(join(remote, name)).isFile()));
  return { root, remote, options, computer, held, keys };
}

for (const kind of ["fs", "git"]) {
  test(`${kind}: a session written to a location is listed by its project's folder, and not with another project's`, async () => {
    const { computer } = world(kind);
    const a = computer("a");
    await a.backend.put(KEY, new TextEncoder().encode(text(a1)), { expected: null });
    await a.backend.put(`_sync/sessions/--work-other--/${FILE}`, new TextEncoder().encode("x\n"), { expected: null });
    const listed = await a.backend.list(`_sync/sessions/${FOLDER}`);
    assert.deepEqual(listed.map((one) => one.key), [KEY]);
    // The revision a listing gives is the one a write compares.
    await a.backend.put(KEY, new TextEncoder().encode(text(a1, a2)), { expected: listed[0].rev });
  });

  test(`${kind}: a session here goes to the location, and another computer gets it in its sessions folder`, async () => {
    const { computer, held } = world(kind);
    const [a, b] = [computer("a"), computer("b")];
    a.write(text(a1, a2));
    const pushed = await a.sync();
    assert.deepEqual([pushed.pushed, pushed.error], [[PATH], undefined]);
    assert.equal(held(), text(a1, a2));
    const got = await b.sync();
    assert.deepEqual(got.brought, [{ path: PATH, ahead: true, split: false }]);
    assert.equal(b.read(), text(a1, a2));
    assert.equal(statSync(b.session(PATH)).mtimeMs, at(2), "pi -c takes the newest file: the time is the session's");
    b.counts.gets = 0;
    assert.deepEqual((await b.sync()).brought, []);
    assert.equal(b.counts.gets, 0, "nothing is left to do: not read again");
    // A goes on: its next push has nothing to compare but the new line.
    a.write(text(a1, a2, a3));
    const goneOn = await a.sync();
    assert.deepEqual([goneOn.pushed, goneOn.brought], [[PATH], []], "nothing new for A: nothing written here");
    assert.equal(held(), text(a1, a2, a3));
    assert.deepEqual((await a.sync()).pushed, [], "nothing new: nothing written");
  });

  test(`${kind}: two computers that went on from one session each keep the other's lines`, async () => {
    const { computer, held } = world(kind);
    const [a, b] = [computer("a"), computer("b")];
    a.write(text(a1, a2));
    await a.sync();
    b.write(text(a1, a2));
    b.write(text(a1, a2, msg("b3", "a2", 5)));
    a.write(text(a1, a2, a3));
    // B pushes while A is between reading and writing: A's write is refused, and A reads again.
    let between = false;
    const result = await a.sync({ beforeWrite: async () => { if (!between) { between = true; await b.sync(); } } });
    assert.equal(result.error, undefined);
    const union = text(a1, a2, a3, msg("b3", "a2", 5));
    assert.equal(held(), union);
    assert.deepEqual(result.brought, [{ path: PATH, ahead: true, split: true }]);
    assert.equal(a.read(), union, "the line A lacked is added at the end");
    // B, which wrote its line last, gets A's after it, and goes on from its own.
    assert.deepEqual((await b.sync()).brought, [{ path: PATH, ahead: false, split: false }]);
    assert.equal(inPi(b), "b3");
    assert.equal(inPi(a), "b3");
  });
}

test("Pi writes just before the lines that came are added, and again before they are put right: the passes after it end where Pi went on last, and then nothing changes", async () => {
  const { computer, held } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  await b.sync();
  a.write(text(a1, a2, a3));
  await a.sync();
  const writes = (...entries) => ({ beforePlace: (file) => appendFileSync(file, entries.map((entry) => `${JSON.stringify(entry)}\n`).join("")) });
  await b.sync(writes(msg("b5", "a1", 5)));
  assert.equal(inPi(b), "a3", "the last line is the one that came");
  // Pi writes into the gap once more, in the same branch, then no more.
  await b.sync(writes(msg("b6", "b5", 6)));
  await b.sync();
  assert.equal(inPi(b), "b6");
  await b.sync();
  const [settled, there] = [b.read(), held()];
  assert.deepEqual(await b.sync(), { pushed: [], brought: [], conflicts: [], problems: [] });
  assert.deepEqual([b.read(), held()], [settled, there]);
  await a.sync();
  assert.equal(inPi(a), "b6");
  await a.sync();
  await b.sync();
  assert.deepEqual([b.read(), held()], [settled, there], "the other computer adds nothing of its own");
});

/** What a pass that is cut short leaves: its state as it was when it began to write here. */
const stateOf = (computer) => join(computer.dir, "pi-lot-pack/sync/sessions.json");

test("a pass cut short just after it added lines, while Pi wrote too: the next passes still end where Pi went on last", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  await b.sync();
  a.write(text(a1, a2, a3));
  await a.sync();
  let left;
  await b.sync({ beforePlace: (file) => { left = readFileSync(stateOf(b)); appendFileSync(file, `${JSON.stringify(msg("b5", "a1", 5))}\n`); } });
  writeFileSync(stateOf(b), left);
  assert.equal(inPi(b), "a3");
  await b.sync();
  assert.equal(inPi(b), "b5");
});

test("a pass cut short just after it added lines, and then the user went back and changed only the model: nothing is added to the file", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  await b.sync();
  a.write(text(a1, a2, a3));
  await a.sync();
  for (const meanwhile of [[], [msg("b5", "a1", 5)]]) {
    b.write(text(a1));
    let left;
    await b.sync({ beforePlace: (file) => { left = readFileSync(stateOf(b)); for (const one of meanwhile) appendFileSync(file, `${JSON.stringify(one)}\n`); } });
    writeFileSync(stateOf(b), left);
    appendFileSync(b.session(PATH), `${JSON.stringify({ type: "model_change", id: "k", parentId: "a1", timestamp: new Date(at(9)).toISOString(), provider: "p", modelId: "m" })}\n`);
    const back = b.read();
    await b.sync();
    await b.sync();
    assert.equal(b.read(), back);
  }
});

test("a later session that cannot be written here leaves the one told of before", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  const otherId = "01a2c0de-0000-7000-8000-000000000002";
  const other = `${FOLDER}/2026-12-01T00-00-00-000Z_${otherId}.jsonl`;
  const otherText = (...entries) => [header(otherId, "/work/project"), ...entries].map((e) => JSON.stringify(e)).join("\n") + "\n";
  a.write(text(a1));
  a.write(otherText(a1), other);
  await a.sync();
  await b.sync();
  a.write(text(a1, a2));
  await a.sync();
  await b.sync();
  assert.equal((await arrivedIn(b.dir, FOLDER)).path, PATH);
  a.write(otherText(a1, msg("c9", "a1", 9)), other);
  await a.sync();
  const stopped = await b.sync({ beforePlace: () => { throw new Error("no room"); } });
  assert.deepEqual(stopped.problems, [{ side: "local", path: other, why: "unwritable" }]);
  assert.equal((await arrivedIn(b.dir, FOLDER)).path, PATH);
  await b.sync();
  assert.equal((await arrivedIn(b.dir, FOLDER)).path, other, "it came: the later one is told of");
  await opened(b.dir, other, () => true);
  assert.equal(await arrivedIn(b.dir, FOLDER), undefined, "and not the earlier one again");
});

test("a pass cut short in the middle of a line it added: the next one ends the line, and the session syncs on", async () => {
  const { computer, held } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  await b.sync();
  a.write(text(a1, a2, a3));
  await a.sync();
  let left;
  await b.sync({ beforePlace: () => { left = readFileSync(stateOf(b)); } });
  const whole = b.read();
  writeFileSync(stateOf(b), left);
  writeFileSync(b.session(PATH), whole.slice(0, -40));
  const next = await b.sync();
  assert.deepEqual([next.problems, next.brought.length, b.read()], [[], 1, whole]);
  assert.deepEqual(await b.sync(), { pushed: [], brought: [], conflicts: [], problems: [] });
  // Where Pi wrote after the half line, nothing is written, and it is said.
  writeFileSync(stateOf(b), left);
  const joined = `${whole.slice(0, -40)}${JSON.stringify(msg("b5", "a1", 5))}`;
  writeFileSync(b.session(PATH), joined);
  assert.deepEqual((await b.sync()).problems, [{ side: "local", path: PATH, why: "unfinished" }]);
  assert.equal(b.read(), joined);
  assert.ok(held());
});

test("a session opened while its lines come is told of after, unless that Pi read them", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  await b.sync();
  const opens = () => { const pi = SessionManager.open(b.session(PATH)); return opened(b.dir, PATH, (id) => pi.getEntry(id) !== undefined); };
  await opens();
  a.write(text(a1, a2));
  await a.sync();
  await b.sync({ beforePlace: opens });
  assert.equal((await arrivedIn(b.dir, FOLDER)).end, "a2", "opened just before the lines were there");
  await opens();
  assert.equal(await arrivedIn(b.dir, FOLDER), undefined);
  // Nor is one told of that did not come after all.
  a.write(text(a1, a2, a3));
  await a.sync();
  await b.sync({ beforePlace: (file) => rmSync(file) });
  b.write(text(a1, a2));
  assert.equal(await arrivedIn(b.dir, FOLDER), undefined);
});

test("on one computer alone, where the user went back in the session and changed only the model, nothing is added to its file", async () => {
  const { computer } = world();
  const a = computer("a");
  a.write(text(a1, a2, a3));
  await a.sync();
  const back = text(a1, a2, a3, { type: "model_change", id: "k", parentId: "a1", timestamp: new Date(at(9)).toISOString(), provider: "p", modelId: "m" });
  a.write(back);
  await a.sync();
  await a.sync();
  assert.equal(a.read(), back);
  // Nor when the location is compared for the first time, and has every line.
  await forgetSessionTarget(a.dir, "home");
  await a.sync();
  assert.equal(a.read(), back);
});

test("where the user went back in a session after another computer's lines came, and changed only the model, nothing is added to its file", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  await b.sync();
  a.write(text(a1, a2, a3));
  await a.sync();
  await b.sync();
  assert.equal(inPi(b), "a3");
  appendFileSync(b.session(PATH), `${JSON.stringify({ type: "model_change", id: "k", parentId: "a1", timestamp: new Date(at(9)).toISOString(), provider: "p", modelId: "m" })}\n`);
  const back = b.read();
  await b.sync();
  await b.sync();
  assert.equal(b.read(), back);
});

test("a session file written over on the location by another computer after both compared is merged again at the next pass", async () => {
  const { computer, remote, held } = world();
  const a = computer("a");
  a.write(text(a1));
  await a.sync();
  a.write(text(a1, a2));
  await a.sync();
  // B's write, which compared with the location before A wrote, takes the place of A's: as a folder lets it.
  const file = join(remote, ...KEY.split("/"));
  writeFileSync(`${file}.b`, text(a1, msg("b2", "a1", 5)));
  renameSync(`${file}.b`, file);
  const next = await a.sync();
  assert.deepEqual(next.pushed, [PATH]);
  assert.equal(held(), text(a1, a2, msg("b2", "a1", 5)));
});

test("on a folder location, a session replaced with the same size and time is still read; one Pi only ended with a newline is not written", async () => {
  const { computer, remote, held } = world();
  const a = computer("a");
  a.write(text(a1, a2));
  await a.sync();
  // Replaced, as the sync writes, by a file of the same size and time: its inode differs.
  const file = join(remote, ...KEY.split("/"));
  const { mtime, size } = statSync(file);
  const other = text(a1, msg("x2", "a1", 2));
  assert.equal(other.length, size);
  writeFileSync(`${file}.new`, other);
  utimesSync(`${file}.new`, mtime, mtime);
  renameSync(`${file}.new`, file);
  const merged = await a.sync();
  assert.deepEqual(merged.pushed, [PATH]);
  // Written at one time, the end is the smaller id.
  const union = text(a1, msg("x2", "a1", 2), a2);
  assert.equal(held(), union);
  // Here, Pi ended the last line of a file that lacked it: the same lines, nothing to write.
  const b = computer("b");
  b.write(union.slice(0, -1));
  assert.deepEqual((await b.sync()).problems, [{ side: "local", path: PATH, why: "unfinished" }]);
  appendFileSync(b.session(PATH), "\n");
  const ended = await b.sync();
  assert.deepEqual([ended.pushed, ended.brought, ended.problems], [[], [], []]);
});

test("a session deleted here is not fetched again, and stays on the location", async () => {
  const { computer, keys } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  b.write(text(a1, a2));
  await b.sync();
  rmSync(a.session(PATH));
  const after = await a.sync();
  assert.deepEqual(after.brought, [], "deleted here: not fetched, though the location has more of it");
  assert.ok(keys().includes(join(...KEY.split("/"))), "the location keeps it");
  assert.deepEqual((await a.sync()).brought, [], "and it stays deleted");
});

test("a pass of one project's folder neither pushes another project's sessions nor takes them for deleted", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  const otherId = "01a2c0de-0000-7000-8000-000000000002";
  const other = `--work-other--/2026-12-01T00-00-00-000Z_${otherId}.jsonl`;
  const otherText = (...entries) => [header(otherId, "/work/other"), ...entries].map((e) => JSON.stringify(e)).join("\n") + "\n";
  a.write(text(a1));
  a.write(otherText(a1), other);
  assert.deepEqual((await a.sync({ folders: [FOLDER] })).pushed, [PATH]);
  await a.sync();
  b.write(otherText(a1, a2), other);
  await b.sync();
  // The other project's session is in its folder, which this pass neither reads here nor lists there.
  assert.deepEqual((await a.sync({ folders: [FOLDER] })).brought, []);
  assert.deepEqual((await a.sync()).brought.map((one) => one.path), [other]);
});

test("a session not chosen is neither pushed nor fetched, is not taken for deleted, and syncs once chosen again", async () => {
  const { computer, keys } = world();
  const [a, b] = [computer("a"), computer("b")];
  const otherId = "01a2c0de-0000-7000-8000-000000000002";
  const other = `--work-other--/2026-12-01T00-00-00-000Z_${otherId}.jsonl`;
  const otherText = (...entries) => [header(otherId, "/work/other"), ...entries].map((e) => JSON.stringify(e)).join("\n") + "\n";
  a.write(text(a1));
  a.write(otherText(a1), other);
  const onlyThis = { folders: [], files: [PATH] };
  assert.deepEqual((await a.sync({ choice: onlyThis })).pushed, [PATH]);
  assert.equal(keys().some((key) => key.endsWith(other)), false, "the session not chosen stays on this computer");
  // B has more of A's chosen session and a session of its own in the other project.
  await b.sync();
  b.write(text(a1, a2));
  const third = `--work-other--/2026-12-01T00-00-00-000Z_01a2c0de-0000-7000-8000-000000000003.jsonl`;
  b.write([header("01a2c0de-0000-7000-8000-000000000003", "/work/other"), a1].map((e) => JSON.stringify(e)).join("\n") + "\n", third);
  await b.sync();
  assert.deepEqual((await a.sync({ choice: onlyThis })).brought.map((one) => one.path), [PATH], "only the chosen session is fetched");
  // Chosen again, as its whole project: the session that stayed here is pushed, and B's new one in that project is fetched.
  const all = await a.sync({ choice: { folders: ["--work-other--"], files: [] } });
  assert.deepEqual([all.pushed, all.brought.map((one) => one.path)], [[other], [third]]);
});

test("a session that came is taken for deleted only once it is gone from here", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  assert.equal((await b.sync()).brought.length, 1);
  a.write(text(a1, a2));
  await a.sync();
  assert.equal((await b.sync()).brought.length, 1, "still taken");
  rmSync(b.session(PATH));
  assert.deepEqual([(await b.sync()).brought, (await b.sync()).brought], [[], []], "deleted here after it came: not taken again");
});

test("an id with two different lines is a conflict: neither copy changes", async () => {
  const { computer, held } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  b.write(text({ ...a1, message: { ...a1.message, content: [{ type: "text", text: "other" }] } }));
  const result = await b.sync();
  assert.deepEqual([result.conflicts, result.pushed, result.brought], [[PATH], [], []]);
  assert.equal(held(), text(a1));
});

test("a name on the location that is no session's, and a session filed under another name, are left alone", async () => {
  const { computer, remote } = world();
  const a = computer("a");
  const put = (key, body) => { mkdirSync(dirname(join(remote, key)), { recursive: true }); writeFileSync(join(remote, key), body); };
  put(`_sync/sessions/${FOLDER}/notes.txt`, "x");
  put(`_sync/sessions/${FOLDER}/sub/${FILE}`, text(a1));
  put(`_sync/sessions/--work-other--/${FILE}`, text(a1));
  const result = await a.sync();
  assert.deepEqual(result.brought, []);
  assert.deepEqual(result.problems, [{ side: "remote", path: `--work-other--/${FILE}`, why: "name" }]);
});

test("a folder of sessions that is a link is not read, and its sessions are not taken for deleted", async () => {
  const { computer, root } = world();
  const a = computer("a");
  a.write(text(a1));
  await a.sync();
  const elsewhere = join(root, "elsewhere");
  renameSync(dirname(a.session(PATH)), elsewhere);
  symlinkSync(elsewhere, dirname(a.session(PATH)));
  const b = computer("b");
  b.write(text(a1, a2));
  await b.sync();
  const linked = await a.sync();
  assert.deepEqual([linked.problems, linked.brought], [[{ side: "local", path: FOLDER, why: "link" }], []], "not read: neither fetched nor deleted");
  // A session file that is a link is not read either.
  rmSync(dirname(a.session(PATH)));
  mkdirSync(dirname(a.session(PATH)));
  symlinkSync(join(elsewhere, FILE), a.session(PATH));
  assert.deepEqual((await a.sync()).problems, [{ side: "local", path: PATH, why: "link" }]);
  // A folder again: what it lacks is fetched, so it was not taken for deleted.
  rmSync(dirname(a.session(PATH)), { recursive: true });
  renameSync(elsewhere, dirname(a.session(PATH)));
  assert.deepEqual((await a.sync()).brought.map((one) => one.path), [PATH]);
});

test("Pi's sessions folder is never read or written as an item, also through a link in another item", async () => {
  const { computer } = world();
  const a = computer("a");
  a.write(text(a1));
  mkdirSync(join(a.dir, "notes"));
  symlinkSync(join(a.dir, "sessions"), join(a.dir, "notes", "all"));
  const linked = await scanItem(a.dir, { id: "notes", path: "notes", key: "notes", kind: "folder" });
  assert.deepEqual([[...linked.files.keys()], linked.problems], [[], [{ path: "notes/all", why: "sessions" }]]);
  const direct = await scanItem(a.dir, { id: "s", path: "sessions", key: "sessions", kind: "folder" });
  assert.deepEqual([[...direct.files.keys()], direct.problems], [[], [{ path: "sessions", why: "sessions" }]]);
});

test("sessions are offered on a Git repository and on a network share that is connected, not on a folder here", async () => {
  const share = { source: "//me@nas/pi", point: "/Volumes/pi", type: "smbfs" };
  const mounts = (...list) => async () => list;
  assert.equal(await sessionsOffered({ type: "git", options: { url: "x" } }, mounts()), true);
  assert.equal(await sessionsOffered({ type: "fs", options: { folder: "/Volumes/pi/sync", mount: "/Volumes/pi", share: true } }, mounts(share)), true);
  assert.equal(await sessionsOffered({ type: "fs", options: { folder: "/Volumes/pi/sync", mount: "/Volumes/pi", share: true } }, mounts()), false, "not connected");
  assert.equal(await sessionsOffered({ type: "fs", options: { folder: "/Users/me/sync" } }, mounts(share)), false, "a folder here");
  // A drive here, though it has a mount point.
  assert.equal(await sessionsOffered({ type: "fs", options: { folder: "/Volumes/usb/sync", mount: "/Volumes/usb" } }, mounts(share)), false);
  assert.equal(await sessionsOffered({ type: "webdav", options: { folder: "/Volumes/pi/sync", mount: "/Volumes/pi", share: true } }, mounts(share)), false, "another kind of location");
  assert.equal(await sessionsOffered({ type: "fs", options: { folder: 7, mount: "/Volumes/pi", share: true } }, mounts(share)), false);
  assert.equal(await sessionsOffered({ type: "fs", options: { folder: "/Volumes/pi/sync", mount: 7, share: true } }, mounts(share)), false);
  // A mount table slow to read is read only until the sync is stopped.
  const stop = new AbortController();
  const asked = sessionsOffered({ type: "fs", options: { folder: "/Volumes/pi/sync", mount: "/Volumes/pi", share: true } }, (signal) => new Promise((done) => { onStop(signal, () => done([])); }), stop.signal);
  stop.abort();
  assert.equal(await asked, false);
});

test("a sync puts sessions on a location only once this computer agreed, and leaves the items' base and pending items alone", async () => {
  const { computer, options, keys } = world("git");
  const a = computer("a");
  a.write(text(a1));
  a.write(JSON.stringify({ theme: "dark" }), "../settings.json");
  const pending = [{ id: "settings", path: "settings.json", kind: "file" }];
  updateConfig(a.dir, (config) => ({ ...config, targets: { home: { type: "git", label: "Home", options, joined: [], pending } } }));
  const sync = () => syncAll(a.dir, { now: NOW, message: "sync" });
  const [first] = await sync();
  assert.equal(first.sessions, undefined);
  assert.ok(!keys().some((key) => key.startsWith("_sync/sessions")), "nothing before the yes");
  updateConfig(a.dir, (config) => ({ ...config, targets: { home: { ...config.targets.home, sessions: true } } }));
  const items = readFileSync(join(a.dir, "pi-lot-pack/sync/state.json"), "utf8");
  const settings = readFileSync(join(a.dir, "pi-lot-pack/sync.json"), "utf8");
  const [second] = await sync();
  assert.deepEqual(second.sessions.pushed, [PATH]);
  assert.ok(keys().includes(KEY));
  assert.ok(!keys().some((key) => key.startsWith("sessions/")), "never as files of an item");
  assert.equal(readFileSync(join(a.dir, "pi-lot-pack/sync/state.json"), "utf8"), items);
  assert.equal(readFileSync(join(a.dir, "pi-lot-pack/sync.json"), "utf8"), settings);
});

test("a session neither side changed is not read again; one changed on either side is", async () => {
  const { computer, remote } = world();
  const a = computer("a");
  a.write(text(a1));
  await a.sync();
  a.counts.gets = 0;
  await a.sync();
  assert.equal(a.counts.gets, 0, "nothing changed: nothing read");
  a.write(text(a1, a2));
  await a.sync();
  assert.equal(a.counts.gets, 1, "changed here");
  a.counts.gets = 0;
  await a.sync();
  assert.equal(a.counts.gets, 0, "what this computer pushed is what it agrees with");
  const file = join(remote, ...KEY.split("/"));
  writeFileSync(`${file}.b`, text(a1, a2, a3));
  renameSync(`${file}.b`, file);
  const pulled = await a.sync();
  assert.equal(a.counts.gets, 1, "changed there");
  assert.deepEqual(pulled.pushed, [], "nothing new for the location: nothing written");
  assert.deepEqual(pulled.brought, [{ path: PATH, ahead: true, split: false }]);
  // Pi can have written while the lines were added: the next pass compares once more, and the one after does not.
  a.counts.gets = 0;
  await a.sync();
  await a.sync();
  assert.equal(a.counts.gets, 1);
});

test("a session both sides added to is read again at the next pass, as Pi can have written here meanwhile", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  b.write(text(a1, msg("b2", "a1", 5)));
  await b.sync();
  a.write(text(a1, a2));
  const both = await a.sync();
  assert.deepEqual([both.pushed, both.brought.length], [[PATH], 1]);
  a.counts.gets = 0;
  await a.sync();
  assert.equal(a.counts.gets, 1);
});

test("a location forgotten by this computer is read again whole at its next pass", async () => {
  const { computer, options } = world("git");
  const a = computer("a");
  updateConfig(a.dir, (config) => ({ ...config, targets: { home: { type: "git", label: "Home", options, joined: [], sessions: true } } }));
  a.write(text(a1));
  await a.sync();
  a.counts.gets = 0;
  await a.sync();
  assert.equal(a.counts.gets, 0);
  // What this computer deleted stays deleted when it forgets a location.
  const otherFile = `${FOLDER}/2026-12-01T00-00-00-000Z_${ID.replace(/1$/, "3")}.jsonl`;
  a.write([header(ID.replace(/1$/, "3")), a1].map((e) => JSON.stringify(e)).join("\n") + "\n", otherFile);
  await a.sync();
  rmSync(a.session(otherFile));
  await a.sync();
  a.counts.gets = 0;
  assert.equal(await removeTarget(a.dir, "home"), "removed");
  const again = await a.sync();
  assert.equal(a.counts.gets, 1);
  assert.deepEqual(again.brought, []);
});

test("a write the location refuses is said, nothing is taken as pushed, and the next pass pushes it", async () => {
  const { computer, keys } = world();
  const a = computer("a");
  a.write(text(a1));
  a.counts.failPut = new SyncError("NETWORK");
  const failed = await a.sync();
  assert.deepEqual([failed.error, failed.pushed], ["NETWORK", []]);
  a.counts.failPut = undefined;
  assert.deepEqual((await a.sync()).pushed, [PATH]);
  assert.ok(keys().includes(join(...KEY.split("/"))));
});

test("a sessions folder that is not there has no sessions, and those seen before were deleted; one that cannot be reached is not read", async () => {
  const { computer, root } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  b.write(text(a1, a2));
  await b.sync();
  // Reached through a link to nothing (a drive not connected): not read, so nothing was deleted.
  renameSync(join(a.dir, "sessions"), join(root, "kept"));
  symlinkSync(join(root, "gone"), join(a.dir, "sessions"));
  const unreachable = await a.sync();
  assert.deepEqual([unreachable.problems, unreachable.brought], [[{ side: "local", path: "", why: "unreadable" }], []]);
  rmSync(join(a.dir, "sessions"));
  renameSync(join(root, "kept"), join(a.dir, "sessions"));
  assert.deepEqual((await a.sync()).brought.map((one) => one.path), [PATH], "not taken for deleted");
  // Not there at all: deleted.
  rmSync(join(a.dir, "sessions"), { recursive: true });
  assert.deepEqual((await a.sync()).brought, []);
  assert.deepEqual((await a.sync()).brought, [], "and it stays deleted");
});

test("a state that cannot be read is no state: nothing counts as deleted", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  b.write(text(a1, a2));
  await b.sync();
  writeFileSync(join(a.dir, "pi-lot-pack/sync/sessions.json"), "{ not json");
  rmSync(a.session(PATH));
  assert.deepEqual((await a.sync()).brought.map((one) => one.path), [PATH]);
  // Another version, not a state, or a state whose entries are not what was written: they match nothing.
  for (const other of [{ v: 1, deleted: [PATH] }, [PATH], null, { v: 2, deleted: "x", targets: { home: { [PATH]: { rev: 7 } } } }]) {
    a.write(text(a1));
    writeFileSync(join(a.dir, "pi-lot-pack/sync/sessions.json"), JSON.stringify(other));
    assert.deepEqual((await a.sync()).brought.map((one) => one.path), [PATH], JSON.stringify(other));
  }
});

test("what is in the sessions folder but is no session of Pi's own is left alone, without a word", async () => {
  const { computer } = world();
  const a = computer("a");
  a.write(text(a1));
  writeFileSync(join(a.dir, "sessions", ".DS_Store"), "x");
  a.write("x", `${FOLDER}/notes.txt`);
  a.write(text(a1), `${FOLDER}/${FILE.replace(".jsonl", "")}/run-0/session.jsonl`);
  mkdirSync(join(a.dir, "sessions", FOLDER, `2026-12-01T00-00-00-000Z_${ID.replace("1", "2")}.jsonl`));
  const result = await a.sync();
  assert.deepEqual([result.pushed, result.problems], [[PATH], []]);
});

test("a session pass that fails is said apart, and the items' sync with the location keeps its result", async () => {
  const { computer, options } = world("git");
  const a = computer("a");
  a.write(text(a1));
  updateConfig(a.dir, (config) => ({ ...config, targets: { home: { type: "git", label: "Home", options, joined: [], sessions: true } } }));
  // Its state cannot be written: a folder has its name.
  mkdirSync(join(a.dir, "pi-lot-pack/sync/sessions.json/x"), { recursive: true });
  const [outcome] = await syncAll(a.dir, { now: NOW, message: "sync" });
  assert.equal(outcome.error, undefined);
  assert.ok(outcome.result);
  assert.deepEqual(outcome.sessions, { pushed: [], brought: [], conflicts: [], problems: [], error: "BACKEND" });
});

test("on a folder location a session's revision is its size, time and inode, the same in a listing, a read and a write", async () => {
  const { computer, remote } = world();
  const { backend } = computer("a");
  const bytes = new TextEncoder().encode(text(a1));
  const { rev } = await backend.put(KEY, bytes, { expected: null });
  assert.notEqual(rev, sha256(bytes));
  const file = join(remote, ...KEY.split("/"));
  const stats = statSync(file, { bigint: true });
  assert.equal(rev, `${stats.size}:${stats.mtimeNs}:${stats.ino}`);
  assert.deepEqual((await backend.list(SESSIONS)).map((one) => one.rev), [rev]);
  assert.equal((await backend.get(KEY)).rev, rev);
  // Another file's revision is still its content's hash.
  const other = await backend.put("notes.md", bytes, { expected: null });
  assert.equal(other.rev, sha256(bytes));
  // The same content written again is another file: another revision, and the old one is refused.
  const again = await backend.put(KEY, bytes, { expected: rev });
  assert.notEqual(again.rev, rev);
  await assert.rejects(backend.put(KEY, bytes, { expected: rev }), { code: "PRECONDITION_FAILED" });
  await assert.rejects(backend.put(KEY, bytes, { expected: null }), { code: "PRECONDITION_FAILED" });
  // Not there, or a link: no file.
  assert.equal(await backend.get(`${SESSIONS}/${FOLDER}/2026-12-01T00-00-00-000Z_none.jsonl`), null);
  rmSync(file);
  symlinkSync(join(remote, "notes.md"), file);
  assert.equal(await backend.get(KEY), null);
  await assert.rejects(backend.put(KEY, bytes, { expected: null }), { code: "PRECONDITION_FAILED" });
  await backend.put(KEY, new TextEncoder().encode(text(a1, a2)), { expected: "link" });
  assert.equal(readFileSync(join(remote, "notes.md"), "utf8"), text(a1), "the link is replaced, not what it leads to");
  assert.equal(readFileSync(file, "utf8"), text(a1, a2));
});

test("a session the location lists but cannot give is said, and read again at the next pass", async () => {
  const { computer, held } = world();
  const a = computer("a");
  a.write(text(a1));
  await a.sync();
  a.write(text(a1, a2));
  for (const failure of [null, new SyncError("BACKEND")]) {
    a.counts.failGet = failure;
    const failed = await a.sync();
    assert.deepEqual([failed.problems, failed.pushed], [[{ side: "remote", path: PATH, why: "unreadable" }], []]);
  }
  // A failure of the location itself stops the pass.
  a.counts.failGet = new SyncError("NETWORK");
  await assert.rejects(a.sync(), { code: "NETWORK" });
  a.counts.failGet = undefined;
  assert.deepEqual((await a.sync()).pushed, [PATH]);
  assert.equal(held(), text(a1, a2));
});

test("a sessions folder, or a folder in it, that this computer cannot read is said, and nothing in it is taken for deleted", { skip: process.getuid?.() === 0 && "root reads every folder" }, async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  b.write(text(a1, a2));
  await b.sync();
  const fetchedWith = async (folder, options) => {
    chmodSync(folder, 0o000);
    try { return await a.sync(options); } finally { chmodSync(folder, 0o755); }
  };
  const root = join(a.dir, "sessions");
  const whole = await fetchedWith(root);
  assert.deepEqual([whole.problems, whole.brought], [[{ side: "local", path: "", why: "unreadable" }], []]);
  const one = await fetchedWith(root, { folders: [FOLDER] });
  assert.deepEqual([one.problems, one.brought], [[{ side: "local", path: FOLDER, why: "unreadable" }], []]);
  const inside = await fetchedWith(dirname(a.session(PATH)));
  assert.deepEqual([inside.problems, inside.brought], [[{ side: "local", path: FOLDER, why: "unreadable" }], []]);
  // A session file that cannot be read.
  const file = await fetchedWith(a.session(PATH));
  assert.deepEqual([file.problems, file.brought, file.pushed], [[{ side: "local", path: PATH, why: "unreadable" }], [], []]);
  // Readable again, nothing was taken for deleted.
  assert.deepEqual((await a.sync()).brought.map((x) => x.path), [PATH]);
});

test("a folder of a project asked for that is not there has no sessions, and those seen in it were deleted", async () => {
  const { computer } = world();
  const [a, b] = [computer("a"), computer("b")];
  a.write(text(a1));
  await a.sync();
  b.write(text(a1, a2));
  await b.sync();
  rmSync(dirname(a.session(PATH)), { recursive: true });
  const gone = await a.sync({ folders: [FOLDER] });
  assert.deepEqual([gone.problems, gone.brought], [[], []]);
});

test("a session the location lost is put there again", async () => {
  const { computer, remote, held } = world();
  const a = computer("a");
  a.write(text(a1));
  await a.sync();
  rmSync(join(remote, ...KEY.split("/")));
  assert.deepEqual((await a.sync()).pushed, [PATH]);
  assert.equal(held(), text(a1));
});

test("on a folder location, a session that cannot be read or compared fails with what the folder said", { skip: process.getuid?.() === 0 && "root reads every file" }, async () => {
  const { computer, remote } = world();
  const { backend } = computer("a");
  const bytes = new TextEncoder().encode(text(a1));
  const { rev } = await backend.put(KEY, bytes, { expected: null });
  const file = join(remote, ...KEY.split("/"));
  chmodSync(file, 0o000);
  try { await assert.rejects(backend.get(KEY), { code: "AUTH_FAILED" }); } finally { chmodSync(file, 0o644); }
  chmodSync(dirname(file), 0o600);
  try { await assert.rejects(backend.put(KEY, bytes, { expected: rev }), { code: "AUTH_FAILED" }); } finally { chmodSync(dirname(file), 0o755); }
});

test("a session here written over in place with the same size is read again, by its time", async () => {
  const { computer } = world();
  const a = computer("a");
  a.write(text(a1));
  await a.sync();
  const changed = text({ ...a1, message: { ...a1.message, content: [{ type: "text", text: "zz" }] } });
  assert.equal(changed.length, text(a1).length);
  writeFileSync(a.session(PATH), changed);
  utimesSync(a.session(PATH), new Date(at(50)), new Date(at(50)));
  assert.deepEqual((await a.sync()).conflicts, [PATH]);
});

test("a folder holds sessions when it was added as a network share, connected now or not, and syncs them only while connected; a drive or a folder on this computer never", async () => {
  const mounts = async () => [{ point: "/Volumes/nas", source: "//server/nas" }];
  const none = async () => [];
  const nas = { type: "fs", options: { folder: "/Volumes/nas/pi", mount: "/Volumes/nas", share: true } };
  const usb = { type: "fs", options: { folder: "/Volumes/usb/pi", mount: "/Volumes/usb" } };
  const here = { type: "fs", options: { folder: "/home/me/pi" } };
  assert.deepEqual([holdsSessions(nas), holdsSessions(usb), holdsSessions(here), holdsSessions({ type: "git", options: { url: "x", branch: "main" } })], [true, false, false, true]);
  assert.deepEqual([await sessionsOffered(nas, mounts), await sessionsOffered(nas, none)], [true, false], "the share syncs them only while connected");
  // A drive mounted where a share was: not a share, however it is mounted now.
  assert.equal(await sessionsOffered(usb, async () => [{ point: "/Volumes/usb", source: "//server/usb" }]), false);
});
