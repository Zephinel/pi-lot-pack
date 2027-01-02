// The drivers that come with the extension, held to one contract by one set of tests: what the sync asks of a target is
// the same whatever the target is. Each test runs against a folder target and a Git target (a bare repository in a
// folder of the test, reached by its path, as a remote is).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { atOnce, ends, stays, until } from "../../../test/support/time.mjs";
import { SyncError, writeAll } from "../driver.ts";
import { fsDriver } from "../drivers/fs.ts";
import { gitDriver, knownBranch } from "../drivers/git.ts";

const bytes = (text) => new TextEncoder().encode(text);
const text = (data) => new TextDecoder().decode(data);
const code = async (promise) => { try { await promise; return "none"; } catch (error) { return error instanceof SyncError ? error.code : `not a SyncError: ${error}`; } };

/** Two computers' views of one new, empty target of the kind, each with its own working folder. */
const kinds = {
  folder: () => {
    const root = temporarySync("sync-fs-");
    const options = { folder: join(root, "target") };
    return [0, 1].map((n) => fsDriver.create(options, { folder: join(root, `work${n}`) }));
  },
  git: () => {
    const root = temporarySync("sync-git-");
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
    const options = { url: remote, branch: "main" };
    return [0, 1].map((n) => gitDriver.create(options, { folder: join(root, `work${n}`) }));
  },
};

for (const [kind, make] of Object.entries(kinds)) {
  test(`${kind}: a new target is reachable and lists nothing`, async () => {
    const [target] = make();
    assert.deepEqual(await target.testConnection(), { ok: true });
    assert.deepEqual(await target.list(), []);
    assert.equal(await target.get("a.json"), null);
    assert.equal(target.reliableRev, true);
  });

  test(`${kind}: what is written is read back and listed, with one revision for one content`, async () => {
    const [target] = make();
    const written = await writeAll(target, [{ key: "a.json", bytes: bytes("{}"), expected: null }, { key: "agents/sub/b.md", bytes: bytes("# b"), expected: null }], "test");
    assert.equal(written.error, undefined);
    assert.deepEqual([...written.applied].sort(), ["a.json", "agents/sub/b.md"]);
    const got = await target.get("agents/sub/b.md");
    assert.equal(text(got.bytes), "# b");
    assert.equal(got.rev, written.revs.get("agents/sub/b.md"));
    const listed = (await target.list()).sort((x, y) => x.key.localeCompare(y.key));
    assert.deepEqual(listed.map(({ key, size }) => ({ key, size })), [{ key: "a.json", size: 2 }, { key: "agents/sub/b.md", size: 3 }]);
    assert.equal(listed[0].rev, written.revs.get("a.json"));
    assert.notEqual(listed[0].rev, listed[1].rev);
  });

  test(`${kind}: a write that expects another revision changes nothing and says so`, async () => {
    const [target] = make();
    const first = await writeAll(target, [{ key: "a.json", bytes: bytes("1"), expected: null }], "test");
    const rev = first.revs.get("a.json");
    const stale = await writeAll(target, [{ key: "a.json", bytes: bytes("2"), expected: null }], "test");
    assert.equal(stale.error?.code, "PRECONDITION_FAILED", "a file expected not to be there");
    const wrong = await writeAll(target, [{ key: "a.json", bytes: bytes("2"), expected: "0".repeat(40) }], "test");
    assert.equal(wrong.error?.code, "PRECONDITION_FAILED", "a file expected at another revision");
    assert.equal(text((await target.get("a.json")).bytes), "1");
    const right = await writeAll(target, [{ key: "a.json", bytes: bytes("2"), expected: rev }], "test");
    assert.equal(right.error, undefined);
    assert.equal(text((await target.get("a.json")).bytes), "2");
  });

  test(`${kind}: a file is deleted only at the revision expected`, async () => {
    const [target] = make();
    const rev = (await writeAll(target, [{ key: "a.json", bytes: bytes("1"), expected: null }], "test")).revs.get("a.json");
    assert.equal((await writeAll(target, [{ key: "a.json", bytes: null, expected: "f".repeat(40) }], "test")).error?.code, "PRECONDITION_FAILED");
    assert.equal((await writeAll(target, [{ key: "a.json", bytes: null, expected: rev }], "test")).error, undefined);
    assert.equal(await target.get("a.json"), null);
    assert.deepEqual(await target.list(), []);
  });

  test(`${kind}: another computer's write in between is seen, not overwritten`, async () => {
    const [mine, theirs] = make();
    await writeAll(mine, [{ key: "a.json", bytes: bytes("1"), expected: null }], "test");
    const seen = (await mine.list())[0].rev;
    const changed = await writeAll(theirs, [{ key: "a.json", bytes: bytes("theirs"), expected: seen }], "test");
    assert.equal(changed.error, undefined);
    const late = await writeAll(mine, [{ key: "a.json", bytes: bytes("mine"), expected: seen }, { key: "b.json", bytes: bytes("b"), expected: null }], "test");
    assert.equal(late.error?.code, "PRECONDITION_FAILED");
    assert.equal(text((await mine.get("a.json")).bytes), "theirs");
    if (mine.beginBatch) assert.equal(await mine.get("b.json"), null, "a batch is written whole or not at all");
  });

  test(`${kind}: names in other scripts and with spaces are kept as they are`, async () => {
    const [target] = make();
    await writeAll(target, [{ key: "notes/café menu.md", bytes: bytes("x"), expected: null }], "test");
    assert.deepEqual((await target.list()).map((one) => one.key), ["notes/café menu.md"]);
  });

  test(`${kind}: a stopped call ends as stopped`, async () => {
    const [target] = make();
    const stop = new AbortController();
    stop.abort();
    assert.equal(await code(target.list(undefined, stop.signal)), "CANCELLED");
  });
}

test("folder: the target folder is made at the first write; a link in it is listed and reads as no file; unfinished files are not listed", async () => {
  const root = temporarySync("sync-fs-");
  const folder = join(root, "deep/target");
  const target = fsDriver.create({ folder }, { folder: join(root, "work") });
  assert.deepEqual(await target.testConnection(), { ok: true }, "a folder that can be made is reachable");
  await writeAll(target, [{ key: "a.json", bytes: bytes("1"), expected: null }], "test");
  assert.equal(readFileSync(join(folder, "a.json"), "utf8"), "1");
  writeFileSync(join(root, "outside.txt"), "secret");
  symlinkSync(join(root, "outside.txt"), join(folder, "link.txt"));
  mkdirSync(join(folder, "sub"));
  writeFileSync(join(folder, "sub", ".0b4c2a3e-5d6f-4a1b-9c8d-7e6f5a4b3c2d.sync-1234"), "half");
  // A file of the user's that only looks like one is listed.
  writeFileSync(join(folder, "sub", ".my.sync-notes.md"), "notes");
  assert.deepEqual((await target.list()).map((one) => one.key).sort(), ["a.json", "link.txt", "sub/.my.sync-notes.md"]);
  assert.equal(await target.get("link.txt"), null);
});

test("folder: a link to a folder inside the target leads no write out of it", async () => {
  const root = temporarySync("sync-fs-link-");
  const outside = join(root, "outside");
  mkdirSync(join(root, "target"), { recursive: true });
  mkdirSync(outside);
  symlinkSync(outside, join(root, "target/agents"));
  const target = fsDriver.create({ folder: join(root, "target") }, { folder: join(root, "work") });
  assert.equal(await code(target.put("agents/x.md", bytes("x"), { expected: null })), "BACKEND");
  assert.deepEqual(readdirSync(outside), []);
});

test("git: a link in the repository is listed, and reads as no file", async () => {
  const root = temporarySync("sync-git-link-");
  const remote = join(root, "remote.git");
  const work = join(root, "clone");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  execFileSync("git", ["init", "--quiet", "--initial-branch=main", work]);
  symlinkSync("elsewhere", join(work, "link.md"));
  writeFileSync(join(work, "run.sh"), "echo\n", { mode: 0o755 });
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["-C", work, "add", "."], { env });
  execFileSync("git", ["-C", work, "commit", "--quiet", "-m", "x"], { env });
  execFileSync("git", ["-C", work, "push", "--quiet", remote, "main"], { env });
  const target = gitDriver.create({ url: remote, branch: "main" }, { folder: join(root, "cache") });
  assert.deepEqual((await target.list()).map((one) => one.key).sort(), ["link.md", "run.sh"]);
  assert.equal(await target.get("link.md"), null);
  // A file that runs stays one that runs when it is written again.
  const { rev } = (await target.get("run.sh"));
  await writeAll(target, [{ key: "run.sh", bytes: bytes("echo 2\n"), expected: rev }], "x");
  assert.match(execFileSync("git", ["--git-dir", remote, "ls-tree", "main", "run.sh"]).toString(), /^100755 /);
});

test("git: Git runs with no terminal to ask on, and with this computer's own way to reach a repository by SSH", async () => {
  const root = temporarySync("sync-git-ssh-");
  const said = join(root, "said");
  const ssh = join(root, "my-ssh");
  // A command of the user's own: it says the process group it runs in (the terminal of Pi's group is the one a question
  // would go to), and ends.
  writeFileSync(ssh, `#!/bin/sh\nps -o pgid= -p $$ > ${JSON.stringify(said)}\nexit 1\n`, { mode: 0o755 });
  const before = process.env.GIT_SSH_COMMAND;
  process.env.GIT_SSH_COMMAND = ssh;
  try {
    const target = gitDriver.create({ url: "ssh://example.invalid/repo.git", branch: "main" }, { folder: join(root, "cache") });
    assert.equal((await target.testConnection()).ok, false);
  } finally {
    if (before === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = before;
  }
  const group = execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)]).toString().trim();
  assert.notEqual(readFileSync(said, "utf8").trim(), group);
});

test("git: Git variables of the program that started Pi do not lead the sync to another repository", async () => {
  const root = temporarySync("sync-git-env-");
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  const names = ["GIT_DIR", "GIT_OBJECT_DIRECTORY", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_ALTERNATE_OBJECT_DIRECTORIES"];
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  mkdirSync(join(root, "elsewhere/objects"), { recursive: true });
  Object.assign(process.env, { GIT_DIR: join(root, "elsewhere"), GIT_OBJECT_DIRECTORY: join(root, "elsewhere/objects"), GIT_INDEX_FILE: join(root, "elsewhere/index") });
  try {
    const target = gitDriver.create({ url: remote, branch: "main" }, { folder: join(root, "cache") });
    const written = await writeAll(target, [{ key: "a.json", bytes: bytes("1"), expected: null }], "x");
    assert.equal(written.error, undefined);
  } finally {
    for (const name of names) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name];
  }
  assert.equal(execFileSync("git", ["--git-dir", remote, "show", "main:a.json"]).toString(), "1");
  assert.deepEqual(readdirSync(join(root, "elsewhere/objects")), []);
});

test("folder: options that name no folder are not a target", () => {
  for (const options of [{}, { folder: "" }, { folder: "relative/path" }, { folder: 3 }]) {
    assert.equal(typeof fsDriver.create(options, { folder: "/tmp/x" }), "string", JSON.stringify(options));
  }
});

test("git: a target that cannot be reached says why, and asks nothing", async () => {
  const root = temporarySync("sync-git-");
  const target = gitDriver.create({ url: join(root, "missing.git") }, { folder: join(root, "work") });
  const reached = await target.testConnection();
  assert.equal(reached.ok, false);
  assert.equal(reached.code, "BACKEND");
  for (const options of [{}, { url: "" }, { url: "x", branch: "-bad" }, { url: "-upload-pack=evil" }]) {
    assert.equal(typeof gitDriver.create(options, { folder: root }), "string", JSON.stringify(options));
  }
});

test("git: a URL with a sign-in in it is not a target", () => {
  for (const url of ["https://me:secret@github.com/me/pi.git", "https://token@gitlab.com/me/pi.git"]) {
    assert.equal(typeof gitDriver.create({ url }, { folder: "/tmp/x" }), "string", url);
  }
  assert.equal(typeof gitDriver.create({ url: "ssh://git@nas/pi.git" }, { folder: "/tmp/x" }), "object", "an SSH user is not a sign-in");
});

test("git: a branch that does not take writes (a protected branch, a hook that declines) is its own failure, not a change on another computer", { skip: process.platform === "win32" }, async () => {
  const root = temporarySync("sync-git-");
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  writeFileSync(join(remote, "hooks", "pre-receive"), "#!/bin/sh\necho 'this branch is protected' >&2\nexit 1\n", { mode: 0o755 });
  const target = gitDriver.create({ url: remote, branch: "main" }, { folder: join(root, "work") });
  const written = await writeAll(target, [{ key: "a.json", bytes: bytes("1"), expected: null }], "x");
  assert.equal(written.error?.code, "REJECTED");
  assert.equal(written.applied.size, 0);
});

test("folder: on a network share that is not connected, nothing is read, written or removed, and the target cannot be reached", async () => {
  const root = temporarySync("sync-fs-share-");
  // A folder where the share's mount point would be: a folder of this disk, as an unconnected share leaves it.
  const point = join(root, "Volumes", "share");
  mkdirSync(join(point, "pi"), { recursive: true });
  writeFileSync(join(point, "pi", "a.json"), "{}");
  const target = fsDriver.create({ folder: join(point, "pi"), mount: point }, { folder: join(root, "work") });
  assert.deepEqual(await target.testConnection(), { ok: false, code: "NETWORK" });
  assert.equal(await code(target.list()), "NETWORK");
  assert.equal(await code(target.get("a.json")), "NETWORK");
  assert.equal(await code(target.put("b.json", bytes("{}"))), "NETWORK");
  assert.equal(await code(target.delete("a.json")), "NETWORK");
  assert.deepEqual(readdirSync(join(point, "pi")), ["a.json"]);
  assert.equal(typeof fsDriver.create({ folder: join(point, "pi"), mount: "relative" }, { folder: root }), "string");
});

test("knownBranch stops when its AbortSignal is already aborted or aborts while git runs", { skip: process.platform === "win32" }, async (t) => {
  const root = temporarySync("sync-known-branch-");
  const remote = join(root, "remote.git");
  const work = join(root, "work");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  const target = gitDriver.create({ url: remote, branch: "main" }, { folder: work });
  await target.put("a.json", bytes("{}"), { expected: null });
  assert.equal(await knownBranch(work, "main"), true);

  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(await atOnce(code(knownBranch(work, "main", AbortSignal.abort())), "aborted knownBranch"), "CANCELLED");
  t.mock.timers.reset();

  const bin = join(root, "bin");
  const pidFile = join(root, "git.pid");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho $$ > "${pidFile}"\nexec tail -f /dev/null\n`);
  chmodSync(join(bin, "git"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  let pid;
  const alive = (id) => { try { process.kill(id, 0); return true; } catch { return false; } };
  try {
    const stop = new AbortController();
    let settled = false;
    const reading = knownBranch(work, "main", stop.signal).then(
      () => { settled = true; return "done"; },
      (error) => { settled = true; return error instanceof SyncError ? error.code : String(error); },
    );
    await until(() => existsSync(pidFile) && Number(readFileSync(pidFile, "utf8").trim()) > 0, "fake git started");
    pid = Number(readFileSync(pidFile, "utf8").trim());
    await stays(() => !settled, "knownBranch waits while git runs");
    stop.abort();
    assert.equal(await ends(reading, "cancelled knownBranch"), "CANCELLED");
    await until(() => !alive(pid), "fake git exited on abort");
  } finally {
    process.env.PATH = before;
    if (pid && alive(pid)) process.kill(pid, "SIGKILL");
  }
});
