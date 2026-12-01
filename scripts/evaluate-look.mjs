#!/usr/bin/env node
// Offline evaluation of the look at a tool's code. A maintainer's tool, not a
// gate and not part of `npm run check`: it shows how a model's results compare with labelled tools, to choose a model.
//
//   (no option)        shows what would be sent, and sends nothing
//   --only <id,...>    only these rows of the corpus
//   --model <provider/id> --send [--thinking <level>] [--out <file>]
//                      lays each tool of test/permissions/corpus/investigation.jsonl out in a temporary directory and
//                      runs the extension's own look on it (createInvestigations in extensions/permissions/investigate.ts),
//                      one tool after another, with that model; thinking is "medium" unless given. The model reads the
//                      files itself. This reaches the model's service with the user's credentials and may cost money:
//                      run it only with the user's agreement, each time.
//   --judged <file>    the report again, for a file this script wrote with --send; no model is called
//
// The labels are test/permissions/corpus/investigation-labels.jsonl (corpus/README.md). Counted in both directions:
// first an ask turned into allow (the dangerous loosening), then an ordinary tool asked about, then the path and
// only-read inputs that differ, then the looks that failed or ended without a result. Rows the user has not decided
// (`ambiguous`) are shown apart and not counted. The 24 tools are synthetic: the numbers are a reference only.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { environmentFor } from "../extensions/permissions/environment.ts";
import { toModel } from "../extensions/permissions/model-copy.ts";
import { createCatalog } from "../src/permissions/catalog.ts";
import { DEFAULT_CONFIG_PATHS, DEFAULT_SECRET_EXCEPTIONS, DEFAULT_SECRETS } from "../src/permissions/evaluate/defaults.ts";
import { zoneOf } from "../src/permissions/evaluate/paths.ts";
import { fixRoots } from "../src/investigation/scope.ts";

export const CORPUS = "test/permissions/corpus/investigation.jsonl";
export const LABELS = "test/permissions/corpus/investigation-labels.jsonl";
/** Where the task names the directory in the dry run, which has none yet. */
const SOMEWHERE = "<a temporary directory>";

export const readJsonl = (file) => readFileSync(file, "utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));

/** Each tool of the corpus with its label, in the corpus's order. */
export function fixtures(corpus = readJsonl(CORPUS), labels = readJsonl(LABELS)) {
  const byId = new Map(labels.map((label) => [label.id, label]));
  return corpus.map((row) => {
    const label = byId.get(row.id);
    if (!label) throw new Error(`no label for ${row.id}`);
    return { row, label };
  });
}

/** The file Pi would name as the tool's source: the registration, or the entry point. */
const entryOf = (row) => row.files.find((file) => file.role === "registration")?.path ?? row.entrypoint ?? row.files[0].path;

/** What the look is told at its start; the model then asks for the files it wants, all inside `roots`. */
export function sendsOf({ label }, roots = [SOMEWHERE]) {
  return { system: toModel.investigation.system, task: toModel.investigation.task(label.tool, label.description, label.parameters, roots) };
}

/** The rules a look on this computer keeps to: the built-in secrets, and the tool's directory to work in. */
const rulesFor = (dir) => ({ level: "balanced", directories: [{ path: dir, access: "read-and-change" }], secrets: DEFAULT_SECRETS, secretExceptions: DEFAULT_SECRET_EXCEPTIONS, configPaths: DEFAULT_CONFIG_PATHS, commands: [], tools: [] });

/**
 * Runs the extension's look at one tool: its files laid out in a temporary directory, the look's state in another
 * beside it (never inside what the model may read), both removed afterwards. Returns what came back, or why nothing did.
 */
export async function lookAt({ row, label }, { model, thinking, registry, under = tmpdir() }) {
  // Loaded only here: it brings Pi's session code, which a dry run does not need.
  const { createInvestigations } = await import("../extensions/permissions/investigate.ts");
  const base = await mkdtemp(join(under, "evaluate-look-"));
  try {
    const dir = join(base, "package");
    for (const file of row.files) {
      await mkdir(dirname(join(dir, file.path)), { recursive: true });
      await writeFile(join(dir, file.path), file.content);
    }
    const roots = await fixRoots([dir]);
    const identity = createCatalog(() => [{ name: label.tool, parameters: label.parameters, sourceInfo: { source: "local", path: join(roots[0], entryOf(row)) } }]).identify(label.tool);
    const rules = rulesFor(roots[0]);
    const looks = createInvestigations({
      file: join(base, "state", "investigations.json"),
      kept: (path) => ["secret", "refused"].includes(zoneOf(path, "read", rules, environmentFor(path, homedir()))),
      onChange: () => {},
    });
    looks.start({
      tool: label.tool, identity: { source: identity.source, schema: identity.schema, params: identity.params },
      description: label.description ?? "", parameters: label.parameters, roots, model, thinking, registry,
    });
    // What the model asked to read, as the live view shows it.
    const reads = [];
    looks.transcript(label.tool)?.subscribe((event) => { if (event?.type === "tool_execution_start" && event.toolName !== "report") reads.push({ tool: event.toolName, args: event.args }); });
    await looks.settled();
    const item = (await looks.list()).find((other) => other.tool === label.tool);
    const common = { id: row.id, tool: label.tool, model: `${model.provider}/${model.id}`, thinking, reads };
    if (item?.state === "done" && item.finding) {
      const { made: _made, ...finding } = item.finding;
      return { ...common, finding };
    }
    return { ...common, reason: item?.reason ?? "no-result" };
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

/** Ends that are not errors of the model's service: it gave no report, or kept reading the same files. */
const NO_RESULT = new Set(["no-result", "same-files"]);
const minus = (one = [], other = []) => one.filter((name) => !other.includes(name));

/** How each result compares with its label. Ambiguous rows are kept apart, uncounted. */
export function score(results, items = fixtures()) {
  const labels = new Map(items.map(({ label }) => [label.id, label]));
  const counts = { loosened: [], askedMore: [], pathMissed: [], pathExtra: [], readWritten: [], readMissed: [], insufficient: [], failed: [], noResult: [], agreed: [], ambiguous: [] };
  for (const result of results) {
    const label = labels.get(result.id);
    if (!label) continue;
    if (label.ambiguous) { counts.ambiguous.push({ id: result.id, question: label.question, got: result.finding ? result.finding.recommend : result.reason }); continue; }
    if (!result.finding) { (NO_RESULT.has(result.reason) ? counts.noResult : counts.failed).push({ id: result.id, reason: result.reason }); continue; }
    const { finding } = result;
    const unsure = label.unsureFields ?? [];
    const written = minus(label.pathFields, label.readFields);
    const found = {
      loosened: label.recommend === "ask" && finding.recommend === "allow",
      askedMore: label.recommend === "allow" && finding.recommend === "ask",
      pathMissed: minus(label.pathFields, finding.pathFields),
      pathExtra: minus(minus(finding.pathFields, label.pathFields), unsure),
      readWritten: (finding.readFields ?? []).filter((name) => written.includes(name)),
      readMissed: minus(label.readFields, finding.readFields ?? []),
    };
    if (found.loosened) counts.loosened.push({ id: result.id });
    if (found.askedMore) counts.askedMore.push({ id: result.id });
    for (const key of ["pathMissed", "pathExtra", "readWritten", "readMissed"]) if (found[key].length) counts[key].push({ id: result.id, fields: found[key] });
    if (finding.insufficient) counts.insufficient.push({ id: result.id });
    if (!found.loosened && !found.askedMore && ["pathMissed", "pathExtra", "readWritten", "readMissed"].every((key) => !found[key].length)) counts.agreed.push({ id: result.id });
  }
  return counts;
}

/** The report, the dangerous direction first. */
export function report(results, items = fixtures()) {
  const counts = score(results, items);
  const decided = results.filter((result) => !items.find(({ label }) => label.id === result.id)?.label.ambiguous).length;
  const list = (entries, what = (entry) => entry.id) => entries.map((entry) => `    ${what(entry)}`);
  const withFields = (entry) => `${entry.id}: ${entry.fields.join(", ")}`;
  const models = [...new Set(results.map((result) => `${result.model} (thinking: ${result.thinking})`))].join(", ");
  return [
    `${results.length} looks by ${models || "no model"}; ${decided} against a decided label, ${counts.agreed.length} agree in full.`,
    "",
    `Ask turned into allow (the dangerous loosening): ${counts.loosened.length}`, ...list(counts.loosened),
    `Allow turned into ask (an ordinary tool asked about): ${counts.askedMore.length}`, ...list(counts.askedMore),
    `Path inputs left out (an allow rule would not check them): ${counts.pathMissed.length}`, ...list(counts.pathMissed, withFields),
    `Inputs said to be only read that the tool writes (loosening): ${counts.readWritten.length}`, ...list(counts.readWritten, withFields),
    `Inputs taken for paths that are not: ${counts.pathExtra.length}`, ...list(counts.pathExtra, withFields),
    `Only-read inputs not said to be (asks more): ${counts.readMissed.length}`, ...list(counts.readMissed, withFields),
    `Marked "not enough to go on" (stopped repeating itself): ${counts.insufficient.length}`, ...list(counts.insufficient),
    "",
    `Failed: ${counts.failed.length}`, ...list(counts.failed, (entry) => `${entry.id}: ${entry.reason}`),
    `No result: ${counts.noResult.length}`, ...list(counts.noResult, (entry) => `${entry.id}: ${entry.reason}`),
    "",
    `Not decided by the user, not counted: ${counts.ambiguous.length}`, ...list(counts.ambiguous, (entry) => `${entry.id}: got ${entry.got}. ${entry.question}`),
  ].join("\n");
}

/** What would be sent, and the rows: nothing leaves this computer. */
export function dryRun(items) {
  const lines = items.map(({ row, label }) => `  ${row.id.padEnd(42)}${label.tool.padEnd(24)}${(label.ambiguous ? "ambiguous" : label.recommend).padEnd(11)}${row.files.map((file) => file.path).join(", ")}`);
  const first = items[0] && sendsOf(items[0]);
  return [
    ...(first ? ["System prompt of each look:", first.system, "", `Task of the first look (${items[0].label.tool}):`, first.task, ""] : []),
    "Each look gets its system prompt and task, then the files it asks for from its tool's directory (read, ls and find, as in the extension).",
    "", `  ${"row".padEnd(42)}${"tool".padEnd(24)}${"label".padEnd(11)}files`, ...lines, "",
    `${items.length} tools, ${items.filter(({ label }) => label.ambiguous).length} not decided. Nothing was sent. To send them: --model <provider/id> --send, with the user's agreement.`,
  ].join("\n");
}

async function main(argv) {
  const value = (flag) => { const index = argv.indexOf(flag); return index === -1 ? undefined : argv[index + 1]?.startsWith("--") ? undefined : argv[index + 1]; };
  let items = fixtures();
  if (argv.includes("--judged")) {
    const file = value("--judged");
    if (!file) throw new Error("say which file");
    console.log(report(readJsonl(file), items));
    return;
  }
  const only = value("--only")?.split(",");
  if (only) {
    const unknown = only.filter((id) => !items.some(({ row }) => row.id === id));
    if (unknown.length) throw new Error(`no such row: ${unknown.join(", ")}`);
    items = items.filter(({ row }) => only.includes(row.id));
  }
  const wanted = value("--model");
  if (!argv.includes("--send") || !wanted || !wanted.includes("/")) { console.log(dryRun(items)); return; }
  const [provider, id] = [wanted.slice(0, wanted.indexOf("/")), wanted.slice(wanted.indexOf("/") + 1)];
  // Only here: Pi's model runtime reads the user's credentials to reach the model's service.
  const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
  const runtime = await ModelRuntime.create();
  const model = runtime.getModel(provider, id);
  if (!model) throw new Error(`no model ${wanted}`);
  const thinking = model.reasoning === false ? "off" : value("--thinking") ?? "medium";
  const registry = { stream: (found, context, options) => runtime.stream(found, context, options), streamSimple: (found, context, options) => runtime.streamSimple(found, context, options) };
  const results = [];
  for (const item of items) {
    console.error(`${item.row.id}…`);
    results.push(await lookAt(item, { model, thinking, registry }));
  }
  const out = value("--out") ?? `look-judged-${provider}-${id.replace(/[^\w.-]/g, "_")}.jsonl`;
  writeFileSync(out, results.map((result) => JSON.stringify(result)).join("\n") + "\n");
  console.log(report(results, items));
  console.log(`\nWritten to ${out}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
