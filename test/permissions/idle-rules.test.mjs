// An allow rule that changes nothing: what counts as one, and that the pages neither offer it nor show it as working.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { allowChangesNothing, typedPrefix } from "../../src/permissions/evaluate/commands.ts";
import { evaluate } from "../../src/permissions/evaluate/index.ts";
import { parseShell } from "../../src/permissions/evaluate/shell.ts";
import { text } from "../../extensions/permissions/copy.ts";
import { fakeEnvironment, rulesFor } from "./support/corpus-fixture.mjs";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";

const lines = ["decisions", "everyday", "scope-table"].flatMap((name) => readFileSync(new URL(`./corpus/${name}.jsonl`, import.meta.url), "utf8").trim().split("\n").map((line) => JSON.parse(line)))
  .filter((item) => item.tool === "bash").map((item) => item.input.command);
// What may follow the start of a command, among it what makes a dangerous or unread start harmless.
const ENDINGS = ["", "x", "a.txt", ".", "--help", "--version", "--staged a.txt", "--staged --worktree a.txt", "-e", "-f a.txt", "-x", "-p", "origin main", "/tmp/x/y", "build", "ls", "npm test",
  "-- npm test", "90 npm test", "-n 5 npm test", "scripts/x.sh", "pipefail", "status", "commit -m x", "push", "'a b'", "'$(id)'", "*.ts", "CI=1", "sub commit -m x", "git push", "restore --staged a.txt", "a.txt > b.txt", "x | cat", "/tmp/own/build", "-rf /tmp/own/build", "+c x"];
const LEVELS = ["relaxed", "balanced", "strict"];
const judge = (command, level, prefix) => {
  const rules = rulesFor(level);
  if (level !== "strict") rules.directories.push({ path: "/tmp", access: "read-and-change", shared: true });
  // A folder the user lets Pi change inside a temporary one: a removal there is an ordinary change.
  rules.directories.push({ path: "/tmp/own", access: "read-and-change" });
  if (prefix) rules.commands = [{ prefix, decision: "allow" }];
  return evaluate({ tool: "bash", input: { command } }, rules, fakeEnvironment()).kind;
};
const quoted = (word) => (/^[\w./:=@%+,-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);
/** The lines an allow rule for `prefix` lets through that are judged otherwise without it. */
const changedBy = (prefix) => LEVELS.flatMap((level) => ENDINGS.map((ending) => `${prefix.map(quoted).join(" ")} ${ending}`.trim()).filter((line) => judge(line, level) !== judge(line, level, prefix)).map((line) => `${level}: ${line}`));

const IDLE = ["sudo", "/usr/bin/sudo", "dd", "su", "eval", "source", ".", "exec", "command", "builtin", "xargs", "watch", "trap", "alias", "hash", "setopt", "set", "bash -c", "bash -xc", "bash +c", "sh +ec", "python3 -c", "node -e",
  "git -c", "git -c a=b push", "git --git-dir=x", "git -C sub push --force", "git --no-pager push -f", "git push --force", "git push -f", "git push -uf", "git push --mirror", "git push origin +main", "git reset --hard", "git clean -f", "git checkout --", "git branch -D",
  "git restore .", "git restore --worktree", "rm -rf", "rm -r", "chmod -R", "chmod 777", "chown -R", "find . -delete", "timeout 90 sudo", "env CI=1 eval"];
const WORKING = ["bash", "sh", "timeout", "timeout 90", "nohup", "nice", "env", "time", "git", "git -C", "git --no-pager -C", "git -C sub", "git --no-pager", "git restore", "git push", "git push origin main", "git push origin --delete old", "git commit", "rtk", "rtk git push", "npx", "uv run", "pnpm exec", "mise exec", "npm run", "python3", "chmod", "mytool *.ts", "rtk set", "npx set", "pnpm dlx rm -rf"];
// What may stand in front of a command: a runner judges what it runs as a line of its own and is asked about itself.
const IN_FRONT = ["rtk", "npx", "bunx", "uv run", "mise exec --", "pnpm exec", "pnpm dlx", "timeout 9", "nice", "nohup", "time", "env CI=1", "caffeinate", "git -C sub"];

test("every start of a command that is said to gain nothing from an allow rule really gains nothing, also all those the corpus has", () => {
  const found = new Map(IDLE.map((prefix) => [prefix, prefix.split(" ")]));
  for (const front of IN_FRONT) for (const prefix of [...IDLE, ...WORKING]) {
    const words = `${front} ${prefix}`.split(" ");
    if (allowChangesNothing(words)) found.set(words.join(" "), words);
  }
  for (const line of lines) for (const { words } of parseShell(line).commands) for (let length = 1; length <= Math.min(words.length, 4); length++) {
    const prefix = words.slice(0, length);
    if (prefix.every((word) => word) && allowChangesNothing(prefix)) found.set(prefix.join(" "), prefix);
  }
  for (const prefix of IDLE) assert.equal(allowChangesNothing(prefix.split(" ")), true, prefix);
  for (const [name, prefix] of found) assert.deepEqual(changedBy(prefix), [], name);
});

test("a rule that works is never said to do nothing, nor one that a question offers", () => {
  for (const prefix of WORKING) {
    assert.equal(allowChangesNothing(prefix.split(" ")), false, prefix);
    if (!["git -C", "git --no-pager -C", "mise exec"].includes(prefix)) assert.notDeepEqual(changedBy(prefix.split(" ")), [], `${prefix} does change something`);
  }
  for (const command of lines) {
    for (const level of LEVELS) {
      const decision = evaluate({ tool: "bash", input: { command } }, rulesFor(level), fakeEnvironment());
      for (const offer of [decision.suggestion, ...(decision.more ?? [])]) if (offer?.kind === "command") assert.equal(allowChangesNothing(offer.prefix), false, `${command}: ${offer.prefix.join(" ")}`);
    }
  }
});

test("how a command starts is read as the shell reads it; anything but one plain command is not a rule", () => {
  for (const [typed, words] of [["git push", ["git", "push"]], ['git commit -m "a b"', ["git", "commit", "-m", "a b"]], ["  npm   run ", ["npm", "run"]], ["time", ["time"]], ["  time  ", ["time"]], ["time -p", ["time", "-p"]], ["time  -p", ["time", "-p"]], ["time 'a b'", ["time", "a b"]], ["mytime", ["mytime"]], ["echo : # note", ["echo", ":"]], ["npm test\n", ["npm", "test"]], ["time npm test", ["time", "npm", "test"]], ["mytool *.ts", ["mytool", "*.ts"]]]) {
    assert.deepEqual(typedPrefix(typed), words, typed);
  }
  for (const typed of ["git add . && git push", "ls | cat", "ls; pwd", "FOO=1 git push", "FOO=1", "npm test > log", "npm start &", "ls; time", "time; ls", "time && ls", "time -p\nls", "echo $HOME", "echo $(id)", "git commit -m \"a", '""', 'git ""', "#", "cat <<A\nx\nA"]) {
    assert.equal(typedPrefix(typed), undefined, typed);
  }
});

const ready = async () => {
  const box = await machine();
  await trusting(box);
  return { box, pi: await startPi(box) };
};
const saved = (pi) => pi.permissions.rules.current().entries.filter((entry) => entry.rule.type === "command").map((entry) => `${entry.rule.decision} ${JSON.stringify(entry.rule.prefix)}`);
const command = (words, decision, scope = "project") => ({ kind: "add", scope, rule: { type: "command", prefix: words.split(" "), decision } });

test("a rule added by hand: no Allow where it would do nothing, and why; Deny is saved and holds", async () => {
  const { pi } = await ready();
  for (const [typed, words] of [["git push --force", ["git", "push", "--force"]], ["eval", ["eval"]], ["trap", ["trap"]]]) {
    pi.ui.typed.push(typed);
    const shown = await pi.page("", "Rules for commands", "Add a rule", "Deny");
    assert.ok(shown[2].title.includes(text.page.commands.cannotAllow), shown[2].title);
    assert.deepEqual(shown[2].options.slice(0, 2), ["Ask", "Deny"]);
    assert.ok(saved(pi).includes(`deny ${JSON.stringify(words)}`), typed);
  }
  assert.match((await pi.bash("git push --force")).reason, /rules denies/);
  pi.ui.typed.push('git commit -m "a b"');
  const shown = await pi.page("", "Rules for commands", "Add a rule", "Allow");
  assert.ok(!shown[2].title.includes(text.page.commands.cannotAllow));
  assert.ok(saved(pi).includes('allow ["git","commit","-m","a b"]'));
});

test("a rule for one push, added by hand: the page says that Allow covers it alone, and it does", async () => {
  const { pi } = await ready();
  pi.ui.typed.push("git push origin main");
  const shown = await pi.page("", "Rules for commands", "Add a rule", "Allow");
  assert.ok(shown[2].title.endsWith(`\n\n${text.page.commands.allowsOnePush}`), shown[2].title);
  assert.deepEqual(saved(pi), ['allow ["git","push","origin","main"]']);
  const pages = pi.ui.selects.length;
  assert.equal(await pi.bash("git push origin main"), undefined);
  assert.equal(pi.ui.selects.length, pages, "no question");
  pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Deny"));
  assert.equal((await pi.bash("git push origin main --delete"))?.block, true);
  assert.equal(pi.ui.selects.length, pages + 1, "the user is asked");
  const [, , rule] = await pi.page("", "Rules for commands", "git push origin main");
  assert.ok(rule.title.includes(text.page.commands.allowsOnePush), rule.title);
  for (const other of ["git push", "git push origin"]) {
    pi.ui.typed.push(other);
    const page = await pi.page("", "Rules for commands", "Add a rule", "Deny");
    assert.ok(!page[2].title.includes(text.page.commands.allowsOnePush), other);
  }
});

test("several commands on one line are not saved as a rule, and the page says what to type", async () => {
  const { pi } = await ready();
  pi.ui.typed.push("git add . && git push");
  await pi.page("", "Rules for commands", "Add a rule", "Allow");
  assert.equal(pi.ui.notices.at(-1).message, text.page.commands.notOneCommand("git add . && git push"));
  assert.deepEqual(saved(pi), []);
});

test("a saved rule: a deny cannot become an allow that does nothing, and the list says of one saved before that it has no effect", async () => {
  const { pi } = await ready();
  await pi.permissions.rules.apply([command("sudo", "deny"), command("git push --force", "allow"), command("make", "allow")]);
  const [, list, rule] = await pi.page("", "Rules for commands", "sudo");
  assert.ok(list.options.some((row) => row.startsWith("git push --force   allow (no effect)")), list.options.join("\n"));
  assert.ok(list.options.some((row) => row.startsWith("make   allow   ")), list.options.join("\n"));
  assert.ok(!rule.options.includes("Allow"));
  assert.ok(rule.title.includes(text.page.commands.cannotAllow));
});

test("an import says what a rule that does nothing changes, never that its commands run without asking", async () => {
  const { box, pi } = await ready();
  const file = join(box.root, "rules.json");
  const listed = async (before, after) => {
    await pi.permissions.rules.apply(pi.permissions.rules.current().entries.filter((entry) => entry.scope === "global" && entry.rule.type === "command").map((entry) => ({ kind: "remove", scope: "global", rule: entry.rule })));
    if (before) await pi.permissions.rules.apply(command("eval", before, "global"));
    await pi.command(`export ${file}`);
    const data = JSON.parse(await readFile(file, "utf8"));
    // Something else gets looser too, so that the question comes in every case.
    data.rules.commands = [{ prefix: ["make"], decision: "allow" }, ...(after ? [{ prefix: ["eval"], decision: after }] : [])];
    await writeFile(file, JSON.stringify(data));
    pi.ui.agree = false;
    await pi.command(`import ${file}`);
    // Every line of the list but the one about `make`: nothing else may be said.
    return pi.ui.confirms.at(-1).message.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("- ") && !line.includes("`make`"));
  };
  assert.deepEqual(await listed(undefined, "allow"), []);
  assert.deepEqual(await listed("deny", "allow"), ["- `eval` is no longer denied"]);
  assert.deepEqual(await listed("deny", undefined), ["- `eval` is no longer denied"]);
  assert.deepEqual(await listed("deny", "ask"), ["- `eval` now asks you each time, instead of being denied"]);
  for (const after of ["allow", undefined]) assert.deepEqual(await listed("ask", after), ["- `eval` no longer has an ask rule"]);
});

test("several rules set to Allow at once: those that would do nothing stay as they are, and the page says how many", async () => {
  const { pi } = await ready();
  await pi.permissions.rules.apply([command("make", "deny"), command("sudo", "deny")]);
  await pi.page("", "Rules for commands", "Select several…", "[ ] make", "[ ] sudo", "Change selected (2)…", "Allow");
  assert.deepEqual(saved(pi).sort(), ['allow ["make"]', 'deny ["sudo"]']);
  assert.equal(pi.ui.notices.at(-1).message, text.page.commands.notAllowed(1));
});

test("several rules, none of which can work as an allow: Allow is not among the choices, and the page says why", async () => {
  const { pi } = await ready();
  await pi.permissions.rules.apply([command("eval", "deny"), command("sudo", "deny")]);
  const asked = (await pi.page("", "Rules for commands", "Select several…", "[ ] eval", "[ ] sudo", "Change selected (2)…", "Ask")).find((shown) => shown.title.includes(text.page.commands.cannotAllow));
  assert.ok(asked && !asked.options.includes("Allow"));
  assert.deepEqual(saved(pi).sort(), ['ask ["eval"]', 'ask ["sudo"]']);
});

test("the log page does not offer a rule that would do nothing, as an entry written before can", async () => {
  const { mkdir } = await import("node:fs/promises");
  const { box, pi } = await ready();
  const directory = join(box.runtimeDir, "permissions", "logs");
  await mkdir(directory, { recursive: true });
  const entry = (id, prefix) => JSON.stringify({ time: "2026-11-01T10:00:00.000Z", project: box.project, tool: "bash", outcome: "allow", decision: "ask", reason: "no-command-rule", by: "user", answer: "once", call: id, id, summary: prefix.join(" "), offered: [{ kind: "command", prefix }] });
  await writeFile(join(directory, "log.2026-11-01.jsonl"), `${entry("a", ["trap"])}\n${entry("b", ["make"])}\n`);
  const offers = async (name) => (await pi.page("log", name))[1].options.filter((option) => option.startsWith("Always allow"));
  assert.deepEqual(await offers("trap"), []);
  assert.equal((await offers("make")).length, 1);
});
