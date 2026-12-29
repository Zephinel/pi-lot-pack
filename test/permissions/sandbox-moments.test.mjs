// What one call may do is decided once and holds to its end: whatever happens to the sandbox or the rules at any moment
// between the question and the start of the command. Every combination of what happens, when, how the call was let
// through and what it is.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { putSandbox } from "./support/settings.mjs";
import { SENDS } from "../../src/permissions/delegate/state.ts";

const COMMANDS = {
  "a skill's file": (box) => { const file = join(box.home, ".agents", "skills", "tc", "SKILL.md"); return { command: `prettier --write ${file}`, guessed: [file], config: true }; },
  "a hook": (box) => ({ command: "shellcheck .git/hooks/pre-commit", guessed: [join(box.project, ".git", "hooks", "pre-commit")], config: true }),
  "a protected file beside an allowed write": (box) => { const info = join(box.outside, ".git", "info"); return { command: `shasum ${info}/attributes > ${info}/sums`, guessed: [join(info, "attributes")], writes: [info], config: true }; },
  "a repository deep in a temporary folder": (box) => { const hook = join(box.temporary, "a", "b", ".git", "hooks", "pre-commit"); return { command: `shellcheck ${hook}`, guessed: [hook], config: true }; },
  // Closed by the sandbox's package only, below its own folder: without a sandbox nothing protects it.
  "an editor's settings in another folder": (box) => { const file = join(box.outside, "other", ".vscode", "settings.json"); return { command: `prettier --check ${file} > ${box.outside}/a.txt`, guessed: [file], writes: [box.outside], open: join(box.outside, "other") }; },
  "a change the command shows, beside a guess": () => ({ command: "prettier --check .vscode/s.json && cp a.json .vscode/s.json", guessed: [], outside: true }),
  "a script of the project's skill": () => ({ command: "python3 .agents/skills/demo/run.py --json", guessed: [], asked: true }),
  "nothing protected": () => ({ command: "make build", guessed: [] }),
};
const EVENTS = {
  nothing: async () => undefined,
  paused: async (pi) => pi.permissions.sandbox.pause(),
  stopped: async (pi) => pi.permissions.sandbox.stop(),
  strict: async (pi) => pi.permissions.rules.apply({ kind: "level", level: "strict" }),
  "You Shall Pass": async (pi) => pi.permissions.rules.apply({ kind: "level", level: "pass" }),
  "a secret the sandbox cannot hold": async (pi) => pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "credentials.json" } }),
  "a rule that allows the programs": async (pi) => rulePrograms(pi, "allow"),
  "a rule that asks about them": async (pi) => rulePrograms(pi, "ask"),
  "a rule that refuses them": async (pi) => rulePrograms(pi, "deny"),
};
/** How a call is let through, and the moments something can happen in on the way. */
const WAYS = { "the user": ["before", "question", "start"], "Approve for me": ["before", "thinking", "start"], "the user, asked by the model": ["before", "question", "again", "start"], "a rule": ["before", "start"] };
const rulePrograms = (pi, decision) => pi.permissions.rules.apply(["prettier", "shellcheck", "shasum", "make", "cp", "python3"].map((program) => ({ kind: "add", scope: "global", rule: { type: "command", prefix: [program], decision } })));

async function walk(way, moment, happens, what) {
  const box = await machine();
  await trusting(box, "balanced");
  putSandbox(box.runtimeDir, { enabled: true });
  const at = { question: undefined, thinking: undefined };
  const wrapped = [];
  const backend = {
    async initialize() {}, updateConfig() {}, async reset() {},
    async wrapWithSandbox(command, _shell, custom) { wrapped.push(custom.filesystem); return command; },
    getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }),
  };
  const refuses = way === "the user, asked by the model";
  const modelRegistry = way === "the user" || way === "a rule" ? undefined : {
    findOfType: (type, provider, model) => (type === "classifier" ? { provider, id: model } : undefined),
    async classify(_model, context) { await at.thinking?.(); return { stopReason: "stop", usage: { cost: { total: 0 } }, answers: Object.fromEntries(Object.keys(context.questions).map((key) => [key, { type: "bool", probability: refuses && key === "no_system" ? 0.9 : 0.01 }])) }; },
  };
  const titles = [];
  const pi = await startPi(box, {
    mode: "tui", modelRegistry,
    answer: async (title, options) => { titles.push(title); await at.question?.(); return options.find((option) => option.startsWith("Allow once")) ?? options[0]; },
    sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: process.env.PATH ?? "" }) },
  });
  await pi.permissions.sandbox.whenStarted();
  await pi.settle();
  const { command, guessed, writes = [], open, config = false, outside = false, asked = false } = COMMANDS[what](box);
  for (const path of [...guessed, ...writes.map((folder) => join(folder, "x"))]) await mkdir(dirname(path), { recursive: true });
  await writeFile(join(box.project, "a.json"), "{}\n");
  if (open) await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: open, access: "read-and-change" } });
  if (modelRegistry) await pi.permissions.rules.apply({ kind: "delegate", settings: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  if (way === "a rule") await rulePrograms(pi, "allow");
  pi.say("tidy the project");
  if (moment === "before") await EVENTS[happens](pi);
  /** Once: a call judged again is asked about as things are then. */
  const once = (name) => (moment === name ? async () => { at[name] = undefined; await EVENTS[happens](pi); } : undefined);
  at.question = once("question");
  at.thinking = once("thinking");
  let id = "call-1";
  let result = await pi.call("bash", { command }, id);
  if (refuses && result?.block) {
    await pi.tools.find((item) => item.name === "request_approval").execute("t", { call: id, reason: "It is the task." }, undefined, undefined, pi.context);
    if (moment === "again") await EVENTS[happens](pi);
    id = "call-2";
    result = await pi.call("bash", { command }, id);
  }
  const questions = titles.length;
  // A call nobody was asked about has no moment in the middle: nothing happened to it.
  if (at[moment] || (moment === "again" && id === "call-1")) happens = "nothing";
  if (result?.block) return { ran: "blocked", questions, happens, config, writes, asked, atOnce: id === "call-1" };
  if (moment === "start") await EVENTS[happens](pi);
  const before = wrapped.length;
  await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context).catch(() => undefined);
  const ended = pi.permissions.sandbox.ran(id)?.command;
  const ran = ended?.end === "not-started" ? "not started" : wrapped.length > before ? "sandbox" : "host";
  await pi.permissions.sandbox.stop();
  return { ran, questions, happens, said: titles.at(-1) ?? "", filesystem: wrapped.at(-1), guessed, writes, config, outside, asked, atOnce: id === "call-1" };
}

/** What is wrong with how a call went; nothing when all of it holds. */
function wrong(way, moment, { ran, questions, happens, said, filesystem, guessed, writes, config, outside, asked: toAsk, atOnce }) {
  // Strict refuses what it would ask about. A yes to an open question is newer than a refusal saved
  // meanwhile; a call the model makes again after it is not.
  const refused = happens === "a rule that refuses them" && moment !== "start" && !(way.startsWith("the user") && atOnce && moment === "question");
  // What the user's rule allows, strict allows too; a guessed change of protected configuration, a script of a skill that it does not name, and a write to a folder not open are not the rule's.
  if (ran === "blocked") return refused || (happens === "strict" && moment !== "start" && (way !== "a rule" || config || toAsk || writes.length > 0)) ? undefined : "blocked";
  if (refused) return "a rule that refuses it did not count";
  if (happens === "a rule that asks about them" && moment !== "start" && !questions) return "a rule that asks did not count";
  const free = moment === "before" && happens === "You Shall Pass";
  // A rule for the program does not name the script.
  if (toAsk && !questions && !free) return "a skill's script runs without a question";
  const paths = (list) => list.map((entry) => (typeof entry === "string" ? entry : entry.path));
  if (ran === "sandbox") {
    const open = guessed.filter((path) => !paths(filesystem.denyWrite).some((closed) => path === closed || path.startsWith(`${closed}/`)));
    if (open.length) return "a guessed file may be changed";
    const closed = writes.filter((folder) => !paths(filesystem.allowWrite).includes(folder));
    if (closed.length) return "a write that was allowed is closed";
    if (outside) return "a change the command shows runs in the sandbox";
  }
  if (ran === "not started" && !(happens === "stopped" && moment === "start")) return "not started";
  // Switched to before the call was let through, You Shall Pass runs it as Pi does, with no question.
  if (ran === "host" && !outside && !(happens === "You Shall Pass" && moment !== "start")) {
    const asked = /runs outside the sandbox|reads this file to decide|possibly changes a file or folder that tells Pi/.test(said);
    if (moment === "start") return asked ? undefined : "let through for the sandbox, it runs outside it";
    if (config && !asked) return "a guessed change of protected configuration runs outside the sandbox, and no question said so";
    if (!config && happens !== "stopped") return "a sandbox runs, and it is not used";
  }
  if (happens === "nothing" && questions > 1) return `${questions} questions`;
  return undefined;
}

for (const [way, moments] of Object.entries(WAYS)) {
  for (const moment of moments) test(`let through by ${way}; something happens at: ${moment}`, async () => {
    const found = [];
    const outcomes = {};
    for (const happens of Object.keys(EVENTS)) {
      const went = await Promise.all(Object.keys(COMMANDS).map(async (what) => [what, await walk(way, moment, happens, what)]));
      for (const [what, result] of went) {
        outcomes[result.ran] = (outcomes[result.ran] ?? 0) + 1;
        const said = wrong(way, moment, result);
        if (said) found.push(`${happens} / ${what}: ${said}`);
      }
    }
    assert.deepEqual(found, [], JSON.stringify(outcomes));
  });
}
