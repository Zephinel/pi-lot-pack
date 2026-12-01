// What a line with runners does (its facts), as a class (four cases of it were found one by one: paths lost
// where two decisions met, then the network, then facts hanging on the order of the parts, then on nesting). Properties
// over generated lines, not one case each: the order of independent parts and the listed runners a part is run through
// change nothing of what the line does; a guess counts only where it is why the line is asked or refused.
import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluateCorpusCase } from "./support/corpus-fixture.mjs";

const judge = (command, rules, level) => evaluateCorpusCase({ tool: "bash", dir: "read-and-change", input: { command }, ...(rules ? { rules } : {}) }, level);
const did = (decision) => ({
  network: decision.facts.network,
  paths: decision.facts.paths.map((path) => [path.access, path.resolved, path.zone, path.guessed ? "guessed" : "", path.unsure ? "unsure" : "", path.removes ? "removes" : "", path.shared ? "shared" : ""].join(" ")).sort(),
});

// Parts that change no shell state: certain ones, listed runners, and unknown programs running something (a guess).
const PARTS = [
  "caffeinate curl https://example.org", "caffeinate cat /work/Outside/a.txt", "todo cat ~/.ssh/id_rsa", "caffeinate git push",
  "git status", "git push", "curl https://example.org", "cat /work/Outside/a.txt", "npx tsx /work/Outside/check.ts", "ls", "touch a.txt", "rm -rf src",
];
const RULES = [undefined, [{ prefix: ["git", "status"], decision: "deny" }], [{ prefix: ["git", "status"], decision: "ask" }], [{ prefix: ["curl"], decision: "deny" }], [{ prefix: ["touch"], decision: "deny" }], [{ prefix: ["cat"], decision: "allow" }]];
const LEVELS = ["relaxed", "balanced", "strict"];
// A part run through listed runners, also inside an unknown program: what it does is the same.
const WRAPS = [(part) => `rtk ${part}`, (part) => `rtk rtk ${part}`, (part) => (part.startsWith("caffeinate ") ? `caffeinate rtk ${part.slice("caffeinate ".length)}` : `rtk ${part}`)];

test("The order of independent parts changes neither the decision nor what the line does", () => {
  const wrong = [];
  for (const level of LEVELS) for (const rules of RULES) for (const first of PARTS) for (const second of PARTS) {
    if (first >= second) continue;
    const one = judge(`${first}; ${second}`, rules, level), other = judge(`${second}; ${first}`, rules, level);
    if (one.kind !== other.kind || JSON.stringify(did(one)) !== JSON.stringify(did(other))) wrong.push(`${level} ${JSON.stringify(rules)} ${first}; ${second}`);
  }
  assert.deepEqual(wrong.slice(0, 5), []);
});

test("Running a part through listed runners, at any depth and under an unknown program, does not change what the line does", () => {
  const wrong = [];
  for (const level of LEVELS) for (const rules of RULES) for (const first of PARTS) for (const second of PARTS) {
    if (first === second) continue;
    const plain = did(judge(`${first}; ${second}`, rules, level));
    for (const wrap of WRAPS) {
      const line = `${wrap(first)}; ${second}`;
      if (JSON.stringify(did(judge(line, rules, level))) !== JSON.stringify(plain)) wrong.push(`${level} ${JSON.stringify(rules)} ${line}`);
    }
  }
  assert.deepEqual(wrong.slice(0, 5), []);
});

test("A guess that loses is not the line's at any depth; a certain fact stays beside a refusal; a guessed refusal is a question before strict refuses it", () => {
  for (const line of ["caffeinate curl https://example.org; rm -rf src", "rtk caffeinate curl https://example.org; rm -rf src", "rtk rtk caffeinate curl https://example.org; rm -rf src"]) {
    const decision = judge(line, undefined, "balanced");
    assert.deepEqual([decision.kind, decision.facts.network], ["confirm", false], line);
  }
  const denied = judge("rtk caffeinate curl https://example.org; rtk curl https://example.org", [{ prefix: ["curl"], decision: "deny" }], "balanced");
  assert.deepEqual([denied.kind, denied.facts.network], ["deny", true]);
  // `caffeinate git push` under a deny rule for the push: asked once at balanced, refused at strict, with its network.
  for (const [level, kind] of [["balanced", "ask"], ["strict", "deny"]]) {
    const decision = judge("rtk caffeinate git push", [{ prefix: ["git", "push"], decision: "deny" }], level);
    assert.deepEqual([decision.kind, decision.facts.network], [kind, true], level);
  }
});
