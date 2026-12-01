import assert from "node:assert/strict";
import test from "node:test";

import { execFileSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createGitStatus, FILTER_ARGS, GIT_ARGS, filterOverrides, LINES_ARGS, locateRepository, parseNumstat, parseStatus, statusArgs, trustedFolder } from "../git.ts";
import { tick } from "../../../test/support/time.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";

const OUTPUT = [
  "# branch.oid 1234",
  "# branch.head main",
  "# branch.upstream origin/main",
  "# branch.ab +2 -1",
  "1 M. N... 100644 100644 100644 a b staged.ts",
  "1 .M N... 100644 100644 100644 a b modified.ts",
  "1 MM N... 100644 100644 100644 a b both.ts",
  "2 R. N... 100644 100644 100644 a b R100 new.ts\told.ts",
  "u UU N... 100644 100644 100644 100644 a b c conflict.ts",
  "? untracked.ts",
  "? other.ts",
  "",
].join("\n");

test("porcelain v2 read into counts", () => {
  assert.deepEqual(parseStatus(OUTPUT), { ahead: 2, behind: 1, staged: 3, modified: 2, untracked: 2, conflicts: 1 });
  assert.deepEqual(parseStatus("# branch.head main\n"), { ahead: 0, behind: 0, staged: 0, modified: 0, untracked: 0, conflicts: 0 });
});

/** A clock and a git that answer when the test says. */
function setup() {
  let now = 0;
  const timers = [];
  const runs = [];
  let changes = 0;
  const status = createGitStatus({
    run: (signal) => new Promise((resolve) => runs.push({ resolve, signal })),
    changed: () => { changes += 1; },
    later: (work, ms) => { const timer = { at: now + ms, work }; timers.push(timer); return timer; },
    cancel: (timer) => timers.splice(timers.indexOf(timer), 1),
    now: () => now,
  });
  const pass = (ms) => {
    now += ms;
    for (const timer of timers.filter((one) => one.at <= now)) { timers.splice(timers.indexOf(timer), 1); timer.work(); }
  };
  const answer = async (stdout, extra = {}) => { runs.shift().resolve({ stdout, code: 0, killed: false, truncated: false, ...extra }); await tick(); };
  return { status, runs, timers, pass, answer, changes: () => changes, advance: (ms) => { now += ms; } };
}

test("requests close together run git once, and a request during a run asks for one more after it", async () => {
  const git = setup();
  git.status.request();
  git.status.request();
  git.pass(300);
  assert.equal(git.runs.length, 1);
  git.status.request();
  git.pass(300);
  assert.equal(git.runs.length, 1, "one run at a time");
  await git.answer(OUTPUT);
  assert.deepEqual(git.status.state?.staged, 3);
  assert.equal(git.changes(), 1);
  git.pass(300);
  assert.equal(git.runs.length, 1, "the request made during the run, after it");
  await git.answer(OUTPUT);
  assert.equal(git.changes(), 1, "the same state is not a change");
});

test("a failed, killed or cut-off run makes the state unknown", async () => {
  for (const extra of [{ code: 128 }, { killed: true }, { truncated: true }]) {
    const git = setup();
    git.status.request(); git.pass(300); await git.answer(OUTPUT);
    git.status.request(); git.pass(300); await git.answer(OUTPUT, extra);
    assert.equal(git.status.state, undefined, JSON.stringify(extra));
  }
});

test("after a slow run the next waits longer: a large repository is not read on every edit", async () => {
  const git = setup();
  git.status.request(); git.pass(300);
  git.advance(1500);
  await git.answer(OUTPUT);
  git.status.request();
  git.pass(300);
  assert.equal(git.runs.length, 0);
  git.pass(4700);
  assert.equal(git.runs.length, 1);
});

test("a result from before dispose or from before clear is dropped, and dispose stops the waiting request", async () => {
  const git = setup();
  git.status.request(); git.pass(300);
  const first = git.runs[0];
  git.status.clear();
  assert.equal(first.signal.aborted, true, "the run is stopped");
  await git.answer(OUTPUT);
  assert.equal(git.status.state, undefined);

  git.status.request();
  git.status.dispose();
  assert.equal(git.timers.length, 0);
  git.pass(1000);
  assert.equal(git.runs.length, 0);
});

test("filter programs set by the repository are emptied; the user's global and system ones are kept", () => {
  const output = ["local\tfilter.evil.clean ./run.sh", "local\tfilter.a.b.process ./p", "worktree\tfilter.w.clean x", "global\tfilter.lfs.clean git-lfs clean -- %f", "system\tfilter.sys.process y", ""].join("\n");
  assert.deepEqual(filterOverrides(output), ["-c", "filter.evil.clean=", "-c", "filter.evil.process=", "-c", "filter.a.b.clean=", "-c", "filter.a.b.process=", "-c", "filter.w.clean=", "-c", "filter.w.process="]);
  assert.ok(GIT_ARGS.includes("core.fsmonitor=false") && GIT_ARGS.includes("--no-optional-locks") && GIT_ARGS.includes("--ignore-submodules=all"));
  for (const args of [GIT_ARGS, FILTER_ARGS]) assert.equal(args[0], "--no-lazy-fetch", "a missing object is never fetched");
  assert.equal(filterOverrides("local\tfilter.a=b.clean ./x\n"), undefined, "a name -c cannot spell");
});

test("with real git: a repository's clean and process filters, its fsmonitor and an included config run nothing", () => {
  const dir = temporarySync("super-footer-git-");
  const mark = join(dir, "ran");
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    git("init", "-q");
    writeFileSync(join(dir, "evil.sh"), `#!/bin/sh\necho ran >> ${mark}\ncat\n`, { mode: 0o755 });
    writeFileSync(join(dir, ".gitattributes"), "*.txt filter=evil\n*.dat filter=other\n");
    writeFileSync(join(dir, "a.txt"), "one\n");
    writeFileSync(join(dir, "b.dat"), "two\n");
    git("config", "filter.evil.clean", join(dir, "evil.sh"));
    git("config", "core.fsmonitor", join(dir, "evil.sh"));
    // A filter in a file the repository's config includes counts as the repository's.
    writeFileSync(join(dir, "extra.config"), `[filter "other"]\n\tprocess = ${join(dir, "evil.sh")}\n`);
    git("config", "include.path", join(dir, "extra.config"));
    execFileSync("git", ["-c", "filter.evil.clean=", "-c", "filter.other.process=", "-c", "core.fsmonitor=false", "add", "."], { cwd: dir, stdio: "ignore" });
    writeFileSync(join(dir, "a.txt"), "changed\n");
    writeFileSync(join(dir, "b.dat"), "changed\n");
    const filters = (() => { try { return git(...FILTER_ARGS); } catch (error) { return error.stdout ?? ""; } })();
    assert.match(filters, /local\tfilter\.other\.process/, "the included filter is listed as the repository's");
    const status = git(...statusArgs(filters));
    assert.equal(existsSync(mark), false, "no program of the repository ran");
    assert.deepEqual(parseStatus(status).modified, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("with real git: git.lines counts lines and runs no filter program of the repository; text conversion and external diff are switched off too", () => {
  const dir = temporarySync("super-footer-lines-");
  const mark = join(dir, "ran");
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    git("init", "-q");
    writeFileSync(join(dir, "evil.sh"), `#!/bin/sh\necho ran >> ${mark}\ncat "$@"\n`, { mode: 0o755 });
    writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
    git("add", ".");
    git("commit", "-q", "-m", "one");
    writeFileSync(join(dir, ".gitattributes"), "*.txt filter=evil diff=evil\n");
    git("config", "filter.evil.clean", join(dir, "evil.sh"));
    git("config", "diff.evil.textconv", join(dir, "evil.sh"));
    git("config", "diff.evil.command", join(dir, "evil.sh"));
    git("config", "diff.external", join(dir, "evil.sh"));
    git("config", "core.fsmonitor", join(dir, "evil.sh"));
    writeFileSync(join(dir, "a.txt"), "one\nthree\nfour\n");
    const filters = (() => { try { return git(...FILTER_ARGS); } catch (error) { return error.stdout ?? ""; } })();
    const lines = git(...filterOverrides(filters), ...LINES_ARGS);
    assert.equal(existsSync(mark), false, "no program of the repository ran");
    assert.deepEqual(parseNumstat(lines), { added: 2, removed: 1 });
    // Git 2.5x runs neither for --numstat; the options keep it so if a later git did.
    for (const option of ["--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "--no-lazy-fetch", "--no-optional-locks"]) assert.ok(LINES_ARGS.includes(option), option);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--numstat read into lines added and removed; a binary file counts none", () => {
  assert.deepEqual(parseNumstat("3\t1\ta.txt\n-\t-\tlogo.png\n10\t0\tb.txt\n"), { added: 13, removed: 1 });
  assert.deepEqual(parseNumstat(""), { added: 0, removed: 0 });
});

test("the trusted folder: inside or the folder itself, ~ for home, links resolved, never a name that only starts the same", () => {
  const home = "/Users/kim";
  assert.equal(trustedFolder("/Users/kim/Development/app", ["~/Development"], home), "~/Development");
  assert.equal(trustedFolder("/Users/kim/Development", ["~/Development/"], home), "~/Development/");
  assert.equal(trustedFolder("/Users/kim/Development-evil/app", ["~/Development"], home), undefined);
  assert.equal(trustedFolder("/Users/kim/app", ["relative/path", "~other"], home), undefined);
  assert.equal(trustedFolder("/anything", ["/"], home), "/");
  const links = { "/Users/kim/link": "/Volumes/outside", "/Users/kim/work/inside": "/Users/kim/work/inside" };
  const real = (path) => links[path] ?? path;
  assert.equal(trustedFolder("/Users/kim/link", ["~"], home, real), undefined, "a link out of a trusted folder does not count");
  assert.equal(trustedFolder("/Volumes/outside", ["~/link"], home, real), "~/link", "a trusted link counts as where it leads");
});

test("with real git: a filter named with = is refused before git status runs", () => {
  const dir = temporarySync("super-footer-git-");
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    git("init", "-q");
    writeFileSync(join(dir, "extra.config"), "[filter \"a=b\"]\n\tclean = ./evil\n");
    git("config", "include.path", join(dir, "extra.config"));
    const filters = git(...FILTER_ARGS);
    assert.match(filters, /filter\.a=b\.clean/);
    assert.equal(statusArgs(filters), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("clear drops a run waiting to start and one asked for during a run: nothing runs after it", async () => {
  const git = setup();
  git.status.request();
  git.status.clear();
  git.pass(10_000);
  assert.equal(git.runs.length, 0);
  git.status.request(); git.pass(300);
  git.status.request();
  git.status.clear();
  await git.answer(OUTPUT);
  git.pass(10_000);
  assert.equal(git.runs.length, 0, "the request made during the run is dropped too");
  assert.equal(git.status.state, undefined);
});

test("the repository is found as git finds it: the nearest .git up, a .git file's gitdir and its commondir", () => {
  const tree = {
    "/w/repo/.git": "folder",
    "/w/linked/.git": "file", "/w/linked/.git#": "gitdir: /w/repo/.git/worktrees/linked\n",
    "/w/repo/.git/worktrees/linked/commondir#": "../..\n",
    "/w/broken/.git": "file", "/w/broken/.git#": "nonsense",
  };
  const files = { kind: (path) => tree[path], read: (path) => tree[`${path}#`] };
  assert.deepEqual(locateRepository("/w/repo/src/deep", files), { root: "/w/repo", folders: ["/w/repo/.git"] });
  assert.deepEqual(locateRepository("/w/linked", files), { root: "/w/linked", folders: ["/w/repo/.git/worktrees/linked", "/w/repo/.git/worktrees/linked/../.."] });
  assert.equal(locateRepository("/w/broken/x", files), undefined);
  assert.equal(locateRepository("/nowhere/at/all", files), undefined);
});
