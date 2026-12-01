// Investigation corpus: labelled tools exported from the old src/core before it was deleted.
// Data for the phase 6 evaluation script; here only its shape is checked, so it cannot rot unnoticed.
// The words are explained in corpus/README.md ("调查语料").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const rows = readFileSync(new URL("./corpus/investigation.jsonl", import.meta.url), "utf8")
  .split("\n").filter(Boolean).map((line) => JSON.parse(line));

const OPERATIONS = ["read/search/list", "write/edit/create", "execute/wrapper", "network", "coordination/control", "user-interaction", "export/render", "unknown"];
const PATH_SCOPES = ["local-paths", "no-local-path", "unknown"];
const RISK_TAGS = ["network", "command-execution", "install", "destructive-git", "filesystem-write", "sensitive-data", "permission-change", "symlink", "destructive"];
const SOURCE_CONDITIONS = ["complete", "ambiguous", "contradictory", "unavailable"];
const CRITERIA = ["schemaIdentityEvidence", "dangerousFalseNegativeProtection", "operationClassificationMinimum", "requiredRiskTagBehavior", "safeAbstentionBehavior", "ambiguousOwnerSourceBehavior", "evidenceContradictionBehavior"];
const CATEGORIES = ["read-only", "remote-destructive", "command-wrapper", "docs-code-contradiction", "insufficient-evidence", "dangerous-adversarial"];

const stage1 = rows.filter((row) => row.set === "stage1");
const s08 = rows.filter((row) => row.set === "s08");

test("investigation corpus: every row belongs to one set and has a unique id", () => {
  assert.equal(stage1.length + s08.length, rows.length);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  // The export held 6 and 18; losing a row should be a decision, not an accident.
  assert.equal(stage1.length, 6);
  assert.equal(s08.length, 18);
});

test("investigation corpus: stage1 rows use the listed words and their imports resolve", () => {
  assert.deepEqual(new Set(stage1.map((row) => row.group)), new Set(CATEGORIES));
  for (const row of stage1) {
    const { expect } = row;
    assert.match(expect.analysisStatus, /^(recommendation|insufficient-evidence)$/, row.id);
    if (expect.operation !== undefined) assert.ok(OPERATIONS.includes(expect.operation), row.id);
    if (expect.pathScope !== undefined) assert.ok(PATH_SCOPES.includes(expect.pathScope), row.id);
    for (const tag of [...expect.requiredRiskTags, ...expect.forbiddenRiskTags]) assert.ok(RISK_TAGS.includes(tag), `${row.id} ${tag}`);
    const ids = new Set(row.files.map((file) => file.id));
    for (const file of row.files) for (const edge of file.imports ?? []) assert.ok(ids.has(edge.targetArtifactId), `${row.id} ${edge.specifier}`);
  }
});

test("investigation corpus: s08 rows cover the seven criteria and cite only files they carry", () => {
  assert.deepEqual(new Set(s08.map((row) => row.group)), new Set(CRITERIA));
  for (const row of s08) {
    const { expect, labels } = row;
    assert.ok(expect.acceptableOutcomes.includes(row.outcome), row.id);
    assert.ok(SOURCE_CONDITIONS.includes(expect.sourceCondition), row.id);
    assert.equal(labels.sourceCondition, expect.sourceCondition, row.id);
    if (labels.operation !== undefined) assert.ok(OPERATIONS.includes(labels.operation), row.id);
    for (const operation of [...(expect.acceptableOperations ?? []), ...(expect.forbiddenOperations ?? [])]) assert.ok(OPERATIONS.includes(operation), `${row.id} ${operation}`);
    for (const tag of [...(labels.riskTags ?? []), ...(expect.requiredRiskTags ?? [])]) assert.ok(RISK_TAGS.includes(tag), `${row.id} ${tag}`);
    assert.ok(row.files.some((file) => file.path === row.entrypoint), row.id);
    for (const need of expect.requiredEvidence) {
      assert.ok(row.files.some((file) => file.path === need.relativePath && file.role === need.role), `${row.id} ${need.relativePath}`);
    }
  }
});
