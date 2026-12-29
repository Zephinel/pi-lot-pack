// The decision on one command, part by part, each written out: which file a command runs, what it certainly changes, the
// rule a question offers where a protected file is run, which rules reach it, and all that a question says of its reasons.
// The corpus holds what is decided; this holds what the decision passes on.
import assert from "node:assert/strict";
import { test } from "node:test";

import { ruledByFolder, runsFile } from "../../src/permissions/evaluate/commands.ts";
import { evaluate } from "../../src/permissions/evaluate/index.ts";
import { knownUses, onlyUser, spokenUse } from "../../src/permissions/evaluate/need.ts";
import { parseShell } from "../../src/permissions/evaluate/shell.ts";
import { fakeEnvironment, HOME, PROJECT, rulesFor } from "./support/corpus-fixture.mjs";

const SKILL = ".agents/skills/x/SKILL.md", SCRIPT = ".agents/skills/x/run.sh", HOOK = ".git/hooks/pre-commit";
/** `held`: judged as in a sandbox, which stops guessed changes of protected files. */
const judged = (command, { held = false, level = "balanced", dir, rules = {} } = {}) =>
  evaluate({ tool: "bash", input: { command } }, { ...rulesFor(level, dir), ...rules }, { ...fakeEnvironment(), ...(held ? { sandboxHolds: true } : {}) }, { builtin: true });
const rule = (decision, ...prefix) => ({ id: `${decision}:${prefix.join(" ")}`, prefix, decision });
const scripts = (folder, decision = "allow") => ({ id: `scripts:${folder}`, scripts: `${PROJECT}/${folder}`, decision });
const command = (...prefix) => ({ kind: "command", prefix });
const folder = (path, access = "read-and-change") => ({ kind: "directory", path, access });
const offers = (decision) => [decision.suggestion, ...(decision.more ?? [])].filter(Boolean);
/** Each reason with its uses, and that none is said twice. */
const says = ({ says: list = [] }) => { assert.equal(new Set(list.map(({ reason }) => reason)).size, list.length, JSON.stringify(list)); return Object.fromEntries(list.map(({ reason, uses }) => [reason, uses])); };
const uses = (line, more) => judged(line, more).facts.paths.map((path) => [path.raw, path.access]);

test("which word is the file a command runs, and nothing where that is not certain", () => {
  for (const [line, at] of [
    ["bash a.sh", 1], ["bash -e a.sh", 2], ["bash -n a.sh", undefined], ["bash -xn a.sh", undefined], ["bash -n -x a.sh", undefined], ["bash *.sh", undefined],
    ["tsx x.ts", 1], ["ts-node x.ts", 1], ["tsx x", undefined], ["ts-node watch", undefined], ["python3 x", 1], ["python x", 1],
    // A word that may be a subcommand is no file; a path is.
    ["node inspect", undefined], ["bun test", undefined], ["deno task", undefined], ["node x.js", 1], ["bun ./x", 1],
    // Options known to take no value: the whole word, not a part of it.
    ["python3 -Bu x.py", 2], ["python -Bu x.py", 2], ["python3 -B9 x.py", undefined], ["python -B9 x.py", undefined], ["python3 --x-B x.py", undefined], ["python --x-B x.py", undefined], ["python3 -X x.py", undefined],
    ["node --no-warnings x.js", 2], ["node --enable-source-maps x.js", 2], ["node --no-warnings-x x.js", undefined], ["node --x--no-warnings x.js", undefined],
    ["./a.sh b", 0], ["./a* b", undefined], ["ls", undefined], ["make build", undefined],
  ]) assert.equal(runsFile(parseShell(line).commands[0]), at, line);
});

test("a rule for a folder's scripts is about the script, or the program named by its path", () => {
  for (const [line, script] of [["bash scripts/x.sh", "scripts/x.sh"], ["bash -n scripts/x.sh", "scripts/x.sh"], ["bash -c 'ls'", undefined], ["bash", undefined], [".venv/bin/python -m pytest", ".venv/bin/python"], ["scripts/* a", undefined], ["make scripts/x.sh", undefined]])
    assert.equal(ruledByFolder(parseShell(line).commands[0]), script, line);
});

test("a command that needs a rule changes the files its words certainly name as changed, and only possibly the others", () => {
  const use = (line) => uses(line).find(([raw]) => raw === SKILL)?.[1];
  for (const [line, access] of [
    [`chmod 755 ${SKILL}`, "write"], [`chown u ${SKILL}`, "write"], [`chgrp g ${SKILL}`, "write"],
    [`ln a.txt ${SKILL}`, "write"], [`ln ${SKILL} b.txt`, "unknown"], [`install a.txt ${SKILL}`, "write"], [`install ${SKILL} b.txt`, "unknown"], [`install -t ${SKILL} a.txt`, "write"], [`ln -t ${SKILL} a.txt`, "write"],
    [`ln -S .bak a.txt ${SKILL}`, "write"], [`install -m 755 a.txt ${SKILL}`, "write"],
    // Options behind the files, and an option that takes the next word as its value, whatever that word looks like.
    [`ln a.txt ${SKILL} -S .bak`, "write"], [`install a.txt ${SKILL} -m 755`, "write"], [`curl -d -o ${SKILL} https://a.example`, "unknown"], [`wget -U -O ${SKILL} https://a.example`, "unknown"],
    // A program of the project may have such a name.
    [`./install a.txt ${SKILL}`, "unknown"], [`./ln a.txt ${SKILL}`, "unknown"],
    [`git mv ${SKILL} b`, "write"], [`git rm ${SKILL}`, "write"], [`git rm --cached ${SKILL}`, "unknown"], [`git add ${SKILL}`, "unknown"],
    [`curl -o ${SKILL} https://a.example`, "write"], [`curl -d ${SKILL} https://a.example`, "unknown"], [`wget -O ${SKILL} https://a.example`, "write"], [`wget -a ${SKILL} https://a.example`, "unknown"],
    [`foo ${SKILL}`, "unknown"],
  ]) assert.equal(use(line), access, line);
  // What an option takes is not a file that is changed: the time, the mode. The file whose time is taken is read.
  assert.deepEqual(uses("touch -t 202601010000 a.txt"), [["a.txt", "write"]]);
  assert.deepEqual(uses("touch -r src/a.ts a.txt").sort(), [["a.txt", "write"], ["src/a.ts", "read"]]);
  assert.deepEqual(uses("mkdir -m 755 d"), [["d", "write"]]);
});

test("where a protected file is run, the question offers a rule that names it, or the whole line where the words do not", () => {
  for (const held of [false, true]) for (const [line, offered] of [
    [`bash ${SCRIPT} --a`, [command("bash", SCRIPT)]], [`python3 ${SKILL} b`, [command("python3", SKILL)]], [`./${SCRIPT} b`, [command(`./${SCRIPT}`)]],
    // Named only from another folder, the words would hold for a file of that name anywhere.
    ["cd .agents/skills/x && ./run.sh", [{ kind: "command-exact", text: "cd .agents/skills/x && ./run.sh" }]], ["cd .agents/skills/x && bash run.sh a", [{ kind: "command-exact", text: "cd .agents/skills/x && bash run.sh a" }]],
    [`bash ${SCRIPT} && bash ${HOOK}`, [command("bash", SCRIPT), command("bash", HOOK)]],
    // A runner's own shorter rule is offered only where another command of the line needs it.
    [`npx tsx ${SCRIPT}`, [command("npx", "tsx", SCRIPT)]], [`npx tsx ${SCRIPT} && npx tsx a.ts`, [command("npx", "tsx"), command("npx", "tsx", SCRIPT)]],
    ["npx tsx a.ts", [command("npx", "tsx")]],
    // Another command of the same runner needs its own rule, and takes none away.
    [`npx node a.js && npx tsx ${SCRIPT}`, [command("npx", "node", "a.js"), command("npx", "tsx", SCRIPT)]], [`npx foo a && npx tsx ${SCRIPT}`, [command("npx", "foo"), command("npx", "tsx", SCRIPT)]],
  ]) assert.deepEqual(offers(judged(line, { held })), offered, `${line} ${held}`);
  // Without a sandbox, a second protected file beside the script may be changed, which no rule allows: the rule is for the runner alone.
  assert.deepEqual(offers(judged(`npx tsx ${SCRIPT} ${SKILL}`)), [command("npx", "tsx")]);
  // In a sandbox, a use that is not known counts as one that runs it: every such file is named.
  for (const [line, offered] of [
    [`foo ${SKILL}`, [command("foo", SKILL)]], [`foo ${SKILL} ${HOOK} b`, [command("foo", SKILL, HOOK)]], [`foo b ${HOOK} ${SKILL} c`, [command("foo", "b", HOOK, SKILL)]],
    [`foo ${SKILL} && foo b`, [command("foo", SKILL), command("foo")]], [`curl -d ${SKILL} https://a.example`, [command("curl", "-d", SKILL)]],
    ["cd .agents/skills/x && foo SKILL.md", [{ kind: "command-exact", text: "cd .agents/skills/x && foo SKILL.md" }]],
  ]) assert.deepEqual(offers(judged(line, { held: true })), offered, line);
});

test("an allow rule reaches a protected file that is run only where it names the file; the question names the rule that fell short", () => {
  const kind = (line, commands, more = {}) => { const decision = judged(line, { ...more, rules: { commands } }); return [decision.kind, decision.overruled]; };
  for (const held of [false, true]) {
    assert.deepEqual(kind(`bash ${SCRIPT}`, [rule("allow", "bash")], { held }), ["ask", ["allow:bash"]]);
    assert.deepEqual(kind(`bash ${SCRIPT}`, [rule("allow", "bash", SCRIPT)], { held }), ["allow", undefined]);
    assert.deepEqual(kind(`bash ${SCRIPT}`, [scripts(".agents")], { held }), ["ask", ["scripts:.agents"]]);
    assert.deepEqual(kind("cd .agents/skills/x && bash run.sh", [rule("allow", "bash", "run.sh")], { held }), ["ask", ["allow:bash run.sh"]]);
    // A rule that asks or refuses needs to name nothing.
    assert.deepEqual(kind(`bash ${SCRIPT}`, [rule("deny", "bash")], { held }), ["deny", undefined]);
    assert.equal(judged(`bash ${SCRIPT}`, { held, rules: { commands: [rule("ask", "bash")] } }).reason, "user-ask-rule");
    // What a listed runner runs is judged by itself: the rule for the runner is not short of its script.
    assert.deepEqual(kind(`npx tsx ${SCRIPT}`, [rule("allow", "npx")], { held }), ["ask", ["allow:npx"]]);
    assert.deepEqual(kind(`npx tsx ${SCRIPT}`, [rule("allow", "npx", "tsx", SCRIPT)], { held }), ["allow", undefined]);
  }
  assert.deepEqual(kind(`foo ${SKILL}`, [rule("allow", "foo")], { held: true }), ["ask", ["allow:foo"]]);
  assert.deepEqual(kind(`foo ${SKILL}`, [rule("allow", "foo", SKILL)], { held: true }), ["allow", undefined]);
  // Both files have to be named.
  assert.deepEqual(kind(`foo ${SKILL} ${HOOK}`, [rule("allow", "foo", SKILL)], { held: true }), ["ask", [`allow:foo ${SKILL}`]]);
  // An option of the runner that names such a file counts for the runner's own rule.
  const own = judged(`uv run --with ${SKILL} python a.py`, { held: true, rules: { commands: [rule("allow", "uv"), rule("allow", "python")] } });
  assert.deepEqual([own.kind, own.reason, own.overruled, offers(own)], ["ask", "protected-use", ["allow:uv"], [command("uv", "run", "--with", SKILL, "python", "a.py")]]);
  // A file that only the command inside names is that command's, however often it names it.
  assert.deepEqual(kind(`npx tsx ${SCRIPT} ${SCRIPT}`, [rule("allow", "npx"), rule("allow", "tsx", SCRIPT)], { held: true }), ["allow", undefined]);
  // A rule for a folder's scripts is not short of a command that runs no script.
  assert.deepEqual(kind(`foo ${SKILL}`, [scripts(".agents")], { held: true }), ["ask", undefined]);
  // Without a protected file, a shorter rule is enough.
  assert.deepEqual(kind("bash scripts/x.sh", [rule("allow", "bash")]), ["allow", undefined]);
});

test("a rule for a folder's scripts holds for what is in that folder, and the question offers the script's own folder where it may", () => {
  const decided = (line, more) => { const decision = judged(line, more); return [decision.kind, decision.reason, decision.alternatives]; };
  const own = (path) => [{ kind: "scripts", path: `${PROJECT}/${path}` }];
  assert.deepEqual(decided("bash scripts/x.sh", { rules: { commands: [scripts("scripts")] } }), ["allow", "user-allow-rule", undefined]);
  assert.deepEqual(decided("bash tools/x.sh", { rules: { commands: [scripts("scripts")] } }), ["ask", "no-command-rule", own("tools")]);
  // After a `cd` that may not have happened, the script must be in the folder either way.
  for (const line of ["cd src; bash scripts/x.sh", "cd src & bash scripts/x.sh", "false || cd src; bash scripts/x.sh"]) assert.deepEqual(decided(line, { rules: { commands: [scripts("scripts")] } }).slice(0, 2), ["ask", "no-command-rule"], line);
  assert.deepEqual(decided("bash scripts/x.sh", { dir: "read-only" }), ["ask", "no-command-rule", own("scripts")]);
  // Not outside the folders, nor for a protected file, nor for a command that names no script: such a rule does not reach it.
  assert.deepEqual(decided("bash /other/x.sh"), ["ask", "no-command-rule", undefined]);
  assert.deepEqual(decided(`bash ${SCRIPT}`), ["ask", "no-command-rule", undefined]);
  for (const decision of ["ask", "deny"]) assert.deepEqual(decided("foo a", { rules: { commands: [scripts("scripts", decision)] } }), ["ask", "no-command-rule", undefined]);
});

test("a question says each of its reasons once, with the uses that are known", () => {
  const more = { rules: { directories: [{ path: PROJECT, access: "read-and-change" }, { path: "/tmp", access: "read-and-change", shared: true }] } };
  for (const [line, said, options] of [
    ["ls", {}], ["cat .env", {}], ["foo a", { "no-command-rule": [] }],
    ["foo /other/x && touch /other/x && cat /other/y", { "no-command-rule": [], "outside-directories": ["unknown", "write", "read"] }],
    ["bash /other/x.sh", { "no-command-rule": [], "outside-directories": ["run"] }],
    ["foo $X && curl https://a.example", { "complex-shell": [], "network-command": [] }],
    // Allowed by a rule, a command that uses the network gives nothing to say.
    ["curl https://a.example && foo a", { "no-command-rule": [] }, { rules: { commands: [rule("allow", "curl")] } }],
    // A dangerous command says only that it is one.
    ["sudo cat /other/x", { "dangerous-command": [] }], ["sudo cat /other/x && foo /other/y", { "dangerous-command": [], "outside-directories": ["unknown"] }],
    // What an unknown program may run is as unknown as that.
    ["mytool touch /other/x", { "no-command-rule": [], "outside-directories": ["unknown"] }], ["mytool touch .git/config", { "protected-config": ["unknown"] }], ["mytool bash /other/x.sh", { "no-command-rule": [], "outside-directories": ["unknown"] }], ["mytool cat /other/x", { "no-command-rule": [], "outside-directories": ["unknown", "read"] }],
    ["touch a.txt", { "readonly-directory": ["write"] }, { dir: "read-only" }], ["foo a.txt", { "no-command-rule": [], "readonly-directory": ["unknown"] }, { dir: "read-only" }],
    ["rm /tmp/x && rm /other/y", { "shared-removal": ["write"], "outside-directories": ["write"] }, more],
    // In a sandbox: what is done with the file is not known, unless the command certainly runs it.
    [`foo ${SKILL}`, { "protected-use": [] }, { held: true }], [`bash ${SCRIPT}`, { "no-command-rule": [] }, { held: true }], [`bash ${SCRIPT} ${SCRIPT}`, { "no-command-rule": [] }, { held: true }], [`bash ${SCRIPT} ${SKILL}`, { "protected-use": [] }, { held: true }],
    [`foo ${SKILL} && curl https://a.example`, { "protected-use": [], "network-command": [] }, { held: true }], [`foo ${SKILL}`, { "protected-config": ["unknown"] }],
  ]) assert.deepEqual(says(judged(line, options)), said, line);
  // A rule that names the file says what is wanted: nothing is unclear about it any more.
  assert.deepEqual(says(judged(`foo ${SKILL} && bar a`, { held: true, rules: { commands: [rule("allow", "foo", SKILL)] } })), { "no-command-rule": [] });
});

test("the reason a question gives, and its detail, name what it is about", () => {
  const shared = { rules: { directories: [{ path: PROJECT, access: "read-and-change" }, { path: "/tmp", access: "read-and-change", shared: true }] } };
  for (const [line, reason, detail, options] of [
    ["rm /tmp/x", "shared-removal", "removes in a shared temporary folder: /tmp/x", shared], ["touch /tmp/x && rm a.txt && foo", "no-command-rule", "foo", shared],
    ["touch a.txt", "readonly-directory", `write inside a read-only directory: ${PROJECT}/a.txt`, { dir: "read-only" }], ["touch /other/x", "outside-directories", "outside the configured directories: /other/x"],
    ["foo 'see .env here'", "complex-shell", "a protected path is mentioned inside an argument"], ["foo a $X", "complex-shell", "a variable"], ["xargs foo a", "complex-shell", "wrapper: xargs foo a"],
    // A deny rule that may hold inside another program says more than the folder that the line changes.
    ["touch a.txt && mytool git push", "deny-rule-guess", "inside mytool: a deny rule matches this command", { level: "relaxed", dir: "read-only", rules: { commands: [rule("deny", "git", "push")] } }],
    // A protected file that is used comes before what else the line needs, and the first of two such commands before the second.
    [`foo a && foo ${SKILL} b`, "protected-use", `foo ${SKILL} b`, { held: true }], [`foo ${SKILL} b && bar ${SKILL}`, "protected-use", `foo ${SKILL} b`, { held: true }],
  ]) { const decision = judged(line, options); assert.deepEqual([decision.reason, decision.detail], [reason, detail], line); }
  // A removal in /tmp is not remembered; one elsewhere beside it offers its folder.
  assert.deepEqual(offers(judged("rm /tmp/x", shared)), []);
  assert.deepEqual(offers(judged("foo a && rm /tmp/x && rm /other/y", shared)), [command("foo"), folder("/other")]);
  assert.deepEqual(offers(judged("rm a.txt && touch /other/x")), [folder("/other")]);
});

test("git branch only lists with the options known to list, each as a whole word", () => {
  for (const line of ["git branch", "git branch -a", "git branch -vv --remotes"]) assert.equal(judged(line).kind, "allow", line);
  for (const line of ["git branch --edit-description", "git branch -rD", "git branch --x-a"]) assert.equal(judged(line).kind, "ask", line);
});

test("what is removed through a link: the link itself, or with a slash behind it what it leads to", () => {
  const removed = (line) => judged(line).facts.paths.map(({ resolved, zone, removes, config }) => [resolved, zone, removes, config]);
  assert.deepEqual(removed("rm link-out"), [[`${PROJECT}/link-out`, "trusted", true, undefined]]);
  assert.deepEqual(removed("rm link-out/"), [["/work/Outside", "outside", true, undefined]]);
  assert.deepEqual(removed("rm ./docs/"), [[`${PROJECT}/docs`, "trusted", true, undefined]]);
  assert.deepEqual(removed(`rm ${SKILL}/`), [[`${PROJECT}/${SKILL}`, "trusted", true, "named"]]);
  assert.deepEqual(judged("cp a.txt docs//").facts.paths.map(({ resolved, access }) => [resolved, access]), [[`${PROJECT}/a.txt`, "read"], [`${PROJECT}/docs/a.txt`, "write"]]);
});

test("a use in words: only one that is known, and of the three that the log and Approve for me know", () => {
  assert.deepEqual(["list", "read", "write", "run", "unknown"].map(spokenUse), ["list", "read", "write", "read", "write"]);
  const path = { access: "unknown", config: "named", zone: "trusted" };
  assert.deepEqual([knownUses(path), knownUses(path, true), knownUses({ ...path, agreed: true }, true), knownUses({ ...path, access: "run" }, true)], [["unknown"], [], ["unknown"], ["run"]]);
});

test("a name that starts with a quoted ~ is a file of that name here; only what is protected at home is looked at there too", () => {
  const places = (line) => judged(line, { rules: { configPaths: ["~/notes/**"] } }).facts.paths.map(({ resolved, access }) => [resolved, access]);
  assert.deepEqual(places("cat '~/notes/a.md'"), [[`${PROJECT}/~/notes/a.md`, "read"]]);
  assert.deepEqual(places("ls '~/notes/a.md'"), [[`${PROJECT}/~/notes/a.md`, "list"]]);
  assert.deepEqual(places("cat '~/.ssh/id_rsa'").map(([path]) => path), [`${PROJECT}/~/.ssh/id_rsa`, "/homes/u/.ssh/id_rsa"]);
});

test("a shell that is given a pattern for its script is not followed, whatever the pattern matches: a rule for the shell does not let it run", () => {
  for (const line of ["bash *.md", "cat a | bash *.md"]) assert.deepEqual([judged(line, { rules: { commands: [rule("allow", "bash")] } })].map(({ kind, reason }) => [kind, reason]), [["ask", "complex-shell"]], line);
});

test("in a line that is not followed whole, a skill in Pi's own folder that may be changed or run is for the user alone, loaded or not; with one that is only read, a sandbox may take it", () => {
  const folder = `${HOME}/.pi/agent/skills/y`, rules = { ...rulesFor("balanced"), pi: { folder: "~/.pi/agent", reads: [folder] } };
  for (const loadedSkills of [[], [folder]]) {
    const user = (line) => { const { kind, facts } = evaluate({ tool: "bash", input: { command: line } }, rules, { ...fakeEnvironment(), loadedSkills }, { builtin: true }); return [kind, onlyUser(facts)]; };
    for (const line of [`A=1 bash ${folder}/SKILL.md`, `$X ${folder}/run.sh`, `xargs foo ${folder}/SKILL.md`]) assert.deepEqual(user(line), ["ask", true], line);
    assert.deepEqual(user(`cat ${folder}/SKILL.md | $X`), ["ask", false]);
  }
});

/** The world of the corpus with links of its own. */
const linked = (...links) => { const env = fakeEnvironment(); return { ...env, realpath(path) { for (const [from, to] of links) if (path === from || path.startsWith(`${from}/`)) return to + path.slice(from.length); return env.realpath(path); } }; };
const TMP = [{ path: PROJECT, access: "read-and-change" }, { path: "/tmp", access: "read-and-change", shared: true }];

test("a path is protected when either of its names is, by whichever pattern, and one pattern that gives way takes no other with it", () => {
  const write = (path, { rules = {}, env = fakeEnvironment() } = {}) => { const { kind, reason } = evaluate({ tool: "write", input: { path, content: "x" } }, { ...rulesFor("balanced"), ...rules }, env, { builtin: true }); return [kind, reason]; };
  const config = ["ask", "protected-config"];
  // A link and what it leads to, each named by a pattern of its own.
  assert.deepEqual(write(".pi/notes.txt", { env: linked([`${PROJECT}/.pi/notes.txt`, `${PROJECT}/.agents/skills/demo/notes.txt`]) }), config);
  // In a temporary folder Pi's own folder is an ordinary one; a repository's configuration in it is not.
  assert.deepEqual(write("/tmp/.pi/demo/a.txt", { rules: { directories: TMP } }), ["allow", "inside-directory"]);
  assert.deepEqual(write("/tmp/.pi/demo/.git/config", { rules: { directories: TMP } }), config);
  // A pattern of the user's that is open in its middle.
  assert.deepEqual(write("a/b/config.json", { rules: { configPaths: [`${PROJECT}/**/config.json`] } }), config);
});

test("a password file, or a refused folder, that is protected configuration too stays what is stricter", () => {
  const refused = { directories: [{ path: PROJECT, access: "read-and-change" }, { path: `${PROJECT}/vault`, access: "blocked" }] };
  for (const [line, rules] of [["eval :; echo x > .agents/skills/x/.env", {}], ["mytool vault/.git/hooks/pre-commit", refused]]) assert.equal(judged(line, { rules }).reason, "secret-guess", line);
  // Pi's own folder is read in part; the passwords in it are not, also in a line that is not followed whole.
  const pi = { folder: "~/.pi/agent", reads: [`${HOME}/.pi/agent/skills/y`] };
  assert.deepEqual([judged(`A=1 cat ${HOME}/.pi/agent/auth.json`, { rules: { pi } })].map(({ kind, reason }) => [kind, reason]), [["deny", "secret-path"]]);
});

test("a removal through a link to the folder with the keys is refused, wherever that folder really is", () => {
  const env = linked([`${HOME}/.ssh`, `${PROJECT}/dots/ssh`]), sub = `${PROJECT}/dots/ssh/sub/`;
  const { kind, reason } = evaluate({ tool: "bash", input: { command: "cd ~/.ssh && rm */" } }, rulesFor("balanced"), { ...env, glob: () => [sub], isDirectory: (path) => sub.startsWith(path) }, { builtin: true });
  assert.deepEqual([kind, reason], ["deny", "secret-path"]);
  // Also from a folder that is itself reached through a link: the path as written then names no secret, the one that is removed does.
  const both = linked([`${PROJECT}/home-link`, HOME], [`${HOME}/.ssh`, `${PROJECT}/dots/ssh`]), rules = { ...rulesFor("balanced"), directories: [{ path: PROJECT, access: "read-and-change" }, { path: HOME, access: "read-only" }] };
  const through = evaluate({ tool: "bash", input: { command: "cd home-link && rm */" } }, rules, { ...both, glob: () => [`${HOME}/.ssh/`], isDirectory: () => true }, { builtin: true });
  assert.deepEqual([through.kind, through.reason], ["deny", "secret-path"]);
});

test("a rule for a runner does not hide that its line, not followed whole, names a protected file", () => {
  const decision = judged("uv run --unknown .agents/skills/x/SKILL.md", { held: true, rules: { commands: [rule("allow", "uv")] } });
  assert.deepEqual([decision.kind, Object.keys(says(decision))], ["ask", ["complex-shell", "protected-use"]]);
});
