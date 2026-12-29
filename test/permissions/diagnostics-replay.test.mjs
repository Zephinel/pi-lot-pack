// A call judged again from what permission diagnostics kept of it, and nothing else: every case of the corpora, with the
// sandbox and without, goes the whole way through hiding and writing, and comes to the same judgement.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { judgeCall } from "../../src/permissions/verdict.ts";
import { corpusCase, PROJECT } from "./support/corpus-fixture.mjs";
import { again, before, inMemory, requestsOf, saysOf } from "./support/diagnostics.mjs";

const cases = ["decisions", "everyday", "scope-table", "contracts"].flatMap((name) => readFileSync(new URL(`corpus/${name}.jsonl`, import.meta.url), "utf8").split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)));

const OFF = { level: "balanced", own: true, mac: true, enabled: false, live: false, paused: false, holdsAll: true, closesSecrets: false, useInPass: false, folders: false, readOnly: false, listed: false, belowClosed: (path) => path.startsWith("/private.nosync") };
const BOXES = { "no sandbox": OFF, "the sandbox": { ...OFF, enabled: true, live: true }, "a read-only tool set": { ...OFF, enabled: true, live: true, readOnly: { network: false } } };

for (const [name, box] of Object.entries(BOXES)) {
  test(`every corpus case is judged the same from its record alone: ${name}`, async () => {
    const { diagnostics, records } = inMemory();
    const levels = name === "no sandbox" ? ["relaxed", "balanced", "strict", "pass"] : ["balanced"];
    const expected = [];
    for (const level of levels) for (const item of cases) {
      const { call, rules, env, info } = corpusCase(item, level);
      const snapshot = { rules, entries: [], tools: rules.tools, version: expected.length, assignable: [], savedLevel: level, delegate: { bar: "high" } };
      const input = { call, snapshot, env, box: { ...box, level, own: call.tool === "bash" }, occasion: "call", look: () => false, count: () => 3,
        ...(info.builtin ? { identity: { name: call.tool, source: "builtin", schema: "x", params: [], parameters: undefined, builtin: true } } : {}) };
      const event = { toolName: call.tool, input: call.input, toolCallId: item.id };
      const witness = diagnostics.witness();
      const verdict = judgeCall(witness.hear(event, input));
      assert.deepEqual(saysOf(verdict), saysOf(judgeCall(input)), `${item.id}: asking through the record changes nothing`);
      witness.judged(event, { cwd: PROJECT }, input, verdict);
      expected.push([item.id, saysOf(verdict)]);
      if (expected.length % 200 === 0) await diagnostics.flush();
    }
    const all = await records();
    const requests = requestsOf(all);
    assert.equal(requests.length, expected.length, "each call has its record");
    const contexts = new Map(all.filter((record) => record.kind === "context").map((record) => [record.id, record]));
    const wrong = [];
    let sure = 0;
    requests.forEach((request, index) => {
      const [id, says] = expected[index];
      assert.equal(request.call, id);
      assert.deepEqual(before(request), JSON.parse(JSON.stringify(says)), id);
      let now;
      try { now = JSON.stringify(again([contexts.get(request.rules), contexts.get(request.tool)], request)); } catch (error) { now = String(error.message); }
      const same = now === JSON.stringify(before(request));
      const { value } = request.decision_replayable;
      if (value === true) sure++;
      // One that says it can be judged again can be. One with something hidden usually can too, and says that it does not know.
      if (!same && value !== false) wrong.push(`${id} (${value}): ${now.slice(0, 200)} instead of ${JSON.stringify(before(request)).slice(0, 200)}`);
    });
    assert.deepEqual(wrong, []);
    assert.ok(sure > requests.length * 0.9, `${sure} of ${requests.length} say that they can be judged again`);
  });
}
