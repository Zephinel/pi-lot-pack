// Calls that do something to one file, in every way a command shows it, and who answers for each: what the table of
// path uses is held against, and what is compared with the answers recorded before uses were told apart.
import { fakeEnvironment, HOME, PROJECT, rulesFor } from "./corpus-fixture.mjs";

/** Folders beside the project: one open only to be read, one skill that Pi loaded. */
export const READ_ONLY = "/work/ro";
export const SKILL = `${HOME}/.agents/skills/tc`;
/** One file per place, plain and protected (a skill's script, a hook). */
export const FILES = {
  "project": "scripts/x.sh", "project, protected": ".agents/skills/demo/run.sh", "project, a hook": ".git/hooks/pre-commit",
  "read-only": `${READ_ONLY}/x.sh`, "read-only, protected": `${READ_ONLY}/.git/hooks/x.sh`,
  "outside": "/work/Outside/x.sh", "outside, protected": "/work/Outside/.git/hooks/x.sh",
  "a loaded skill": `${SKILL}/run.sh`, "a skill that is not loaded": `${HOME}/.agents/skills/other/run.sh`,
};
const folder = (file) => file.slice(0, file.lastIndexOf("/"));
const base = (file) => file.slice(file.lastIndexOf("/") + 1);
const program = (file) => (file.startsWith("/") ? file : `./${file}`);
/** How a command shows what it does to the file. `run`: it runs it; `unknown`: a program that is not modelled is given it. */
export const FORMS = {
  read: { "cat": (file) => `cat ${file}`, "redirected in": (file) => `wc -l < ${file}` },
  write: { "redirected out": (file) => `echo x > ${file}`, "touch": (file) => `touch ${file}`, "copied to": (file) => `cp a.txt ${file}` },
  run: {
    "python3": (file) => `python3 ${file}`, "bash": (file) => `bash ${file} a.txt`, "bash -e": (file) => `bash -e ${file}`, "node": (file) => `node ${file}`,
    "by its path": program, "python3 -u": (file) => `python3 -u ${file}`, "bun run": (file) => `bun run ${file}`,
    "uv run": (file) => `uv run ${file}`, "npx tsx": (file) => `npx tsx ${file}`, "timeout": (file) => `timeout 5 python3 ${file}`,
    "cd first": (file) => `cd ${folder(file)} && ./${base(file)}`, "read, then run": (file) => `cat ${file}; python3 ${file}`, "run, then an argument": (file) => `python3 ${file} ${file}`,
  },
  unknown: {
    "git add": (file) => `git add ${file}`, "shellcheck": (file) => `shellcheck ${file}`, "an argument of a script": (file) => `python3 scripts/y.py ${file}`,
    "a module's argument": (file) => `python3 -m py_compile ${file}`, "read, then given": (file) => `cat ${file}; shellcheck ${file}`, "go run": (file) => `go run ${file}`,
  },
};
export const LEVELS = ["relaxed", "balanced", "strict"];
/** Without a sandbox; in one that stops every write to protected configuration; in the one of a read-only tool set. */
export const WHERE = ["none", "sandbox", "read-only set"];
/** What the project folder is: open for changes, or the built-in read-only start before the user chose. */
export const PROJECTS = { chosen: { path: PROJECT, access: "read-and-change" }, "not chosen": { path: PROJECT, access: "read-only", baseline: true } };

/** What becomes of a call: `core` is the decision core and the sandbox policy to ask. */
export function outcome(core, command, { level = "balanced", where = "none", project = "chosen", commands = [], extra = {}, env: world = {} } = {}) {
  const rules = rulesFor(level, "read-and-change", { directories: [PROJECTS[project], { path: READ_ONLY, access: "read-only" }], commands, ...extra });
  const env = { ...fakeEnvironment(), ...world, loadedSkills: [SKILL], ...(where === "none" ? {} : { sandboxHolds: true }) };
  const decision = core.evaluate({ tool: "bash", input: { command } }, rules, env, { builtin: true });
  const taken = where === "sandbox" ? core.sandboxAllows(decision, level, command, true) : where === "read-only set" && core.readOnlyHolds(decision);
  return { decision, said: decision.kind !== "ask" ? decision.kind : taken ? "sandbox" : decision.reason === "protected-config" ? "change" : decision.delegable ? "ask" : "ask the user" };
}
/** Every call, by a key that says what it is. */
export function* calls() {
  for (const project of Object.keys(PROJECTS)) for (const level of LEVELS) for (const where of WHERE) for (const [use, forms] of Object.entries(FORMS)) for (const [form, write] of Object.entries(forms)) for (const [place, file] of Object.entries(FILES)) {
    yield { project, level, where, use, form, place, file, command: write(file) };
  }
}
