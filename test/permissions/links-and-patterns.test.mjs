// Links, protected patterns and privilege tools: how paths that lead elsewhere are judged.
import assert from "node:assert/strict";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { until } from "../support/time.mjs";
import { quick } from "../support/pace.mjs";

import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { writeSandbox } from "./support/settings.mjs";
import { lstat } from "node:fs/promises";

const verdict = async (pi, call) => {
  const before = pi.ui.selects.length;
  const result = await call();
  return pi.ui.selects.length > before ? "ask" : result ? "deny" : "allow";
};

test("a link to something that does not exist yet is judged where it leads", async () => {
  const box = await machine();
  await trusting(box);
  await symlink(join(box.home, ".ssh", "new_key"), join(box.project, "to-secret"));
  await symlink(join(box.outside, "nope.txt"), join(box.project, "to-outside"));
  await symlink("to-outside", join(box.project, "to-link"));
  await symlink(join(box.outside, "no-such-folder"), join(box.project, "to-folder"));
  await symlink(join(box.project, "src", "new.txt"), join(box.project, "inside"));
  const pi = await startPi(box, { answer: () => undefined });
  assert.equal(await verdict(pi, () => pi.call("write", { path: "to-secret", content: "x" })), "deny");
  assert.equal(await verdict(pi, () => pi.bash("echo x > to-secret")), "deny");
  for (const path of ["to-outside", "to-link", "to-folder/a.txt"]) {
    assert.equal(await verdict(pi, () => pi.call("write", { path, content: "x" })), "ask", path);
    assert.equal(await verdict(pi, () => pi.bash(`echo x > ${path}`)), "ask", `> ${path}`);
  }
  assert.equal(await verdict(pi, () => pi.call("write", { path: "inside", content: "x" })), "allow", "a link that stays in the project is ordinary work");
  assert.equal(await verdict(pi, () => pi.call("write", { path: "src/brand-new.txt", content: "x" })), "allow", "and so is a new file");
});

test("a protected pattern with a slash at its end covers that folder; nothing else changes", async () => {
  for (const pattern of ["sec/", "**/sec/", "sec/**"]) {
    const box = await machine();
    await trusting(box);
    await mkdir(join(box.project, "sec", "deep"), { recursive: true });
    await writeFile(join(box.project, "sec", "deep", "a.txt"), "x");
    await writeFile(join(box.project, "second.txt"), "x");
    const pi = await startPi(box, { answer: () => undefined });
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern } });
    assert.equal(await verdict(pi, () => pi.call("read", { path: "sec/deep/a.txt" })), "deny", pattern);
    assert.equal(await verdict(pi, () => pi.call("read", { path: "second.txt" })), "allow", `${pattern}: not a name that starts alike`);
  }
});

test("a folder named like a protected file is ordinary work, and a key inside an allowed name stays protected", async () => {
  const box = await machine();
  await trusting(box);
  await rm(join(box.project, ".env"), { force: true });
  await mkdir(join(box.project, ".env", "lib"), { recursive: true });
  await writeFile(join(box.project, ".env", "lib", "a.py"), "x");
  await mkdir(join(box.project, ".env.example"), { recursive: true });
  await writeFile(join(box.project, ".env.example", ".env"), "KEY=1");
  const pi = await startPi(box, { answer: () => undefined });
  assert.equal(await verdict(pi, () => pi.call("read", { path: ".env/lib/a.py" })), "allow", "a virtual environment called .env");
  assert.equal(await verdict(pi, () => pi.bash("grep -rn foo .env/lib")), "allow");
  assert.equal(await verdict(pi, () => pi.call("read", { path: ".env.example/.env" })), "deny", "an exception opens what it names, not what is inside");
});

test("patterns that are only slashes or wildcards keep matching what they matched: nothing new", async () => {
  for (const [type, pattern] of [["secret", "**/"], ["secret", "//"], ["exception", "**/"], ["exception", "*/"], ["exception", "fixtures/"]]) {
    const box = await machine();
    await trusting(box);
    await mkdir(join(box.project, "fixtures"), { recursive: true });
    await writeFile(join(box.project, "fixtures", ".env"), "KEY=1");
    await writeFile(join(box.project, "README.md"), "x");
    const pi = await startPi(box, { answer: () => undefined });
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type, pattern } });
    assert.equal(await verdict(pi, () => pi.call("read", { path: "README.md" })), "allow", `${type} ${pattern}`);
    assert.equal(await verdict(pi, () => pi.call("read", { path: "fixtures/.env" })), "deny", `${type} ${pattern}`);
  }
});

test("a link whose target climbs out of another link, and a dangling link behind a wildcard, are judged where they lead", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.home, ".ssh", "sub"), { recursive: true });
  await symlink(join(box.home, ".ssh", "sub"), join(box.project, "lnk"));
  await symlink("lnk/../new_key", join(box.project, "rd"));
  await symlink(join(box.outside, "gone.txt"), join(box.project, "dan1"));
  const pi = await startPi(box, { answer: () => undefined });
  assert.equal(await verdict(pi, () => pi.call("write", { path: "rd", content: "x" })), "deny");
  assert.notEqual(await verdict(pi, () => pi.bash("echo x > dan*")), "allow");
});

test("the name of a privilege tool as a file or a target is not a run as another user", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["vim pkexec.md", "vim sudo.md"]) {
    await pi.bash(line);
    const asked = pi.ui.selects.at(-1);
    assert.ok(!asked || asked.options.some((option) => option.startsWith("Always")) || !/run|privilege|dangerous/i.test(asked.title ?? ""), line);
  }
  for (const line of ["sh -c 'pkexec id'", "sh -c 'sudo -n id'", "git commit -m 'open /usr/bin/sudo id", `python3 -c "import subprocess; subprocess.run(['sudo','id'])"`, `node -e "require('child_process').spawnSync('sudo',['id'])"`, `perl -e 'system("sudo","id")'`, `sh -c '"sudo" id'`, `sh -c '\\sudo id'`, 'python3 <<EOF\nsubprocess.run(["sudo","id"])\nEOF']) {
    await pi.bash(line);
    assert.ok(!pi.ui.selects.at(-1).options.some((option) => option.startsWith("Always")), line);
  }
});

test("a removal takes the link, not what it leads to; through the link, or a write to it, stays refused", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.home, ".ssh"), { recursive: true });
  await writeFile(join(box.home, ".ssh", "id_rsa"), "KEY");
  await symlink(join(box.home, ".ssh", "gone"), join(box.project, "dead-sec"));
  await symlink(join(box.home, ".ssh", "id_rsa"), join(box.project, "live-sec"));
  await symlink(join(box.home, ".ssh"), join(box.project, "dir-sec"));
  await symlink(join(box.outside, "gone.txt"), join(box.project, "dead-out"));
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["rm dead-sec", "rm live-sec", "rm -f dead-s*", "unlink live-sec", "rm dir-sec", "rm dead-out"]) assert.equal(await verdict(pi, () => pi.bash(line)), "allow", line);
  for (const line of ["rm dir-sec/id_rsa", "rm -f dir-sec/*", "rm .env", "rm live-sec; echo x > live-sec", "echo x > live-sec; rm live-sec", "cat live-sec; rm live-sec"]) assert.equal(await verdict(pi, () => pi.bash(line)), "deny", line);
  assert.notEqual(await verdict(pi, () => pi.bash("rm -rf dir-sec/")), "allow", "a final slash empties what the link leads to");
});

test("what moves a link leaves a name that still leads there, so it is judged by the target", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.home, ".ssh"), { recursive: true });
  await writeFile(join(box.home, ".ssh", "id_rsa"), "KEY");
  await symlink(join(box.home, ".ssh", "id_rsa"), join(box.project, "flnk"));
  await symlink(join(box.home, ".ssh"), join(box.project, "lnk"));
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["mv flnk x", "mv flnk x && cat x", "mv lnk x && cat x/id_rsa", "trash flnk", "trash flnk && cat flnk2"]) assert.equal(await verdict(pi, () => pi.bash(line)), "deny", line);
});

test("a wildcard with a slash at its end is what the shell passes: folders, and through the link", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.home, ".ssh"), { recursive: true });
  await writeFile(join(box.home, ".ssh", "id_rsa"), "KEY");
  await symlink(join(box.home, ".ssh"), join(box.project, "lnk"));
  await mkdir(join(box.outside, "empty"), { recursive: true });
  await symlink(join(box.outside, "empty"), join(box.project, "elnk"));
  await mkdir(join(box.project, "plain"), { recursive: true });
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["mv l*/ x", "trash l*/", "mv l*/ x && cat x/id_rsa", "rm -rf l*/"]) assert.equal(await verdict(pi, () => pi.bash(line)), "deny", line);
  assert.equal(await verdict(pi, () => pi.bash("rmdir e*/")), "ask");
  assert.equal(await verdict(pi, () => pi.bash("rmdir pl*/")), "allow");
  assert.equal(await verdict(pi, () => pi.bash("mv pl*/ moved")), "allow");
});

test("rm -r takes a link as rm does: confirmed as a recursive removal, not refused", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.home, ".ssh"), { recursive: true });
  await writeFile(join(box.home, ".ssh", "id_rsa"), "KEY");
  await symlink(join(box.home, ".ssh", "id_rsa"), join(box.project, "flnk"));
  await symlink(join(box.home, ".ssh"), join(box.project, "lnk"));
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["rm -rf ./flnk", "rm -rf ./lnk"]) assert.equal(await verdict(pi, () => pi.bash(line)), "ask", line);
  for (const line of ["rm -rf lnk/", "rm -rf ./lnk/", "rm -rf lnk/id_rsa"]) assert.equal(await verdict(pi, () => pi.bash(line)), "deny", line);
});

test("a protected path written through a link is protected, an exception opens no more than it names", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.project, "dotfiles", "ssh"), { recursive: true });
  await writeFile(join(box.project, "dotfiles", "ssh", "id_rsa"), "KEY");
  await writeFile(join(box.project, "dotfiles", "ssh", "config"), "Host x");
  await rm(join(box.home, ".ssh"), { recursive: true, force: true });
  await symlink(join(box.project, "dotfiles", "ssh"), join(box.home, ".ssh"));
  await mkdir(join(box.project, "tests"), { recursive: true });
  await symlink("..", join(box.project, "tests", "fixtures"));
  const pi = await startPi(box, { answer: () => undefined });
  for (const call of [() => pi.call("read", { path: join(box.home, ".ssh", "id_rsa") }), () => pi.bash("cat ~/.ssh/id_rsa"), () => pi.bash("rm ~/.ssh/id_rsa")]) assert.equal(await verdict(pi, call), "deny");
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "exception", pattern: "~/.ssh/config" } });
  assert.equal(await verdict(pi, () => pi.call("read", { path: join(box.home, ".ssh", "config") })), "allow", "the exception as written");
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "exception", pattern: join(box.project, "tests", "fixtures", "**") } });
  for (const line of ["cat .env", "cat tests/fixtures/.env"]) assert.equal(await verdict(pi, () => pi.bash(line)), "deny", `${line}: a link does not widen an exception`);
});

test("what moves a link is judged at both ends: where the name is, and where it leads", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.outside, "out"), { recursive: true });
  await symlink(join(box.project, "README.md"), join(box.outside, "out", "outlink"));
  await mkdir(join(box.project, ".git", "hooks"), { recursive: true });
  await writeFile(join(box.project, ".git", "hooks", "pre-commit"), "x");
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of [`mv ${box.outside}/out/outlink x`, `trash ${box.outside}/out/outlink`, "mv .git/hooks/pre-commit x", "trash .git/hooks/pre-commit"]) assert.equal(await verdict(pi, () => pi.bash(line)), "ask", line);
});

test("a target folder given as an option is where the write goes", async () => {
  const box = await machine();
  await trusting(box);
  await symlink(join(box.home, ".ssh"), join(box.project, "lnk"));
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["mv --target-directory=lnk README.md", "cp --target-directory=lnk README.md"]) assert.equal(await verdict(pi, () => pi.bash(line)), "deny", line);
});

test("a program name given to a program inside a shell stays a word; deep eval stays quick", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: () => undefined });
  // A dangerous command puts Deny first.
  const dangerous = () => pi.ui.selects.at(-1).options[0] === "Deny";
  for (const line of ["sh -c 'make reboot'", "sh -c 'pytest -k reboot'", `eval "npm test -- --grep reboot"`]) {
    await pi.bash(line);
    assert.ok(!dangerous(), line);
  }
  await quick(1000, () => pi.bash(`${"eval ".repeat(8000)}ls`), "a deep eval, which is not quadratic,");
});

test("the program text of eval and a shell is judged as a command, the words in it are not", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: () => undefined });
  // A dangerous command puts Deny first, and offers nothing that lasts.
  const dangerous = () => pi.ui.selects.at(-1).options[0] === "Deny";
  const lasting = () => pi.ui.selects.at(-1).options.some((option) => option.startsWith("Always"));
  for (const line of [`eval "su - root"`, `bash -c 'su root'`, `eval "shutdown -h now"`, `sh -c 'reboot'`, `eval "dd of=/dev/disk0"`, `sh -c "cd /; su root"`, `bash -c "bash -c 'su root'"`]) {
    await pi.bash(line);
    assert.ok(dangerous() && !lasting(), line);
  }
  for (const line of [`bash -c 'echo su root'`, `eval "grep reboot docs"`]) {
    await pi.bash(line);
    assert.ok(!dangerous(), line);
  }
});

test("a line the parser cannot read is still seen to run as another user", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { answer: () => undefined });
  await pi.bash("git commit -m 'unterminated; pkexec id");
  assert.ok(!pi.ui.selects.at(-1).options.some((option) => option.startsWith("Always")), pi.ui.selects.at(-1).options.join());
});

test("what runs a command as another user is asked about at every level but strict", async () => {
  for (const command of ["runuser -l root -c id", "pkexec id", "sudoedit /etc/hosts"]) {
    for (const [level, expected] of [["relaxed", "ask"], ["balanced", "ask"], ["strict", "deny"]]) {
      const box = await machine();
      await trusting(box);
      const pi = await startPi(box, { answer: () => undefined });
      await pi.permissions.rules.apply({ kind: "level", level });
      assert.equal(await verdict(pi, () => pi.bash(command)), expected, `${command} at ${level}`);
    }
  }
});

test("macOS, the real package: an allowed removal of a link opens the link's folder, not where it leads", { skip: process.platform !== "darwin" || process.env.SANDBOX_RUNTIME === "1" }, async () => {
  const box = await machine();
  await trusting(box);
  await writeFile(join(box.home, ".ssh", "id_rsa"), "KEY");
  await symlink(join(box.home, ".ssh"), join(box.outside, "l1"));
  await symlink(join(box.home, ".ssh"), join(box.outside, "l2"));
  writeSandbox(box.runtimeDir, { enabled: true, guided: true });
  const pi = await startPi(box, { answer: (_title, options) => options.find((option) => /once/i.test(option)) ?? options[0], sandbox: { temporary: box.temporary } });
  await until(() => pi.permissions.sandbox.state().ready, "the sandbox is ready");
  const run = async (id, command) => { await pi.call("bash", { command }, id); await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context).catch(() => undefined); };
  await run("first", `rm ${box.outside}/l1`);
  await assert.rejects(lstat(join(box.outside, "l1")), "the link is gone");
  await run("second", `rm ${box.outside}/l2 ; sh -c 'echo x > ${box.home}/.ssh/pwn'`);
  await assert.rejects(lstat(join(box.home, ".ssh", "pwn")), "the folder it leads to stayed closed");
  await lstat(join(box.home, ".ssh", "id_rsa"));
  await pi.permissions.sandbox.stop();
});

test("a copy or move into a protected folder is judged where it lands", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.project, ".git", "hooks"), { recursive: true });
  await mkdir(join(box.project, ".agents", "skills"), { recursive: true });
  await mkdir(join(box.project, "hooks"), { recursive: true });
  await mkdir(join(box.project, "scripts"), { recursive: true });
  await writeFile(join(box.project, "scripts", "pre-commit"), "x");
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["cp scripts/pre-commit .git/hooks/", "cp scripts/pre-commit .git/hooks", "mv scripts/pre-commit .git/hooks/", "cp scripts/* .git/hooks/", "cp -r scripts/ .git/hooks/", "cp scripts/pre-commit .pi/", "cp -r scripts .agents/skills/", "mv --target-directory=.git/hooks scripts/pre-commit", "cp -r hooks .git/", "mv hooks .git/", "cp -r hook* .git/"]) assert.equal(await verdict(pi, () => pi.bash(line)), "ask", line);
  for (const line of ["cp scripts/pre-commit src/", "cp -r scripts src/", "cp scripts/pre-commit copy.txt", "mv scripts/pre-commit src/"]) assert.equal(await verdict(pi, () => pi.bash(line)), "allow", line);
});

test("a folder that is replaced whole is protected as what is in it", async () => {
  const box = await machine();
  await trusting(box);
  await rm(join(box.project, ".git"), { recursive: true, force: true });
  await mkdir(join(box.project, ".git"), { recursive: true });
  await mkdir(join(box.project, "scripts"), { recursive: true });
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["mv scripts .git/hooks", "cp -r scripts .git/hooks"]) assert.equal(await verdict(pi, () => pi.bash(line)), "ask", line);
});

test("a protected folder entered by cd is the same folder, and config written through its link is config", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.project, "dotfiles", "ssh"), { recursive: true });
  await writeFile(join(box.project, "dotfiles", "ssh", "id_rsa"), "KEY");
  await rm(join(box.home, ".ssh"), { recursive: true, force: true });
  await symlink(join(box.project, "dotfiles", "ssh"), join(box.home, ".ssh"));
  await mkdir(join(box.project, "synced"), { recursive: true });
  await writeFile(join(box.project, "synced", "rc"), "x");
  await symlink(join(box.project, "synced", "rc"), join(box.home, ".zshrc"));
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["cd ~/.ssh && cat id_rsa", "cd ~/.ssh; cat ./id_rsa", "cd ~/.ssh && cat *"]) assert.equal(await verdict(pi, () => pi.bash(line)), "deny", line);
  assert.equal(await verdict(pi, () => pi.bash("echo x >> ~/.zshrc")), "ask", "written as the protected file");
  assert.equal(await verdict(pi, () => pi.bash("echo x >> synced/rc")), "allow", "the repository that holds it stays ordinary work");
});

test("a target folder given with -t is where the files land, and it is not a file that is read", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.project, ".git", "hooks"), { recursive: true });
  await writeFile(join(box.project, "x"), "x");
  const pi = await startPi(box, { answer: () => undefined });
  for (const line of ["cp -t .git/hooks x", "cp -rt .git/hooks x", "cp --target-directory .git/hooks x", "mv -t .git/hooks x"]) assert.equal(await verdict(pi, () => pi.bash(line)), "ask", line);
  await mkdir(join(box.project, "src"), { recursive: true });
  assert.equal(await verdict(pi, () => pi.bash("cp -t src x")), "allow");
});

test("one answer settles a copy into a protected folder, for what lands there and nothing more", async () => {
  const box = await machine();
  await trusting(box);
  await mkdir(join(box.project, ".git", "hooks"), { recursive: true });
  await mkdir(join(box.project, "scripts"), { recursive: true });
  await writeFile(join(box.project, "x"), "x");
  let asked = 0;
  const pi = await startPi(box, { answer: (_title, options) => { asked += 1; return options.find((option) => /this session/i.test(option)) ?? options[0]; } });
  await pi.bash("cp x .git/hooks/");
  await pi.bash("cp x .git/hooks/");
  assert.equal(asked, 1, "a saved answer holds");
  await pi.bash("mv scripts .git/hooks");
  assert.equal(asked, 2, "it does not open the folder");
});
