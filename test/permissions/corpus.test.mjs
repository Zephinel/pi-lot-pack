// Decision corpus: the product specification for evaluate(). Fails until phase 1 delivers the core.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// decisions.jsonl is the specification; everyday.jsonl is the regression gate for ordinary work:
// a change that turns one of its allows into a question or a refusal must be explained.
// scope-table.jsonl holds a case for each row of the table of what each scope remembers,
// with the user rules and temporary folders each case carries.
// contracts.jsonl holds the contract matrix of the mutation run: each entry of a table the decision depends on,
// written out on its own, with a near-neighbour control, and the user rules of each decision on each shape of line.
const cases = ["decisions.jsonl", "everyday.jsonl", "scope-table.jsonl", "contracts.jsonl"].flatMap((file) =>
  readFileSync(new URL(`./corpus/${file}`, import.meta.url), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)));

test("corpus is well-formed", () => {
  const ids = new Set();
  for (const item of cases) {
    assert.ok(!ids.has(item.id), `duplicate id ${item.id}`);
    ids.add(item.id);
    for (const level of ["relaxed", "balanced", "strict"]) {
      assert.match(item.expect[level], /^(allow|ask|confirm|deny)$/, `${item.id} ${level}`);
    }
    // Strict never prompts.
    assert.match(item.expect.strict, /^(allow|deny)$/, `${item.id} strict must not prompt`);
  }
});

const fixture = await import("./support/corpus-fixture.mjs").catch((error) => ({ missing: error }));

for (const item of cases) {
  for (const level of ["relaxed", "balanced", "strict"]) {
    test(`${item.id} ${level}: ${item.tool} ${JSON.stringify(item.input).slice(0, 80)}`, () => {
      assert.ok(!fixture.missing, String(fixture.missing));
      const decision = fixture.evaluateCorpusCase(item, level);
      assert.equal(decision.kind, item.expect[level], `${decision.reason}: ${decision.detail}`);
      // What a question offers to remember, and that no "runs the command after it" option comes.
      if (item.suggest && decision.kind === "ask") assert.deepEqual(decision.suggestion?.prefix, item.suggest, JSON.stringify(decision.suggestion));
      if (item.noWrapper) assert.ok(!decision.alternatives?.some((alternative) => alternative.kind === "wrapper"), JSON.stringify(decision.alternatives));
    });
  }
}

// You Shall Pass over the whole corpus: nothing is asked; a refusal comes only from the user's own rules, and each of
// those that Balanced shows still holds.
test("You Shall Pass: every corpus case runs, but what the user's own rules refuse", () => {
  assert.ok(!fixture.missing, String(fixture.missing));
  let refused = 0;
  for (const item of cases) {
    const decision = fixture.evaluateCorpusCase(item, "pass");
    const balanced = fixture.evaluateCorpusCase(item, "balanced");
    assert.match(decision.kind, /^(allow|deny)$/, item.id);
    // A case may say what You Shall Pass does: a search it cannot list is refused, with why.
    if (item.expect.pass) assert.equal(decision.kind, item.expect.pass, `${item.id}: ${decision.reason}`);
    if (decision.kind === "deny") { refused++; assert.ok(decision.reason === "user-deny-rule" || (item.expect.pass === "deny" && decision.reason === "unseen-search"), `${item.id}: ${decision.detail}`); }
    else assert.equal(decision.reason, "pass-mode", item.id);
    if (balanced.kind === "deny" && balanced.reason === "user-deny-rule") assert.equal(decision.kind, "deny", item.id);
  }
  assert.ok(refused > 0, "the corpus holds refusals of the user's");
});
