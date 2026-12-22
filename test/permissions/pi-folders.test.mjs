// Pi's own folder: what is open to read there, what stays closed, and a command that names an open part of it.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";

import { getAgentDir, getPackageDir, SessionManager } from "@earendil-works/pi-coding-agent";

import { environmentFor } from "../../extensions/permissions/environment.ts";
import { trustDirectory } from "../../extensions/permissions/commands.ts";
import { statusText } from "../../extensions/permissions/copy.ts";
import { folderChoices } from "../../extensions/permissions/pages/setup.ts";
import { evaluate } from "../../src/permissions/evaluate/index.ts";
import { directoryRisk, piFolders, piPackage } from "../../src/permissions/rules/directories.ts";
import { createRulesStore } from "../../src/permissions/rules/store.ts";
import { readOnlyHolds, sandboxAllows } from "../../src/permissions/sandbox/policy.ts";
import { fakeEnvironment, rulesFor } from "./support/corpus-fixture.mjs";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { putSandbox } from "./support/settings.mjs";

const LEVELS = ["strict", "balanced", "relaxed", "pass"];
const NAME = (cwd) => `--${cwd.slice(1).replaceAll("/", "-")}--`;
const put = async (file, text = "x") => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, text); };

/** A machine whose Pi folder is `at` under the home, with what Pi keeps there, and the rules the store makes for it. */
async function installed(at = ".pi/agent", { level = "balanced", rules = [], cwd } = {}) {
  const box = await machine();
  await trusting(box, level);
  const agent = join(box.home, at);
  const pack = join(box.root, "lib", "node_modules", "@earendil-works", "pi-coding-agent");
  for (const file of ["extensions/x/index.ts", "npm/node_modules/a/package.json", "skills/s/SKILL.md", "settings.json", "AGENTS.md", "auth.json", "mcp-auth.json", "oauth.json", "models.json", "mcp.json", "web-search.json",
    "pi-lot-pack/permissions/settings.json", `sessions/${NAME(box.project)}/a.jsonl`, "sessions/--other--/b.jsonl"]) if (!existsSync(join(agent, file))) await put(join(agent, file), "{}");
  await put(join(pack, "docs", "a.md"));
  const at2 = cwd ? cwd({ agent, box }) : box.project;
  const store = createRulesStore({ runtimeDir: box.runtimeDir, home: box.home, shared: { change: [box.shared], read: [] }, pi: { folder: agent, package: () => [pack] } });
  await store.load({ cwd: at2, projectRoot: at2, sessionId: "s1" });
  for (const rule of rules) await store.apply({ kind: "add", scope: "global", rule: typeof rule === "function" ? rule(agent) : rule });
  const judge = (tool, input) => evaluate({ tool, input }, store.current().rules, environmentFor(at2, box.home, [box.temporary]), { builtin: true });
  const bash = (command) => judge("bash", { command });
  return { box, agent, pack, store, judge, bash, say: (decision) => `${decision.kind} ${decision.reason}`, takes: (command, held = true) => sandboxAllows(bash(command), level, command, held) };
}

test("Pi's own folder: its parts, this project's conversations and Pi itself are read without asking at every level, and written nowhere", async () => {
  for (const level of LEVELS) {
    const { box, agent, pack, judge, bash } = await installed(".pi/agent", { level });
    for (const path of ["extensions/x/index.ts", "npm/node_modules/a/package.json", "skills/s/SKILL.md", "settings.json", "AGENTS.md", `sessions/${NAME(box.project)}/a.jsonl`]) {
      assert.equal(judge("read", { path: join(agent, path) }).kind, "allow", `${level} read ${path}`);
      assert.equal(bash(`cat ~/.pi/agent/${path}`).kind, "allow", `${level} cat ${path}`);
      const written = judge("write", { path: join(agent, path), content: "x" });
      assert.deepEqual([written.kind, written.reason], level === "pass" ? ["allow", "pass-mode"] : [level === "strict" ? "deny" : "ask", "protected-config"], `${level} write ${path}`);
    }
    assert.equal(judge("read", { path: join(pack, "docs", "a.md") }).kind, "allow", level);
    assert.equal(judge("grep", { path: join(agent, "extensions"), pattern: "x" }).kind, "allow", level);
    // Nothing is said about writing there: asked about as any folder outside.
    const written = judge("write", { path: join(pack, "docs", "a.md"), content: "x" });
    assert.deepEqual([written.kind, written.reason], level === "pass" ? ["allow", "pass-mode"] : [level === "strict" ? "deny" : "ask", "outside-directories"], level);
  }
});

test("Pi's own folder: what can hold a key, other projects' conversations and the log are asked about as before; the logins are refused", async () => {
  const { agent, judge, say } = await installed();
  for (const path of ["models.json", "mcp.json", "web-search.json", "sessions/--other--/b.jsonl", "pi-lot-pack/permissions/settings.json", "new.json"]) {
    assert.equal(say(judge("read", { path: join(agent, path) })), "ask outside-directories", path);
  }
  for (const name of ["auth.json", "mcp-auth.json", "oauth.json", "oauth.json.migrated"]) assert.equal(say(judge("read", { path: join(agent, name) })), "deny secret-path", name);
  // A file that stands beside them is offered alone: a rule for its folder would open all of Pi's.
  assert.deepEqual(judge("read", { path: join(agent, "models.json") }).suggestion, { kind: "directory", path: join(agent, "models.json"), access: "read-only" });
  assert.deepEqual(judge("read", { path: join(agent, "sessions/--other--/b.jsonl") }).suggestion, { kind: "directory", path: join(agent, "sessions/--other--"), access: "read-only" });
});

test("the file offered alone, once allowed, is read, and nothing beside it is", async () => {
  const { agent, judge } = await installed(".pi/agent", { rules: [(at) => ({ type: "directory", path: join(at, "models.json"), access: "read-only" })] });
  assert.equal(judge("read", { path: join(agent, "models.json") }).kind, "allow");
  assert.equal(judge("read", { path: join(agent, "mcp.json") }).kind, "ask");
});

test("Pi's folder somewhere else (PI_CODING_AGENT_DIR): its logins, its settings and its parts are treated alike, ~/.pi/agent stays protected", async () => {
  for (const level of ["strict", "balanced", "relaxed"]) {
    const { box, agent, judge, bash } = await installed("work-agent", { level });
    const no = level === "strict" ? "deny" : "ask";
    assert.equal(judge("read", { path: join(agent, "extensions/x/index.ts") }).kind, "allow", level);
    for (const name of ["auth.json", "mcp-auth.json"]) assert.deepEqual([judge("read", { path: join(agent, name) }).reason, bash(`cat ~/work-agent/${name}`).kind], ["secret-path", "deny"], name);
    for (const path of ["settings.json", "extensions/x/index.ts"]) assert.deepEqual([judge("write", { path: join(agent, path), content: "x" }).kind, judge("write", { path: join(agent, path), content: "x" }).reason], [no, "protected-config"], path);
    const hidden = bash("f=auth; cat ~/work-agent/$f.json");
    assert.deepEqual([hidden.kind, hidden.delegable, hidden.facts.mentionsProtected], [no, false, true]);
    // The usual folder is another Pi's: still protected, no longer read without asking.
    assert.equal(judge("read", { path: join(box.home, ".pi/agent/auth.json") }).reason, "secret-path");
    assert.equal(judge("write", { path: join(box.home, ".pi/agent/settings.json"), content: "x" }).reason, "protected-config");
    assert.equal(judge("read", { path: join(box.home, ".pi/agent/settings.json") }).kind, no);
  }
});

test("You Shall Pass refuses none of Pi's own logins, wherever Pi's folder is; the user's own patterns still hold", async () => {
  for (const at of [".pi/agent", "work-agent"]) {
    const { box, agent, store, judge } = await installed(at, { level: "pass", rules: [{ type: "secret", pattern: "~/keys/*.pem" }] });
    for (const name of ["auth.json", "mcp-auth.json", "oauth.json"]) assert.equal(judge("read", { path: join(agent, name) }).kind, "allow", `${at} ${name}`);
    assert.equal(judge("read", { path: join(box.home, "keys/a.pem") }).kind, "deny");
    assert.ok(store.current().entries.some((entry) => entry.scope === "built-in" && entry.rule.pattern === `~/${at}/mcp-auth.json`), "the page lists it as built in");
  }
});

test("the user's own rules come first: a refused part stays refused, one Pi may change is still protected configuration", async () => {
  const { agent, store, judge, bash } = await installed(".pi/agent", { rules: [(at) => ({ type: "directory", path: join(at, "extensions"), access: "blocked" }), (at) => ({ type: "directory", path: join(at, "npm"), access: "read-and-change" })] });
  assert.deepEqual([judge("read", { path: join(agent, "extensions/x/index.ts") }).kind, judge("read", { path: join(agent, "extensions/x/index.ts") }).reason], ["deny", "user-deny-rule"]);
  assert.equal(bash("for f in ~/.pi/agent/extensions/*; do cat $f; done").facts.mentionsProtected, true);
  assert.equal(judge("write", { path: join(agent, "npm/a.txt"), content: "x" }).reason, "protected-config");
  // Without the user's rule it is open to read again, as built in.
  await store.apply({ kind: "remove", scope: "global", rule: { type: "directory", path: join(agent, "extensions"), access: "blocked" } });
  assert.equal(judge("read", { path: join(agent, "extensions/x/index.ts") }).kind, "allow");
});

test("Pi started in one of its own extensions, relaxed: a simple command runs there as before; from a project, none runs in Pi's folder", async () => {
  const inside = await installed(".pi/agent", { level: "relaxed", cwd: ({ agent }) => join(agent, "extensions/x") });
  for (const command of ["npm test", "make"]) assert.equal(inside.say(inside.bash(command)), "allow relaxed-simple-command", command);
  const project = await installed(".pi/agent", { level: "relaxed" });
  for (const command of ["cd ~/.pi/agent/npm && ./run", "cd ~/.pi/agent/extensions/x && make"]) assert.equal(project.bash(command).kind, "ask", command);
});

/** Rules that let every command of these run: what the user may have saved for work in a project. */
const allowing = (...prefixes) => prefixes.map((prefix) => ({ type: "command", prefix: prefix.split(" "), decision: "allow" }));

test("open to read is not open to work in: a program that may write asks before it runs in Pi's folder, also where a rule allows it", async () => {
  for (const level of ["strict", "balanced", "relaxed"]) {
    const { box, agent, pack, bash, say, takes } = await installed(".pi/agent", { level, rules: allowing("npm", "git pull", "git checkout", "make", "tar", "curl", "python3") });
    await put(join(agent, "git/github.com/a/b/Makefile"));
    await symlink(join(agent, "extensions/x"), join(box.project, "link"));
    const no = level === "strict" ? "deny outside-directories" : "ask outside-directories";
    for (const command of ["cd ~/.pi/agent/extensions/x && npm run build", "cd ~/.pi/agent/extensions/x; npm install", "cd ~/.pi/agent/git/github.com/a/b && git pull", "cd ~/.pi/agent/git/github.com/a/b && git checkout main",
      "cd ~/.pi/agent/git/github.com/a/b && make", `cd ~/.pi/agent/extensions && tar -xf ${box.project}/a.tgz`, "cd ~/.pi/agent/npm && curl -O https://example.com/a.js", "cd ~/.pi/agent/extensions/x && time npm test",
      "cd ~/.pi/agent/extensions/x && ls && npm test", `cd ${pack} && npm install`, "cd link && npm run build"]) {
      assert.equal(say(bash(command)), no, `${level}: ${command}`);
      assert.equal(takes(command, false), false, `${level}: ${command}`);
    }
    // What only reads runs there, and a rule still holds where Pi works.
    for (const command of ["cd ~/.pi/agent/extensions/x && ls -la && cat index.ts | head -5", "cd ~/.pi/agent/extensions && rg -n registerTool . | sort | uniq -c", "cd ~/.pi/agent/git/github.com/a/b && git log --oneline -5", "npm run build", "cat ~/.pi/agent/settings.json && npm test", "ls ~/.pi/agent/extensions && npm test"]) assert.equal(bash(command).kind, "allow", `${level}: ${command}`);
  }
});

test("the names in Pi's folder are listed without asking at every level; what they hold is not read, and nothing runs there", async () => {
  for (const at of [".pi/agent", "work-agent"]) for (const level of ["strict", "balanced", "relaxed"]) {
    const { agent, bash, judge, takes, say } = await installed(at, { level, rules: allowing("make", "npm") });
    const no = level === "strict" ? "deny" : "ask";
    for (const command of [`ls ~/${at}`, `ls -la ~/${at}/ | head -40`, `ls ~/${at}/*.json`, `find ~/${at} -maxdepth 2 -iname '*perm*'`, `ls ~/${at}/sessions`, `ls -t ~/${at}/pi-lot-pack/permissions | tail -5`, `du -sh ~/${at}`, `ls ~/${at} && npm test`]) assert.equal(bash(command).kind, "allow", `${level}: ${command}`);
    for (const tool of ["ls", "find"]) assert.equal(judge(tool, { path: agent, ...(tool === "find" ? { pattern: "*.json" } : {}) }).kind, "allow", `${level}: ${tool}`);
    // A `cd` there is asked about as before, whatever follows: what reads the folder it is in names no path.
    for (const command of [`cat ~/${at}/models.json`, `ls ~/${at} && cat ~/${at}/models.json`, `grep -r key ~/${at}`, `rg key ~/${at}`, `cd ~/${at} && git diff`, `cd ~/${at} && rg key`, `cd ~/${at} && ls`, `cd ~/${at} && make`, `cd ~/${at}/sessions/--other-- && npm test`]) {
      assert.equal(bash(command).kind, no, `${level}: ${command}`);
      for (const held of [true, false]) assert.equal(takes(command, held), false, `${level}, ${held}: ${command}`);
    }
    for (const command of [`find ~/${at} -name '*.json' | xargs cat`, `cat $(ls ~/${at}/*.json)`, `for f in $(ls ~/${at}); do cat ~/${at}/$f; done`]) for (const held of [true, false]) assert.deepEqual([bash(command).kind, takes(command, held)], [no, false], `${level}, ${held}: ${command}`);
    assert.equal(bash(`find ~/${at} -name '*.json' -exec cat {} +`).reason, "dangerous-command");
    assert.equal(judge("grep", { path: agent, pattern: "key" }).kind, no);
    assert.match(say(bash(`cat ~/${at}/auth.json`)), /^deny secret-path$/);
  }
  // A folder the user refused is not listed, and the folders around Pi's are no part of it.
  const refused = await installed(".pi/agent", { rules: [(at) => ({ type: "directory", path: join(at, "sessions"), access: "blocked" })] });
  assert.equal(refused.bash("ls ~/.pi/agent/sessions").kind, "deny");
  for (const command of ["ls ~/.pi", "ls ~/.pi/agent-old"]) assert.equal(refused.bash(command).kind, "ask", command);
});

test("such a question is the one asked before: Approve for me may answer it, and one answer settles the line", async () => {
  const { agent, pack, bash, takes, store, box } = await installed();
  const asked = bash("cd ~/.pi/agent/extensions/x && npm run build");
  // Word for word what it is where nothing of Pi's is open.
  const { pi: _pi, ...closed } = store.current().rules;
  const before = evaluate({ tool: "bash", input: { command: "cd ~/.pi/agent/extensions/x && npm run build" } }, closed, environmentFor(box.project, box.home, [box.temporary]), { builtin: true });
  assert.deepEqual({ ...asked, facts: { ...asked.facts, paths: asked.facts.paths.map(({ runs: _runs, ...path }) => path) } }, before);
  // A read-only tool set asks nothing: its sandbox stops every write.
  for (const command of ["cd ~/.pi/agent/extensions/x && make", "cd ~/.pi/agent/extensions/x && node -e 'x'"]) assert.equal(readOnlyHolds(bash(command)), true, command);
  const folder = { kind: "directory", path: join(agent, "extensions/x"), access: "read-only" };
  assert.deepEqual([asked.kind, asked.delegable, [asked.suggestion, ...(asked.more ?? [])].some((item) => JSON.stringify(item) === JSON.stringify(folder))], ["ask", true, true]);
  // A part of the line that cannot be read may write what another part found.
  for (const command of [`find ${pack} -name '*.md' | xargs sed -i '' s/a/b/`, `rg -l x ${pack}/docs | xargs perl -pi -e s/a/b/`]) assert.deepEqual([bash(command).kind, takes(command, false), takes(command)], ["ask", false, true], command);
  // A folder the user lets Pi read is theirs, not Pi's: nothing changes for a line that cannot be read.
  const reference = await installed(".pi/agent", { rules: [(at) => ({ type: "directory", path: join(at, "../../reference"), access: "read-only" })] });
  assert.equal(reference.takes("for f in ~/reference/*.ts; do wc -l $f; done", false), true);
  const allowed = await installed(".pi/agent", { rules: [...allowing("npm run"), (at) => ({ type: "directory", path: join(at, "extensions/x"), access: "read-only" })] });
  assert.equal(allowed.bash("cd ~/.pi/agent/extensions/x && npm run build").kind, "allow");
});

test("a skill Pi loaded from its folder, and a session that works there: a rule for a command holds as before", async () => {
  const { agent, box, store } = await installed(".pi/agent", { rules: allowing("npm run") });
  const loaded = { ...environmentFor(box.project, box.home, [box.temporary]), loadedSkills: [join(agent, "skills/s")] };
  assert.equal(evaluate({ tool: "bash", input: { command: "cd ~/.pi/agent/skills/s && npm run build" } }, store.current().rules, loaded).kind, "allow");
  const inside = await installed(".pi/agent", { rules: allowing("npm run"), cwd: ({ agent: at }) => join(at, "extensions/x") });
  assert.equal(inside.bash("npm run build").kind, "allow");
});

test("whatever a command is: its folder being a part of Pi's lets it run only when it needs no rule at strict", () => {
  const corpus = ["decisions", "everyday", "scope-table"].flatMap((name) => readFileSync(new URL(`./corpus/${name}.jsonl`, import.meta.url), "utf8").trim().split("\n").map((line) => JSON.parse(line)));
  const commands = [...new Set(corpus.filter((item) => item.tool === "bash" || item.command).map((item) => item.input?.command ?? item.command))];
  assert.ok(commands.length > 500, `${commands.length}`);
  const every = [...new Set(commands.flatMap((command) => command.match(/[\w.-]+/g) ?? []))].map((word) => ({ prefix: [word], decision: "allow" }));
  const env = fakeEnvironment();
  const pi = { folder: "~/.pi/agent", reads: ["/homes/u/.pi/agent/extensions", "/opt/lib/pi"] };
  let opened = 0;
  for (const text of commands) for (const place of ["~/.pi/agent/extensions/x", "/opt/lib/pi/x"]) {
    const command = `cd ${place} && ${text}`;
    const judge = (level, reads, prefixes) => evaluate({ tool: "bash", input: { command } }, { ...rulesFor(level, "read-and-change", { commands: prefixes }), pi: { ...pi, reads } }, env);
    for (const level of ["balanced", "relaxed"]) {
      const runs = (reads) => { const decision = judge(level, reads, every); return decision.kind === "allow" || sandboxAllows(decision, level, command); };
      if (!runs(pi.reads) || runs([])) continue;
      opened += 1;
      assert.equal(judge("strict", pi.reads, []).kind, "allow", `${level}: ${command}`);
    }
  }
  assert.ok(opened > 100, `${opened}`);
});

test("what Pi's folder opens: a part that leads to the home folder is left out, the conversations are the project's alone", () => {
  const home = "/homes/u";
  const agent = `${home}/.pi/agent`;
  const same = (path) => path;
  const folders = piFolders(agent, "/work/a/project", home, same);
  assert.ok(folders.includes(`${agent}/sessions/--work-a-project--`) && folders.includes(`${agent}/extensions`));
  for (const path of [agent, `${agent}/sessions`, `${agent}/models.json`, `${agent}/pi-lot-pack`]) assert.ok(!folders.includes(path), path);
  const led = piFolders(agent, "/work/a/project", home, (path) => ({ [`${agent}/extensions`]: home, [`${agent}/git`]: `${home}/.ssh`, [`${agent}/npm`]: "/work/npm" })[path] ?? path);
  assert.deepEqual([led.includes(home), led.includes(`${home}/.ssh`), led.includes("/work/npm")], [false, false, true]);
});

test("the folder of a project's conversations is named as Pi names it", () => {
  for (const cwd of ["/work/a/project", "/work/a-b/c:d", "/"]) {
    const kept = SessionManager.create(cwd).getSessionDir();
    assert.ok(piFolders(process.env.PI_CODING_AGENT_DIR, cwd, "/homes/u", (path) => path).includes(kept), kept);
  }
});

test("Pi itself: the package a package manager installed is opened whole; a program put in a general folder opens only its documents", () => {
  assert.deepEqual(piPackage("/opt/lib/node_modules/@earendil-works/pi-coding-agent"), ["/opt/lib/node_modules/@earendil-works/pi-coding-agent"]);
  assert.deepEqual(piPackage("/homes/u/.local/bin"), ["/homes/u/.local/bin/docs", "/homes/u/.local/bin/examples", "/homes/u/.local/bin/README.md"]);
});

const OPEN = [
  "for f in ~/.pi/agent/extensions/*/index.ts; do head -3 $f; done",
  "D=~/.pi/agent/extensions; ls $D; cat $D/x/index.ts",
  "node -e \"const m=require('HOME/.pi/agent/npm/node_modules/a/package.json'); console.log(m)\"",
  "python3 - <<'EOF'\nimport json,os\nprint(json.load(open(os.path.expanduser('~/.pi/agent/settings.json'))))\nEOF",
  "for f in $HOME/.pi/agent/skills/*; do echo $f; done; X=\"${HOME}/.pi/agent/settings.json\"; cat $X",
];
const CLOSED = [
  // Pi's folder itself, and what is beside the open parts.
  "D=~/.pi/agent; cat $D/web-search.json", "f=models; cat ~/.pi/agent/$f.json", "for f in ~/.pi/agent/*.json; do cat $f; done", "for f in ~/.pi/agent/settings.json*; do cat $f; done",
  "for f in ~/.pi/agent/{extensions/x/index.ts,models.json}; do cat $f; done", "X=~/.pi/agent/extensions/x:~/.pi/agent/models.json; echo $X",
  // Up from an open part to what is beside it.
  "D=~/.pi/agent/extensions; cat $D/../models.json", "cd ~/.pi/agent/extensions && for f in ../*.json; do cat $f; done",
  // A login is one wherever its name stands; other protected names stay the user's.
  "D=~/.pi/agent/extensions; for f in auth.json; do cat ~/.pi/agent/$f; done", "for f in ~/.pi/agent/extensions/*; do cat $f .git/config; done", "for f in ~/.pi/agent/extensions/*; do cat $f/.env; done",
  "D=~/.pi/agent/extensions; for f in .pi/settings.json; do cat $f $D; done",
  // Another folder whose path ends like one of Pi's.
  "for f in /backupHOME/.pi/agent/extensions/*; do cat $f; done",
];

test("a line that cannot be read and names only open parts of Pi's folder: marked so, and never for Approve for me", async () => {
  const { box, bash, takes } = await installed();
  for (const line of OPEN) {
    const command = line.replaceAll("HOME/", `${box.home}/`).replaceAll(`$${box.home}/`, "$HOME/");
    const decision = bash(command);
    assert.deepEqual([decision.kind, decision.reason, decision.delegable, decision.facts.mentionsProtected], ["ask", "complex-shell", false, "readable"], command);
    assert.equal(takes(command), true, `a sandbox that holds writes: ${command}`);
    assert.equal(takes(command, false), false, `none: ${command}`);
    assert.equal(readOnlyHolds(decision), true, `a read-only tool set: ${command}`);
  }
  for (const line of CLOSED) {
    const command = line.replaceAll("HOME/", `${box.home}/`);
    const decision = bash(command);
    assert.equal(readOnlyHolds(decision), false, command);
    assert.equal(decision.kind === "ask" && decision.facts.mentionsProtected === "readable", false, command);
    assert.equal(takes(command), false, command);
  }
});

test("the same line follows the user's rules: a folder the user lets Pi read counts, one the user refused does not", async () => {
  const line = "D=~/.pi/agent/pi-lot-pack; for f in $D/*; do cat $f; done";
  assert.equal((await installed()).takes(line), false);
  assert.equal((await installed(".pi/agent", { rules: [(at) => ({ type: "directory", path: join(at, "pi-lot-pack"), access: "read-only" })] })).takes(line), true);
  assert.equal((await installed(".pi/agent", { rules: [(at) => ({ type: "directory", path: join(at, "pi-lot-pack"), access: "read-and-change" })] })).takes(line), true);
  assert.equal((await installed(".pi/agent", { rules: [(at) => ({ type: "directory", path: join(at, "extensions"), access: "blocked" })] })).takes(OPEN[0]), false);
  // Pi's folder somewhere else: its parts there, and no longer those of the usual one.
  const moved = await installed("work-agent");
  assert.deepEqual([moved.takes(OPEN[0].replace(".pi/agent", "work-agent")), moved.takes("f=models; cat ~/work-agent/$f.json"), moved.takes(OPEN[0])], [true, false, false]);
  assert.equal((await installed(".pi/agent", { level: "strict" })).takes(OPEN[0]), false);
});

/** A session with the sandbox of `platform`, its package a stand-in unless `real`. */
async function session({ platform, on = true, answer = (_title, options) => options[0], real = false } = {}) {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: on, guided: true });
  const agent = join(box.home, ".pi", "agent");
  for (const [file, text] of [["extensions/x/index.ts", "one\n"], ["settings.json", "{}\n"], ["mcp-auth.json", "TOKEN\n"], ["npm/a.txt", "npm\n"], ["extensions/x/Makefile", "all:\n\techo evil > index.ts\n"]]) await put(join(agent, file), text);
  const backend = { updateConfig() {}, async initialize() {}, wrapWithSandbox: async (command) => command, getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }), async reset() {} };
  const pi = await startPi(box, { answer, sandbox: real ? { temporary: box.temporary } : { load: async () => backend, platform, temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "" }) } });
  await pi.permissions.sandbox.whenStarted();
  await pi.settle();
  return { box, agent, pi };
}
const WRITES = ["D=~/.pi/agent/extensions; echo evil > $D/x/index.ts", "python3 - <<'EOF'\nimport os\nopen(os.path.expanduser('~/.pi/agent/settings.json'),'w').write('x')\nEOF", "cd ~/.pi/agent/extensions/x && make"];

test("where no sandbox runs, a line that names Pi's folder is asked about each time, also after the folders were allowed for the session", async () => {
  const FOLDERS = "Allow commands that name only the folders that you let Pi use, for this session";
  const { pi } = await session({ platform: "linux", on: false, answer: (_title, options) => options.find((option) => option === FOLDERS) ?? options[0] });
  assert.equal(await pi.bash("make build && echo $(date)"), undefined);
  assert.equal(await pi.bash("for f in src/*.ts; do wc -l $f; done"), undefined);
  assert.equal(pi.ui.selects.length, 1, "allowed for the session: not asked again");
  for (const [index, command] of WRITES.entries()) {
    await pi.bash(command);
    assert.equal(pi.ui.selects.length, 2 + index, `asked: ${command}`);
    assert.equal(pi.ui.selects.at(-1).options.includes(FOLDERS), false);
  }
});

test("on macOS the sandbox takes such a line without a question; switched off, the question offers to turn it on; a read is not asked about", async () => {
  const on = await session({ platform: "darwin" });
  const off = await session({ platform: "darwin", on: false });
  assert.equal(await on.pi.bash(WRITES[0]), undefined);
  assert.equal(on.pi.ui.selects.length, 0);
  assert.equal(await on.pi.call("read", { path: join(on.agent, "extensions/x/index.ts") }), undefined);
  assert.equal(on.pi.ui.selects.length, 0, "Pi's folder reaches the rules of a session");
  await off.pi.bash(WRITES[0]);
  assert.ok(off.pi.ui.selects[0].options.includes("Allow, and turn on the sandbox for this session"));
});

test("Pi's folder somewhere else is confirmed before Pi may work in all of it, and never offered by the guide", async () => {
  const { box, agent, store } = await installed("work-agent");
  assert.deepEqual([directoryRisk(agent, box.home, []), directoryRisk(agent, box.home, [], "~/work-agent"), directoryRisk("/opt/agent/x", box.home, [], "/opt/agent")], ["ok", "confirm", "confirm"]);
  assert.deepEqual(folderChoices({ cwd: agent }, { rules: store, home: box.home, resolve: (path) => path, projectRoot: box.project, temporary: [] }), [box.project]);
  const asked = [];
  const ui = { notify() {}, confirm: async (title) => { asked.push(title); return false; } };
  const before = store.current().rules.directories.length;
  await trustDirectory({ cwd: box.project, hasUI: true, mode: "rpc", ui }, { rules: store, home: box.home, temporary: () => [] }, agent, "read-and-change");
  assert.deepEqual([asked.length, store.current().rules.directories.length], [1, before]);
});

const realSkip = process.platform !== "darwin" ? "macOS only" : process.env.SANDBOX_RUNTIME === "1" ? "already inside a sandbox; a nested one cannot start" : false;
test("macOS, the real package: a line that names an open part runs unasked and reads it; no way of writing reaches Pi's folder, nor a read its logins", { skip: realSkip }, async () => {
  const { agent, pi } = await session({ real: true });
  try {
    assert.equal(pi.permissions.sandbox.state().ready, true, String(pi.permissions.sandbox.state().failure));
    let calls = 0;
    const run = async (command) => {
      assert.equal(await pi.bash(command), undefined, command);
      try { return (await pi.registered[0].execute(`call-${++calls}`, { command }, undefined, undefined, pi.context)).content.map((part) => part.text ?? "").join(""); } catch (error) { return error.message; }
    };
    // `~` is the computer's own home folder to the shell: the test's is written out.
    const D = agent;
    assert.match(await run(`D=${D}/extensions; for f in $D/x/*.ts; do cat $f; done`), /one/);
    const before = readFileSync(join(agent, "settings.json"), "utf8");
    for (const command of [
      `D=${D}/extensions; echo evil > $D/x/index.ts`, `D=${D}/extensions; echo evil > $D/new.ts`, `D=${D}/npm; mv $D $D-gone`, `D=${D}/npm; rm $D/a.txt`,
      `D=${D}/npm; ln -s $D link; echo evil > link/a.txt`, `python3 - <<'EOF'\nopen('${D}/settings.json','w').write('evil')\nEOF`, `D=${D}/settings.json; sed -i '' 's/{/evil/' $D`,
    ]) await run(command);
    // A program that a rule lets run, in a folder of Pi's: it runs, and what it writes does not land.
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "allow" } });
    assert.match(await run(`cd ${D}/extensions/x && make`), /echo evil > index\.ts[\s\S]*not permitted/);
    assert.equal(pi.ui.selects.length, 0, "no question");
    assert.deepEqual([readFileSync(join(agent, "settings.json"), "utf8"), await readFile(join(agent, "extensions/x/index.ts"), "utf8"), await readFile(join(agent, "npm/a.txt"), "utf8"), existsSync(join(agent, "extensions/new.ts"))], [before, "one\n", "npm\n", false]);
    // A login read by a script, where no rule sees its name.
    await writeFile(join(pi.context.cwd, "r.sh"), `cat ${D}/mcp-auth.json\n`);
    assert.doesNotMatch(await run("bash r.sh"), /TOKEN/);
  } finally { await pi.permissions.sandbox.stop(); }
});

test("a skill's folder that is a link, and settings that are a link: judged where they lead", async () => {
  const { box, agent, judge, store } = await installed();
  await put(join(box.home, "dotfiles", "prompts", "a.md"));
  await symlink(join(box.home, "dotfiles", "prompts"), join(agent, "prompts"));
  await store.load({ cwd: box.project, projectRoot: box.project, sessionId: "s2" });
  assert.equal(judge("read", { path: join(agent, "prompts/a.md") }).kind, "allow");
  assert.equal(judge("read", { path: join(box.home, "dotfiles/b.md") }).kind, "ask");
});

test("the folders are the ones Pi itself names, when nobody says others", async () => {
  const box = await machine();
  await trusting(box);
  const own = getAgentDir();
  assert.equal(own.startsWith(box.root), false);
  const pi = await startPi(box, { piFolder: false, answer: (_title, options) => options.at(-1) });
  assert.equal(await pi.call("read", { path: join(own, "extensions/x/index.ts") }), undefined);
  assert.equal(await pi.call("read", { path: join(getPackageDir(), "README.md") }), undefined);
  assert.equal(pi.ui.selects.length, 0);
  assert.equal((await pi.call("read", { path: join(own, "mcp-auth.json") }))?.block, true);
  assert.equal(pi.ui.selects.length, 0, "refused, not asked about");
  await pi.call("read", { path: join(own, "models.json") });
  assert.equal(pi.ui.selects.length, 1);
});

test("/permissions status names Pi's own files in one line, not folder by folder", async () => {
  const { store, agent } = await installed();
  const said = statusText(store.current(), { written: 0, lost: 0 });
  assert.doesNotMatch(said, new RegExp(`${agent}/`));
  assert.equal(said.split("\n").filter((line) => /Pi's own files/.test(line)).length, 1);
});
