// What the tests of permission diagnostics share: a machine that has them on, the records as they are on disk, and
// judging a call again from its record alone.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { createDiagnostics } from "../../../extensions/permissions/diagnostics.ts";
import { layoutOf } from "../../../src/permissions/storage/layout.ts";
import { createDiagnosticsState } from "../../../src/permissions/storage/diagnostics.ts";
import { judgeCall } from "../../../src/permissions/verdict.ts";
import { HOME, PROJECT } from "./corpus-fixture.mjs";
import { machine, startPi, trusting } from "./fake-pi.mjs";

/** `at`: the time it says it is, when it turns something on or clears it. */
export const stateOf = (box, at) => createDiagnosticsState(layoutOf(box.runtimeDir), ...(at === undefined ? [] : [() => at]));
export const folderOf = (box) => layoutOf(box.runtimeDir).diagnostics;
/** Every file under the folder, by its path in it. */
export const filesOf = (box) => (existsSync(folderOf(box)) ? readdirSync(folderOf(box), { recursive: true }).filter((name) => name.endsWith(".jsonl")).sort() : []);
export const textOf = (box) => filesOf(box).map((name) => readFileSync(join(folderOf(box), name), "utf8")).join("");
export const read = (box) => textOf(box).split("\n").filter(Boolean).map((line) => JSON.parse(line));

/** A machine that trusts its project, with diagnostics on, and a Pi on it. `random`: 1 leaves out all that chance may. `since`: when they were
 * turned on; before every message, where a test does not say. */
export async function collecting({ on = true, since = 0, random = 0, level, writer, ...options } = {}) {
  const box = await machine();
  await trusting(box, level);
  if (on) stateOf(box, since).enable();
  const pi = await startPi(box, { mode: "tui", diagnostics: { random: () => random, ...(writer ? { writer } : {}) }, ...options });
  return { box, pi, records: async () => { await written(pi); return read(box); } };
}
/** Waits until what was told is on the disk. */
export async function written(pi) { await (await pi.permissions.diagnostics())?.flush(); }
/** Pi's word on how a call went. */
export async function ran(pi, toolCallId, { isError = false, durationMs = 5, toolName = "bash" } = {}) {
  await pi.fire("tool_result", { toolCallId, toolName, isError, content: [], input: {} });
  await pi.fire("tool_execution_end", { toolCallId, toolName, isError, ...(durationMs === null ? {} : { durationMs }) });
}
/** The user writes: through the editor and into the session, as Pi does both. */
export async function writes(pi, text, { source = "interactive", at } = {}) {
  await pi.fire("input", { source, text });
  pi.say(text);
  const { message } = pi.context.sessionManager.getBranch().at(-1);
  if (at !== undefined) message.timestamp = at;
  await pi.fire("message_start", { message });
}

export const requestsOf = (records) => records.filter((record) => record.kind === "request");
export const contextOf = (records, id) => records.find((record) => record.kind === "context" && record.id === id);
/** All that is kept of one call, in order. */
export const storyOf = (records, id) => records.filter((record) => record.id === id || record.about === id);

const known = (value) => (value && typeof value === "object" && "unknown" in value ? undefined : value);

/** The input of a judgement, from its record and what it names, with nothing of this computer. */
export function inputOf(records, request) {
  const { answers, tool_call: call } = request;
  const rules = contextOf(records, request.rules);
  const tool = contextOf(records, request.tool);
  const table = (list) => new Map(list.map(([key, ...value]) => [key, value]));
  const [real, glob, directory, link, closed, looks, counts] = [answers.realpath, answers.glob, answers.isDirectory, answers.isSymbolicLink, answers.belowClosed, answers.look, answers.count].map(table);
  const asked = (map, name) => (key) => { if (!map.has(key)) throw new Error(`the record has no answer to ${name}(${key})`); return map.get(key)[0] ?? undefined; };
  const has = new Set(answers.has);
  const env = {
    cwd: answers.cwd, home: answers.home, ...Object.fromEntries(["cdpathSet", "temporary", "loadedSkills", "start"].filter((name) => name in answers).map((name) => [name, answers[name]])),
    realpath: (path) => { if (!real.has(path)) throw new Error(`the record has no answer to realpath(${path})`); return real.get(path)[0] ?? path; },
    ...(has.has("glob") ? { glob: asked(glob, "glob") } : {}), ...(has.has("isDirectory") ? { isDirectory: asked(directory, "isDirectory") } : {}), ...(has.has("isSymbolicLink") ? { isSymbolicLink: asked(link, "isSymbolicLink") } : {}),
    ...(has.has("search") ? { search: {
      files: (root, pattern) => answers.files.find(([at, of]) => at === root && of === (pattern ?? null))?.[2] ?? undefined,
      leavingOut: (root, paths) => answers.leavingOut.find(([at, of]) => at === root && JSON.stringify(of) === JSON.stringify(paths))[2],
    } } : {}),
  };
  const box = new Proxy({ ...answers.box, belowClosed: asked(closed, "belowClosed") }, { get: (target, name) => { if (!(name in target)) throw new Error(`the record has no ${String(name)} of the sandbox`); return target[name]; } });
  const identity = tool?.identity && { ...tool.identity, name: tool.name, parameters: known(tool.parameters) };
  const input = call.command ? { command: call.command.text, ...call.arguments } : known(call.arguments);
  return {
    call: { tool: call.tool, input }, env, box, occasion: request.occasion, ...(identity ? { identity } : {}),
    snapshot: { rules: rules.rules, entries: rules.entries, tools: rules.tools, version: rules.version, paused: rules.paused ?? undefined },
    look: (name) => looks.get(name)?.[0] ?? false, count: (name) => counts.get(name)?.[0] ?? 0,
  };
}
/** What a judgement says, as its record says it. */
export const saysOf = ({ decision, rule }) => ({
  kind: decision.kind, reason: decision.reason, also: decision.also ?? [], delegable: decision.delegable,
  rule: rule.kind === "ask" || rule.kind === "confirm" ? { kind: rule.kind, resolved_by: rule.resolution.kind } : { ...rule },
});
/** The call judged again from its record alone. */
export const again = (records, request) => saysOf(judgeCall(inputOf(records, request)));
export const before = ({ judged }) => ({ kind: judged.kind, reason: judged.reason, also: judged.also, delegable: judged.delegable, rule: judged.rule });

/** Diagnostics that write into this test. */
export function inMemory({ random = () => 0, names = { home: HOME, user: "u", host: "computer" }, ...options } = {}) {
  let text = "";
  const at = { source: "s_1", batch: "b_1", key: "0".repeat(64), since: new Date(0).toISOString(), folder: "/nowhere" };
  const diagnostics = createDiagnostics({
    state: { look: () => ({ is: "on", collection: at }), current: () => at, size: () => 0, root: "/nowhere/diagnostics", file: "/nowhere/diagnostics.json" }, names, random,
    session: () => ({ cwd: PROJECT, project: PROJECT, run: { kind: "main", because: "screen", screen: true } }),
    tools: () => [], ownBash: () => false, fromExtension: () => false, about: () => ({}),
    writer: { append: async (_file, more) => { text += more; } }, ...options,
  });
  return { diagnostics, records: async () => { await diagnostics.flush(); return text.split("\n").filter(Boolean).map((line) => JSON.parse(line)); } };
}
