// The repository's git folders watched, so that git status is read again after a change made outside Pi's tools: the
// user's own `!git push` left the footer at ⇡1 until the next turn (Pi tells an extension only of its own tools).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync, rmSync, watch as fsWatch, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { WAIT, WATCH_AGAIN, watchGit } from "../git-watch.ts";
import { until } from "../../../test/support/time.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";

/** Timers run by hand. */
function clock() {
  const waiting = new Set();
  return {
    later: (work, ms) => { const timer = { work, ms }; waiting.add(timer); return timer; },
    cancel: (timer) => waiting.delete(timer),
    fire() { const due = [...waiting]; waiting.clear(); for (const timer of due) timer.work(); return due.map((timer) => timer.ms); },
    get pending() { return waiting.size; },
  };
}

/** A watch that records what it was asked to watch; `refuse` names paths it throws on (too many open files). */
function fakeWatch(refuse = []) {
  const watched = [];
  const watch = (path, options, listener) => {
    if (refuse.includes(path)) throw Object.assign(new Error("EMFILE"), { code: "EMFILE" });
    const one = { path, recursive: options.recursive, listener, closed: false, onError: undefined };
    watched.push(one);
    return { close() { one.closed = true; }, on(event, handler) { if (event === "error") one.onError = handler; } };
  };
  return { watch, watched };
}
/** Paths that exist: every one but a `reftable`. */
const noReftable = (path) => !path.endsWith("/reftable");

test("in each git folder: the folder, and refs and reftable with their subfolders; one not there is left out", () => {
  const time = clock();
  const { watch, watched } = fakeWatch();
  const there = new Set(["/r/.git/worktrees/w", "/r/.git/worktrees/w/refs", "/r/.git", "/r/.git/refs"]);
  const stop = watchGit(["/r/.git/worktrees/w", "/r/.git"], () => {}, { ...time, watch, exists: (path) => there.has(path), lost: () => assert.fail("nothing failed") });
  assert.deepEqual(watched.map(({ path, recursive }) => [path, recursive]), [["/r/.git/worktrees/w", false], ["/r/.git/worktrees/w/refs", true], ["/r/.git", false], ["/r/.git/refs", true]]);
  assert.equal(time.pending, 0);
  stop();
  assert.ok(watched.every((one) => one.closed));
});

test("changes close together are told once, after the last; a lock file is no change; nothing after the stop", () => {
  const time = clock();
  const { watch, watched } = fakeWatch();
  let told = 0;
  const stop = watchGit(["/r/.git"], () => { told += 1; }, { ...time, watch, exists: noReftable, lost: () => assert.fail("nothing failed") });
  const [folder, refs] = watched;
  folder.listener("rename", "index.lock");
  refs.listener("rename", "heads/main.lock");
  assert.equal(time.pending, 0, "a lock file starts no wait");
  folder.listener("rename", "index");
  refs.listener("rename", "heads/main");
  refs.listener("change", Buffer.from("remotes/origin/main"));
  assert.equal(time.pending, 1, "one wait for all of them");
  assert.deepEqual(time.fire(), [WAIT]);
  assert.equal(told, 1);
  refs.listener("change", null);
  assert.equal(time.pending, 1, "a change with no name counts");
  stop();
  assert.equal(time.pending, 0, "the stop takes back the wait");
  folder.listener("rename", "HEAD");
  assert.equal(time.pending, 0);
  assert.equal(told, 1);
});

test("a watch that fails, or cannot start, stops all of them and is told once after a while, to watch again; not after the stop", () => {
  for (const how of ["error", "throw"]) {
    const time = clock();
    const { watch, watched } = fakeWatch(how === "throw" ? ["/r/.git/refs"] : []);
    let lost = 0;
    watchGit(["/r/.git"], () => {}, { ...time, watch, exists: noReftable, lost: () => { lost += 1; } });
    if (how === "error") { watched[1].onError(); watched[0].onError(); assert.equal(watched[1].closed, true, how); }
    assert.equal(lost, 0, how);
    assert.deepEqual(time.fire(), [WATCH_AGAIN], `${how}: one wait, however many failed`);
    assert.equal(lost, 1, how);
    assert.ok(watched.every((one) => one.closed), how);
  }
  const time = clock();
  const { watch, watched } = fakeWatch();
  const stop = watchGit(["/r/.git"], () => {}, { ...time, watch, exists: noReftable, lost: () => assert.fail("stopped first") });
  watched[0].onError();
  stop();
  assert.equal(time.pending, 0);
});

test("a real push is heard: it moves only refs/remotes, which Pi's own watch of HEAD does not see", async () => {
  const base = temporarySync("super-footer-git-watch-");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  const git = (cwd, ...args) => execFileSync("git", ["-c", "init.defaultBranch=main", ...args], { cwd, env, stdio: "pipe" });
  let stop;
  try {
    git(base, "init", "-q", "--bare", "remote.git");
    git(base, "clone", "-q", "remote.git", "work");
    const work = join(base, "work");
    const commit = (text) => { writeFileSync(join(work, "f.txt"), text); git(work, "add", "f.txt"); git(work, "commit", "-q", "-m", text); };
    commit("one");
    git(work, "push", "-q", "-u", "origin", "main");
    commit("two");
    // The real watch, with what it reports kept, so that only the push's own ref can pass the test.
    const heard = [];
    const watch = (path, options, listener) => fsWatch(path, options, (event, name) => { heard.push(String(name)); listener(event, name); });
    let told = 0;
    stop = watchGit([realpathSync(join(work, ".git"))], () => { told += 1; }, { later: (work_) => { queueMicrotask(work_); return work_; }, cancel: () => {}, watch, lost: () => {} });
    git(work, "push", "-q");
    await until(() => heard.includes("remotes/origin/main") && told > 0, "the push heard");
  } finally {
    stop?.();
    rmSync(base, { recursive: true, force: true });
  }
});
