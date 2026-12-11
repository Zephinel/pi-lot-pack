import assert from "node:assert/strict";
import fs, { readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import test from "node:test";

import { words } from "../copy.ts";
import { readConfigFingerprint, readRepo, repositoryFiles } from "../repo.ts";
import { temporarySync } from "../../../test/support/temporary.mjs";

/** A repository's git folder as a map of path to text, `null` for a folder. */
const files = (entries) => ({
  kind: (path) => (entries[path] === null ? "folder" : typeof entries[path] === "string" ? "file" : undefined),
  read: (path) => (typeof entries[path] === "string" ? entries[path] : undefined),
});

test("the operation going on, from the marks git leaves; a rebase with its step", () => {
  const at = (entries) => readRepo("/r/.git", false, files(entries), words).operation;
  assert.equal(at({}), undefined);
  assert.equal(at({ "/r/.git/rebase-merge": null, "/r/.git/rebase-merge/msgnum": "2\n", "/r/.git/rebase-merge/end": "5\n" }), "rebase 2/5");
  assert.equal(at({ "/r/.git/rebase-apply": null, "/r/.git/rebase-apply/next": "1", "/r/.git/rebase-apply/last": "3" }), "rebase 1/3");
  assert.equal(at({ "/r/.git/rebase-merge": null }), "rebase", "no step to read: the word alone");
  assert.equal(at({ "/r/.git/MERGE_HEAD": "abc" }), "merge");
  assert.equal(at({ "/r/.git/CHERRY_PICK_HEAD": "abc" }), "cherry-pick");
  assert.equal(at({ "/r/.git/REVERT_HEAD": "abc" }), "revert");
  assert.equal(at({ "/r/.git/BISECT_LOG": "x" }), "bisect");
});

test("a linked worktree is named by its git folder; the main one has no name", () => {
  assert.equal(readRepo("/r/.git/worktrees/agent-a55b", true, files({}), words).worktree, "agent-a55b");
  assert.equal(readRepo("/r/.git", false, files({}), words).worktree, undefined);
});

test("a file in the git folder is read only at its start: a huge one does not hold Pi up", (t) => {
  const folder = temporarySync("super-footer-repo-");
  try {
    const big = join(folder, "msgnum");
    writeFileSync(big, "7\n");
    // Larger than Node reads in one piece (2 GiB), and it takes no room on the disk: code that read all of it and
    // kept the start would fail here (with 512 MiB it passed). No time is measured.
    truncateSync(big, 4 * 1024 * 1024 * 1024);
    assert.throws(() => readFileSync(big), { code: "ERR_FS_FILE_TOO_LARGE" }, "reading it whole is not possible");
    // What is read is counted where it is read: every read of a file through node:fs (reading
    // 64 MiB and keeping the start passed a check of what came back). A read of the whole file is not allowed at all.
    let bytes = 0;
    const readSync = fs.readSync;
    t.mock.method(fs, "readSync", (...args) => { const got = readSync(...args); bytes += got; return got; });
    for (const whole of ["readFileSync", "createReadStream"]) t.mock.method(fs, whole, () => { throw new Error(`${whole} reads past the start`); });
    syncBuiltinESMExports();
    let read;
    try { read = repositoryFiles.read(big); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.ok(read?.startsWith("7\n"), String(read));
    assert.ok(bytes <= 4096, `${bytes} bytes read`);
    assert.equal(repositoryFiles.read(folder), undefined, "a folder is not read");
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("repository config fingerprint tracks exact content and opts out for missing, symlinked or included configs", () => {
  const folder = temporarySync("super-footer-cfg-");
  try {
    assert.equal(readConfigFingerprint([folder]), undefined, "no config file yet");
    const cfg = join(folder, "config");
    writeFileSync(cfg, "[core]\n\trepositoryformatversion = 0\n");
    const first = readConfigFingerprint([folder]);
    assert.equal(typeof first, "string");
    assert.equal(readConfigFingerprint([folder]), first, "unchanged config gives the same fingerprint");
    writeFileSync(cfg, "[core]\n\trepositoryformatversion = 0\n[filter \"x\"]\n\tclean = ./run\n");
    const second = readConfigFingerprint([folder]);
    assert.equal(typeof second, "string");
    assert.notEqual(second, first, "editing config changes the fingerprint immediately");
    writeFileSync(join(folder, "config.worktree"), "[core]\n\tbare = false\n");
    assert.notEqual(readConfigFingerprint([folder]), second, "worktree config is included in the fingerprint");
    rmSync(join(folder, "config.worktree"));
    writeFileSync(cfg, "[include]\n\tpath = extra.config\n");
    assert.equal(readConfigFingerprint([folder]), undefined, "include opts out of caching");
    writeFileSync(cfg, "[includeIf \"gitdir:foo/\"]\n\tpath = extra.config\n");
    assert.equal(readConfigFingerprint([folder]), undefined, "includeIf opts out of caching");
    const target = join(folder, "real-config");
    writeFileSync(target, "[core]\n\tbare = false\n");
    rmSync(cfg);
    symlinkSync(target, cfg);
    assert.equal(readConfigFingerprint([folder]), undefined, "symlinked config opts out of caching");
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
