// A call judged again from the records of permission diagnostics alone: nothing of the computer they come from is read, and
// nothing of Pi is loaded, so that it also works on another computer (exports.mjs).
import { judgeCall } from "../../../src/permissions/verdict.ts";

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
