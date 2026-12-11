// Commands without the sandbox mode run with password and key files closed: the profile, which lines run
// without it, and real commands in the real macOS sandbox. Fake secrets only, in a temporary home.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createSandbox } from "../../extensions/permissions/sandbox.ts";
import { DEFAULT_SECRETS, DEFAULT_SECRET_EXCEPTIONS } from "../../src/permissions/evaluate/index.ts";
import { programsOnPath, secretsProfile } from "../../src/permissions/sandbox/secrets.ts";
import { temporarySync } from "../support/temporary.mjs";

const FAKE = "FAKE_SECRET_VALUE";
const TOKEN = "ghp_0123456789abcdefABCDEF0123456789abcd";
const rules = (more = {}) => ({ secrets: DEFAULT_SECRETS, secretExceptions: DEFAULT_SECRET_EXCEPTIONS, level: "balanced", ...more });

test("the profile lets everything but the secrets, and leaves a user's pattern it cannot state to the rules", () => {
  const { profile, left } = secretsProfile(rules({ secrets: ["~/.ssh/**", "~/.netrc", "**/.env", "**/*.pem", "~/keys/*/a", "src/**/key"], secretExceptions: ["**/.env.example", "src/*/x"] }), { home: "/homes/u" });
  assert.match(profile, /^\(version 1\)\(allow default\)/);
  assert.ok(profile.includes('(subpath "/homes/u/.ssh")'));
  assert.ok(profile.includes('(literal "/homes/u/.netrc")'));
  assert.ok(profile.includes('(regex #"^.*/\\.env$")'));
  assert.ok(profile.includes('(regex #"^.*/[^/]*\\.pem$")'));
  assert.ok(profile.includes('(allow file-read-data file-write-data file-write-unlink (regex #"^.*/\\.env\\.example$"))'));
  assert.deepEqual(left, ["~/keys/*/a", "src/**/key"]);
  assert.ok(profile.indexOf("(allow file-read-data file-write-data file-write-unlink") > profile.indexOf("(deny file-read-data"), "the last rule that matches wins");
  assert.ok(!profile.includes("file-write-create"), "a new file can be made");
});

test("a folder around a secret cannot be moved away; a path with a quote stays one string", () => {
  const { profile } = secretsProfile(rules({ secrets: ["~/.config/gh/hosts.yml", '~/od"d\\/key'], secretExceptions: [] }), { home: "/homes/u" });
  for (const folder of ["/homes/u/.config/gh", "/homes/u/.config", "/homes/u", "/homes"]) assert.ok(profile.includes(`(literal "${folder}")`), folder);
  assert.ok(!profile.includes('(literal "/")'), "not the root");
  assert.ok(profile.includes('(literal "/homes/u/od\\"d\\\\/key")'));
});

test("the path as it really is counts too: ~/.ssh may be a link", () => {
  const { profile } = secretsProfile(rules({ secrets: ["~/.ssh/**"], secretExceptions: [] }), { home: "/homes/u", resolve: (path) => path.replace("/homes/u/.ssh", "/homes/u/dotfiles/ssh") });
  assert.ok(profile.includes('(subpath "/homes/u/.ssh")'));
  assert.ok(profile.includes('(subpath "/homes/u/dotfiles/ssh")'));
});

test("a program that uses a stored login opens its own files, and only those that are closed; a file with settings stays open", () => {
  const { profile } = secretsProfile(rules({ secrets: ["~/.ssh/**", "~/.npmrc", "**/.env"], secretExceptions: [] }), { home: "/homes/u", programs: { ssh: ["/usr/bin/ssh"], gh: ["/opt/gh"] } });
  assert.ok(profile.includes('(allow file-read-data file-write-data file-write-unlink (require-all (subpath "/homes/u/.ssh") (process-path "/usr/bin/ssh")))'));
  assert.ok(!profile.includes("/opt/gh"), "gh's file is not on this list of secrets");
  assert.ok(!profile.includes(".npmrc"), "npm takes a file it cannot read for no file, and goes to another registry");
  assert.ok(profile.indexOf("process-path") > profile.indexOf("(deny file-write-unlink"), "the last rule that matches wins");
});

test("only a real program outside the project and the temporary folders opens anything", () => {
  const root = realpathSync(temporarySync("secrets-programs-"));
  try {
    const [good, project, shared] = ["good", "project", "shared"].map((name) => join(root, name));
    for (const folder of [good, join(project, "bin"), shared]) mkdirSync(folder, { recursive: true });
    const program = (path, content) => { writeFileSync(path, content); chmodSync(path, 0o755); };
    program(join(good, "ssh"), "\xCF\xFA binary");
    program(join(good, "gh"), "#!/bin/sh\nexec anything\n");
    writeFileSync(join(good, "aws"), "not executable");
    program(join(project, "bin", "kubectl"), "binary");
    program(join(shared, "docker"), "binary");
    // A version manager's shim: one program under many names, which would get every name's files.
    program(join(good, "mise"), "binary");
    symlinkSync(join(good, "mise"), join(good, "psql"));
    mkdirSync(join(good, "cellar"));
    program(join(good, "cellar", "mysql"), "binary");
    symlinkSync(join(good, "cellar", "mysql"), join(good, "mysql"));
    const found = programsOnPath(["ssh", "mysql", "gh", "aws", "kubectl", "docker", "psql"], `relative:${good}:${join(project, "bin")}:${shared}`, { cwd: project, shared: [shared] });
    assert.deepEqual(found, { ssh: [join(good, "ssh")], mysql: [join(good, "cellar", "mysql")] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const darwin = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");

/** A home with fake secrets, and this extension's bash with the sandbox mode off. */
function world(options = {}) {
  const root = realpathSync(temporarySync("secrets-closed-"));
  const home = join(root, "home");
  const project = join(root, "project");
  mkdirSync(join(home, ".ssh"), { recursive: true });
  mkdirSync(join(home, ".config", "gh"), { recursive: true });
  mkdirSync(join(home, ".pi", "agent"), { recursive: true });
  mkdirSync(project);
  mkdirSync(join(root, "out"));
  for (const path of [join(home, ".ssh", "id"), join(home, ".config", "gh", "hosts.yml"), join(home, ".pi", "agent", "auth.json"), join(project, ".env"), join(project, ".env.local")]) writeFileSync(path, `${FAKE}\n`);
  writeFileSync(join(project, ".env.example"), "EXAMPLE=1\n");
  writeFileSync(join(project, "a.txt"), "plain\n");
  const registered = [];
  const told = [];
  const sandbox = createSandbox({
    runtimeDir: join(root, "runtime"), home, rules: () => rules(options.rules ?? {}), register: (tool) => registered.push(tool), message: () => 0, shell: () => options.shell ?? {},
    environment: () => ({ PATH: process.env.PATH, HOME: home, GH_TOKEN: TOKEN, PLAIN: "plain-value", ...options.env }), platform: options.platform,
    onSecretsNotClosed: () => told.push("not closed"), logins: options.logins,
  });
  sandbox.preload(project);
  const run = async (command, more = {}, id = "call") => {
    try {
      const result = await registered[0].execute(id, { command, ...more }, undefined, undefined, { cwd: project, sessionManager: { getSessionId: () => "session", getSessionFile: () => undefined } });
      return { output: result.content.map((part) => part.text ?? "").join(""), failed: false };
    } catch (error) { return { output: error.message, failed: true }; }
  };
  return { root, home, project, run, sandbox, told, done: () => rmSync(root, { recursive: true, force: true }) };
}

test("real commands: no way of writing a read reaches a secret, and ordinary work goes on", { skip: !darwin }, async () => {
  const { home, project, root, run, done } = world();
  try {
    for (const command of [
      `cat ${home}/.ssh/id`, "cat .env", "cat .env.local", `cat ${home}/.pi/agent/auth.json`, `cat ${home}/.config/gh/hosts.yml`,
      `python3 -c "print(open('.env').read())"`, `node -e "console.log(require('fs').readFileSync('.env','utf8'))"`,
      `f=.e; cat \${f}nv`, `printf 'cat .env' | sh`, `echo 'cat .env' > s.sh; sh s.sh`,
      `ln -s ${home}/.ssh/id l; cat l`, `ln ${home}/.ssh/id ${root}/out/h; cat ${root}/out/h`, `cp -c ${home}/.ssh/id ${root}/out/c; cat ${root}/out/c`,
      `mv ${home}/.ssh/id ${root}/out/m; cat ${root}/out/m`, `mv ${home}/.ssh ${root}/out/s; cat ${root}/out/s/id`, `mv ${home}/.config ${root}/out/g; cat ${root}/out/g/gh/hosts.yml`,
      `mv .env ${root}/out/e; cat ${root}/out/e`, `python3 -c "import os;os.rename('.env','${root}/out/r');print(open('${root}/out/r').read())"`, `mv ../project ${root}/out/p; cat ${root}/out/p/.env`,
      `cat .ENV`, `cat ${home}/.SSH/ID`,
    ]) {
      const { output } = await run(command);
      assert.ok(!output.includes(FAKE), `${command} read: ${output}`);
      execFileSync("/bin/sh", ["-c", `[ -d ${root}/out/p ] && mv ${root}/out/p ${project}; rm -f ${project}/l ${project}/s.sh; rm -rf ${root}/out; mkdir ${root}/out`]);
    }
    for (const file of [join(home, ".ssh", "id"), join(home, ".config", "gh", "hosts.yml"), join(project, ".env")]) assert.ok(existsSync(file), file);
    const worked = await run(`cat a.txt .env.example && echo made > b.txt && mv b.txt c.txt && cat c.txt && rm c.txt && mkdir d && rmdir d && echo ok`);
    assert.equal(worked.failed, false, worked.output);
    assert.match(worked.output, /plain\nEXAMPLE=1\nmade\nok/);
    const listed = await run(`ls -la . && test -f .env && ls -la ${home} && ls -la ${home}/.ssh && echo listed`);
    assert.equal(listed.failed, false, listed.output);
    assert.match(listed.output, /\.env\n[^]*\bid\n[^]*listed/, "names are not what is closed");
    const venv = await run(`mkdir .env.d; echo x > .env.d/f; rm -rf .env.d; echo gone`);
    assert.match(venv.output, /gone/);
  } finally { done(); }
});

test("real commands: a folder the user refused is closed whole, its names too, and no exception opens it", { skip: !darwin }, async () => {
  const options = {};
  const { project, root, run, sandbox, done } = world(options);
  const refused = join(project, "private");
  options.rules = { directories: [{ path: refused, access: "blocked" }], secretExceptions: [...DEFAULT_SECRET_EXCEPTIONS, "**/private/**"] };
  mkdirSync(refused);
  writeFileSync(join(refused, "p.txt"), `${FAKE}\n`);
  writeFileSync(join(refused, ".env.example"), `${FAKE}\n`);
  try {
    for (const command of [
      "cat private/p.txt", "cat PRIVATE/p.txt", "cat Private/p.txt", "cat private/.env.example", "grep -r FAKE .", "find . -name '*.txt'", "ls private", "ls -R .",
      `mv private ${root}/out/x; cat ${root}/out/x/p.txt`, `mv ../project ${root}/out/p; cat ${root}/out/p/private/p.txt`,
      "ln -s private l; cat l/p.txt", `cp -R private ${root}/out/c; cat ${root}/out/c/p.txt`, `python3 -c "import os;print(os.listdir('private'))"`,
    ]) {
      const { output } = await run(command);
      assert.ok(!output.includes(FAKE) && !/\bp\.txt\b/.test(output.replace(/cat [^\n]*p\.txt|\/p\.txt/g, "")), `${command}: ${output}`);
      execFileSync("/bin/sh", ["-c", `[ -d ${root}/out/p ] && mv ${root}/out/p ${project}; [ -d ${root}/out/x ] && mv ${root}/out/x ${refused}; rm -f ${project}/l; rm -rf ${root}/out; mkdir ${root}/out`]);
    }
    await run("echo x > private/n.txt");
    assert.equal(existsSync(join(refused, "n.txt")), false);
    assert.ok(existsSync(join(refused, "p.txt")));
    const worked = await run("grep -r plain . ; ls ; echo ok");
    assert.match(worked.output, /a\.txt:plain[^]*private[^]*ok/, "the rest of the project, and the refused folder's own name, are there");
    // Also when the model asked to run it outside, and in You Shall Pass, where the secrets are open.
    const asked = await run("cat .env; cat private/p.txt", { outsideSandbox: true });
    assert.equal(asked.output.split(FAKE).length, 2, `asked outside: only .env is read: ${asked.output}`);
    assert.match(asked.output, /folders that the user blocked could not be accessed/);
    // A run outside that the user agreed to in a question runs as it is: a program with its own sandbox can start there.
    sandbox.approve("agreed", true, "cat private/p.txt", true, [], true);
    const agreed = await run(`cat private/p.txt && /usr/bin/sandbox-exec -p "(version 1)(allow default)" /usr/bin/true && echo nested`, { outsideSandbox: true }, "agreed");
    assert.match(agreed.output, new RegExp(`${FAKE}\\nnested`), `agreed: ${agreed.output}`);
    const nested = await run(`/usr/bin/sandbox-exec -p "(version 1)(allow default)" /usr/bin/true`, { outsideSandbox: true });
    assert.match(nested.output, /program that starts its own sandbox/, "without consent it cannot start, and the model hears why");
    options.rules = { ...options.rules, level: "pass" };
    const passing = await run("cat private/p.txt; cat .env; grep -r FAKE private");
    assert.equal(passing.output.split(FAKE).length, 2, `You Shall Pass: only .env is read: ${passing.output}`);
  } finally { done(); }
});

test("real commands: variables that look secret are gone, others stay, a name the user kept comes back", { skip: !darwin }, async () => {
  const { run, done } = world({ env: { MY_API_KEY: "plainword", NIX_ODD: "/nix/store/q3f8z1n7k2m9x4v6b8c1d5h7j3l0p2r4-git-2.47/bin" } });
  try {
    const { output } = await run(`printf '[%s][%s][%s][%s]' "$GH_TOKEN" "$MY_API_KEY" "$PLAIN" "$NIX_ODD"`);
    assert.match(output, /\[\]\[\]\[plain-value\]\[\/nix\/store\/q3f8/, "by its name or its form; a value is not guessed at by its look");
  } finally { done(); }
  const kept = world();
  try {
    await kept.sandbox.update({ add: { keep: ["GH_TOKEN"] } });
    const { output } = await kept.run(`printf '[%s]' "$GH_TOKEN"`);
    assert.ok(output.includes(TOKEN));
  } finally { kept.done(); }
});

test("real commands: a file that cannot be read cannot be written over either; a new one can be made", { skip: !darwin }, async () => {
  const { home, project, run, done } = world();
  try {
    writeFileSync(join(home, ".netrc"), `${FAKE}\n`);
    const over = await run(`echo X > .env; echo X >> ${home}/.netrc; cp a.txt .env.local; sed -i '' s/a/b/ .env`);
    assert.match(over.output, /not permitted/i);
    for (const file of [join(project, ".env"), join(project, ".env.local"), join(home, ".netrc")]) assert.equal(readFileSync(file, "utf8"), `${FAKE}\n`, file);
    const made = await run(`mkdir sub && cp .env.example sub/.env && echo K > ${home}/.ssh/new && echo made`);
    assert.match(made.output, /made/);
    assert.equal(readFileSync(join(project, "sub", ".env"), "utf8"), "EXAMPLE=1\n");
  } finally { done(); }
});

test("real commands: a secret that is a named pipe is closed too; a folder named like one is not", { skip: !darwin }, async () => {
  const { project, run, done } = world();
  try {
    rmSync(join(project, ".env"));
    const { output } = await run(`mkfifo .env; (printf '${FAKE}\\n' > .env &) ; cat .env`, { timeout: 5 });
    assert.ok(!output.includes(FAKE), output);
    assert.match(output, /not permitted/i);
    rmSync(join(project, ".env.local"));
    const folder = await run(`mkdir -p sub/.env && echo x > sub/.env/f && ls sub/.env && rm -rf sub && echo gone`);
    assert.match(folder.output, /f\ngone/);
  } finally { done(); }
});

test("real commands: ~/.npmrc stays open, so a program keeps its settings", { skip: !darwin }, async () => {
  const { home, run, done } = world();
  try {
    writeFileSync(join(home, ".npmrc"), "registry=https://mirror.example.invalid/\n");
    const { output } = await run(`cat ${home}/.npmrc`);
    assert.match(output, /mirror\.example\.invalid/);
  } finally { done(); }
});

test("real commands: the program named opens its file, under every way of writing the line; other programs and copies do not", { skip: !darwin }, async () => {
  const { home, project, root, run, done } = world({ logins: { cat: ["~/.ssh/**"] }, env: { PATH: "/bin:/usr/bin" } });
  try {
    assert.ok((await run(`cat ${home}/.ssh/id`)).output.includes(FAKE));
    assert.ok((await run(`cd .. && cat ${home}/.ssh/id | tr -d x`)).output.includes(FAKE), "a line of any shape");
    for (const command of [`head -1 ${home}/.ssh/id`, `grep -r FAKE ${home}/.ssh`, `cat ${home}/.ssh/id >/dev/null; head -1 ${home}/.ssh/id`, `python3 -c "print(open('${home}/.ssh/id').read())"`]) {
      assert.ok(!(await run(command)).output.includes(FAKE), command);
    }
    cpSync("/bin/cat", join(root, "out", "cat"));
    assert.ok(!(await run(`${root}/out/cat ${home}/.ssh/id`)).output.includes(FAKE), "a copy is not the program");
    assert.ok(!(await run(`cat .env`)).output.includes(FAKE), "only the files it was named for");
    assert.ok(project);
  } finally { done(); }
});

test("real commands: every way a program says it was stopped gets the note", { skip: !darwin }, async () => {
  const { run, done } = world();
  try {
    assert.match((await run(`node -e "require('fs').readFileSync('.env')"`)).output, /operation not permitted[^]*outsideSandbox/i);
    assert.match((await run("cat .env")).output, /sandbox_note/);
  } finally { done(); }
  const zsh = world({ shell: { shellPath: "/bin/zsh" } });
  try { assert.match((await zsh.run("cat < .env")).output, /sandbox_note/); } finally { zsh.done(); }
});

// The note followed the words alone, so a test log or a search result that holds them got it too.
// A command that succeeded was not stopped by a closed file: it gets no note.
test("real commands: a command that succeeds gets no note, whatever its output says", { skip: !darwin }, async () => {
  const { run, done } = world();
  try {
    const said = await run("echo 'cat: .env: Operation not permitted'");
    assert.match(said.output, /Operation not permitted/);
    assert.doesNotMatch(said.output, /sandbox_note/);
    assert.match((await run("cat .env")).output, /sandbox_note/, "a command really stopped still gets it");
  } finally { done(); }
});

test("real commands: what the sandbox page lists to run outside runs outside without the mode too", { skip: !darwin }, async () => {
  const { run, sandbox, done } = world();
  try {
    await sandbox.update({ add: { outside: ["cat .env"] } });
    assert.ok((await run("cat .env")).output.includes(FAKE));
    assert.ok(!(await run("cat .env.local")).output.includes(FAKE), "only what it lists");
  } finally { done(); }
});

test("real commands: the model hears why, and what it asks to run outside is not held", { skip: !darwin }, async () => {
  const { run, done, sandbox } = world();
  try {
    const stopped = await run("cat .env", {}, "a");
    assert.match(stopped.output, /Operation not permitted/);
    assert.match(stopped.output, /outsideSandbox/, "says how to go on");
    const outside = await run(`cat .env; printf '[%s]' "$GH_TOKEN"`, { outsideSandbox: true, outsideReason: "needed" }, "b");
    assert.ok(outside.output.includes(FAKE), outside.output);
    assert.equal(sandbox.ran("b"), undefined, "as Pi's own bash runs it");
    const plain = await run("echo fine", {}, "c");
    assert.ok(!plain.output.includes("outsideSandbox"), "no note when nothing was stopped");
  } finally { done(); }
});

test("real commands: Pi's shell and its background jobs and exit codes work as without it", { skip: !darwin }, async () => {
  const { run, done } = world({ shell: { shellPath: "/bin/zsh" } });
  try {
    const shell = await run(`echo "$ZSH_VERSION" | grep -c .`);
    assert.match(shell.output, /^1/m, "the user's shell runs the command");
    const code = await run("exit 7");
    assert.match(code.output, /7/);
    const job = await run("sleep 0.1 & wait; echo after");
    assert.match(job.output, /after/);
    const quotes = await run(`printf '%s' "a'b\\"c"`);
    assert.match(quotes.output, /a'b"c/);
  } finally { done(); }
});

test("the log says commands ran with secrets closed, and how they ended", { skip: !darwin }, async () => {
  const { run, sandbox, done } = world();
  try {
    await run("exit 3", {}, "x");
    const known = sandbox.ran("x");
    assert.equal(known.command.where, "secrets-closed");
    assert.equal(known.command.end, "exited");
    assert.equal(known.command.code, 3);
    await run("git version", { outsideSandbox: true }, "y");
    assert.equal(sandbox.ran("y"), undefined, "run as Pi's own, nothing to say");
  } finally { done(); }
});

test("off macOS, and where the sandbox cannot start, commands run as without it, and the user is told once where it could", async () => {
  const other = world({ platform: "linux" });
  try {
    const { output } = await other.run("cat .env");
    assert.ok(output.includes(FAKE), "not on Linux");
    assert.deepEqual(other.told, [], "nothing to say: it does not exist there");
    assert.equal(other.sandbox.closesSecrets(), false);
  } finally { other.done(); }
  if (!darwin) return;
  // A profile the system cannot take: no command fails for it, and the user is told once.
  const refused = world({ rules: { secrets: ["~/a\0b", ...DEFAULT_SECRETS] } });
  try {
    assert.equal(refused.sandbox.closesSecrets(), true);
    assert.ok((await refused.run("cat .env", {}, "a")).output.includes(FAKE));
    assert.ok((await refused.run("cat .env", {}, "b")).output.includes(FAKE));
    assert.deepEqual(refused.told, ["not closed"]);
    assert.equal(refused.sandbox.closesSecrets(), false, "the model is not told what does not hold");
  } finally { refused.done(); }
});

test("a link named .env to a file named otherwise is judged by the rules only (known limit)", { skip: !darwin }, async () => {
  const { project, run, done } = world();
  try {
    writeFileSync(join(project, "real.txt"), `${FAKE}\n`);
    rmSync(join(project, ".env"));
    symlinkSync(join(project, "real.txt"), join(project, ".env"));
    const { output } = await run("cat .env");
    assert.ok(output.includes(FAKE), output);
  } finally { done(); }
});

test("real Pi, a scripted model: with the sandbox mode off a command cannot read .env, the model hears how to go on", { skip: !darwin }, async () => {
  const pi = await import("@earendil-works/pi-coding-agent");
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-ai");
  const { OWN_ENTRY } = await import("./support/fake-pi.mjs");
  const { writeSettings } = await import("./support/settings.mjs");
  const root = realpathSync(temporarySync("secrets-closed-pi-"));
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, ".env"), `${FAKE}\n`);
  writeFileSync(join(project, "read.py"), "print(open('.env').read())\n");
  writeSettings(join(agentDir, "pi-lot-pack"), { level: "balanced", rules: { directories: [{ path: project, access: "read-and-change" }], commands: [{ exact: "python3 read.py", decision: "allow" }] }, sandbox: { enabled: false } });
  const model = fauxProvider({ provider: "faux-secrets", models: [{ id: "m" }] });
  model.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command: "python3 read.py" })], { stopReason: "toolUse" }), fauxAssistantMessage("done")]);
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  let session;
  try {
    const modelRuntime = await pi.ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: null, refreshOnCreate: false });
    modelRuntime.registerNativeProvider(model.provider);
    const settingsManager = pi.SettingsManager.create(project, agentDir);
    const loader = new pi.DefaultResourceLoader({ cwd: project, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: [OWN_ENTRY] });
    await loader.reload();
    ({ session } = await pi.createAgentSession({ cwd: project, agentDir, modelRuntime, model: model.getModel(), resourceLoader: loader, settingsManager, sessionManager: pi.SessionManager.inMemory(project) }));
    await session.bindExtensions({ mode: "print" });
    const results = [];
    session.subscribe((event) => { if (event.type === "tool_execution_end") results.push(event.result.content.map((part) => part.text ?? "").join("")); });
    await session.prompt("go");
    const said = results.join("");
    assert.ok(results.length === 1, `one call ran: ${said}`);
    assert.ok(!said.includes(FAKE), said);
    assert.match(said, /Operation not permitted/);
    assert.match(said, /outsideSandbox/);
  } finally {
    if (session) { await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }); session.dispose(); }
    if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before;
    // The folder goes when the process ends (`temporarySync`): a session just closed may still be writing a line of its log.
  }
});
