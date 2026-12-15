// The machinery: every dialog of /permissions has an opponent. While a dialog is open, another window changes what it shows or
// something next to it (rules, a model's suggestion, Approve for me, the sandbox, a new log entry); then the user answers.
// For every option of every dialog reached from the main page, what the answer wrote must be what the same answer writes
// with nothing changed, or nothing at all with the user told; it never writes over what the other window just changed,
// and it does not refuse what nothing changed. The dialogs are found by walking the pages, so a new page is covered
// without being named here.
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { entryId } from "../../../src/permissions/storage/document.ts";
import { DEFAULT_ASSIGNABLE } from "../../../src/permissions/evaluate/variables.ts";
import { createKept } from "../../../src/permissions/storage/kept.ts";
import { text } from "../../../extensions/permissions/copy.ts";
import { words } from "../../../extensions/shared/copy.ts";
import { BUILTINS, machine, startPi, trusting } from "./fake-pi.mjs";
import { layoutOf, writeSandbox } from "./settings.mjs";
import { SENDS } from "../../../src/permissions/delegate/state.ts";

const TOOLS = [...BUILTINS, ...["frob", "grab", "zap"].map((name) => ({
  name: `${name}_tool`, description: `${name} things`, parameters: { type: "object", properties: { target: { type: "string" }, query: { type: "string" } } },
  sourceInfo: { source: `npm:${name}`, path: `/nowhere/${name}/src/index.ts`, baseDir: `/nowhere/${name}` },
}))];

/** The sandbox as on a Mac, never started: its page and file are what is tested here. */
const sandboxFor = (box) => ({ load: async () => ({}), platform: "darwin", temporary: box.temporary, run: async () => 0, rtk: join(box.root, "no-rtk"), environment: () => ({ PATH: "" }) });
const open = (box, more = {}) => startPi(box, { tools: TOOLS, sessionId: "s1", sandbox: sandboxFor(box), ...more });

const KEPT = (box) => {
  const layout = layoutOf(box.runtimeDir);
  return { settings: layout.snapshot, grants: layout.grants, investigations: layout.investigations, variables: layout.variables };
};

/** Another window's results of looks at tools' code, kept as `createInvestigations` keeps them (investigate.ts). */
const looksIn = (file) => {
  const kept = createKept({ investigations: { file, version: true } });
  const change = (tool, value) => kept.apply([{ document: "investigations", write: { path: ["items"], entry: tool, ...(value ? { value } : {}) } }]).outcome;
  return { put: (item) => change(item.tool, item), remove: (tool) => change(tool) };
};

/** A machine with something of every kind kept, as one user's files might hold them. */
export async function seeded() {
  const box = await machine();
  await trusting(box);
  writeSandbox(box.runtimeDir, { enabled: false, guided: true, writable: ["~/.npm"], domains: ["example.com", "example.org"], outside: ["docker build", "terraform plan"], groups: [], keep: [] });
  const seed = await open(box, { answer: (_title, options) => options.find((option) => option === "Allow once") });
  const { rules, catalog } = seed.permissions;
  const identity = (name) => { const found = catalog.identify(name); return { source: found.source, schema: found.schema, params: found.params }; };
  // A few decisions in the log, before this session's stricter mode: one refused, the others asked and allowed once.
  await seed.call("read", { path: join(box.home, ".ssh", "id_rsa") });
  for (const command of ["rm -rf dist", "curl -fsS https://example.net", "npm install left-pad"]) await seed.bash(command);
  for (const change of [
    { kind: "asked", project: box.project },
    { kind: "add", scope: "global", rule: { type: "directory", path: box.outside, access: "read-only" } },
    { kind: "add", scope: "global", rule: { type: "directory", path: join(box.root, "work", "other"), access: "blocked" } },
    { kind: "add", scope: "project", rule: { type: "command", prefix: ["npm", "test"], decision: "allow" } },
    { kind: "add", scope: "project", rule: { type: "command", prefix: ["git", "push"], decision: "ask" } },
    { kind: "add", scope: "global", rule: { type: "tool", tool: "frob_tool", decision: "allow", ...identity("frob_tool") } },
    { kind: "add", scope: "session", rule: { type: "tool", tool: "zap_tool", decision: "ask", ...identity("zap_tool") } },
    { kind: "add", scope: "global", rule: { type: "secret", pattern: "~/notes/**" } },
    { kind: "add", scope: "global", rule: { type: "exception", pattern: "~/notes/public.txt" } },
    { kind: "add", scope: "session", rule: { type: "directory", path: join(box.root, "work", "scratch"), access: "read-only" } },
    { kind: "add", scope: "session", rule: { type: "command", prefix: ["make"], decision: "allow" } },
    { kind: "level", level: "strict", session: true },
    { kind: "delegate", settings: { answering: { provider: "faux", model: "first", sends: SENDS } } },
  ]) assert.equal((await rules.apply(change)).saved, true, JSON.stringify(change));
  const store = looksIn(KEPT(box).investigations);
  for (const [tool, recommend] of [["grab_tool", "allow"], ["frob_tool", "ask"]]) await store.put(result(tool, recommend, identity(tool), "r1"));
  await seed.fire("session_shutdown");
  return { box, identity };
}

/** A model's result for a tool, as a look leaves it. */
export function result(tool, recommend, made, id) {
  const at = "2026-10-27T10:00:00.000Z";
  return {
    tool, ...made, roots: [`/nowhere/${tool}`], model: "faux/first", thinking: "off", state: "done", started: at, ended: at,
    finding: { pathFields: ["target"], recommend, summary: `${tool} reads target.`, evidence: [], unsure: [], dependencies: [], made: { ...made, model: "faux/first", at, id } },
  };
}

/** A copy of the seeded machine: the same files, its own folders. */
export async function copyOf(template) {
  const box = await machine();
  const files = (of) => ({ ...KEPT(of), copy: layoutOf(of.runtimeDir).copy });
  for (const [name, file] of Object.entries(files(template.box))) {
    const content = await readFile(file, "utf8").catch(() => undefined);
    if (content === undefined) continue;
    await mkdir(dirname(files(box)[name]), { recursive: true });
    await writeFile(files(box)[name], content.replaceAll(template.box.root, box.root));
  }
  const logs = (of) => layoutOf(of.runtimeDir).logs;
  await mkdir(logs(box), { recursive: true });
  for (const name of await readdir(logs(template.box)).catch(() => [])) {
    await writeFile(join(logs(box), name), (await readFile(join(logs(template.box), name), "utf8")).replaceAll(template.box.root, box.root));
  }
  return box;
}

/** What is kept, place by place: each key down to a value, and each entry of a list by its id. */
export async function kept(box) {
  const places = new Map();
  // A list of the layout is its entries, however many: an empty one holds nothing, as one the file does not have.
  const isList = (key) => entryId(key, "x") !== undefined || entryId(key, { path: "x", tool: "x" }) !== undefined;
  const walk = (file, at, value) => {
    if (Array.isArray(value) && isList(at.at(-1))) {
      for (const item of value) { const key = JSON.stringify([file, ...at, `#${entryId(at.at(-1), item)}`]); places.set(key, [...(places.get(key) ?? []), item]); }
      return;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) { for (const [key, inner] of Object.entries(value)) if (!["version", "format", "usedAt"].includes(key)) walk(file, [...at, key], inner); return; }
    places.set(JSON.stringify([file, ...at]), value);
  };
  for (const [name, file] of Object.entries(KEPT(box))) {
    const content = await readFile(file, "utf8").catch(() => undefined);
    if (content === undefined) continue;
    try {
      const document = JSON.parse(content);
      // The variable list the settings do not hold is the default one (scope table 2.1).
      if (name === "settings" && document.assignable === undefined) document.assignable = DEFAULT_ASSIGNABLE;
      walk(name, [], document);
    } catch { places.set(JSON.stringify([name]), content); }
  }
  // Each copy of the machine has folders of its own names: they are written the same for all.
  const common = (written) => written.replaceAll(box.root, "<root>");
  return new Map([...places].map(([key, value]) => [common(key), common(JSON.stringify(value))]));
}
/** The places whose value differs, with the value after (`null`: gone). */
export function changes(before, after) {
  const out = new Map();
  for (const key of new Set([...before.keys(), ...after.keys()])) if (before.get(key) !== after.get(key)) out.set(key, after.get(key) ?? null);
  return out;
}
export const same = (left, right) => left.size === right.size && [...left].every(([key, value]) => right.get(key) === value);
export const shown = (map) => [...map].map(([key, value]) => `${key} = ${value}`).join("\n") || "(nothing)";

/** Labels that only go back, or ask for typing: nothing is acted on there. */
const LEAVES = new Set([text.page.back, text.page.close, text.investigation.cancel, text.delegate.cancel]);

/**
 * One walk through /permissions: the options at the places in `path` (each copy of the machine has folders of its own
 * names, so a label is not the same twice), then at the dialog they lead to, `mutate` in another window and the option
 * at `answer`; everything after is Esc. Gives what that dialog showed, what the other window shows in its place, what
 * is kept just before the answer and once the next dialog shows, and what the user was told after the answer.
 */
export async function walk(template, path, answer, mutate, known = false, terminal = false) {
  const box = await copyOf(template);
  // Both sessions end with the walk, as Pi ends one when it quits: one left open is kept until the file ends, and the
  // thousands of walks of one file would fill the memory. Each is ended though the other failed to open or to end; a
  // session that fails to end is told only when the walk itself went well, so that it does not hide why the walk failed.
  const sessions = [];
  let walked = false;
  try {
    const other = mutate ? await open(box) : undefined;
    if (other) sessions.push(other);
    // In the terminal, for the key d: the lists are answered as ever, and the few other views are left with Esc.
    const pi = await open(box, terminal ? { mode: "tui" } : {});
    sessions.push(pi);
    const run = await answered(box, pi, other, path, answer, mutate, known, terminal);
    walked = true;
    return run;
  } finally {
    let failed;
    for (const host of sessions) { try { await host.fire("session_shutdown", { reason: "quit" }); } catch (error) { failed ??= error; } }
    if (failed && walked) throw failed;
  }
}
async function answered(box, pi, other, path, answer, mutate, known, terminal) {
  if (terminal) pi.ui.custom = async () => undefined;
  const labels = [];
  let target, next, view, before, after, mutated, lost, drifted;
  let told = 0;
  pi.ui.answer = async (title, options, asked) => {
    const step = pi.ui.selects.length - 1;
    if (step < path.length) { labels.push(options[path[step]]); return options[path[step]]; }
    if (step === path.length) {
      target = { title, options, ...(asked?.list ? { list: asked.list } : {}) };
      const untouched = await kept(box);
      if (mutate) {
        await mutate(other, box);
        view = await mirror(other, labels);
        lost = other.lost;
        drifted = other.drifted === true;
        // `known`: this window has read the change already, as it would a moment later; otherwise it has not yet.
        if (known) await pi.permissions.rules.checkStale(true);
      }
      before = await kept(box);
      mutated = changes(untouched, before);
      told = pi.ui.notices.length;
      return answer === undefined ? undefined : typeof answer === "object" ? { remove: asked.list.keys[answer.row] } : options[answer];
    }
    if (step === path.length + 1 && !after) { next = { title, options, ...(asked?.list ? { list: asked.list } : {}) }; after = await kept(box); }
    return undefined;
  };
  await pi.command("");
  after ??= await kept(box);
  return { target, next, view, lost, drifted, before, after, mutated, notices: pi.ui.notices.slice(told).map((notice) => notice.message), wrote: before ? changes(before, after) : new Map() };
}

/**
 * The same row as it may read now: a setting by its name whatever its value, a tool or a command by its name whatever is
 * said after it, a row that counts whatever its count. Only on the way to the dialog: what the dialog itself offers is
 * compared as it reads.
 */
const rowName = (label) => label.split(/: | {2,}/)[0].replace(/\d+/g, "#");
/** The same dialog as another window shows it now, reached by the same rows: undefined when the way to it is gone. */
export async function mirror(pi, labels) {
  let found;
  const from = pi.ui.selects.length;
  pi.ui.answer = (title, options) => {
    const step = pi.ui.selects.length - 1 - from;
    if (pi.lost) return undefined;
    if (step < labels.length) {
      if (options.includes(labels[step])) return labels[step];
      const named = options.filter((option) => rowName(option) === rowName(labels[step]));
      if (named.length !== 1) pi.lost = { step, label: labels[step], title, options };
      // A row on the way reads otherwise now: what was shown before the dialog changed.
      else pi.drifted = true;
      return named.length === 1 ? named[0] : undefined;
    }
    if (step === labels.length) found = { title, options };
    return undefined;
  };
  await pi.command("");
  return found;
}

/** Runs `work` over `items`, `width` at a time. */
export async function pool(items, width, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => { while (next < items.length) { const at = next++; results[at] = await work(items[at], at); } }));
  return results;
}

/**
 * The places of the options gone into: all but those that only go back; where several are ticked, the first two that
 * are not, and then what can be done with them.
 */
const choices = (dialog) => {
  // The folders of the computer, where a path is chosen: no row there can be removed with d, the key the terminal's walk
  // is for, and going into them would walk the whole disk from the home folder up.
  if (dialog.title.split("\n").some((line) => line.startsWith(words.pick.current("")))) return [];
  const places = dialog.options.map((option, place) => ({ option, place })).filter(({ option }) => !LEAVES.has(option));
  if (dialog.title !== text.page.batch.title) return places.map(({ place }) => place);
  const box = ({ option }) => /^\[[ x]\] /.test(option);
  const ticked = places.some(({ option }) => option.startsWith("[x] "));
  return [...places.filter((item) => box(item) && item.option.startsWith("[ ] ")).slice(0, ticked ? 1 : 2), ...places.filter((item) => !box(item))].map(({ place }) => place);
};
/** A dialog as any copy of the machine shows it: the copy's own folder names left out. */
export const signature = (dialog) => JSON.stringify(dialog).replace(/plp-journey-[A-Za-z0-9]{0,6}/g, "plp-journey-*");
const DEPTH = 7;
/**
 * The dialogs reached from the main page without changing anything, and for each option what it writes with nothing
 * changed. What follows an answer that wrote is the seeded state no more, and is not gone into. `depths`: how many
 * dialogs deep, for a test of the walk itself.
 */
export async function explore(template, terminal = false, depths = DEPTH) {
  const edges = [];
  const seen = new Set();
  let frontier = [{ path: [], trail: [], dialog: (await walk(template, [], undefined, undefined, false, terminal)).target }];
  for (let depth = 0; depth < depths && frontier.length; depth++) {
    const steps = [];
    for (const { path, trail, dialog } of frontier) {
      if (seen.has(signature(dialog))) continue;
      seen.add(signature(dialog));
      for (const option of choices(dialog)) steps.push({ path, trail: [...trail, dialog.options[option]], option, dialog });
      // The key d on each row that has it; a row only here, so that only the terminal's walk goes on from the rest.
      dialog.list?.removable.forEach((removable, row) => { if (removable) steps.push({ path, trail: [...trail, `d: ${dialog.options[row]}`], option: { row }, dialog, terminal: true }); });
    }
    const done = await pool(steps, 8, (step) => walk(template, step.path, step.option, undefined, false, terminal));
    frontier = [];
    steps.forEach((step, index) => {
      const { wrote, next } = done[index];
      edges.push({ ...step, depth, wrote, next });
      if (next && !wrote.size) frontier.push({ path: [...step.path, step.option], trail: step.trail, dialog: next });
    });
  }
  return edges;
}

/** What another window does while the dialog is open: to what the dialog shows, to what is next to it, or elsewhere. */
export const MUTATIONS = [
  ...Object.entries({
    "a folder removed": (box) => ({ kind: "remove", scope: "global", rule: { type: "directory", path: box.outside, access: "read-only" } }),
    "a folder may be changed": (box) => ({ kind: "add", scope: "global", rule: { type: "directory", path: box.outside, access: "read-and-change" } }),
    "a blocked folder removed": (box) => ({ kind: "remove", scope: "global", rule: { type: "directory", path: join(box.root, "work", "other"), access: "blocked" } }),
    "a folder added": (box) => ({ kind: "add", scope: "global", rule: { type: "directory", path: join(box.root, "work", "new"), access: "read-only" } }),
    "a command refused": () => ({ kind: "add", scope: "project", rule: { type: "command", prefix: ["npm", "test"], decision: "deny" } }),
    "a command removed": () => ({ kind: "remove", scope: "project", rule: { type: "command", prefix: ["git", "push"], decision: "ask" } }),
    "a session command removed": () => ({ kind: "remove", scope: "session", rule: { type: "command", prefix: ["make"], decision: "allow" } }),
    "a session folder removed": (box) => ({ kind: "remove", scope: "session", rule: { type: "directory", path: join(box.root, "work", "scratch"), access: "read-only" } }),
    "a tool refused": (_box, made) => ({ kind: "add", scope: "global", rule: { type: "tool", tool: "frob_tool", decision: "deny", ...made("frob_tool") } }),
    "a tool allowed for the session": (_box, made) => ({ kind: "add", scope: "session", rule: { type: "tool", tool: "grab_tool", decision: "allow", ...made("grab_tool") } }),
    "a session tool removed": (_box, made) => ({ kind: "remove", scope: "session", rule: { type: "tool", tool: "zap_tool", decision: "ask", ...made("zap_tool") } }),
    "a password pattern removed": () => ({ kind: "remove", scope: "global", rule: { type: "secret", pattern: "~/notes/**" } }),
    "an exception removed": () => ({ kind: "remove", scope: "global", rule: { type: "exception", pattern: "~/notes/public.txt" } }),
    "a variable removed": () => ({ kind: "assignable", remove: ["LANG"] }),
    "a variable added": () => ({ kind: "assignable", add: ["FOO"] }),
    "the session's mode given up": () => ({ kind: "reset-level" }),
    "the permission mode changed": () => ({ kind: "level", level: "relaxed" }),
    "Approve for me stopped": () => ({ kind: "delegate", settings: { answering: undefined } }),
    "Approve for me less sure": () => ({ kind: "delegate", settings: { bar: "low" } }),
    "Approve for me shown quietly": () => ({ kind: "delegate", settings: { quiet: true } }),
    "Approve for me with another model": () => ({ kind: "delegate", settings: { answering: { provider: "faux", model: "second", sends: SENDS } } }),
  }).map(([name, change]) => ({ name, apply: async (other, box) => {
    const made = (tool) => { const found = other.permissions.catalog.identify(tool); return { source: found.source, schema: found.schema, params: found.params }; };
    await other.permissions.rules.apply(change(box, made));
  } })),
  ...Object.entries({
    "a site taken back": { remove: { domains: ["example.com"] } },
    "a site added": { add: { domains: ["example.net"] } },
    "a command let outside removed": { remove: { outside: ["docker build"] } },
    "a cache removed": { remove: { writable: ["~/.npm"] } },
    "the SSH agent let in": { sshAgent: true },
    "the sandbox switched on": { enabled: true },
  }).map(([name, edit]) => ({ name, apply: (other) => other.permissions.sandbox.update(edit) })),
  ...Object.entries({
    "a newer result": (store, made) => store.put(result("grab_tool", "ask", made("grab_tool"), "r2")),
    "a result dropped": (store) => store.remove("grab_tool"),
    "a result for a decided tool replaced": (store, made) => store.put(result("frob_tool", "allow", made("frob_tool"), "r2")),
    "a result's paths changed": async (store, made) => { const changed = result("grab_tool", "allow", made("grab_tool"), "r1"); changed.finding.pathFields = ["query", "target"]; await store.put(changed); },
  }).map(([name, change]) => ({ name, apply: (other, box) => {
    const made = (tool) => { const found = other.permissions.catalog.identify(tool); return { source: found.source, schema: found.schema, params: found.params }; };
    return change(looksIn(KEPT(box).investigations), made);
  } })),
  { name: "a new log entry", apply: (other, box) => other.call("read", { path: join(box.home, ".ssh", "id_ed25519") }) },
];

/**
 * What is wrong with one answer given while another window changed something, against what the same answer writes with
 * nothing changed (`intended`); nothing when all is well.
 */
export function wrongs(intended, run, at, then) {
  const { wrote, mutated, view, target } = run;
  if (!mutated.size) return [];
  // What another window changed made the answer ask something first, such as agreeing to send to another model: what
  // is answered there is judged there.
  if (!wrote.size && run.next && run.next.title !== then?.title && run.next.title !== target.title) return [];
  const picked = target.options[typeof at === "object" ? at.row : at];
  // What the other window already set as the answer would have: nothing is left to write there.
  const due = new Map([...intended].filter(([key, value]) => mutated.get(key) !== value));
  const found = [];
  if (wrote.size && !same(wrote, due)) found.push("wrote something else than the answer writes");
  if ([...wrote.keys()].some((key) => mutated.has(key))) found.push("wrote over what the other window changed");
  // Where the other window's pages lead elsewhere now, there is no telling how the dialog would read: not judged.
  const gone = view !== undefined && !view.options.includes(picked);
  if (wrote.size && gone) found.push("acted on an option the dialog no longer shows");
  // A question about one thing, which ends once answered, says what it is about in its title: changed, it is not acted
  // on. A list, shown again after the answer, is not judged by its title.
  const heading = (title) => rowName((title ?? "").split("\n")[0]);
  const question = heading(then?.title) !== heading(target.title);
  if (wrote.size && question && view !== undefined && view.title !== target.title) found.push("acted on a question whose subject changed");
  if (!wrote.size && due.size) {
    const touched = [...intended.keys()].some((key) => mutated.has(key));
    if (!touched && !run.drifted && view !== undefined && !gone && view.title === target.title) found.push("refused though nothing it shows changed");
    else if (!run.notices.some((notice) => notice.startsWith(text.page.changed))) found.push("refused without saying the option changed");
  }
  return found;
}
