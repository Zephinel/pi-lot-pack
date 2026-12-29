// What a use of a path needs: every use, in every kind of place, without a sandbox, in one, and in that of a read-only
// tool set, by every way a command shows the use. The expected answers are written by hand, not taken from the code.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import * as evaluator from "../../src/permissions/evaluate/index.ts";
import { categoryOf, title, why } from "../../extensions/permissions/copy.ts";
import { blocked } from "../../extensions/permissions/model-copy.ts";
import { ruledByFolder, runsFile } from "../../src/permissions/evaluate/commands.ts";
import { DEFAULT_CONFIG_PATHS } from "../../src/permissions/evaluate/defaults.ts";
import { need } from "../../src/permissions/evaluate/need.ts";
import { zoned } from "../../src/permissions/evaluate/paths.ts";
import { scriptAtStart } from "../../src/permissions/evaluate/script-names.ts";
import { parseShell } from "../../src/permissions/evaluate/shell.ts";
import * as policy from "../../src/permissions/sandbox/policy.ts";
import { judgeCall } from "../../src/permissions/verdict.ts";
import { calls, FILES, FORMS, LEVELS, outcome, PROJECTS, READ_ONLY, SKILL, WHERE } from "./support/path-uses.mjs";
import { fakeEnvironment, HOME, PROJECT, rulesFor } from "./support/corpus-fixture.mjs";
import { temporarySync } from "../support/temporary.mjs";

const core = { evaluate: evaluator.evaluate, sandboxAllows: policy.sandboxAllows, readOnlyHolds: policy.readOnlyHolds };
/** Forms where the file is only likely the one that runs, so that it is an argument as well. */
const LIKELY = new Set(["bun run", "run, then an argument"]);
/** How careful an answer is. */
const RANK = { allow: 0, sandbox: 0, ask: 1, "ask the user": 2, change: 2, confirm: 2, deny: 3 };

// Columns: without a sandbox, in a sandbox, in the one of a read-only tool set.
// `-` nothing, `command` the level decides (a sandbox takes it over), `taken` a sandbox takes it over at every level,
// `ask` a question, `user` one only the user may answer, `change` a change of protected configuration.
const TABLE = {
  read: {
    "project": ["-", "-", "-"], "project, protected": ["-", "-", "-"], "project, a hook": ["-", "-", "-"],
    "read-only": ["-", "-", "-"], "read-only, protected": ["-", "-", "-"],
    "outside": ["ask", "ask", "ask"], "outside, protected": ["ask", "ask", "ask"],
    "a loaded skill": ["-", "-", "-"], "a skill that is not loaded": ["ask", "ask", "ask"],
  },
  write: {
    "project": ["-", "-", "-"], "project, protected": ["change", "change", "change"], "project, a hook": ["change", "change", "change"],
    "read-only": ["ask", "ask", "taken"], "read-only, protected": ["change", "change", "change"],
    "outside": ["ask", "ask", "taken"], "outside, protected": ["change", "change", "change"],
    "a loaded skill": ["change", "change", "change"], "a skill that is not loaded": ["change", "change", "change"],
  },
  run: {
    "project": ["command", "command", "command"], "project, protected": ["user", "user", "user"], "project, a hook": ["user", "user", "user"],
    "read-only": ["ask", "ask", "taken"], "read-only, protected": ["user", "user", "user"],
    "outside": ["ask", "ask", "ask"], "outside, protected": ["user", "user", "user"],
    "a loaded skill": ["user", "user", "user"], "a skill that is not loaded": ["user", "user", "user"],
  },
  unknown: {
    "project": ["command", "command", "command"], "project, protected": ["change", "user", "user"], "project, a hook": ["change", "user", "user"],
    "read-only": ["ask", "ask", "taken"], "read-only, protected": ["change", "user", "user"],
    "outside": ["ask", "ask", "ask"], "outside, protected": ["change", "user", "user"],
    "a loaded skill": ["change", "user", "user"], "a skill that is not loaded": ["change", "user", "user"],
  },
};
const CELL = { "-": () => "allow", command: (level, where) => (level === "relaxed" ? "allow" : where === "none" ? "ask" : "sandbox"), taken: () => "sandbox", ask: () => "ask", user: () => "ask the user", change: () => "change" };

test("every use of a path in every place, by every form of command: the answer of the table", () => {
  const wrong = [];
  for (const call of calls()) {
    if (call.project !== "chosen") continue;
    const column = { none: 0, sandbox: 1, "read-only set": 2 }[call.where];
    const cells = [call.use, ...(LIKELY.has(call.form) ? ["unknown"] : [])].map((use) => CELL[TABLE[use][call.place][column]](call.level, call.where));
    const want = cells.reduce((most, cell) => (RANK[cell] > RANK[most] || cell === "change" ? cell : most));
    const { said } = outcome(core, call.command, call);
    const expected = call.level === "strict" && want !== "allow" ? "deny" : want;
    // Strict lets no command run without a rule.
    if (said !== expected && !(call.level === "strict" && TABLE[call.use][call.place][column] === "command" && said === "deny")) wrong.push(`${call.level} / ${call.where} / ${call.command}: ${said}, not ${expected}`);
  }
  assert.deepEqual(wrong, []);
});

test("nothing is asked about less than before uses were told apart", async () => {
  const before = new Map();
  for (const line of (await readFile(new URL("./corpus/path-uses.jsonl", import.meta.url), "utf8")).trim().split("\n")) {
    const { project, level, where, use, forms, answers } = JSON.parse(line);
    for (const form of forms) for (const [place, said] of Object.entries(answers)) before.set([project, level, where, use, form, place].join(" / "), said);
  }
  const less = [];
  let seen = 0;
  for (const call of calls()) {
    const was = before.get([call.project, call.level, call.where, call.use, call.form, call.place].join(" / "));
    assert.notEqual(was, undefined, "a call with no recorded answer");
    seen++;
    const { said } = outcome(core, call.command, call);
    if (RANK[said] < RANK[was]) less.push(`${call.project} / ${call.level} / ${call.where} / ${call.command}: ${was}, now ${said}`);
  }
  assert.deepEqual(less, []);
  assert.equal(seen, before.size);
});

test("allowed always, a file that runs is not asked about again, and its neighbour is", () => {
  for (const level of ["relaxed", "balanced"]) for (const [form, write] of Object.entries(FORMS.run)) for (const [place, file] of Object.entries(FILES)) {
    const command = write(file), { decision, said } = outcome(core, command, { level });
    if (said === "allow" || said === "change") continue;
    const offered = [decision.suggestion, ...(decision.more ?? [])].filter(Boolean);
    const commands = offered.flatMap((item) => (item.kind === "command" ? [{ prefix: item.prefix, decision: "allow" }] : item.kind === "command-exact" ? [{ exact: item.text, decision: "allow" }] : []));
    const directories = [PROJECTS.chosen, { path: READ_ONLY, access: "read-only" }, ...offered.filter((item) => item.kind === "directory").map(({ path, access }) => ({ path, access }))];
    const what = `${level}: ${command}`;
    assert.equal(outcome(core, command, { level, commands, extra: { directories } }).said, "allow", `${what}, allowed always`);
    // For an ordinary file run by `npx tsx`, the rule offered is for the program.
    if (place === "project" || LIKELY.has(form) || (form === "npx tsx" && !decision.facts.paths.some((path) => path.config))) continue;
    assert.ok(directories.every((item) => item.path === PROJECT || item.access === "read-only"), `${what}: running a file offers no change of its folder`);
    const other = write(file.replace(/[^/]+$/, "other.sh"));
    assert.notEqual(outcome(core, other, { level, commands, extra: { directories } }).said, "allow", `${what}: ${other} was not allowed`);
  }
});

test("an allow reaches protected configuration that runs only where it names the file", () => {
  for (const [prefix, form] of [[["python3"], "python3"], [["bash"], "bash"], [["npx", "tsx"], "npx tsx"], [["uv", "run"], "uv run"], [["timeout"], "timeout"], [["node"], "node"]]) {
    const commands = [{ prefix, decision: "allow" }], run = FORMS.run[form];
    for (const level of ["relaxed", "balanced"]) for (const place of ["project, protected", "project, a hook"]) assert.equal(outcome(core, run(FILES[place]), { commands, level }).said, "ask the user", `${level} ${prefix} ${place}`);
    assert.equal(outcome(core, run(FILES.project), { commands, level: "relaxed" }).said, "allow", `${prefix}`);
    assert.equal(outcome(core, run(FILES["project, protected"]), { commands: [{ prefix, decision: "deny" }] }).said, "deny", `${prefix}`);
  }
  const file = FILES["project, protected"];
  assert.deepEqual(outcome(core, `npx tsx ${file} --json`).decision.suggestion, { kind: "command", prefix: ["npx", "tsx", file] });
  assert.equal(outcome(core, `npx tsx ${file} --json`).decision.more, undefined);
  assert.deepEqual(outcome(core, `npx tsx scripts/a.ts; npx tsx ${file}`).decision.more, [{ kind: "command", prefix: ["npx", "tsx", file] }], "each command keeps what it needs");
  assert.deepEqual(outcome(core, "python3 .git/hooks/*", { where: "sandbox" }).decision.suggestion, { kind: "command-exact", text: "python3 .git/hooks/*" }, "no word of the line names the file");
  // The whole line, allowed as it is, names it as well; so does a pattern in it.
  for (const line of [`npx tsx ${file} --json`, "python3 .git/hooks/*"]) assert.equal(outcome(core, line, { commands: [{ exact: line, decision: "allow" }], where: "sandbox" }).said, "allow", line);
});

test("an allow for the scripts of a folder does not reach protected configuration below it, and is not offered for it", () => {
  const commands = [{ scripts: PROJECT, decision: "allow" }];
  assert.equal(outcome(core, "bash scripts/x.sh", { commands }).said, "allow");
  for (const place of ["project, protected", "project, a hook"]) {
    assert.equal(outcome(core, `bash ${FILES[place]}`, { commands }).said, "ask the user", place);
    assert.equal(outcome(core, `bash ${FILES[place]}`, { commands: [{ scripts: PROJECT, decision: "deny" }] }).said, "deny", place);
    assert.equal(outcome(core, `bash ${FILES[place]}`).decision.alternatives, undefined, place);
  }
  assert.equal(outcome(core, `bash ${SKILL}/run.sh`).decision.alternatives, undefined);
  assert.deepEqual(outcome(core, "bash scripts/x.sh").decision.alternatives, [{ kind: "scripts", path: `${PROJECT}/scripts` }]);
});

test("the file an interpreter or a shell runs is known by its place, also where its name looks like no path", () => {
  for (const command of ["cd .git/hooks && bash pre-commit", "cd .git/hooks && python3 pre-commit", "cd .git/hooks && python3 -u pre-commit -c x", "cd .git/hooks && php pre-commit"]) for (const level of ["relaxed", "balanced"]) for (const where of ["none", "sandbox"]) {
    assert.equal(outcome(core, command, { level, where, commands: [{ scripts: PROJECT, decision: "allow" }] }).said, "ask the user", `${level} ${where} ${command}`);
  }
  assert.equal(outcome(core, "bash build", { level: "relaxed" }).said, "allow");
  // What these are given first may be something to do.
  for (const line of ["node inspect x.js", "bun test x.ts", "deno run x.ts", "tsx watch x.ts"]) assert.equal(runsFile(parseShell(line).commands[0]), undefined, line);
});

test("a rule for the scripts of a folder holds for a program named by its path there, an interpreter too, whatever it runs", () => {
  const rule = (folder, decision) => ({ commands: [{ scripts: `${PROJECT}/${folder}`, decision }] });
  for (const command of [".venv/bin/python -m pytest", ".venv/bin/python scripts/check.py", ".venv/bin/python -u scripts/check.py", ".venv/bin/pytest -q"]) for (const level of ["relaxed", "balanced"]) {
    for (const decision of ["allow", "deny"]) assert.equal(outcome(core, command, { level, ...rule(".venv/bin", decision) }).said, decision, `${level} ${decision} ${command}`);
    assert.equal(outcome(core, command, { level, ...rule("scripts", "deny") }).said === "deny", false, `${command}: the folder of its argument is not what the rule is about`);
  }
  // Of a shell it is the script, also where the shell is named by its path.
  for (const command of ["bash scripts/x.sh", "/bin/bash -e scripts/x.sh"]) assert.equal(outcome(core, command, rule("scripts", "deny")).said, "deny", command);
  assert.equal(outcome(core, ".venv/bin/python .git/hooks/x.py", rule(".venv/bin", "allow")).said, "ask the user", "the hook is not named");
});

test("a line that is not fully read may read what it writes: a read-only tool set does not take it over outside the folders", () => {
  for (const [file, said] of [["/work/Outside/a.txt", "ask"], ["scripts/a.txt", "sandbox"]]) {
    const { decision, said: now } = outcome(core, `emulate sh; echo x > ${file}`, { where: "read-only set" });
    assert.deepEqual([decision.kind, [decision.reason, ...(decision.also ?? [])].includes("complex-shell"), now], ["ask", true, said], file);
  }
});

test("a sandbox stops a change, not a run: whatever command gets a protected file, known or not, the user is asked", () => {
  const starts = ["python3", "python3 -X dev", "python3 -m py_compile", "python3.12", "node --require=./x.js", "node --test a.js", "tsx --tsconfig ./t.json", "./node_modules/.bin/tsx", "bun x tsx", "yarn dlx tsx", "npm exec -- tsx",
    "uv tool run python3", "caffeinate", "caffeinate python3", "caffeinate timeout 5", "stdbuf -o0 bash", "bash -O extglob", "source", ".", "exec", "xargs bash", "make -f", "go run", "git add", "shellcheck", "python3 fix.py", "no-such-tool --flag"];
  for (const start of starts) for (const place of ["project, protected", "project, a hook", "read-only, protected", "outside, protected", "a loaded skill"]) for (const level of ["relaxed", "balanced"]) for (const where of ["sandbox", "read-only set"]) {
    const command = `${start} ${FILES[place]} a.txt`, what = `${level} ${where} ${command}`;
    const { said, decision } = outcome(core, command, { level, where });
    assert.equal(said, "ask the user", what);
    // The question says what is not known, and nothing of a change; a file that certainly runs has the usual words.
    if (decision.reason !== "network-command" && decision.reason !== "complex-shell") assert.equal(decision.reason === "protected-use", decision.facts.paths.some((path) => path.access === "unknown" && path.config === "named"), what);
    // A rule for the program alone does not say so; what is offered names the file, opens no folder for changes, and ends the question.
    assert.equal(outcome(core, command, { level, where, commands: [{ prefix: [start.split(" ")[0]], decision: "allow" }] }).said, "ask the user", `${what}, a rule for the program`);
    const offered = [decision.suggestion, ...(decision.more ?? [])].filter(Boolean);
    const commands = offered.flatMap((item) => (item.kind === "command" ? [{ prefix: item.prefix, decision: "allow" }] : item.kind === "command-exact" ? [{ exact: item.text, decision: "allow" }] : []));
    assert.ok(commands.length && commands.every((rule) => rule.exact || rule.prefix.includes(FILES[place])), `${what}: ${JSON.stringify(offered)}`);
    const folders = offered.filter((item) => item.kind === "directory");
    assert.ok(folders.every((item) => item.access === "read-only"), what);
    assert.equal(outcome(core, command, { level, where, commands, extra: { directories: [PROJECTS.chosen, { path: READ_ONLY, access: "read-only" }, ...folders] } }).said, "allow", `${what}, allowed always`);
  }
  // An option that holds the file, or a link to it.
  for (const command of ["node --require=./.git/hooks/x.js a.js", "node -r./.git/hooks/x.js a.js"]) assert.deepEqual([outcome(core, command, { where: "sandbox" }).said, outcome(core, command, { where: "sandbox" }).decision.suggestion.kind], ["ask the user", "command-exact"], command);
  const links = { realpath: (path) => (path === `${PROJECT}/scripts/link.sh` ? `${PROJECT}/${FILES["project, a hook"]}` : path) };
  for (const start of ["bash", "exec", "caffeinate", "node -r"]) assert.equal(outcome(core, `${start} scripts/link.sh`, { level: "relaxed", where: "sandbox", env: links }).said, "ask the user", start);
  // A change the user agreed to for this session, and an ordinary file, are no question of this kind.
  for (const start of starts) assert.notEqual(outcome(core, `${start} scripts/x.sh`, { level: "relaxed", where: "sandbox" }).said, "ask the user", start);
});

test("the question says what it is about: a protected file whose use is not known, what is outside, or the command", () => {
  const F = FILES["project, protected"], allow = (...lines) => lines.map((line) => ({ prefix: line.split(" "), decision: "allow" }));
  const asked = (command, commands = [], level = "balanced", where = "sandbox") => { const { decision } = outcome(core, command, { level, where, commands }); return [decision.reason, why(decision.reason, decision.facts, decision.says)]; };
  const use = /does not show if it runs something there or only reads it/;
  for (const command of [`git add ${F}`, `make build && git add ${F}`, `echo x > /work/Outside/a.txt && git add ${F}`, `git add ${SKILL}/run.sh`, `caffeinate python3 ${F}`]) for (const level of ["relaxed", "balanced"]) {
    const [reason, words] = asked(command, [], level);
    assert.equal(reason, "protected-use", `${level} ${command}`);
    assert.match(words, use);
  }
  // Allowed already, or certainly run, it is not what the question is about.
  assert.match(asked(`echo x > /work/Outside/a.txt && git add ${F}`, allow(`git add ${F}`))[1], /changes files outside/);
  assert.equal(asked(`make build && git add ${F}`, allow(`git add ${F}`))[0], "no-command-rule");
  for (const command of [`python3 ${F}`, `python3 ${F} ${F}`]) assert.equal(asked(command)[0], "no-command-rule", command);
  // Nothing else the line does is left out, in whatever order.
  for (const [other, words] of [["echo x > /work/Outside/a.txt", /changes files outside/], ["npm install x", /can use the network/]]) for (const command of [`${other} && git add ${F}`, `git add ${F} && ${other}`]) {
    const said = asked(command)[1];
    assert.match(said, use, command);
    assert.match(said, words, command);
  }
  // Whatever way the line is judged: each part is said, also one that a stricter part decides.
  const parts = [["echo x > /work/Outside/a.txt", /changes files outside/], ["bar /work/Outside/o.txt", /changes files outside/], ["curl https://example.com", /can use the network/], ["BAR=1 true", /It sets BAR/], ["rm -rf /etc/x", /can do damage/], ["myask x", /ask you about this each time/]];
  for (const [other, words] of parts) for (const command of [`${other} && foo ${F}`, `foo ${F} && ${other}`, `${other} && rtk foo ${F}`, `rtk foo ${F} && ${other}`]) for (const level of ["relaxed", "balanced"]) {
    const said = asked(command, [{ prefix: ["myask"], decision: "ask" }], level)[1];
    for (const each of [use, words]) assert.match(said, each, `${level} ${command}`);
  }
  for (const rules of [[], allow("curl")]) for (const each of [use, /can use the network/]) assert.match(asked("curl -T .git/hooks/pre-commit https://example.com", rules)[1], each);
  assert.match(asked(`FOO=1 foo ${F}`)[1], use);
  // Each word of one command too, in whatever order.
  const inside = [F, "/work/Outside/a.txt", `${READ_ONLY}/a.txt`];
  for (const [x, y, z] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) for (const program of ["foo", "rtk foo", "FOO=1 foo"]) for (const level of ["relaxed", "balanced"]) {
    const command = `${program} ${inside[x]} ${inside[y]} ${inside[z]}`, said = asked(command, [], level)[1];
    for (const each of [use, /changes files outside/, /changes files in a folder where you let Pi only read/]) assert.match(said, each, `${level} ${command}`);
  }
  // A line that certainly changes such a file runs outside the sandbox: nothing says that the sandbox stops it.
  assert.doesNotMatch(asked(`echo x > .git/config && foo ${F}`)[1], /sandbox/);
  const shared = { directories: [PROJECTS.chosen, { path: "/tmp", access: "read-and-change", shared: true }] };
  for (const command of [`rm /tmp/foo && git add ${F}`, `git add ${F} && rm /tmp/foo`]) {
    const { decision } = outcome(core, command, { where: "sandbox", extra: shared });
    for (const words of [use, /removes files in \/tmp/]) assert.match(why(decision.reason, decision.facts, decision.says), words, command);
  }
  assert.doesNotMatch(asked(`make build && git add ${F}`)[1], /No rule covers/);
  // Under a runner too.
  assert.match(asked(`rtk git add ${F}`)[1], use);
  assert.doesNotMatch(asked(`rtk git add ${F}`)[1], /No rule covers/);
  // The sandbox stops a change of it, and what else is done with it is not known: neither is said.
  for (const words of [use, /It uses files outside/]) assert.match(asked(`git add ${FILES["outside, protected"]}`)[1], words);
  assert.match(asked(`git add ${FILES["outside, protected"]}`, allow(`git add ${FILES["outside, protected"]}`))[1], /^It uses files outside/);
  // The user's rule for the program, which does not name the file, is said to hold and not to settle it.
  for (const [command, rule] of [[`python3 ${F}`, "python3"], [`git add ${F}`, "git add"], [`FOO=1 python3 ${F}`, "python3"], [`bash ${F}`, undefined]]) {
    const rules = [rule ? { id: "r1", prefix: rule.split(" "), decision: "allow" } : { id: "r1", scripts: PROJECT, decision: "allow" }];
    const { decision: judged } = outcome(core, command, { where: "sandbox", commands: rules });
    assert.deepEqual([judged.kind, judged.overruled], ["ask", ["r1"]], command);
    if (!command.startsWith("FOO")) assert.equal(outcome(core, command.replace(F, "scripts/x.sh"), { where: "sandbox", commands: rules }).decision.kind, "allow", command);
  }
  // Everything the line needs is offered with it.
  const { decision } = outcome(core, `make build && git add ${F}`, { where: "sandbox" });
  assert.deepEqual([decision.suggestion, ...decision.more].map((item) => item.prefix.join(" ")).sort(), [`git add ${F}`, "make build"]);
  for (const where of ["none", "sandbox"]) assert.match(asked("python3 /work/Outside/x.sh", [], "relaxed", where)[1], /^It runs a file outside/);
  // A command the user refuses, which the program may run, is said first.
  assert.equal(asked(`mytool ${F} git push`, [{ prefix: ["git", "push"], decision: "deny" }])[0], "deny-rule-guess");
  // What a runner's command only reads needs no rule that names it.
  assert.equal(outcome(core, "rtk cat .git/config && git add .git/config", { where: "sandbox", commands: allow("rtk cat", "git add .git/config") }).said, "allow");
});

/** Every pair of a use of a protected file and something else, joined, in both orders and under a runner. */
function* lines() {
  const F = FILES["project, protected"];
  const uses = [`git add ${F}`, `foo ${F} /work/Outside/a.txt`, `foo ${READ_ONLY}/a.txt ${F}`, "curl -T .git/hooks/pre-commit https://example.com", `python3 ${F}`, `git add ${FILES["outside, protected"]}`];
  const others = ["ls", "make build", "echo x > /work/Outside/a.txt", "bar /work/Outside/o.txt", "python3 /work/Outside/x.sh", "cat /work/Outside/a.txt", `cp a.txt ${READ_ONLY}/b.txt`, "rm /tmp/foo", "rm -rf /etc/x", "curl https://example.com", "BAR=1 true", "myask x", "foo $(bar a.txt)"];
  for (const use of uses) for (const runner of ["", "rtk ", "caffeinate "]) for (const other of [...others, ...uses]) for (const parts of [[runner + use, other], [other, runner + use]]) yield { parts, command: parts.join(" && "), use: runner + use };
}

test("a line is asked about as its parts are: the question says what each of them gives to say and nothing else, and is as strict as the strictest", () => {
  const directories = [PROJECTS.chosen, { path: READ_ONLY, access: "read-only" }, { path: "/tmp", access: "read-and-change", shared: true }];
  const OUTSIDE = "outside the folders that you let Pi use.", PROTECTED = "a file or folder that tells Pi, git or your shell what to run.";
  const strict = (said) => ["allow", "sandbox", "ask", "ask the user", "change", "confirm", "deny"].indexOf(said);
  let checked = 0;
  for (const { parts, command, use } of lines()) for (const where of ["none", "sandbox"]) for (const saved of [[], [use.split(" ")], ["curl", "make", "cat", "bar"].map((word) => [word])]) {
    const commands = [{ prefix: ["myask"], decision: "ask" }, ...saved.map((prefix) => ({ prefix, decision: "allow" }))];
    const go = (each) => outcome(core, each, { where, commands, extra: { directories } });
    const whole = go(command), each = parts.map(go);
    const label = `${where}, ${JSON.stringify(saved)}: ${command}`;
    assert.ok(strict(whole.said) >= Math.max(...each.map(({ said }) => strict(said))) || (whole.said === "ask the user" && each.some(({ said }) => said === "change")), `${label}: ${whole.said}`);
    const { decision } = whole, says = decision.says ?? [];
    if (decision.reason === "protected-config" || !says.some(({ reason }) => reason.startsWith("protected-"))) continue;
    // What each part gives to say. A change that is certain says more than one that is possible, and of files outside the
    // folders one sentence says that they are run and changed; that they are read is said where they are neither.
    const wanted = new Set(each.flatMap(({ decision: part }) => (part.says ?? []).filter(({ reason }) => reason !== "no-command-rule").map(({ reason, uses }) => (reason !== "protected-config" ? why(reason, part.facts, [{ reason, uses }])
      : `It ${uses.includes("write") ? "changes" : "possibly changes"} ${PROTECTED}`))));
    const outside = [...wanted].filter((said) => said.endsWith(OUTSIDE)), does = (words) => outside.some((said) => words.test(said));
    if (outside.length) {
      const uses = [does(/runs a file/) && "runs a file", does(/(?<!possibly )changes files/) ? "changes files" : does(/possibly changes files/) && "possibly changes files"].filter(Boolean);
      for (const said of outside) wanted.delete(said);
      wanted.add(`It ${uses.join(" and ") || ["reads files", "reads file names", "uses files"].find((words) => outside.some((said) => said.includes(words)))} ${OUTSIDE}`);
    }
    for (const said of [...wanted]) if (wanted.has(said.replace("It changes", "It possibly changes")) && said.startsWith("It changes")) wanted.delete(said.replace("It changes", "It possibly changes"));
    let left = why(decision.reason, decision.facts, says);
    for (const said of wanted) { assert.ok(left.includes(said), `${label}: not said: ${said}`); left = left.replace(said, ""); }
    assert.equal(left.trim(), "", `${label}: said, but not by a part`);
    checked++;
  }
  assert.ok(checked > 1000, String(checked));
});

test("what is said of a call is no surer than what is known of it: a program that Pi does not know only possibly changes what it is given", () => {
  const CHANGES = /(?<!possibly )changes (?:a file|files)|wants to change a file/, POSSIBLY = /possibly changes (?:a file|files)/, RUNS = /runs a file/;
  // By hand, for a call that does one thing to one file: what the title, the question and the model's reason may say.
  const MAY = { read: [], write: [CHANGES], run: [RUNS], unknown: [POSSIBLY] };
  const all = (decision) => [title(categoryOf(decision), decision), why(decision.reason, decision.facts, decision.says), blocked(decision, "rule")].join("\n");
  const seen = new Set();
  for (const { use, form, place, command, ...at } of calls()) {
    const { decision } = outcome(core, command, at);
    // Two uses of one file, or a file that is only likely the one that runs.
    if (decision.kind === "allow" || LIKELY.has(form)) continue;
    // What a script does with its argument is not known.
    const said = all(decision), may = use === "run" && command.endsWith(" a.txt") ? [...MAY.run, POSSIBLY] : MAY[use];
    for (const words of [CHANGES, POSSIBLY, RUNS]) if (words.test(said)) { assert.ok(may.includes(words), `${use}: ${command}: ${said}`); seen.add(`${use} ${words}`); }
    if (use === "unknown" && /protected-config|outside-directories|readonly-directory/.test(decision.reason) && !(at.where !== "none" && /protected|hook|skill/.test(place))) assert.match(said, POSSIBLY, command);
  }
  assert.deepEqual([...seen].sort(), [`run ${POSSIBLY}`, `run ${RUNS}`, `unknown ${POSSIBLY}`, `write ${CHANGES}`]);
  // One certain change is said as certain, whatever else the line does.
  const lineOf = (command) => { const { decision } = outcome(core, command, { level: "relaxed" }); return why(decision.reason, decision.facts, decision.says); };
  for (const command of ["echo x > /work/Outside/a.txt && bar /work/Outside/b.txt", "bar /work/Outside/b.txt; echo x > /work/Outside/a.txt"]) assert.equal(lineOf(command), "It changes files outside the folders that you let Pi use.");
  assert.equal(lineOf("python3 /work/Outside/x.py && bar /work/Outside/b.txt"), "It runs a file and possibly changes files outside the folders that you let Pi use.");
  assert.equal(lineOf("cat /work/Outside/x.py && bash -n /work/Outside/b.sh"), "It possibly changes files outside the folders that you let Pi use.");
  // Names alone, or what is in the files.
  for (const [command, words] of [["ls /work/Outside", "reads file names"], ["cat /work/Outside/x.py", "reads files"], ["ls /work/Outside && cat /work/Outside/x.py", "reads files"], ["touch -r /work/Outside/x.py a.txt", "reads files"], ["touch --reference=/work/Outside/x.py a.txt", "reads files"]]) {
    assert.equal(lineOf(command), `It ${words} outside the folders that you let Pi use.`, command);
  }
  // What an unknown program possibly runs is no surer than that it runs it (here `bash` only names the kind of script).
  for (const [command, words] of [["shellcheck -s bash /work/Outside/x.sh && cat /work/Outside/y", "possibly changes files outside the folders that you let Pi use"], ["foo cp a.txt /work/Outside/x.sh && cat /work/Outside/y", "possibly changes files outside the folders that you let Pi use"], ["foo cp a.txt .git/hooks/a", "possibly changes a file or folder that tells Pi, git or your shell what to run"]]) {
    assert.equal(lineOf(command), `It ${words}.`, command);
  }
  const shared = { directories: [PROJECTS.chosen, { path: "/tmp", access: "read-and-change", shared: true }] };
  for (const [command, words] of [["rm /tmp/x", "removes"], ["foo rm /tmp/x", "possibly removes"], ["foo rm /tmp/x && rm /tmp/y", "removes"]]) {
    const { decision } = outcome(core, `${command} && foo .git/hooks/a`, { where: "sandbox", extra: shared });
    assert.ok(why(decision.reason, decision.facts, decision.says).includes(`It ${words} files in /tmp`), command);
  }
  // A dangerous command says that it is one, not that it changes what it is given; the other commands of the line say theirs.
  const danger = "This command can do damage that is hard to undo, such as deleting files or running code from the internet.";
  for (const command of ["sudo cat /work/Outside/x", "sudo cat .git/hooks/a", "sudo cat /work/Outside/x && ls"]) assert.equal(lineOf(command), danger, command);
  for (const runner of ["", "rtk "]) for (const [other, words] of [["cp a.txt .git/hooks/a", "changes"], ["foo .git/hooks/a", "possibly changes"]]) {
    assert.equal(lineOf(`${runner}${other} && sudo cat /work/Outside/x`), `${danger} It ${words} a file or folder that tells Pi, git or your shell what to run.`, `${runner}${other}`);
  }
  for (const command of ["sudo cat /work/Outside/x && foo .git/hooks/a", "foo .git/hooks/a && sudo cat /work/Outside/x"]) {
    const { decision } = outcome(core, command, { where: "sandbox" });
    assert.equal(why(decision.reason, decision.facts, decision.says), `${danger} ${why("protected-use")}`, command);
  }
  // A name that possibly holds a secret is said as that, not as a file outside the folders: it is in the project.
  for (const command of ["(foo --x=.env); git add .git/hooks/a", "(git add .git/hooks/a); foo --x=.env"]) {
    const { decision } = outcome(core, command, { where: "sandbox" });
    assert.equal(decision.reason, "secret-guess", command);
    assert.equal(why(decision.reason, decision.facts, decision.says), `${why("secret-guess")} ${why("protected-use")}`, command);
  }
});

test("a tool of another extension is asked about as before, and nothing says that it changes what it is given", () => {
  const info = { source: "npm:x", builtin: false, parameters: { type: "object", properties: { path: { type: "string" } } } };
  const go = (path, rule = {}) => evaluator.evaluate({ tool: "other", input: { path } }, rulesFor("balanced", "read-and-change", { directories: [PROJECTS.chosen, { path: READ_ONLY, access: "read-only" }], tools: [{ tool: "other", decision: "allow", pathFields: ["path"], ...rule }] }), fakeEnvironment(), info);
  const said = (decision) => [title(categoryOf(decision), decision), why(decision.reason, decision.facts, decision.says)];
  for (const [path, reason, words] of [
    ["/work/Outside/a.txt", "outside-directories", ["Pi wants to use the tool other outside the folders that you let Pi use", "It possibly changes files outside the folders that you let Pi use."]],
    [`${READ_ONLY}/a.txt`, "readonly-directory", ["Pi wants to use the tool other outside the folders that you let Pi use", "It possibly changes files in a folder where you let Pi only read."]],
    [".git/hooks/x", "protected-config", ["Pi wants to use a file that controls what runs later", "It possibly changes a file or folder that tells Pi, git or your shell what to run."]],
  ]) {
    const decision = go(path);
    assert.deepEqual([decision.kind, decision.reason, said(decision)], ["ask", reason, words], path);
    if (reason !== "protected-config") assert.equal(decision.suggestion.access, "read-and-change", "what it needs is a folder open for changes");
    assert.doesNotMatch(blocked(decision, "rule"), /(?<!possibly )changes/);
  }
  assert.equal(go("a.txt").kind, "allow");
  // An input that the user's rule says is only read.
  assert.deepEqual([go(`${READ_ONLY}/a.txt`, { readFields: ["path"] }).kind, said(go("/work/Outside/a.txt", { readFields: ["path"] }))[1]], ["allow", "It reads files outside the folders that you let Pi use."]);
});

test("what a question about a protected file lets Pi remember settles that line, and no other protected file", () => {
  const F = FILES["project, protected"], other = ".agents/skills/other/run.sh";
  let checked = 0;
  for (const { command } of lines()) {
    if (!command.includes(F) || /rm |myask|BAR=/.test(command)) continue;
    const { decision } = outcome(core, command, { where: "sandbox", commands: [{ prefix: ["myask"], decision: "ask" }] });
    if (!decision.suggestion || decision.once) continue;
    const offered = [decision.suggestion, ...(decision.more ?? [])];
    const commands = offered.flatMap((item) => (item.kind === "command" ? [{ prefix: item.prefix, decision: "allow" }] : item.kind === "command-exact" ? [{ exact: item.text, decision: "allow" }] : []));
    const directories = [PROJECTS.chosen, { path: READ_ONLY, access: "read-only" }, ...offered.filter((item) => item.kind === "directory").map(({ path, access }) => ({ path, access }))];
    const after = (line) => outcome(core, line, { where: "sandbox", commands, extra: { directories } }).said;
    assert.ok(["allow", "sandbox"].includes(after(command)), `asked again: ${command}`);
    assert.equal(after(command.replaceAll(F, other)), "ask the user", `another file: ${command}`);
    checked++;
  }
  assert.ok(checked > 100, String(checked));
});

test("a loaded skill kept in a folder that is not protected is a folder like any other: read without a question, its scripts not run without one", () => {
  const elsewhere = `${HOME}/my-skills/foo`, script = `${elsewhere}/run.py`;
  const said = (command, where, commands = [], directories = []) => {
    const rules = rulesFor("balanced", "read-and-change", { directories: [PROJECTS.chosen, ...directories], commands });
    const env = { ...fakeEnvironment(), loadedSkills: [elsewhere], ...(where === "none" ? {} : { sandboxHolds: true }) };
    const decision = core.evaluate({ tool: "bash", input: { command } }, rules, env, { builtin: true });
    return where === "read-only set" && core.readOnlyHolds(decision) ? "taken" : decision.kind === "ask" ? (decision.delegable ? "ask" : "ask the user") : decision.kind;
  };
  for (const where of WHERE) {
    // Approve for me may answer, as for any file outside the folders.
    for (const rules of [[], [{ prefix: ["python3"], decision: "allow" }], [{ prefix: ["python3", script], decision: "allow" }]]) assert.equal(said(`python3 ${script}`, where, rules), "ask", where);
    assert.equal(said(`python3 ${script}`, where, [{ prefix: ["python3", script], decision: "allow" }], [{ path: elsewhere, access: "read-only" }]), "allow", where);
    assert.equal(said(`cat ${script}`, where), "allow", where);
  }
});

test("a removal in a shared folder is asked about also where changes of that protected file were allowed", () => {
  const directories = [PROJECTS.chosen, { path: "/tmp", access: "read-and-change", shared: true }];
  for (const where of ["none", "sandbox"]) assert.equal(outcome(core, "rm /tmp/.git/config", { where, extra: { directories, configExceptions: ["/tmp/.git/config"] } }).decision.reason, "shared-removal", where);
});

test("a program named by its path is a file that runs, also one that then runs a file", () => {
  for (const where of ["none", "sandbox"]) for (const level of ["relaxed", "balanced"]) {
    assert.equal(outcome(core, "./.git/hooks/tsx scripts/a.ts", { level, where }).said, "ask the user", `${level} ${where}`);
    assert.equal(outcome(core, "/work/Outside/bin/tsx scripts/a.ts", { level, where }).said, "ask", `${level} ${where}`);
    assert.equal(outcome(core, `./node_modules/.bin/tsx ${FILES["project, protected"]}`, { level, where }).said, "ask the user", `${level} ${where}`);
  }
  assert.equal(outcome(core, "./node_modules/.bin/tsx scripts/a.ts", { level: "relaxed" }).said, "allow");
  // An interpreter is the program, not a file the call touches.
  for (const program of ["/usr/bin/python3", "/opt/bin/node", "/bin/bash"]) assert.deepEqual(outcome(core, `${program} scripts/a.x`).decision.facts.paths.map((path) => path.raw), ["scripts/a.x"], program);
});

test("of a file that runs, a word that only looks like a value names nothing more", () => {
  const facts = (command) => outcome(core, command).decision.facts.paths.map((path) => `${path.access} ${path.raw}`);
  assert.deepEqual(facts("python3 out=result"), ["run out=result"]);
  assert.deepEqual(facts("python3 out=./result"), ["run out=./result", "unknown ./result"]);
});

test("a rule names a protected script from the folder the call starts in, not one of the same name in a folder it goes to", () => {
  const file = FILES["project, protected"], folder = file.slice(0, file.lastIndexOf("/"));
  for (const [run, prefix] of [["./run.sh", ["./run.sh"]], ["bash run.sh", ["bash", "run.sh"]], ["uv run ./run.sh", ["uv", "run", "./run.sh"]], ["timeout 5 ./run.sh", ["./run.sh"]], ["rtk ./run.sh", ["rtk", "./run.sh"]], ["rtk uv run ./run.sh", ["rtk", "uv", "run", "./run.sh"]]]) for (const level of ["relaxed", "balanced"]) {
    const command = `cd ${folder} && ${run}`, commands = [{ prefix, decision: "allow" }];
    assert.equal(outcome(core, command, { level, commands }).said, "ask the user", `${level} ${command}`);
    // The whole line names it, and is what is offered.
    assert.deepEqual(outcome(core, command, { level }).decision.suggestion, { kind: "command-exact", text: command }, `${level} ${command}`);
    assert.equal(outcome(core, command, { level, commands: [{ exact: command, decision: "allow" }] }).said, "allow", `${level} ${command}`);
  }
  assert.equal(outcome(core, `cd ${PROJECT} && bash ${file}`, { commands: [{ prefix: ["bash", file], decision: "allow" }] }).said, "allow");
});

test("a question about a change names only what is changed, not what the line runs or reads", () => {
  const verdict = judgeCall({
    call: { tool: "bash", input: { command: "cat .git/config; python3 .agents/skills/demo/run.py; echo x > .git/hooks/pre-commit" } },
    snapshot: { version: 1, rules: rulesFor("balanced", "read-and-change", { directories: [PROJECTS.chosen, { path: READ_ONLY, access: "read-only" }] }), entries: [], tools: [], session: {} },
    env: { ...fakeEnvironment(), loadedSkills: [SKILL] },
    box: { level: "balanced", own: false, mac: false, enabled: false, live: false, paused: false, holdsAll: false, closesSecrets: false, useInPass: false, folders: false, readOnly: false, listed: false, belowClosed: () => false },
    occasion: "call", look: () => false, count: () => 0,
  });
  const asked = verdict.rule.question();
  const saved = asked.items.find((item) => item.choice === "session").save.map(({ rule }) => rule.path);
  const changed = [`${PROJECT}/.git/hooks/pre-commit`];
  assert.deepEqual([verdict.decision.reason, asked.rememberKeys, saved], ["protected-config", changed, changed]);
});

test("a folder opened for changes that is protected configuration itself, or lies in it, stays closed in the sandbox", () => {
  const closed = (path) => {
    const { denyWrite } = policy.sandboxConfig(rulesFor("balanced", "read-and-change", { directories: [{ path, access: "read-and-change" }] }), { home: HOME, scratch: "/scratch", temporary: [] }).filesystem;
    return denyWrite.some((entry) => typeof entry !== "string" && (path === entry.path || path.startsWith(`${entry.path}/`)));
  };
  for (const path of ["/other/.pi", "/other/.pi/a", "/other/.agents/skills/x", "/other/.git/hooks", `${HOME}/.agents/skills/x`]) assert.equal(closed(path), true, path);
  for (const path of ["/other/repo", "/other/.git", "/other/.pirate", "/other/.agents"]) assert.equal(closed(path), false, path);
});

test("what a list of patterns protects is found, whatever the pattern and however many there are, and nothing else is", () => {
  const segments = (text) => text.split("/").filter(Boolean), escaped = (text) => text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const one = (pattern, name) => new RegExp(`^${escaped(pattern).replaceAll("*", ".*").replaceAll("?", ".")}$`, "i").test(name);
  // `**` stands for any number of folders, at the end for one name or more.
  const from = (pattern, path) => (!pattern.length ? !path.length : pattern[0] !== "**" ? path.length > 0 && one(pattern[0], path[0]) && from(pattern.slice(1), path.slice(1))
    : pattern.length === 1 ? path.length > 0 : [...path.keys(), path.length].some((at) => from(pattern.slice(1), path.slice(at))));
  const matches = (pattern, path) => from([...(/^[~/]/.test(pattern) ? [] : ["**"]), ...segments(pattern.replace(/^~/, HOME))], segments(path));
  const start = (pattern) => pattern.split("/").slice(1, -1).flatMap((name, at) => (/[*?]/.test(name) ? [] : [pattern.split("/").slice(0, at + 2).join("/")]));
  const protects = (pattern, path) => matches(pattern, path) || (pattern.endsWith("/**") && matches(pattern.slice(0, -3), path)) || (DEFAULT_CONFIG_PATHS.includes(pattern) && start(pattern).some((folder) => matches(folder, path)));
  const own = ["*.sh", "Makefile", "ci/**", "**/deploy/*.y?l", "a?c/x", "/work/other/**", "/work/one.txt", "~/bin/**", "~/notes/*", "**/x/**/y", "v1.0+(b)/[z]"];
  const paths = new Set(["/", HOME, PROJECT, `${PROJECT}/src/a.ts`, `${PROJECT}/a.git/config`, `${PROJECT}/.git/configs`, `${PROJECT}/.gitx/hooks/a`, `${PROJECT}/.agents/skill/a`, "/work/others/a", "/work/one.txt.bak", `${PROJECT}/v1x0+(b)/[z]`]);
  for (const pattern of [...DEFAULT_CONFIG_PATHS, ...own]) for (const between of [[], ["m"], ["m", "n"]]) {
    const names = pattern.replace(/^~/, HOME).split("/").flatMap((name) => (name === "**" ? between : [name.replaceAll("*", "q").replaceAll("?", "b")]));
    const path = pattern.startsWith("/") || pattern.startsWith("~") ? names.join("/") : `${PROJECT}/${names.join("/")}`;
    for (const each of [path, path.toUpperCase(), `${path}/k`, `${path}x`, `${path.slice(0, path.lastIndexOf("/") + 1)}x${path.slice(path.lastIndexOf("/") + 1)}`]) paths.add(each);
    for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) paths.add(path.slice(0, at));
  }
  const env = { ...fakeEnvironment(), temporary: [] };
  for (const patterns of [[], DEFAULT_CONFIG_PATHS, own, [...DEFAULT_CONFIG_PATHS, ...own], ...[...DEFAULT_CONFIG_PATHS, ...own].map((pattern) => [pattern])]) {
    const rules = { ...rulesFor("balanced", "read-and-change", { directories: [PROJECTS.chosen] }), secrets: [], configPaths: patterns };
    for (const path of paths) assert.equal(zoned(path, "write", rules, env, path).config !== undefined, patterns.some((pattern) => protects(pattern, path)), `${path} by ${patterns.length === 1 ? patterns[0] : `${patterns.length} patterns`}`);
  }
});

test("a protected file never needs less than an ordinary one beside it, nor a guess less than what it may be", () => {
  const MOST = { nothing: 0, command: 1, run: 2, folder: 2, change: 3 };
  for (const zone of ["trusted", "readonly", "outside"]) for (const held of [false, true]) for (const readOnly of [false, true]) {
    const at = (access, more = {}) => need({ raw: "x", resolved: "/x", access, zone, ...more }, { held, readOnly });
    for (const access of ["list", "read", "write", "run", "unknown"]) for (const config of ["named", "container"]) {
      assert.ok(MOST[at(access, { config }).what] >= MOST[at(access).what], `${access} ${zone} ${config}`);
      // A change agreed to for this session is ordinary; that says nothing about running the file.
      assert.deepEqual(at(access, { config, agreed: true }), at(access, access === "run" ? { config } : {}), `${access} ${zone} ${config}, agreed`);
    }
    // What a sandbox leaves of a guess is that the file is read or run.
    if (held) assert.deepEqual(at("unknown", { config: "named" }), at("run", { config: "named" }));
    for (const access of ["read", "write"]) assert.ok(MOST[at("unknown").what] >= MOST[at(access).what], `${access} ${zone}`);
    // A folder on the way to protected configuration is a change also where a sandbox holds guesses.
    for (const access of ["write", "unknown"]) assert.equal(at(access, { config: "container" }).what, "change");
    assert.equal(at("read", { zone: "readonly", runs: true }).what, held || readOnly ? "command" : "folder");
  }
});

test("where a rule stops at the script, that script is certainly the file that runs", () => {
  for (const line of ["python3 x.py a", "bash scripts/x.sh -v", "./run.sh a b", "/work/Outside/run.sh", "node tools/gen.mjs", "sh x.sh", "deno main.ts", "/usr/bin/python3 x.py"]) {
    const simple = parseShell(line).commands[0], start = scriptAtStart(simple.words), runs = runsFile(simple);
    assert.ok(start, line);
    assert.equal(runs, start.length - 1, line);
  }
  // Certain, but a rule keeps the options before it.
  for (const line of ["bash -e x.sh", "python3 -u x.py", "node --no-warnings x.mjs"]) assert.deepEqual([scriptAtStart(parseShell(line).commands[0].words), runsFile(parseShell(line).commands[0]) !== undefined], [undefined, true], line);
  for (const line of ["cat x.py", "python3 -m pytest x.py", "python3 -c pass", "/usr/bin/python3", "git add x.py", "/bin/bash -c pass", "/bin/bash -O extglob x.sh", "python3 -X x.py", ".git/hooks/* a"]) assert.equal(runsFile(parseShell(line).commands[0]), undefined, line);
});

test("with -n a shell only checks a script: it is not said to run, and a rule for the folder's scripts holds as before", () => {
  for (const line of ["bash -n scripts/x.sh", "sh -en scripts/x.sh", "zsh -n scripts/x.sh", "dash -n -e scripts/x.sh", "bash -n -- scripts/x.sh"]) {
    const simple = parseShell(line).commands[0];
    assert.deepEqual([runsFile(simple), ruledByFolder(simple)], [undefined, "scripts/x.sh"], line);
    assert.equal(outcome(core, line, { commands: [{ scripts: `${PROJECT}/scripts`, decision: "allow" }] }).said, "allow", line);
  }
});

test("a file that is said to run does run: every shell here, with every option that is taken for one that changes nothing", () => {
  const folder = temporarySync("runs-"), marker = join(folder, "marker");
  writeFileSync(join(folder, "x.sh"), "echo > marker\n");
  writeFileSync(join(folder, "x.mjs"), 'import { writeFileSync } from "node:fs"; writeFileSync("marker", "");\n');
  const letters = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"], names = ["errexit", "nounset", "pipefail", "xtrace", "verbose", "errtrace", "noexec", "posix"];
  const options = ["", "--", "--noprofile", "--norc", "--posix", "--login", "--version", ...letters.flatMap((letter) => [`-${letter}`, `+${letter}`, `-e${letter}`]), ...names.flatMap((name) => [`-o ${name}`, `+o ${name}`])];
  const lines = ["bash", "sh", "dash", "zsh", "ksh"].flatMap((shell) => options.map((option) => `${shell} ${option} x.sh`.replace("  ", " ")));
  lines.push("node x.mjs", ...["--no-warnings", "--enable-source-maps", "--check", "--test", "-c"].map((option) => `node ${option} x.mjs`));
  const ran = {};
  for (const line of lines) {
    if (runsFile(parseShell(line).commands[0]) === undefined) continue;
    const [program, ...args] = line.split(" ");
    rmSync(marker, { force: true });
    const { error } = spawnSync(program === "node" ? process.execPath : program, args, { cwd: folder, stdio: "ignore" });
    if (error?.code === "ENOENT") continue;
    assert.ok(existsSync(marker), line);
    ran[program] = (ran[program] ?? 0) + 1;
  }
  assert.ok(ran.bash > 15 && ran.sh > 10 && ran.node === 3, JSON.stringify(ran));
});

test("a command that needs a rule and certainly changes a file it names is asked about as that change, with a sandbox too, and what else it names is not", () => {
  const H = FILES["project, a hook"], S = FILES["project, protected"], away = "https://example.com/x";
  const say = (command, where, level) => { const { decision, said } = outcome(core, command, { where, level }); return { said, words: `${title(categoryOf(decision), decision)}. ${why(decision.reason, decision.facts, decision.says)}` }; };
  const changes = [
    `chmod +x ${H}`, `chmod -x ${H}`, `chmod 755 scripts/x.sh ${H}`, `chown me ${H}`, `chgrp staff ${H}`, `ln -s ../../scripts/x.sh ${H}`, `ln -sf scripts/x.sh ${H}`, "ln -s -t .git/hooks scripts/x.sh", `ln scripts/x.sh ${H}`,
    `install -m 755 scripts/x.sh ${H}`, `git mv ${S} scripts/x.sh`, `git mv scripts/x.sh ${S}`, `git rm ${S}`, `git --no-pager rm -r ${S}`, `curl -o ${H} ${away}`, `curl -fsSLo ${H} ${away}`, `curl ${away} --output ${H}`, `wget -qO ${H} ${away}`,
  ];
  for (const command of changes) for (const where of WHERE) for (const level of ["relaxed", "balanced"]) {
    const { said, words } = say(command, where, level);
    assert.equal(said, "change", `${level} ${where} ${command}`);
    // As sure as it is, and in one question: in the sandbox the change would only fail.
    assert.match(words, /^Pi wants to change a file/, command);
    assert.doesNotMatch(words, /possibly|does not show|sandbox/, command);
  }
  // What they take, read or only name is not changed, and under a program that Pi does not know it is only possible.
  const others = [`ln -s ${S} scripts/run`, `ln -s ../${S}`, `install ${S} scripts/run`, `chmod --reference=${H} scripts/x.sh`, `git rm --cached ${S}`, `git add ${S}`, `git commit ${S}`, `curl -T ${S} ${away}`, `curl -H X-o ${S} ${away}`, `wget -i ${S}`, `./install scripts/x.sh ${S}`];
  for (const command of others) for (const level of ["relaxed", "balanced"]) {
    const { said, words } = say(command, "sandbox", level);
    assert.equal(said, "ask the user", `${level} ${command}`);
    assert.doesNotMatch(words, /to change|It (?:possibly )?changes/, command);
  }
  assert.match(say(`caffeinate chmod +x ${H}`, "none").words, /possibly changes/);
  // Of an ordinary file nothing is asked that was not: the command still needs its rule, or the sandbox.
  for (const command of ["chmod +x scripts/x.sh", "ln -s x.sh scripts/y.sh", "git mv scripts/x.sh scripts/y.sh", "git rm scripts/x.sh"]) assert.deepEqual(["none", "sandbox", "read-only set"].map((where) => say(command, where).said), ["ask", "sandbox", "sandbox"], command);
  for (const command of ["chmod +x scripts/x.sh", `curl -s -o out.txt ${away}`, "ln -s x.sh scripts/y.sh"]) assert.deepEqual(outcome(core, command, { commands: [{ prefix: [command.split(" ")[0]], decision: "allow" }] }).said, "allow", command);
});

test("a file that is said to be changed is changed, and no other is: the commands that are known to write, run here", () => {
  const folder = join(temporarySync("writes-"), "work"), old = new Date(2020, 1, 1), at = (name) => join(folder, name);
  const look = () => new Map(readdirSync(folder, { recursive: true }).map((name) => { const info = statSync(at(name)); return [name, `${info.mode} ${info.isDirectory() ? "folder" : `${+info.mtime} ${readFileSync(at(name), "utf8")}`}`]; }).filter(([name]) => !name.startsWith(".git")));
  const commands = [
    ...["a", "new", "-c a b", "-m a", "-r ref a", "-rref a new", "-mr ref a", "-t 202101010101 a", "-d 2021-01-01T00:00:00 a"].map((args) => `touch ${args}`),
    ...["new", "-p new/x", "-m 755 new", "-pm 755 new/x"].map((args) => `mkdir ${args}`), ...["new", "-a a", "-ai a b"].map((args) => `echo x | tee ${args}`),
    ...["a", "-f a b", "-v d/in"].map((args) => `rm ${args}`), "rmdir e", "unlink a",
    ...["a b", "a new", "-f a b", "a b d", "a d/new", "-R d e"].flatMap((args) => [`cp ${args}`, `mv ${args.replace("-R ", "")}`]),
    "sort -o b a", "sort -uo b a", "sort -ob a", "sort a b", "uniq a b", "uniq -c a new", "uniq a", "sed s/a/c/ a", "sed -i.bak s/a/c/ a", "echo x > a", "echo x >> new", "cat < a",
    ...["+x ./a", "-w ./a ./b", "600 ./a", "u+x,g-r ./d/in"].map((args) => `chmod ${args}`), ...["-s a ./new", "-sf a ./b", "a ./new", "-s ../a ./d", "-sf ../a ../b ./d"].map((args) => `ln ${args}`),
    ...["./a ./new", "-m 700 ./a ./b", "./a ./b ./d"].map((args) => `install ${args}`), ...["./a ./new", "./a ./b ./d", "-f ./a ./b"].map((args) => `git mv ${args}`), ...["-f ./a", "-rfq ./d", "--cached ./a"].map((args) => `git rm ${args}`),
    ...["-s -o ./new", "-so ./b"].map((args) => `curl ${args} file://${folder}/a`), `curl -s file://${folder}/a --output ./new`,
  ];
  for (const command of commands) {
    rmSync(folder, { recursive: true, force: true });
    for (const name of ["d", "e"]) mkdirSync(at(name), { recursive: true });
    for (const name of ["a", "b", "d/in", "ref"]) { writeFileSync(at(name), `a\n${name}\n`); utimesSync(at(name), old, name === "ref" ? new Date(2021, 1, 1) : old); }
    if (command.startsWith("git")) assert.equal(spawnSync("/bin/sh", ["-c", "git init -q . && git add ."], { cwd: folder, stdio: "ignore" }).status, 0);
    const before = look(), { facts } = outcome(core, command, { level: "relaxed" }).decision;
    assert.equal(spawnSync("/bin/sh", ["-c", command], { cwd: folder, stdio: "ignore" }).status, 0, command);
    const after = look(), said = facts.paths.filter(({ access }) => access === "write").map(({ resolved }) => resolved.slice(PROJECT.length + 1));
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name));
    const within = (name, other) => name === other || name.startsWith(`${other}/`);
    for (const name of said) assert.ok(changed.some((each) => within(each, name)), `${command}: said that ${name} changes`);
    // `sed -i.bak` keeps the old file beside the one it was given.
    for (const name of changed) assert.ok(said.some((each) => within(name, each) || within(each, name) || name === `${each}.bak`), `${command}: ${name} changed`);
  }
});
