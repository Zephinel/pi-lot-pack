// Only the verdict decides what a call may do. What reads it (the gate, the question, the sandbox, Approve for me, the
// prompt) may show why a call was judged as it was, and may not decide anything from it again: read twice, a reason or a
// path is one day read in two ways. Held by reading the source with TypeScript's checker, as no test of behaviour can.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readsSource } from "../support/mutation.mjs";
import { ACTS, CONSUMERS, DECIDES, flows, loads, loadsLater, withProject } from "./support/verdict-flow.mjs";

const E = "extensions/permissions/", P = "src/permissions/";
const HEAVY = [DECIDES[1], `${P}evaluate/index.ts`];
const text = (file) => readFileSync(file, "utf8");
/** `file` with `to` in the place of `from`, which is there once. */
const put = (file, ...changes) => ({ [file]: changes.reduce((now, [from, to]) => { assert.equal(now.split(from).length, 2, `${file} has it once: ${from}`); return now.replace(from, () => to); }, text(file)) });
const linesWith = (source, mark) => source.split("\n").flatMap((line, at) => (line.includes(mark) ? [at + 1] : []));

test("what decides, and the rules it reads, are loaded when the first call comes: only the gate asks for them, by name", { skip: readsSource }, () => withProject((project, changed) => {
  for (const file of [...CONSUMERS, DECIDES[0]]) {
    const at = [...loads(project, file)].filter((loaded) => HEAVY.includes(loaded));
    assert.deepEqual(at, [], `${file} loads it as it starts`);
    const later = loadsLater(project, file);
    assert.ok(!later.includes(undefined), `${file} loads a module whose name is worked out`);
    assert.deepEqual(HEAVY.filter((heavy) => later.includes(heavy)), file === `${E}gate.ts` ? [DECIDES[1]] : [], file);
  }
  assert.ok(loads(project, DECIDES[1]).has(HEAVY[1]), "the other way it is seen");
  // An import for a value, one that names a type inside braces (Node loads that module), and a module passed on.
  for (const line of [`import { judgeCall } from "../../${P}verdict.ts";`, `import { type Said } from "../../${P}evaluate/index.ts";`, `export * from "../../${P}verdict.ts";`])
    assert.ok(changed({ [`${E}model-copy.ts`]: `${line}\n${text(`${E}model-copy.ts`)}` }, (other) => HEAVY.some((heavy) => loads(other, `${E}question.ts`).has(heavy) || loads(other, `${E}gate.ts`).has(heavy))), line);
  assert.ok(!changed({ [`${E}model-copy.ts`]: `import type { Verdict } from "../../${P}verdict.ts";\n${text(`${E}model-copy.ts`)}` }, (other) => loads(other, `${E}gate.ts`).has(HEAVY[0])), "a type is gone by then");
  assert.ok(changed(put(`${E}gate.ts`, [`import("../../${P}verdict.ts").then(`, `import(["../../${P}verdict", "ts"].join(".")).then(`]), (other) => loadsLater(other, `${E}gate.ts`).includes(undefined)));
}));

test("no fact of a judgement reaches what lets a call run, saves or answers", { skip: readsSource }, () => withProject((project) => {
  const { found, guarded } = flows(project);
  assert.deepEqual(found, []);
  // Each thing that is watched is there under the name it is watched by.
  assert.deepEqual(ACTS.filter((name) => !guarded.has(name)), []);
}));

/** Ways to decide again in the gate, each in a function of its own; `!` marks the line that must be found. */
const AGAIN = {
  "a reason, compared": "if (decision.reason === \"unseen-search\") return undefined; // !",
  ...Object.fromEntries(["kind", "also", "says", "once", "delegable"].map((name) => [`its ${name}`, `if (decision.${name}) letThrough(event, v); // !`])),
  "a name for it": "const { reason: said } = decision; const free = said.startsWith(\"no-\"); if (free) return undefined; // !",
  "a fact deep in it": "const { facts: { paths } } = decision; if (!paths.length) letThrough(event, v); // !",
  "a table": "const FREE: Record<string, boolean> = { \"no-command-rule\": true }; if (FREE[decision.reason]) return undefined; // !",
  "a set": "if (new Set<string>([\"no-command-rule\"]).has(decision.reason)) letThrough(event, v); // !",
  "a key that is worked out": "const key = \"rea\" + \"son\" as \"reason\"; if (decision[key]) letThrough(event, v); // !",
  "a helper of another file": "if (harmless(decision)) return undefined; // !",
  "a rule's reader under another name": "if (mine(decision.facts)) letThrough(event, v); // !",
  "a variable set in a branch": "let ok = false; if (decision.delegable) ok = true; if (ok) letThrough(event, v); // !",
  "leaving early": "if (!decision.delegable) return { block: true, reason: \"\" }; // !",
  "a callback": "decision.facts.paths.forEach(() => letThrough(event, v)); // !",
  "what is saved": "if (question.category === \"config\") save(context, { kind: \"assignable\", add: [] }); // !",
  "what is opened": "dependencies.record?.(event.toolCallId, { kind: \"inside\", writes: decision.facts.paths.map((path) => path.resolved) }); // !",
  "a decision of its own": "dependencies.record?.(event.toolCallId, { kind: \"outside\", consented: true }); // !",
  "whether a no pauses": "dependencies.onDenied?.(event, decision.reason !== \"no-command-rule\"); // !",
  "a helper in a file of its own": "if (settledBy(v)) return undefined; // !",
  "the sandbox's own check": "if (sandboxAllows(decision, \"balanced\", \"\", true)) letThrough(event, v); // !",
  "all of it as text": "if (JSON.stringify(decision).length > 9) letThrough(event, v); // !",
  "what it suggests": "if (decision.suggestion) letThrough(event, v); // !",
  "what else it offers": "if (decision.alternatives?.length) save(context, { kind: \"assignable\", add: [] }); // !",
  "a list filled with it": "const parts: string[] = []; parts.push(decision.reason); unseen.add(parts.join(\":\")); // !",
  "a set filled in a branch": "const ok = new Set<string>(); if (decision.facts.network) ok.add(event.toolCallId); if (ok.has(event.toolCallId)) letThrough(event, v); // !",
  "a map": "const seen = new Map<string, string>(); seen.set(\"it\", decision.reason); if (seen.get(\"it\") === \"dangerous-command\") letThrough(event, v); // !",
  "as long as": "while (decision.facts.paths.length) letThrough(event, v); // !",
  "as many times": "for (let i = 0; i < decision.facts.paths.length; i++) letThrough(event, v); // !",
  "a table of functions": "const HOW: Record<string, () => void> = { \"no-command-rule\": () => letThrough(event, v) }; HOW[decision.reason]?.(); // !",
  "past the types": "if ((decision as any).reason) letThrough(event, v); // !",
  "past the types in two steps": "const read = decision as unknown as { reason: string }; if (read) letThrough(event, v); // !",
};

test("deciding again in the gate is found, however it is written", { skip: readsSource }, () => withProject((_project, changed) => {
  const file = `${E}gate.ts`, anchor = "  /** A question on its own screen (`screen`)";
  const added = Object.values(AGAIN).map((line, at) => `  function again${at}(event: GateEvent, context: GateContext, v: Verdict, question: Asking["q"]): GateResult {\n    const { decision } = v;\n    ${line}\n    return undefined;\n  }\n`).join("");
  const helpers = "export { onlyUser as mine } from \"../../src/permissions/evaluate/need.ts\";\nexport const harmless = (decision: Decision) => decision.facts.commands.every((command) => command.words.length < 2);\n";
  const gate = put(file, [anchor, `${added}${anchor}`], ["import { asked, createGateLog,", "import { sandboxAllows } from \"../../src/permissions/sandbox/policy.ts\";\nimport { settledBy } from \"./messages.ts\";\nimport { asked, createGateLog, harmless, mine,"]);
  // A module that knew nothing of a judgement until now stands for a new one.
  const fresh = { [`${E}messages.ts`]: `import type { Verdict } from "../../src/permissions/verdict-start.ts";\n${text(`${E}messages.ts`)}\nexport const settledBy = (v: Verdict) => v.decision.reason === "no-command-rule";\n` };
  assert.ok(!CONSUMERS.includes(Object.keys(fresh)[0]));
  const { found } = changed({ ...gate, ...fresh, [`${E}gate-log.ts`]: `${text(`${E}gate-log.ts`)}${helpers}` }, (project) => flows(project));
  const at = new Set(found.map((one) => one.split(" ")[0]));
  const marked = linesWith(gate[file], "// !");
  assert.deepEqual(Object.keys(AGAIN).filter((_name, one) => !at.has(`${file}:${marked[one]}`)), [], "not found");
}));

test("deciding again in the question, at Approve for me, in the sandbox or in the prompt is found", { skip: readsSource }, () => withProject((_project, changed) => {
  const elsewhere = {
    ...put(`${E}question.ts`,
      ["...(q.careful ? { careful: true } : {})", "...(category === \"dangerous\" ? { careful: true } : {})"],
      ["delegable: q.speaker === \"delegate-first\"", "delegable: decision.delegable"],
      ["asking.q = { ...asking.q, items };", "asking.q = { ...asking.q, items, careful: false };"]),
    ...put(`${E}delegate.ts`, ["|| !request.delegable ||", "|| request.category === \"path\" ||"]),
    ...put(`${E}sandbox.ts`, ["const bindings = new Map<string, Binding>();", "const bindings = new Map<string, Binding>(); const ours: Binding = { kind: \"outside\", consented: true };"]),
  };
  const { found } = changed(elsewhere, (project) => flows(project));
  for (const expected of [/question\.ts:\d+ AskRequest\.careful/, /question\.ts:\d+ AskRequest\.delegable/, /question\.ts:\d+ makes a Question/, /delegate\.ts:\d+ whether a call runs/, /sandbox\.ts:\d+ makes a Binding/])
    assert.ok(found.some((one) => expected.test(one)), `${expected}: ${found.join("\n") || "nothing found"}`);
  // The color of a dangerous question decides the keys.
  const keys = changed(put("extensions/shared/prompt-view.ts", ["const guarded = request.careful === true;", "const guarded = danger;"]), (project) => flows(project));
  assert.ok(keys.found.some((one) => /prompt-view\.ts:\d+ opened\.done/.test(one)), keys.found.join("\n") || "nothing found");
}));
