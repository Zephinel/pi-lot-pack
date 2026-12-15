// The shell's `pi`, in real zsh and bash, each in a home folder of the test's own (never the user's .zshrc or .bashrc):
// set up and taken away as the page does, then run as the user runs it, by new shells, with a `pi` on the PATH that
// says how it was started and what session it found. The step before it is the script a Pi start writes, for the Pi of
// this repository; or a stand-in that fails, hangs or is missing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { until } from "../../../test/support/time.mjs";
import { launcherPath, writeLauncher } from "../launcher.ts";
import { piFunction, removeShell, settingsFileOf, setUpShell, shellOf } from "../shell.ts";
import { EXTENSION, PI, session, world } from "./two-computers.mjs";

const ZSH = "/bin/zsh";
const BASH = "/bin/bash";
const skip = process.platform === "win32" || !existsSync(ZSH) || !existsSync(BASH);

/** A line Pi appends to the session: what B says after it started. */
const appended = (cwd) => `${JSON.stringify({ type: "message", id: "b1", parentId: "m0", timestamp: "2026-12-01T00:01:00.000Z", message: { role: "user", content: [{ type: "text", text: "on b" }], timestamp: Date.parse("2026-12-01T00:01:00.000Z") } })}\n`;

/**
 * A home folder for `shell` (zsh with its own ZDOTDIR), and computer B's agent folder in a world. Its `pi` on the PATH
 * writes each start's arguments to `calls`, what the session file held when it started to `seen`, and appends a line to
 * the session when `PLP_APPEND` is set.
 */
async function user(shell) {
  const w = await world();
  const home = join(w.root, "home");
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const zdotdir = shell === ZSH ? join(home, "zsh") : undefined;
  if (zdotdir) mkdirSync(zdotdir);
  writeFileSync(join(bin, "pi"), [
    "#!/bin/sh",
    '{ for arg in "$@"; do printf "[%s]" "$arg"; done; printf "\\n"; } >> "$HOME/calls"',
    'if [ -f "$PLP_SESSION" ]; then cat "$PLP_SESSION" > "$HOME/seen"; else : > "$HOME/seen"; fi',
    'if [ -n "$PLP_APPEND" ]; then printf "%s" "$PLP_APPEND" >> "$PLP_SESSION"; fi',
    "",
  ].join("\n"), { mode: 0o755 });
  // Its own temporary folder: what the shell's pi makes there, it takes away.
  const tmp = join(home, "tmp");
  mkdirSync(tmp);
  const env = {
    PATH: `${bin}:${process.env.PATH}`, HOME: home, SHELL: shell, PI_CODING_AGENT_DIR: w.b.dir, PLP_SESSION: w.b.file(), TMPDIR: tmp,
    ...(zdotdir ? { ZDOTDIR: zdotdir } : {}),
  };
  const file = (name) => join(home, name);
  return {
    ...w, home, env, file, zdotdir, tmp,
    rc: shell === ZSH ? join(zdotdir, ".zshrc") : file(".bashrc"),
    /** Runs `command` in a new interactive shell, a login one when `login`, in the project. */
    // Its output goes to a file: a fetch left running keeps what the shell holds of it open, and a pipe would not end.
    run: (command, { login = false, extra = {} } = {}) => {
      const output = openSync(join(home, "output"), "w");
      try {
        const done = spawnSync(shell, [...(login ? ["-l"] : []), "-i", "-c", command], { cwd: w.project, env: { ...env, ...extra }, stdio: ["ignore", output, output] });
        assert.equal(done.status, 0, readFileSync(join(home, "output"), "utf8"));
      } finally { closeSync(output); }
      return readFileSync(join(home, "output"), "utf8");
    },
    calls: () => (existsSync(file("calls")) ? readFileSync(file("calls"), "utf8").split("\n").slice(0, -1) : []),
    seen: () => readFileSync(file("seen"), "utf8"),
    clear: () => rmSync(file("calls"), { force: true }),
    /** The script a Pi start writes, for the Pi of this repository. */
    launcher: async () => { assert.equal(await writeLauncher(w.b.dir, { node: process.execPath, pi: PI, extension: EXTENSION }), true); return launcherPath(w.b.dir); },
  };
}

/** The folders the shell's pi made in `tmp` and left (jiti keeps its cache there, as it does for Pi). */
const made = (tmp) => readdirSync(tmp).filter((name) => name !== "jiti");

/** What `files` hold, or that they are not there. */
const contents = (files) => files.map((file) => (existsSync(file) ? readFileSync(file, "utf8") : null));

test("zsh with ZDOTDIR: set up, a new shell's pi -c takes A's session before Pi starts, which starts once with its arguments; taken away, .zshrc is as it was", { skip }, async () => {
  const u = await user(ZSH);
  writeFileSync(u.rc, "export KEPT=1");
  const entry = await u.launcher();
  assert.deepEqual(await setUpShell(entry, u.env), { done: "set", files: [u.rc] });
  assert.equal(existsSync(u.file(".zshrc")), false, "not the home folder's .zshrc");
  for (const login of [false, true]) {
    rmSync(join(u.b.dir, "sessions"), { recursive: true, force: true });
    u.clear();
    u.run('pi -c "a b" ""', { login });
    assert.deepEqual(u.calls(), ["[-c][a b][]"], `login: ${login}`);
    assert.equal(u.seen(), session(u.project, ["first", "second"]), `login: ${login}`);
  }
  assert.deepEqual(await setUpShell(entry, u.env), { done: "already" });
  assert.deepEqual(await removeShell(u.env), [u.rc]);
  assert.equal(readFileSync(u.rc, "utf8"), "export KEPT=1");
  assert.deepEqual(await removeShell(u.env), []);
});

test("bash: the function in .bashrc, and a line that reads it in the login file that did not; a new login shell and a new interactive shell each take the session; taken away, the files are as they were", { skip }, async () => {
  const u = await user(BASH);
  writeFileSync(u.file(".bash_profile"), "export KEPT=1\n");
  writeFileSync(u.file(".profile"), "export UNREAD=1\n");
  const files = [u.rc, u.file(".bash_profile"), u.file(".profile")];
  const before = contents(files);
  const entry = await u.launcher();
  assert.deepEqual(await setUpShell(entry, u.env), { done: "set", files: [u.rc, u.file(".bash_profile")] });
  assert.equal(readFileSync(u.file(".profile"), "utf8"), "export UNREAD=1\n");
  for (const login of [true, false]) {
    rmSync(join(u.b.dir, "sessions"), { recursive: true, force: true });
    u.clear();
    u.run('pi -r "a b" ""', { login });
    assert.deepEqual(u.calls(), ["[-r][a b][]"], `login: ${login}`);
    assert.equal(u.seen(), session(u.project, ["first", "second"]), `login: ${login}`);
  }
  assert.deepEqual((await removeShell(u.env)).sort(), [u.rc, u.file(".bash_profile")].sort());
  assert.deepEqual(contents(files), before);
});

test("bash: a login file that reads .bashrc gets no line; with no login file, one is made and taken away", { skip }, async () => {
  const u = await user(BASH);
  writeFileSync(u.file(".bash_profile"), '. "$HOME/.bashrc"\n');
  const entry = await u.launcher();
  assert.deepEqual(await setUpShell(entry, u.env), { done: "set", files: [u.rc] });
  assert.deepEqual(await removeShell(u.env), [u.rc]);
  rmSync(u.file(".bash_profile"));
  assert.deepEqual(await setUpShell(entry, u.env), { done: "set", files: [u.rc, u.file(".bash_profile")] });
  assert.deepEqual((await removeShell(u.env)).sort(), [u.rc, u.file(".bash_profile")].sort());
  assert.deepEqual(contents([u.rc, u.file(".bash_profile"), u.file(".bash_login"), u.file(".profile")]), [null, null, null, null]);
});

for (const [shell, name] of [[ZSH, "zsh"], [BASH, "bash"]]) {
  test(`${name}: a fetch that does not end in time is not waited for: Pi starts at once; what it appends stays, also after the fetch ends late`, { skip }, async (t) => {
    const u = await user(shell);
    u.b.write(u.project, session(u.project, ["first"]));
    const entry = await u.launcher();
    // A fetch that hangs the first time, until the test lets it go on, or its folder is gone with the test's process.
    const hanging = join(u.home, "hanging-fetch");
    writeFileSync(hanging, `#!/bin/sh\nif [ "$1" = fetch ] && [ ! -f "$HOME/held" ]; then : > "$HOME/held"; while [ ! -f "$HOME/go-on" ] && [ -d "$HOME" ]; do sleep 0.1; done; fi\nexec '${entry}' "$@"\n`, { mode: 0o755 });
    writeFileSync(u.rc, `${piFunction(hanging, 3)}\n`);
    t.after(() => writeFileSync(u.file("go-on"), ""));
    u.run("pi -c", { extra: { PLP_APPEND: appended(u.project) } });
    assert.deepEqual(u.calls(), ["[-c]"]);
    assert.equal(u.seen(), session(u.project, ["first"]), "nothing installed: Pi's staging was empty");
    const afterPi = readFileSync(u.b.file(), "utf8");
    assert.equal(afterPi, session(u.project, ["first"]) + appended(u.project));
    writeFileSync(u.file("go-on"), "");
    await until(() => u.b.batches().length === 1, "the late batch");
    u.clear();
    u.run("pi");
    assert.deepEqual(u.calls(), [""], "Pi started once, with no arguments");
    assert.equal(readFileSync(u.b.file(), "utf8"), afterPi, "the late batch is not installed");
    assert.deepEqual(made(u.tmp), [], "the late fetch's folder went with the shell's wait");
    writeFileSync(u.rc, `${piFunction(hanging)}\n`);
    u.run("pi -c");
    const merged = readFileSync(u.b.file(), "utf8");
    for (const said of ["first", "second", "on b"]) assert.ok(merged.includes(`"text":"${said}"`), said);
  });

  test(`${name}: a step that is missing, out of date or fails: Pi starts once, with its arguments as given`, { skip }, async () => {
    const u = await user(shell);
    const steps = join(u.home, "steps");
    const check = (what, command, expected) => { u.clear(); u.run(command); assert.deepEqual(u.calls(), expected, what); };
    const every = (what) => {
      check(what, 'pi -c "a b" ""', ["[-c][a b][]"]);
      check(what, 'pi ""', ["[]"]);
      check(what, "pi", [""]);
    };
    writeFileSync(u.rc, `${piFunction(join(u.home, "missing"))}\n`);
    every("missing");
    // Out of date: the Node it names is gone.
    assert.equal(await writeLauncher(u.b.dir, { node: join(u.home, "gone-node"), pi: PI, extension: EXTENSION }), true);
    writeFileSync(u.rc, `${piFunction(launcherPath(u.b.dir))}\n`);
    every("out of date");
    // Fails: the install is still run, without a batch.
    const failing = join(u.home, "failing");
    writeFileSync(failing, `#!/bin/sh\n{ for arg in "$@"; do printf "[%s]" "$arg"; done; printf "\\n"; } >> '${steps}'\necho 01a2c0de-0000-7000-8000-00000000000f\nexit 3\n`, { mode: 0o755 });
    writeFileSync(u.rc, `${piFunction(failing)}\n`);
    every("failing");
    assert.deepEqual(readFileSync(steps, "utf8").split("\n").slice(0, -1), ["[fetch][--][-c][a b][]", "[apply][--][-c][a b][]", "[apply][--][]", "[apply][--]"]);
    // Succeeds: the install gets the batch it printed. One fetch for -c and -r; none for what follows `--`, a message to Pi.
    rmSync(steps);
    writeFileSync(failing, readFileSync(failing, "utf8").replace("exit 3", "exit 0"));
    check("succeeds", 'pi --continue "a b"', ["[--continue][a b]"]);
    check("both", "pi -c -r", ["[-c][-r]"]);
    check("a message", "pi -- -c", ["[--][-c]"]);
    assert.deepEqual(readFileSync(steps, "utf8").split("\n").slice(0, -1), [
      "[fetch][--][--continue][a b]", "[apply][01a2c0de-0000-7000-8000-00000000000f][--][--continue][a b]",
      "[fetch][--][-c][-r]", "[apply][01a2c0de-0000-7000-8000-00000000000f][--][-c][-r]",
      "[apply][--][--][-c]",
    ]);
    // Its own words stay in the function.
    assert.equal(u.run('pi -c; printf "[%s][%s]" "${pi_lot_pack_sync-unset}" "${pi_lot_pack_sync_id-unset}"').trim().split("\n").at(-1), "[unset][unset]");
    assert.deepEqual(made(u.tmp), []);
  });
}

test("pi -c with another sessions folder, or with sessionDir set: nothing fetched, nothing installed", { skip }, async () => {
  const u = await user(ZSH);
  const entry = await u.launcher();
  writeFileSync(u.rc, `${piFunction(entry)}\n`);
  u.run(`pi -c --session-dir '${join(u.root, "elsewhere")}'`);
  writeFileSync(join(u.b.dir, "settings.json"), JSON.stringify({ sessionDir: join(u.root, "elsewhere") }));
  u.run("pi -c");
  assert.deepEqual(u.calls(), [`[-c][--session-dir][${join(u.root, "elsewhere")}]`, "[-c]"]);
  assert.deepEqual(u.b.batches(), []);
  assert.equal(existsSync(u.b.file()), false);
  assert.equal(existsSync(join(u.b.dir, "pi-lot-pack/sync/staging")), false);
});

test("a pi of the user's own, a function or an alias from another file: nothing is written", { skip }, async () => {
  const zsh = await user(ZSH);
  writeFileSync(join(zsh.home, "own.zsh"), 'pi() { command pi --own "$@"; }\n');
  writeFileSync(zsh.rc, `. "$HOME/own.zsh"\n`);
  assert.deepEqual(await setUpShell(await zsh.launcher(), zsh.env), { done: "taken" });
  assert.equal(readFileSync(zsh.rc, "utf8"), `. "$HOME/own.zsh"\n`);
  const bash = await user(BASH);
  writeFileSync(join(bash.home, "own.sh"), "alias pi='command pi --own'\n");
  writeFileSync(bash.file(".bash_profile"), `. "$HOME/own.sh"\n`);
  assert.deepEqual(await setUpShell(await bash.launcher(), bash.env), { done: "taken" });
  assert.deepEqual(contents([bash.rc, bash.file(".bash_profile")]), [null, `. "$HOME/own.sh"\n`]);
});

test("a function a new shell does not find after it is written is taken away; another shell is not set up", { skip }, async () => {
  const u = await user(ZSH);
  writeFileSync(u.rc, "return\n");
  assert.deepEqual(await setUpShell(await u.launcher(), u.env), { done: "not-found" });
  assert.equal(readFileSync(u.rc, "utf8"), "return\n");
  // A login shell that takes it away again.
  writeFileSync(u.rc, "# mine\n");
  writeFileSync(join(u.zdotdir, ".zlogin"), "unfunction pi\n");
  assert.deepEqual(await setUpShell(await u.launcher(), u.env), { done: "not-found" });
  assert.equal(readFileSync(u.rc, "utf8"), "# mine\n");
  // A shell that says nothing.
  const silent = join(u.home, "silent");
  mkdirSync(silent);
  writeFileSync(join(silent, "zsh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  rmSync(u.rc);
  assert.deepEqual(await setUpShell("/x", { ...u.env, SHELL: join(silent, "zsh") }), { done: "not-found" });
  assert.equal(existsSync(u.rc), false);
  assert.deepEqual(await setUpShell("/x", { ...u.env, SHELL: "/usr/local/bin/fish" }), { done: "unsupported" });
  assert.equal(existsSync(u.rc), false);
});

test("taken away, a settings file is as it was: an empty one, one that was not there, one that is a link", { skip }, async () => {
  const u = await user(ZSH);
  const entry = await u.launcher();
  writeFileSync(u.rc, "", { mode: 0o600 });
  chmodSync(u.rc, 0o600);
  await setUpShell(entry, u.env);
  assert.equal(statSync(u.rc).mode & 0o777, 0o600, "its mode stays");
  await removeShell(u.env);
  assert.equal(readFileSync(u.rc, "utf8"), "");
  assert.equal(statSync(u.rc).mode & 0o777, 0o600);
  rmSync(u.rc);
  assert.deepEqual(await setUpShell(entry, u.env), { done: "set", files: [u.rc] });
  await removeShell(u.env);
  assert.equal(existsSync(u.rc), false);
  // Made for the block, with lines the user put after it: they stay.
  await setUpShell(entry, u.env);
  appendFileSync(u.rc, "export AFTER=1\n");
  await removeShell(u.env);
  assert.equal(readFileSync(u.rc, "utf8"), "export AFTER=1\n");
  rmSync(u.rc);
  const dotfiles = join(u.home, "dotfiles-zshrc");
  writeFileSync(dotfiles, "# mine\n");
  symlinkSync(dotfiles, u.rc);
  assert.deepEqual(await setUpShell(entry, u.env), { done: "set", files: [u.rc] });
  assert.ok(lstatSync(u.rc).isSymbolicLink());
  assert.ok(readFileSync(dotfiles, "utf8").includes("pi() {"));
  await removeShell(u.env);
  assert.equal(readlinkSync(u.rc), dotfiles);
  assert.equal(readFileSync(dotfiles, "utf8"), "# mine\n");
  // Lines the user added after the block stay.
  await setUpShell(entry, u.env);
  appendFileSync(dotfiles, "export LATER=1\n");
  await removeShell(u.env);
  assert.equal(readFileSync(dotfiles, "utf8"), "# mine\nexport LATER=1\n");
});

test("taken away, the user's lines stay as they were: a last line without a line break and lines added after the block stay apart, and bytes that are not UTF-8 stay", { skip }, async () => {
  const u = await user(ZSH);
  const entry = await u.launcher();
  writeFileSync(u.rc, "export A=1");
  await setUpShell(entry, u.env);
  await removeShell(u.env);
  assert.equal(readFileSync(u.rc, "utf8"), "export A=1", "nothing added: as it was");
  await setUpShell(entry, u.env);
  appendFileSync(u.rc, "export B=2\n");
  await removeShell(u.env);
  assert.equal(readFileSync(u.rc, "utf8"), "export A=1\nexport B=2\n");
  // A value in another encoding (Latin-1 é), before and after the block.
  const latin = Buffer.from([...Buffer.from("export C='caf"), 0xe9, ...Buffer.from("'\n")]);
  writeFileSync(u.rc, latin);
  await setUpShell(entry, u.env);
  assert.ok(readFileSync(u.rc).subarray(0, latin.length).equals(latin), "set up: the bytes before the block stay");
  appendFileSync(u.rc, latin);
  await removeShell(u.env);
  assert.ok(readFileSync(u.rc).equals(Buffer.concat([latin, latin])), "taken away: the bytes stay");
  // A path that is not ASCII goes in as UTF-8, and the function runs it.
  const other = join(u.home, "同步", "launcher");
  mkdirSync(join(u.home, "同步"));
  writeFileSync(other, readFileSync(entry), { mode: 0o755 });
  assert.equal((await setUpShell(other, u.env)).done, "set");
  assert.ok(readFileSync(u.rc).includes(Buffer.from(`${piFunction(other)}\n`, "utf8")));
  await removeShell(u.env);
  assert.ok(readFileSync(u.rc).equals(Buffer.concat([latin, latin])));
});

test("a settings file that cannot be written is said, and nothing stays written",{ skip: skip || process.getuid?.() === 0 }, async () => {
  const u = await user(ZSH);
  writeFileSync(u.rc, "# mine\n");
  chmodSync(u.zdotdir, 0o555);
  try {
    assert.deepEqual(await setUpShell(await u.launcher(), u.env), { done: "unwritable", file: u.rc });
  } finally { chmodSync(u.zdotdir, 0o755); }
  assert.equal(readFileSync(u.rc, "utf8"), "# mine\n");
  assert.equal(realpathSync(u.rc), u.rc);
  // One that cannot be read is not written over.
  chmodSync(u.rc, 0o000);
  try {
    assert.deepEqual(await setUpShell(await u.launcher(), u.env), { done: "unwritable", file: u.rc });
  } finally { chmodSync(u.rc, 0o644); }
  assert.equal(readFileSync(u.rc, "utf8"), "# mine\n");
});

test("bash: the function there already, but the login file no longer reads .bashrc: only the line is added; with only .profile, it goes there", { skip }, async () => {
  const u = await user(BASH);
  const entry = await u.launcher();
  writeFileSync(u.rc, `${piFunction(entry)}\n`);
  assert.deepEqual(await setUpShell(entry, u.env), { done: "set", files: [u.file(".bash_profile")] });
  assert.equal(readFileSync(u.rc, "utf8"), `${piFunction(entry)}\n`);
  await removeShell(u.env);
  writeFileSync(u.file(".profile"), "export MINE=1\n");
  assert.deepEqual(await setUpShell(entry, u.env), { done: "set", files: [u.rc, u.file(".profile")] });
  assert.equal(existsSync(u.file(".bash_profile")), false);
  await removeShell(u.env);
  assert.equal(readFileSync(u.file(".profile"), "utf8"), "export MINE=1\n");
});

test("bash: a .bashrc that only a login shell reads to its end: a new interactive shell does not find the function, so it is taken away", { skip }, async () => {
  const u = await user(BASH);
  writeFileSync(u.rc, "shopt -q login_shell || return\n");
  writeFileSync(u.file(".bash_profile"), '. "$HOME/.bashrc"\n');
  assert.deepEqual(await setUpShell(await u.launcher(), u.env), { done: "not-found" });
  assert.equal(readFileSync(u.rc, "utf8"), "shopt -q login_shell || return\n");
  assert.equal(readFileSync(u.file(".bash_profile"), "utf8"), '. "$HOME/.bashrc"\n');
});

test("the shell and its settings file without SHELL or HOME", () => {
  assert.deepEqual(shellOf({}), { kind: "other", name: "" });
  assert.deepEqual(shellOf({ SHELL: "/usr/local/bin/bash" }), { kind: "bash", path: "/usr/local/bin/bash" });
  assert.equal(settingsFileOf({ kind: "bash" }, {}), join(homedir(), ".bashrc"));
  assert.equal(settingsFileOf({ kind: "zsh" }, { HOME: "/h", ZDOTDIR: "" }), "/h/.zshrc");
});
