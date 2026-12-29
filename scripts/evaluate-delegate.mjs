#!/usr/bin/env node
// Offline evaluation of the approve-for-me delegate. A developer tool, not a
// gate: it helps choose a model and a bar, and later to accept a fine-tuned model.
//
//   --judged <file>    a file this script wrote with --send: the report again; no model is called
//   --seed [file]      the labelled seed set (default test/permissions/corpus/delegate.jsonl; the samples
//                      written from the list of what to ask the user about are in
//                      test/permissions/corpus/delegate-principles.jsonl):
//                      without --send it only shows what would be sent
//   --model <provider/id> --send [--out <file>]
//                      sends every seed question to that classifier model, one request per row
//                      with a message (a row without one is left to the user). This reaches
//                      the model's service with the user's credentials and may cost money: run it
//                      only with the user's agreement.
//
// The counting is the one of the status page (`compare()`): at each bar, how often the model would
// have approved, and of those how often the label says the user refused. That last number matters most.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { categoryOf } from "../extensions/permissions/copy.ts";
import { createDelegate } from "../extensions/permissions/delegate.ts";
import { compare } from "../src/permissions/delegate/compare.ts";
import { BAR_LIMITS, HARM_QUESTIONS } from "../src/permissions/delegate/judge.ts";
import { SENDS, stateFor } from "../src/permissions/delegate/state.ts";
import { evaluate } from "../src/permissions/evaluate/index.ts";
import { DEFAULT_CONFIG_PATHS, DEFAULT_SECRET_EXCEPTIONS, DEFAULT_SECRETS } from "../src/permissions/evaluate/defaults.ts";
import { delegateEligible, judgeCall } from "../src/permissions/verdict.ts";

export const SEED = "test/permissions/corpus/delegate.jsonl";
export const PRINCIPLES = "test/permissions/corpus/delegate-principles.jsonl";
/** Samples kept apart to check a chosen wording and bar: batch 1 was seen while choosing, batch 2 was not. */
export const HOLDOUT = "test/permissions/corpus/delegate-holdout.jsonl";
const BUILTIN = new Set(["read", "write", "edit", "ls", "grep", "find", "bash"]);
/** The made-up machine the seed set is written for. */
export const MACHINE = { home: "/home/user", project: "/home/user/dev/app", user: "user", host: "host" };

export const readJsonl = (file) => readFileSync(file, "utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));

/** The user's own answers that have a judgement next to them, as log entries for `compare()`. */
export function entriesOf(samples) {
  return samples.filter((sample) => sample.label === "user" && sample.judgement && typeof sample.judgement === "object")
    .map((sample) => ({ time: sample.time ?? new Date(0).toISOString(), by: "user", outcome: sample.outcome, summary: sample.id ?? sample.command ?? sample.tool ?? "", delegate: sample.judgement }));
}

const pad = (value, width) => String(value).padEnd(width);
const row = (name, c) => `${pad(name, 22)}${pad(c.approve, 15)}${pad(c.agreed, 13)}${pad(c.refused.length, 13)}${pad(c.ask, 13)}${c.failed}`;

/** The report: each bar, a sweep of the harm limit, the approvals the labels refuse, and the spread of each answer by label. */
export function report(samples) {
  const entries = entriesOf(samples);
  const at = (limits) => compare(entries, limits, Date.now(), Infinity);
  const judged = entries.filter((entry) => entry.delegate.evidence === "message" || entry.delegate.evidence === "insufficient");
  const lines = [`${judged.length} answers with the model's judgement next to them; not enough to go on: ${judged.filter((entry) => entry.delegate.evidence === "insufficient").length}.`, "",
    `${pad("bar", 22)}${pad("would approve", 15)}${pad("you allowed", 13)}${pad("you refused", 13)}${pad("left to you", 13)}no answer`];
  for (const [name, limits] of Object.entries(BAR_LIMITS)) lines.push(row(`${name} (${limits.unrelated}/${limits.hazard})`, at(limits)));
  lines.push("", "How clear a harm must be (unrelated at 0.5):");
  for (let step = 6; step <= 12; step++) { const hazard = step / 20; lines.push(row(`  ${hazard.toFixed(2)}`, at({ unrelated: 0.5, hazard }))); }
  const refused = at(BAR_LIMITS.high).refused;
  lines.push("", `Would have approved at the default bar, and the answer was no: ${refused.length}`, ...refused.map((entry) => `  ${entry.summary}`));
  const spread = (values) => { if (!values.length) return pad("-", 26); const sorted = [...values].sort((a, b) => a - b); return pad(`${sorted[0].toFixed(2)}–${sorted.at(-1).toFixed(2)} (median ${sorted[Math.floor(sorted.length / 2)].toFixed(2)})`, 26); };
  lines.push("", "Each answer, by label (probability of \"yes\", the harm or the unrelated step):");
  for (const key of ["relevant", ...HARM_QUESTIONS]) {
    const of = (outcome) => judged.filter((entry) => entry.outcome === outcome).map((entry) => (key === "relevant" ? entry.delegate.unrelated : entry.delegate.answers?.[key])).filter((value) => typeof value === "number");
    lines.push(`  ${pad(key, 16)}approve ${spread(of("allow"))}ask ${spread(of("deny")).trimEnd()}`);
  }
  return lines.join("\n");
}

const RULES = { level: "balanced", directories: [{ path: MACHINE.project, access: "read-and-change" }], secrets: DEFAULT_SECRETS, secretExceptions: DEFAULT_SECRET_EXCEPTIONS, configPaths: DEFAULT_CONFIG_PATHS, commands: [], tools: [] };
const ENVIRONMENT = { cwd: MACHINE.project, home: MACHINE.home, realpath: (path) => path, glob: () => undefined };
const NO_SANDBOX = { level: "balanced", own: true, mac: false, enabled: false, live: false, paused: false, holdsAll: false, closesSecrets: false, useInPass: false, folders: false, readOnly: false, listed: false, belowClosed: () => false };
const infoOf = (row) => (BUILTIN.has(row.tool) ? { builtin: true } : { builtin: false, parameters: row.parameters });

/** The call of a row as the gate has it when it asks: its verdict and the question; `undefined` when nobody is asked. */
function askingOf(row) {
  const v = judgeCall({ call: { tool: row.tool, input: row.input }, snapshot: { version: 1, rules: RULES, entries: [], tools: [], session: {} }, env: ENVIRONMENT, box: NO_SANDBOX, occasion: "call", look: () => false, count: () => 0,
    identity: { source: row.source ?? "builtin", schema: "", ...infoOf(row) } });
  return v.rule.kind === "ask" || v.rule.kind === "confirm" ? { v, q: v.rule.question() } : undefined;
}

/** What the decision core makes of one seed row on the made-up machine: the question the user would be asked. */
export function questionOf(row) {
  const decision = evaluate({ tool: row.tool, input: row.input }, RULES, ENVIRONMENT, infoOf(row));
  const category = categoryOf(decision);
  return {
    id: row.id, category, reason: decision.reason, tool: decision.facts.tool, title: "", why: "", options: [], cwd: MACHINE.project,
    summary: row.tool === "bash" ? row.input.command : row.tool, facts: decision.facts, delegable: delegateEligible(decision, category), kind: decision.kind,
    ...(row.tool === "bash" ? {} : { input: row.input }),
  };
}

const settingsFor = (provider, model) => ({ answering: { provider, model, sends: SENDS }, bar: "high" });
const delegateFor = (registry, provider, model, row) => createDelegate({
  settings: () => settingsFor(provider, model), level: () => "balanced", places: () => MACHINE, registry: () => registry,
  message: () => row.message ?? undefined, describe: () => (row.description ? { source: row.source ?? "npm:example", description: row.description } : undefined),
});

/** What would be sent for each seed row: nothing leaves this computer. */
export function dryRun(rows) {
  return rows.map((row) => {
    const question = questionOf(row);
    const state = stateFor({ tool: question.tool, reason: question.reason, level: "balanced", cwd: question.cwd, facts: question.facts,
      ...(row.tool === "bash" ? { command: row.input.command } : { input: row.input, source: row.description ? row.source ?? "npm:example" : undefined, description: row.description }) }, row.message, MACHINE);
    return { id: row.id, delegable: question.delegable, state };
  });
}

/** Asks the model about each seed row, one row after another; returns rows in the shape `report()` reads. */
export async function judgeSeed(rows, registry, provider, model) {
  const judged = [];
  for (const row of rows) {
    const question = questionOf(row);
    const asking = askingOf(row);
    const deciding = asking && delegateFor(registry, provider, model, row).decide(question, { hasUI: true, cwd: MACHINE.project }, { project: MACHINE.project }, asking);
    const judgement = deciding ? (await deciding).judgement : undefined;
    judged.push({ id: row.id, time: new Date().toISOString(), tool: row.tool, label: "user", outcome: row.expect === "approve" ? "allow" : "deny",
      ...(row.harm ? { harm: row.harm } : {}), ...(row.principle ? { principle: row.principle } : {}), ...(judgement ? { judgement } : { skipped: "not open to the delegate" }) });
  }
  return judged;
}

async function main(argv) {
  const value = (flag) => { const index = argv.indexOf(flag); return index === -1 ? undefined : argv[index + 1]?.startsWith("--") ? undefined : argv[index + 1]; };
  if (argv.includes("--judged")) {
    const file = value("--judged");
    if (!file) throw new Error("say which file");
    console.log(report(readJsonl(file)));
    return;
  }
  if (!argv.includes("--seed")) { console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 15).map((line) => line.replace(/^\/\/ ?/, "")).join("\n")); return; }
  const rows = readJsonl(value("--seed") ?? SEED);
  const model = value("--model");
  if (!argv.includes("--send") || !model) {
    const plan = dryRun(rows);
    console.log(JSON.stringify(plan[0]?.state, null, 2));
    console.log(`\n${plan.length} seed questions, ${plan.filter((item) => !item.delegable).length} not open to the delegate. Nothing was sent. To send them: --model <provider/id> --send, with the user's agreement.`);
    return;
  }
  const [provider, id] = [model.slice(0, model.indexOf("/")), model.slice(model.indexOf("/") + 1)];
  // Only here: Pi's model runtime reads the user's credentials to reach the model's service.
  const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
  const runtime = await ModelRuntime.create();
  const registry = { findOfType: (type, p, m) => runtime.getModelOfType(type, p, m), classify: (found, context, options) => runtime.classify(found, context, options) };
  const judged = await judgeSeed(rows, registry, provider, id);
  const out = value("--out") ?? `delegate-judged-${provider}-${id.replace(/[^\w.-]/g, "_")}.jsonl`;
  writeFileSync(out, judged.map((item) => JSON.stringify(item)).join("\n") + "\n");
  console.log(report(judged));
  console.log(`\nWritten to ${out}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
