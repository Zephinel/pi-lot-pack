// Calls made in one turn: an answer is for the call that was shown, a saved rule for those it covers, and a question which
// waited says how things are when it is shown.
import assert from "node:assert/strict";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { MOST_LEFT_OUT } from "../../src/permissions/evaluate/search.ts";
import { BUILTINS, machine, startPi, trusting } from "./support/fake-pi.mjs";
import { putSandbox } from "./support/settings.mjs";

const NOTES = ".agents/skills/x/SKILL.md", SCRIPT = ".agents/skills/x/run.sh";
const LAUNCH = { name: "launch", description: "Starts another agent.", parameters: { type: "object", properties: { task: { type: "string" }, cwd: { type: "string" }, output: { type: "string" } } }, sourceInfo: { source: "npm:launcher", path: "/launcher/index.ts" } };

/** A Pi with the sandbox on or off, whose user picks `answer` in every question, or what `answer` returns. */
async function started({ sandbox = false, level = "balanced", answer = "Allow once", responders } = {}) {
  const box = await machine();
  await trusting(box, level);
  putSandbox(box.runtimeDir, { enabled: sandbox, guided: true });
  const backend = { async initialize() {}, updateConfig() {}, async reset() {}, wrapWithSandbox: async (command) => command, getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }) };
  const pi = await startPi(box, {
    tools: [...BUILTINS, LAUNCH], mode: "tui", ...(responders ? { responders } : {}),
    answer: async (title, options) => { const label = typeof answer === "string" ? answer : await answer(title, options, pi); return options.find((option) => option.startsWith(label)) ?? assert.fail(`no ${label} in ${options}`); },
    sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: process.env.PATH ?? "" }) },
  });
  await pi.permissions.sandbox.whenStarted();
  await pi.settle();
  return { box, pi, titles: () => pi.ui.selects.map((shown) => shown.title) };
}

/** Commands that run a project's own programs, by the folder they are in. */
const RUNS = [".venv/bin/python -m pytest", "npm test", "make", "python3 -u tools/check.py", "npx tsx scripts/x.ts", "bash -e scripts/x.sh"];

/** Which of these calls a user was asked about, as each question showed it. */
const shownOf = (titles, commands) => titles.flatMap((title) => commands.filter((command) => title.split("\n").includes(command)).slice(0, 1));

test("allowed once is for the one call that was shown: each call of the turn that needs an answer has its own question", async () => {
  const together = ({ shared, outside, root }) => [
    // The same words in two folders are two things.
    ...RUNS.flatMap((run) => [[`cd a && ${run}`, `cd b && ${run}`], [`cd a; ${run}`, `cd b; ${run}`], [`cd ${root}/tmp/a && ${run}`, `cd ${root}/tmp/b && ${run}`], [`foo x && cd a && ${run}`, `foo x && cd b && ${run}`]]),
    // The rule offered is the same, and only the first was shown.
    ["npm test", "npm test -- --coverage"], ["foo a", "foo b"], ["make -C a", "make -C b"], [`cat ${outside}/a`, `cat ${outside}/b`],
    ["foo a", `foo a && rm ${shared}/x`], [`foo a && rm ${shared}/x`, "foo a"], ["foo a", "foo ~/x.txt"],
    [`foo a && rm ${shared}/x`, `foo a && rm ${shared}/y`], [`foo a && rm ${shared}/x`, `foo a || rm ${shared}/x`],
    // The same call twice does what it does twice.
    ["foo a", "foo a"], [`foo a && rm ${shared}/x`, `foo a && rm ${shared}/x`],
    ["bash scripts/x.sh --check", "bash scripts/x.sh --delete"],
    // A protected file is the user's to allow, call by call, however a command runs or names it.
    ...["bash", "bash -e", "tsx", "npx tsx", "caffeinate", "make -f"].map((program) => [`${program} ${SCRIPT} --check`, `${program} ${SCRIPT} --delete`]),
    [`git add ${NOTES}`, `git add ${NOTES} b.txt`], [`git add ${NOTES}`, `rm ${shared}/x && git add ${NOTES}`], [`prettier ${NOTES}`, `prettier ${NOTES} --write`],
  ];
  // With the sandbox on, the user is asked only about what is not its to settle: a protected file, and a folder that Pi may not use.
  const leaves = (command, { shared, outside, root }) => [".agents/", `${shared}/`, `${outside}/`, "~/"].some((place) => command.includes(place)) || (command.includes(`${root}/tmp/`) && /scripts\/|tools\//.test(command));
  for (const sandbox of [false, true]) for (let at = 0; ; at++) {
    const { box, pi, titles } = await started({ sandbox });
    const commands = together(box)[at];
    if (!commands) break;
    assert.deepEqual(await Promise.all(commands.map((command) => pi.bash(command))), [undefined, undefined]);
    const said = `${sandbox ? "sandbox: " : ""}${commands.join("  +  ")}`;
    // What the sandbox takes over is asked about by nobody; the user answers every other call by itself.
    const taken = pi.permissions.log.recent().filter((entry) => entry.by === "sandbox").length;
    assert.equal(titles().length + taken, 2, said);
    assert.deepEqual(shownOf(titles(), commands), commands.filter((command) => !sandbox || leaves(command, box)), said);
    assert.ok(pi.ui.maxShowing <= 1, said);
  }
});

test("a no is for the one call that was shown, too", async () => {
  for (const [first, second] of [...RUNS.map((run) => [`cd a && ${run}`, `cd b && ${run}`]), ["foo a", "foo b"], ["foo a", "foo a"]]) {
    let asked = 0;
    const { pi, titles } = await started({ answer: async () => (asked++ ? "Allow once" : "Deny") });
    const results = await Promise.all([pi.bash(first), pi.bash(second)]);
    assert.deepEqual([results.map((result) => result?.block === true), titles().length], [[true, false], 2], `${first}  +  ${second}`);
  }
});

test("a rule that the user saves serves the calls that wait behind it, where it settles them", async () => {
  const lasting = (answer) => (_title, options) => options.find((option) => option.startsWith(answer)) ?? "Allow once";
  for (const answer of ["Allow for this session", "Always allow"]) for (let at = 0; ; at++) {
    const { box, pi, titles } = await started({ answer: lasting(answer) });
    const { outside, project, shared } = box;
    const row = [
      [1, "npm test", "npm test -- --coverage"], [1, "foo a", "foo b"], [1, "foo a", "foo a"], [1, `cd ${project} && npm test`, "npm test"], [1, `cat ${outside}/a`, `cat ${outside}/b`],
      // It leaves something of the second to ask about.
      [2, "foo a", `foo a && rm ${shared}/x`], [2, "foo a", "bar a"],
    ][at];
    if (!row) break;
    const [questions, ...commands] = row;
    assert.deepEqual(await Promise.all(commands.map((command) => pi.bash(command))), [undefined, undefined]);
    assert.equal(titles().length, questions, `${answer}: ${commands.join("  +  ")}`);
  }
});

test("an answer for the scripts of a folder serves the calls that wait with a script of that folder, and no other", async () => {
  const { box, pi, titles } = await started({ answer: "Always allow scripts from this folder" });
  for (const folder of ["a", "b"]) { await mkdir(join(box.project, folder, "scripts"), { recursive: true }); for (const name of ["x.sh", "y.sh"]) await writeFile(join(box.project, folder, "scripts", name), "echo x\n"); }
  const commands = ["bash a/scripts/x.sh", "bash b/scripts/x.sh", "bash a/scripts/y.sh", "bash b/scripts/y.sh"];
  assert.deepEqual(await Promise.all(commands.map((command) => pi.bash(command))), [undefined, undefined, undefined, undefined]);
  assert.deepEqual(shownOf(titles(), commands), commands.slice(0, 2));
  assert.equal(titles().length, 2);
});

test("the same call made three times is asked about three times where what an answer saves does not settle it", async () => {
  for (const level of ["balanced", "relaxed"]) for (const [sandbox, make] of [
    ...(level === "balanced" ? [[false, () => "foo ~/x.txt"], [true, () => "foo ~/x.txt"]] : []),
    // At relaxed the question left is of another kind: the folder is settled, the removal is not.
    [false, ({ outside, shared }) => `foo ${outside}/c && rm ${shared}/x`], [true, ({ outside, shared }) => `foo ${outside}/c && rm ${shared}/x`],
    [true, ({ shared }) => `rm ${shared}/x && git add ${NOTES}`],
  ]) for (const answer of ["Allow once", "Allow for this session", "Always allow"]) {
    const { box, pi, titles } = await started({ sandbox, level, answer: (_title, options) => (options.some((option) => option.startsWith(answer)) ? answer : "Allow once") });
    const command = make(box);
    assert.deepEqual(await Promise.all([pi.bash(command), pi.bash(command), pi.bash(command)]), [undefined, undefined, undefined]);
    assert.equal(titles().length, 3, `${level}: ${sandbox ? "sandbox: " : ""}${answer}: ${command}`);
    assert.equal(await pi.bash(command), undefined);
    assert.equal(titles().length, 4, `later: ${answer}: ${command}`);
  }
});

test("things that change while a question is open: its answer is not used, and a call that waited is shown for the first time as it is then", async () => {
  // The same call twice: the sandbox that the first question spoke of is gone. Only that one had an answer.
  let first = true;
  const { pi, titles } = await started({ sandbox: true, answer: async (_title, _options, host) => { if (first) await host.permissions.sandbox.stop(); first = false; return "Allow once"; } });
  const command = `git add ${NOTES}`;
  assert.deepEqual(await Promise.all([pi.bash(command), pi.bash(command)]), [undefined, undefined]);
  assert.equal(titles().length, 3);
  for (const later of titles().slice(1)) assert.match(later, /It possibly changes a file or folder/);
  assert.equal(titles().filter((title) => /Your previous answer was not used/.test(title)).length, 1);
  assert.doesNotMatch(titles()[0], /Your previous answer was not used/);
  // Another call: nothing changed for the one that was shown, but this one now leads to a protected file.
  const other = await started({ answer: async (_title, _options, host) => { if (host.ui.selects.length === 1) { await rm(link()); await symlink(join(other.box.project, ".git", "hooks", "pre-commit"), link()); } return "Allow once"; } });
  const link = () => join(other.box.project, "link");
  await symlink(join(other.box.project, "a.txt"), link());
  assert.deepEqual(await Promise.all([other.pi.bash("foo a"), other.pi.bash("foo ./link")]), [undefined, undefined]);
  assert.deepEqual(other.titles().map((title) => title.split("\n")[2]), ["foo a", "foo ./link"]);
  assert.match(other.titles()[1], /It possibly changes a file or folder that tells Pi/);
  assert.doesNotMatch(other.titles()[1], /Your previous answer was not used/, "nobody answered about this call before");
});

test("calls of one tool of another extension, made together: allowed once, each is asked about; a saved rule serves what it covers", async () => {
  const TASKS = ["read the notes", "write the tests", "look at the log"];
  const launches = (pi, cwd, outputs = []) => Promise.all(TASKS.map((task, at) => pi.call("launch", { task, cwd, ...(outputs[at] ? { output: outputs[at] } : {}) })));
  for (const [questions, cwd, ...outputs] of [
    [1, "src"], [1, "/elsewhere"], [1, "src", "a.md", "b.md", "c.md"], [1, "/elsewhere", "/elsewhere/a.md", "/elsewhere/a.md", "/elsewhere/a.md"],
    [3, "/elsewhere", "/elsewhere/a.md", "/other/b.md", "/third/c.md"], [2, "src", "a.md", "b.md", "/other/c.md"],
  ]) {
    const once = await started();
    assert.deepEqual([await launches(once.pi, cwd, outputs), once.titles().length], [[undefined, undefined, undefined], 3], `once: ${cwd} ${outputs}`);
    for (const [at, task] of TASKS.entries()) assert.ok(once.titles()[at].includes(task), `${task} in: ${once.titles()[at]}`);
    // Kept for the session, with the folder that they work in allowed.
    const kept = await started({ answer: (_title, options) => options.find((option) => /for this session$/.test(option)) ?? "Allow once" });
    await kept.pi.permissions.rules.apply({ kind: "add", scope: "session", rule: { type: "directory", path: "/elsewhere", access: "read-and-change" } });
    assert.deepEqual([await launches(kept.pi, cwd, outputs), kept.titles().length], [[undefined, undefined, undefined], questions], `for the session: ${cwd} ${outputs}`);
  }
  // A rule for the tool does not allow a folder: each call that works in one that is not allowed is asked about.
  const tool = await started({ answer: (_title, options) => options.find((option) => /for this session$/.test(option)) ?? "Allow once" });
  assert.deepEqual([await launches(tool.pi, "/elsewhere"), tool.titles().length], [[undefined, undefined, undefined], 3]);
  let asked = 0;
  const { pi } = await started({ answer: async () => (++asked === 2 ? "Deny" : "Allow once") });
  assert.deepEqual((await launches(pi, "src")).map((result) => result?.block === true), [false, true, false]);
});

test("a question that waited is asked as things are when its turn comes, not shown first as they were", async () => {
  const WAITING = `git add ${NOTES}`;
  const cases = {
    "a no pauses the sandbox": { command: WAITING, first: "Deny", says: /outside the sandbox\n[^]*It possibly changes a file or folder/ },
    "the sandbox stops": { command: WAITING, happens: (pi) => pi.permissions.sandbox.stop(), says: /It possibly changes a file or folder/ },
    "a link leads to a protected file now": {
      command: (box) => `foo ${box.outside}/link`,
      before: (box) => symlink(join(box.outside, "a.txt"), join(box.outside, "link")),
      happens: async (_pi, box) => { await rm(join(box.outside, "link")); await symlink(join(box.project, ".git", "hooks", "pre-commit"), join(box.outside, "link")); },
      says: /It uses a file or folder that tells Pi/,
    },
    nothing: { command: WAITING, says: /It uses a file or folder that tells Pi[^]*The sandbox stops changes there/ },
  };
  for (const [name, { command: made, first = "Allow once", before, happens, says }] of Object.entries(cases)) {
    let asked = 0;
    const { box, pi, titles } = await started({ sandbox: true, answer: async (_title, _options, host) => { if (asked++) return "Allow once"; await happens?.(host, box); return first; } });
    await writeFile(join(box.outside, "a.txt"), "a\n");
    await before?.(box);
    const command = typeof made === "string" ? made : made(box);
    const [, second] = await Promise.all([pi.bash(`cp a.txt ${box.outside}/b.txt`), pi.bash(command)]);
    assert.equal(second, undefined, name);
    // Asked about once, as things are; the question that was open meanwhile is another matter.
    const about = titles().filter((title) => title.split("\n").includes(command));
    assert.equal(about.length, 1, `${name}: ${titles().map((title) => title.split("\n")[0])}`);
    assert.match(about[0], says, name);
    assert.doesNotMatch(about[0], /Your previous answer was not used/, name);
  }
});

test("a question that waited is not shown once the call needs none", async (t) => {
  // More files with keys than a search can leave out: it is asked about, while they are there.
  for (const gone of [false, true]) {
    let first = true, keys;
    const { box, pi, titles } = await started({ answer: async () => {
      if (first && gone) { await rm(keys, { recursive: true }); t.mock.timers.tick(60_000); }
      first = false;
      return "Allow once";
    } });
    keys = join(box.project, "logs", "keys");
    await Promise.all(Array.from({ length: MOST_LEFT_OUT + 1 }, async (_, at) => { await mkdir(join(keys, `${at}`), { recursive: true }); await writeFile(join(keys, `${at}`, ".env"), "x"); }));
    t.mock.timers.enable({ apis: ["Date"] });
    assert.deepEqual(await Promise.all([pi.bash("foo a"), pi.call("grep", { pattern: "x", path: "logs" })]), [undefined, undefined]);
    t.mock.timers.reset();
    assert.equal(titles().length, gone ? 1 : 2);
  }
});

test("a yes to a question that did not speak of a protected file is not used once the call is about one", async () => {
  let asked = 0;
  const { box, pi, titles } = await started({ sandbox: true, answer: async (_title, _options, host) => {
    // Another way to answer than this question took back what was allowed for the session while it was open.
    if (asked++ === 1) await host.permissions.rules.apply({ kind: "remove", scope: "session", rule: { type: "file", path: join(box.project, NOTES) } });
    return asked === 1 ? "Allow changes to this file for this session" : "Allow once";
  } });
  assert.equal(await pi.bash(`echo x > ${NOTES}`), undefined);
  assert.equal(await pi.bash(`foo ${NOTES} ${box.outside}/b.txt`), undefined);
  assert.equal(titles().length, 3);
  assert.doesNotMatch(titles()[1], /tells Pi, git or your shell what to run/);
  assert.match(titles()[2], /Your previous answer was not used[^]*It uses a file or folder that tells Pi, git or your shell what to run/);
});

test("no single key answers a question only the user may answer", async () => {
  for (const [sandbox, command, careful] of [
    [false, `bash ${SCRIPT}`, true], [true, `bash ${SCRIPT}`, true], [true, `git add ${NOTES}`, true], [true, `foo ${NOTES} && curl https://example.com`, true],
    [false, "foo a", undefined], [false, "bash scripts/x.sh", undefined],
  ]) {
    const requests = [];
    const { pi } = await started({ sandbox, responders: [async (request) => { requests.push(request); return { choice: "once", by: "user" }; }] });
    assert.equal(await pi.bash(command), undefined);
    assert.deepEqual(requests.map((request) => request.careful), [careful], command);
  }
});
