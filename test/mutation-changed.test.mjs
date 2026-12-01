// `npm run mutation:changed`: the lines a change touched, as Stryker's mutation ranges, within its files.
import assert from "node:assert/strict";
import test from "node:test";

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { changedSince, hunkRanges, inScope, mutateArgument, readArguments } from "../scripts/mutation-changed.mjs";
import { temporarySync } from "./support/temporary.mjs";

test("the new lines of each hunk, none for a hunk that only removes", () => {
  const diff = "@@ -10 +10 @@ one line changed\n@@ -20,0 +21,3 @@ three lines added\n@@ -40,2 +42,0 @@ two lines removed\n";
  assert.deepEqual(hunkRanges(diff), [[10, 10], [21, 23]]);
});

// Which file comes from git's list of names, not from the diff's text.
test("the changed lines of each file in a real repository: names with a tab or letters git quotes, a line that looks like a header, a new file", () => {
  const repo = temporarySync("mutation-changed-");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } });
  git("init", "-q");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "test");
  mkdirSync(join(repo, "src"));
  for (const name of ["two words\t.ts", "有.ts", "multi.ts", "gone.ts", "old-pure.ts", "old-moved.ts"]) writeFileSync(join(repo, "src", name), Array.from({ length: 12 }, (_, at) => `${name} line ${at + 1}`).join("\n") + "\n");
  git("add", ".");
  git("commit", "-q", "-m", "one");
  const edit = (name, change) => { const path = join(repo, "src", name); writeFileSync(path, change(readFileSync(path, "utf8"))); };
  edit("two words\t.ts", (text) => text.replace(" line 2\n", " line 2 changed\n"));
  edit("有.ts", (text) => text.replace(" line 2\n", " line 2 changed\n"));
  // A line of the file that reads like a header of the diff.
  edit("multi.ts", (text) => text.replace(" line 3\n", " line 3\n/*\n++ b/src/phantom.ts\n*/\n").replace(" line 10\n", " line 10 changed\n"));
  // Renamed as it is, and renamed with one line changed: only that line.
  git("mv", "src/old-pure.ts", "src/pure.ts");
  git("mv", "src/old-moved.ts", "src/moved.ts");
  edit("moved.ts", (text) => text.replace(" line 2\n", " line 2 changed\n"));
  writeFileSync(join(repo, "src", "gone.ts"), "");
  writeFileSync(join(repo, "src", "新.ts"), "new\n");
  const run = (...args) => git(...args);
  const { ranges, whole } = changedSince("HEAD", ["src/**/*.ts"], run);
  assert.deepEqual(Object.fromEntries(ranges), {
    "src/two words\t.ts": [[2, 2]],
    "src/有.ts": [[2, 2]],
    "src/multi.ts": [[4, 6], [13, 13]],
    "src/moved.ts": [[2, 2]],
  });
  assert.deepEqual(whole, ["src/新.ts"]);
});

// With no --base the first argument was dropped.
test("the arguments: --base and --list are the script's, the rest go to Stryker as they are", () => {
  assert.deepEqual(readArguments(["--dryRunOnly"]), { base: "HEAD", listOnly: false, passOn: ["--dryRunOnly"] });
  assert.deepEqual(readArguments(["--force", "--concurrency", "1"]).passOn, ["--force", "--concurrency", "1"]);
  assert.deepEqual(readArguments(["--concurrency", "1", "--base", "main~3", "--list"]), { base: "main~3", listOnly: true, passOn: ["--concurrency", "1"] });
  assert.throws(() => readArguments(["--base"]), /--base needs a revision/);
  assert.throws(() => readArguments(["--base", "--list"]), /--base needs a revision/);
});

test("the files Stryker mutates: the last pattern that matches decides", () => {
  const patterns = ["src/permissions/**/*.ts", "extensions/permissions/**/*.ts", "!extensions/**/copy.ts", "!extensions/permissions/pages/**"];
  assert.equal(inScope("src/permissions/evaluate/search.ts", patterns), true);
  assert.equal(inScope("extensions/permissions/gate.ts", patterns), true);
  assert.equal(inScope("extensions/permissions/copy.ts", patterns), false);
  assert.equal(inScope("extensions/permissions/pages/main.ts", patterns), false);
  assert.equal(inScope("extensions/super-footer/index.ts", patterns), false);
  assert.equal(inScope("test/permissions/x.test.mjs", patterns), false);
});

test("Stryker's --mutate value: new files whole, changed ones by their ranges", () => {
  assert.equal(mutateArgument(new Map([["a.ts", [[1, 2], [5, 5]]]]), ["new.ts"]), "new.ts,a.ts:1-2,a.ts:5-5");
});

// A process is a mutation run only when Stryker's preload is loaded in it, not because a
// variable came along from the process that started it.
test("the checks that read the source are skipped in Stryker's processes only", () => {
  const ask = (args, env) => execFileSync(process.execPath, [...args, "--input-type=module", "-e", 'import { underMutation } from "./test/support/mutation.mjs"; console.log(underMutation);'], { encoding: "utf8", env: { ...process.env, ...env } }).trim();
  assert.equal(ask([], { PLP_MUTATION_RUN: "1" }), "false", "the old variable alone does not skip them");
  assert.equal(ask([]), "false");
  assert.equal(ask(["--import", "./test/support/mutation-run.mjs"]), "true", "Stryker's preload (tap.nodeArgs) does");
});
