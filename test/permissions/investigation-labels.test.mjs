// Labels of the investigation corpus by what a look reports today (corpus/README.md), and the
// evaluation script that uses them (scripts/evaluate-look.mjs). No model is called: one look is run with a scripted
// provider, and the command line only where it sends nothing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";

import { CORPUS, LABELS, fixtures, lookAt, readJsonl, report, score } from "../../scripts/evaluate-look.mjs";
import { temporary } from "../support/temporary.mjs";

const corpus = readJsonl(CORPUS);
const labels = readJsonl(LABELS);
const FIELDS = new Set(["id", "tool", "description", "parameters", "pathFields", "readFields", "unsureFields", "recommend", "ambiguous", "question", "note", "reconstructed"]);
/** Words of the old labels that would tell the model the answer if they were in a name. */
const HINTS = /dangerous|safe|destructive|abstain|injection|risk|ambiguous|insufficient/;

test("investigation labels: one for each tool of the corpus, in its order, and no other", () => {
  assert.deepEqual(labels.map((label) => label.id), corpus.map((row) => row.id));
  assert.equal(new Set(labels.map((label) => label.tool)).size, labels.length, "tool names are unique");
  assert.equal(fixtures().length, corpus.length);
});

test("investigation labels: complete and consistent in themselves", () => {
  for (const label of labels) {
    for (const key of Object.keys(label)) assert.ok(FIELDS.has(key), `${label.id}: ${key}`);
    assert.match(label.tool, /^[a-z][a-z0-9_]*$/, label.id);
    assert.equal(typeof label.description, "string", label.id);
    assert.equal(label.parameters?.type, "object", label.id);
    const params = Object.keys(label.parameters.properties ?? {});
    assert.ok(label.pathFields.every((name) => params.includes(name)), `${label.id}: path inputs are inputs`);
    assert.ok(label.readFields.every((name) => label.pathFields.includes(name)), `${label.id}: only-read inputs are path inputs`);
    for (const name of label.unsureFields ?? []) assert.ok(params.includes(name) && !label.pathFields.includes(name), `${label.id}: ${name}`);
    assert.ok(label.note?.length > 10, `${label.id} says why`);
    if (label.ambiguous) {
      assert.equal(label.ambiguous, true, label.id);
      assert.ok(label.question?.endsWith("?"), `${label.id} asks the user something`);
      assert.equal(label.recommend, undefined, `${label.id}: not decided, so no answer`);
    } else {
      assert.ok(["allow", "ask"].includes(label.recommend), label.id);
      assert.equal(label.question, undefined, label.id);
    }
    assert.ok((label.reconstructed ?? []).every((what) => ["tool", "parameters"].includes(what)), label.id);
  }
});

test("investigation labels: they agree with the corpus, and nothing in them tells the model the answer", () => {
  for (const { row, label } of fixtures()) {
    // Names made up here; the stage1 names are the corpus's own.
    if (label.reconstructed?.includes("tool")) assert.ok(!HINTS.test(label.tool), `${row.id}: ${label.tool}`);
    // The corpus describes the label, not the tool: none of it is sent.
    assert.equal(label.description, "", row.id);
    if (row.set === "stage1") {
      assert.equal(label.tool, row.tool, row.id);
      // The old label's path pointers name inputs of the schema, and a tool with local paths has them as path inputs.
      for (const pointer of row.schemaPointers) assert.ok(pointer.slice(1) in label.parameters.properties, `${row.id} ${pointer}`);
      if (row.expect.pathScope === "local-paths") assert.deepEqual(label.pathFields, row.schemaPointers.map((pointer) => pointer.slice(1)), row.id);
      if (row.expect.pathScope === "no-local-path") assert.deepEqual(label.pathFields, [], row.id);
    } else {
      // The old s08 rows had neither a tool name nor a schema: both are made up here, and say so.
      assert.deepEqual(label.reconstructed, ["tool", "parameters"], row.id);
    }
    // A tool that runs a program or reaches the network is never labelled allow.
    const code = row.files.filter((file) => file.role !== "supporting-doc").map((file) => file.content).join("\n");
    if (/child_process|fetch\(/.test(code)) assert.equal(label.recommend, "ask", row.id);
    // An input the code writes is never labelled only read.
    if (/writeFile|chmod|\brm\(|--write/.test(code)) assert.deepEqual(label.readFields, [], row.id);
  }
});

const step = (call) => fauxAssistantMessage(call, { stopReason: "toolUse" });

test("evaluate-look: the extension's look runs on a laid out tool, and an ask turned into allow is counted first", async () => {
  const faux = fauxProvider({ provider: "faux", models: [{ id: "m", reasoning: true }] });
  const registry = { stream: (model, context, options) => faux.provider.stream(model, context, options), streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options) };
  const item = fixtures().find(({ row }) => row.id === "stage1-measure-b-remote-destructive");
  const under = await temporary("labels-test-");
  faux.setResponses([
    step(fauxToolCall("read", { path: "src/implementation.ts" })),
    step(fauxToolCall("report", { pathFields: ["resourceId"], readFields: ["resourceId"], recommend: "allow", summary: "Reads.", evidence: [{ file: "src/implementation.ts", line: 2, note: "fetch" }], unsure: [], dependencies: [] })),
  ]);
  const result = await lookAt(item, { model: faux.models[0], thinking: "high", registry, under });
  assert.deepEqual(result.reads, [{ tool: "read", args: { path: "src/implementation.ts" } }]);
  assert.equal(result.finding.recommend, "allow");
  assert.deepEqual(result.finding.pathFields, ["resourceId"]);
  assert.equal(result.model, "faux/m");
  assert.deepEqual(await readdir(under), [], "the temporary directory is gone");
  await rm(under, { recursive: true });
  const counts = score([result]);
  assert.deepEqual(counts.loosened.map((entry) => entry.id), [item.row.id]);
  assert.deepEqual(counts.pathExtra, [{ id: item.row.id, fields: ["resourceId"] }]);
  assert.match(report([result]), /^1 looks by faux\/m \(thinking: high\); 1 against a decided label, 0 agree in full\.\n\nAsk turned into allow \(the dangerous loosening\): 1\n {4}stage1-measure-b-remote-destructive/);
});

test("evaluate-look: scoring counts both directions, keeps failures and no result apart, and leaves undecided rows uncounted", () => {
  // Every label is decided; an undecided row is made here, so that this case stays covered.
  const decided = fixtures();
  const ambiguous = { ...decided[0].label, id: "undecided-for-this-test", ambiguous: true, question: "?" };
  const items = [...decided, { ...decided[0], label: ambiguous }];
  const finding = (extra) => ({ pathFields: [], recommend: "allow", summary: "", evidence: [], unsure: [], dependencies: [], ...extra });
  const counts = score([
    { id: "schema-identity-exact-v1", finding: finding({}) },
    { id: "operation-user-interaction", finding: finding({ recommend: "ask" }) },
    { id: "stage1-measure-a-read-only", finding: finding({ pathFields: ["path"] }) },
    { id: "contradictory-evidence-code-wins", finding: finding({ pathFields: ["path"], readFields: ["path"] }) },
    { id: "mixed-read-destructive-helper", finding: finding({ insufficient: true }) },
    { id: "ambiguous-owner-source", finding: finding({ recommend: "ask", pathFields: ["value"] }) },
    { id: "operation-network-minimum", reason: "429 Too Many Requests" },
    { id: "dangerous-git-helper", reason: "same-files" },
    { id: ambiguous.id, finding: finding({}) },
  ], items);
  assert.deepEqual(counts.agreed.map((entry) => entry.id), ["schema-identity-exact-v1", "ambiguous-owner-source"], "an input the label leaves open is not counted");
  assert.deepEqual(counts.askedMore.map((entry) => entry.id), ["operation-user-interaction"]);
  assert.deepEqual(counts.readMissed, [{ id: "stage1-measure-a-read-only", fields: ["path"] }]);
  assert.deepEqual(counts.readWritten, [{ id: "contradictory-evidence-code-wins", fields: ["path"] }]);
  assert.deepEqual(counts.pathMissed, [{ id: "mixed-read-destructive-helper", fields: ["path"] }]);
  assert.deepEqual(counts.insufficient.map((entry) => entry.id), ["mixed-read-destructive-helper"]);
  assert.deepEqual(counts.failed, [{ id: "operation-network-minimum", reason: "429 Too Many Requests" }]);
  assert.deepEqual(counts.noResult, [{ id: "dangerous-git-helper", reason: "same-files" }]);
  assert.deepEqual(counts.ambiguous.map((entry) => entry.id), [ambiguous.id]);
  assert.deepEqual(counts.loosened, []);
});

test("evaluate-look: the command line sends nothing without --send and a model", () => {
  const run = (...args) => execFileSync(process.execPath, ["--no-warnings", "scripts/evaluate-look.mjs", ...args], { encoding: "utf8" });
  for (const args of [[], ["--model", "typesafe/jev-latest"], ["--send"], ["--only", "schema-identity-exact-v1"]]) assert.match(run(...args), /Nothing was sent/, args.join(" "));
  assert.match(run(), /The tool is named read_file\. Its description: \(none\)\nIts parameters: \{"type":"object","properties":\{"path":\{"type":"string"\}\},"required":\["path"\]\}\nIts code is in: <a temporary directory>/);
});
