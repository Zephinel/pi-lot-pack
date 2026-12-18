// The step before Pi starts, as the shell's `pi` runs it: with Pi's own code for the arguments and the settings (the
// Pi of this repository), it fetches and installs only when Pi will keep its session in its own sessions folder. And
// the script that runs it, written for a Pi as each Pi start writes it. Two computers are two agent folders; the
// location is a Git repository here.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { settled } from "../../../test/support/time.mjs";
import { updateConfig } from "../config.ts";
import { gitDriver } from "../drivers/git.ts";
import { launcherPath, piPackageOf, writeLauncher } from "../launcher.ts";
import { prelaunch } from "../prelaunch.ts";
import { syncSessions } from "../session-run.ts";
import { words } from "../copy.ts";
import { holdRunLock } from "./lock.mjs";
import { BATCH, EXTENSION, OTHER_ID, PI, session, world } from "./two-computers.mjs";

const MINE = "01a2c0de-0000-7000-8000-000000000003";

const load = (path) => import(pathToFileURL(join(PI, "dist", path)).href);
const config = await load("config.js");
const [{ applyAgentDirArg }, { parseArgs }, { SettingsManager }] = await Promise.all([load("cli/agent-dir-arg.js"), load("cli/args.js"), load("core/settings-manager.js")]);
const parts = { getAgentDir: config.getAgentDir, ENV_SESSION_DIR: config.ENV_SESSION_DIR, applyAgentDirArg, parseArgs, SettingsManager };

/** Runs the step `argv` as the script does, in `cwd`, on the computer whose agent folder Pi is given by `agentDir`. */
async function step(argv, { cwd, agentDir, env = {} }) {
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const printed = [];
  try {
    const code = await prelaunch(argv, parts, (line) => printed.push(line), cwd, env);
    return { code, printed };
  } finally { process.env.PI_CODING_AGENT_DIR = before; }
}

test("pi -c: the fetch prints the batch of the project Pi starts in, and the install puts it in Pi's sessions folder", async () => {
  const { url, project, other, b } = await world();
  // B's own session of another time, which the fetch pushes, with the sync's own message.
  b.write(project, session(project, ["mine"], MINE), MINE);
  const fetched = await step(["fetch", "--", "-c"], { cwd: project, agentDir: b.dir });
  assert.equal(fetched.code, 0);
  assert.equal(fetched.printed.length, 1);
  assert.match(fetched.printed[0], BATCH);
  assert.deepEqual(b.batches(), fetched.printed);
  assert.equal(existsSync(b.file()), false, "the fetch writes no session");
  assert.deepEqual(await step(["apply", fetched.printed[0], "--", "-c"], { cwd: project, agentDir: b.dir }), { code: 0, printed: [] });
  assert.equal(readFileSync(b.file(), "utf8"), session(project, ["first", "second"]));
  assert.equal(existsSync(b.file(other, OTHER_ID)), false, "only the project Pi starts in");
  assert.deepEqual(b.batches(), []);
  assert.equal(execFileSync("git", ["--git-dir", url, "log", "-1", "--format=%s", "main"], { encoding: "utf8" }).trim(), words.commitMessage);
  assert.ok(execFileSync("git", ["--git-dir", url, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8" }).includes(MINE));
});

test("the fetch prints nothing where no location syncs sessions", async () => {
  const { project, b } = await world();
  updateConfig(b.dir, (settings) => ({ ...settings, targets: { home: { ...settings.targets.home, sessions: undefined } } }));
  assert.deepEqual(await step(["fetch", "--", "-c"], { cwd: project, agentDir: b.dir }), { code: 0, printed: [] });
  assert.deepEqual(b.batches(), []);
});

test("nothing is fetched or installed when Pi keeps its session elsewhere or in none, as Pi reads its arguments and settings", async () => {
  const { root, project, b } = await world();
  // What a pass inside Pi staged: an install would put it in.
  await syncSessions({ choice: true, agentDir: b.dir, targetId: "home", backend: gitDriver.create({ url: join(root, "remote.git"), branch: "main" }, { folder: join(b.dir, "work") }), message: "sessions", stage: true });
  const nothing = async (args, env = {}, what = args.join(" ")) => {
    assert.deepEqual(await step(["fetch", "--", ...args], { cwd: project, agentDir: b.dir, env }), { code: 0, printed: [] }, what);
    assert.deepEqual(await step(["apply", "--", ...args], { cwd: project, agentDir: b.dir, env }), { code: 0, printed: [] }, what);
    assert.deepEqual(b.batches(), [], what);
    assert.equal(existsSync(b.file()), false, what);
  };
  await nothing(["-c", "--session-dir", join(root, "elsewhere")]);
  await nothing(["--no-session", "-c"]);
  await nothing(["-c", "--help"]);
  await nothing(["--list-models"]);
  await nothing(["-c"], { [config.ENV_SESSION_DIR]: join(root, "elsewhere") }, "the variable");
  await nothing(["--agent-dir"], {}, "--agent-dir without a folder");
  writeFileSync(join(b.dir, "settings.json"), JSON.stringify({ sessionDir: join(root, "elsewhere") }));
  await nothing(["-c"], {}, "the global setting");
  rmSync(join(b.dir, "settings.json"));
  mkdirSync(join(project, ".pi"));
  writeFileSync(join(project, ".pi/settings.json"), JSON.stringify({ sessionDir: join(root, "elsewhere") }));
  await nothing(["-c"], {}, "the project's setting");
  rmSync(join(project, ".pi"), { recursive: true });
  // As Pi reads them: `--session-dir` as the value of `--model`, or with no folder after it, gives no other folder.
  const batch = await step(["fetch", "--", "--model", "--session-dir", "-c"], { cwd: project, agentDir: b.dir });
  assert.match(batch.printed[0] ?? "", BATCH);
  await step(["apply", "--", "-c", "--session-dir"], { cwd: project, agentDir: b.dir });
  assert.equal(readFileSync(b.file(), "utf8"), session(project, ["first", "second"]));
});

test("--agent-dir gives the computer, as it does to Pi", async () => {
  const { root, project, b } = await world();
  const fetched = await step(["fetch", "--", "--agent-dir", b.dir, "-c"], { cwd: project, agentDir: join(root, "none") });
  assert.match(fetched.printed[0] ?? "", BATCH);
  await step(["apply", fetched.printed[0], "--", "--agent-dir", b.dir], { cwd: project, agentDir: join(root, "none") });
  assert.equal(readFileSync(b.file(), "utf8"), session(project, ["first", "second"]));
  assert.equal(existsSync(join(root, "none")), false);
});

test("what is not a step does nothing", async () => {
  const { project, b } = await world();
  for (const argv of [[], ["fetch"], ["apply", "01a2c0de-0000-7000-8000-00000000000f"], ["fetch", "x", "--"], ["apply", "a", "b", "--"], ["other", "--"], ["--", "fetch"]]) {
    assert.deepEqual(await step(argv, { cwd: project, agentDir: b.dir }), { code: 2, printed: [] }, argv.join(" "));
  }
  assert.deepEqual(b.batches(), []);
  assert.equal(existsSync(join(b.dir, "pi-lot-pack/sync/staging")), false);
});

test("a fetch that finds another sync running after its wait fails, and prints nothing", async (t) => {
  const { project, b } = await world();
  const release = await holdRunLock(b.dir);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let done;
  const fetched = step(["fetch", "--", "-c"], { cwd: project, agentDir: b.dir }).then((result) => { done = result; });
  for (let tries = 0; tries < 200 && !done; tries++) { t.mock.timers.tick(100); await settled(); }
  t.mock.timers.reset();
  await fetched;
  assert.deepEqual(done, { code: 1, printed: [] });
  await release();
});

// The script.

test("the script runs the step with the Pi it was written for: the fetch prints the batch, the install puts it in", async () => {
  const { root, project, b } = await world();
  assert.equal(await writeLauncher(b.dir, { node: process.execPath, pi: PI, extension: EXTENSION }), true);
  const script = launcherPath(b.dir);
  assert.equal(statSync(script).mode & 0o111, 0o111);
  const run = (...args) => spawnSync(script, args, { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: b.dir }, encoding: "utf8" });
  const fetched = run("fetch", "--", "-c");
  assert.equal(fetched.status, 0, fetched.stderr);
  assert.match(fetched.stdout, /^[0-9a-f-]{36}\n$/);
  assert.equal(run("apply", fetched.stdout.trim(), "--", "-c").status, 0);
  assert.equal(readFileSync(b.file(), "utf8"), session(project, ["first", "second"]));
  assert.equal(run("other", "--").status, 2);
  // A Pi whose folder is gone: the script fails.
  const gone = join(root, "gone-pi");
  cpSync(PI, gone, { recursive: true, filter: (path) => !relative(PI, path).split(sep).includes("node_modules") });
  symlinkSync(dirname(dirname(PI)), join(gone, "node_modules"));
  assert.equal(await writeLauncher(b.dir, { node: process.execPath, pi: gone, extension: EXTENSION }), true);
  assert.equal(run("apply", "--", "-c").status, 0, "it runs with the copy");
  rmSync(gone, { recursive: true });
  assert.notEqual(run("apply", "--", "-c").status, 0);
});

test("the script is written again only when it would say something else; not for a Pi without jiti or its config", async () => {
  const { root, b } = await world();
  const script = launcherPath(b.dir);
  assert.equal(await writeLauncher(b.dir, { node: process.execPath, pi: PI, extension: EXTENSION }), true);
  const first = [statSync(script).ino, statSync(`${script}.mjs`).ino];
  assert.equal(await writeLauncher(b.dir, { node: process.execPath, pi: PI, extension: EXTENSION }), true);
  assert.deepEqual([statSync(script).ino, statSync(`${script}.mjs`).ino], first);
  assert.equal(await writeLauncher(b.dir, { node: "/usr/local/bin/it's node", pi: PI, extension: EXTENSION }), true);
  assert.notEqual(statSync(script).ino, first[0]);
  assert.equal(statSync(`${script}.mjs`).ino, first[1]);
  assert.equal(readFileSync(script, "utf8"), `#!/bin/sh\nexec '/usr/local/bin/it'\\''s node' '${script}.mjs' "$@"\n`);
  assert.equal(execFileSync("sh", ["-c", `set -- ${readFileSync(script, "utf8").split("\n")[1].slice(5)}; printf '%s|' "$1"`], { encoding: "utf8" }), "/usr/local/bin/it's node|");
  const bare = join(root, "bare-pi");
  mkdirSync(join(bare, "dist"), { recursive: true });
  writeFileSync(join(bare, "package.json"), JSON.stringify({ name: "@earendil-works/pi-coding-agent" }));
  writeFileSync(join(bare, "dist/config.js"), "");
  const fresh = join(root, "fresh");
  assert.equal(await writeLauncher(fresh, { node: process.execPath, pi: bare, extension: EXTENSION }), false, "no jiti");
  const noConfig = join(root, "no-config-pi");
  mkdirSync(join(noConfig, "dist"), { recursive: true });
  symlinkSync(dirname(dirname(PI)), join(noConfig, "node_modules"));
  writeFileSync(join(noConfig, "package.json"), JSON.stringify({ name: "@earendil-works/pi-coding-agent" }));
  assert.equal(await writeLauncher(fresh, { node: process.execPath, pi: noConfig, extension: EXTENSION }), false, "no config.js");
  assert.equal(existsSync(fresh), false);
});

test("Pi's package is found from the file Pi was started from, through links", () => {
  const root = realpathSync(temporarySync("sync-pi-package-"));
  const link = join(root, "pi");
  symlinkSync(join(PI, "dist", "cli.js"), link);
  assert.equal(piPackageOf(link), realpathSync(PI));
  assert.equal(piPackageOf(join(PI, "dist", "cli.js")), realpathSync(PI));
  assert.equal(piPackageOf(fileURLToPath(import.meta.url)), undefined);
  assert.equal(piPackageOf(join(root, "missing")), undefined);
  assert.equal(piPackageOf(undefined), undefined);
});
