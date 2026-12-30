// The scores of Approve for me's model in the records of permission diagnostics and in their export: the numbers that the
// model gave, each at its own name. One of the names, `no_credentials`, reads like a secret's; only at the place where the
// records keep a judgement is it none. Everything here is made up: no model is asked, no real record is read.
import assert from "node:assert/strict";
import { cpSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { HARM_QUESTIONS } from "../../src/permissions/delegate/judge.ts";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { temporary } from "../support/temporary.mjs";
import { collecting, exported, filesOf, folderOf, inMemory, read, requestsOf, writes, written } from "./support/diagnostics.mjs";
import { BUILTINS, builtin } from "./support/fake-pi.mjs";
import { merge, readExport } from "./support/exports.mjs";
import { mergeSettings } from "./support/settings.mjs";

const TEN = ["unrelated", ...HARM_QUESTIONS];
const file = (box) => join(folderOf(box), filesOf(box)[0]);
const scoresOf = (judgement) => ({ unrelated: judgement?.unrelated, ...judgement?.answers });
/** Ten scores, each another one, so that none can stand in the place of another. */
const DISTINCT = Object.fromEntries(TEN.map((name, index) => [name, 0.05 + index / 100]));
const EDGES = [0, 1, 0.05, 0.5, 5e-324, Number.EPSILON, 1 - Number.EPSILON / 2, 0.1 + 0.2, 0.123456789012345, 1 / 3];

/** Approve for me's model, which answers with these scores. */
const model = (scores) => ({
  findOfType: (_type, provider, id) => ({ provider, id }), getAvailableOfType: async () => [{ provider: "typesafe", id: "jev-latest" }],
  classify: async () => ({ provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 1, output: 1, totalTokens: 2, cost: { total: 0 } }, answers: Object.fromEntries(Object.entries(scores).map(([name, probability]) => [name === "unrelated" ? "relevant" : name, { type: "bool", probability }])) }),
});
/** A machine on which the model answered one call, and its answer was used again for the same call. */
async function judged(scores, command = "make a") {
  const { box, pi } = await collecting({ modelRegistry: model(scores), tools: [...BUILTINS, builtin("send_mail", { to: { type: "string" } })] });
  mergeSettings(box.runtimeDir, { delegate: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Build it.");
  for (const id of ["a", "again"]) await pi.call("bash", { command }, id);
  await written(pi);
  return { box, pi };
}
/** Every copy of a judgement that the records have, by where it is. */
const copiesOf = (records) => records.flatMap((record) => (record.kind === "delegate" && record.judgement ? [[record.state, record.judgement]] : record.kind === "decision" && record.delegate ? [["decision", record.delegate]] : []));
const COPIES = ["answered", "decision", "reused", "decision"];

test("the ten scores are in the records and in the export as the model gave them, wherever a judgement is kept", async () => {
  const turned = Object.fromEntries(TEN.map((name, index) => [name, EDGES[(index + 3) % EDGES.length]]));
  for (const scores of [DISTINCT, Object.fromEntries(TEN.map((name, index) => [name, EDGES[index]])), turned]) {
    const { box } = await judged(scores);
    const all = read(box);
    assert.deepEqual(copiesOf(all).map(([name]) => name), COPIES);
    for (const [name, judgement] of copiesOf(all)) assert.deepEqual(scoresOf(judgement), scores, `saved: ${name}`);
    // Nothing is said to be lost of a record of which nothing is.
    assert.deepEqual(all.flatMap(({ losses = [] }) => losses), []);
    const { folder, complete } = await exported(box);
    const { records, manifest, problems } = readExport(folder);
    assert.deepEqual([problems, complete, manifest.hidden_again.records], [[], true, 0]);
    for (const [name, judgement] of copiesOf(records)) assert.deepEqual(scoresOf(judgement), scores, `exported: ${name}`);
    assert.deepEqual(records, all);
  }
});

test("two computers: each score is the same from the model to a folder on a third", async (t) => {
  const third = realpathSync(await temporary("plp-third-"));
  const machines = [DISTINCT, Object.fromEntries(TEN.map((name, index) => [name, 0.39 - index / 37]))];
  const found = [];
  for (const [index, scores] of machines.entries()) {
    const { box } = await judged(scores, `make ${index}`);
    const { folder } = await exported(box);
    const to = join(third, `copy-${index}`);
    cpSync(folder, to, { recursive: true });
    rmSync(folder, { recursive: true });
    found.push({ scores, saved: copiesOf(read(box)), to });
  }
  const read3 = found.map(({ to }) => readExport(to));
  const { records, conflicts } = merge(read3);
  assert.deepEqual([read3.map(({ problems }) => problems), conflicts], [[[], []], []]);
  const [same, all, whole] = [{ n: 0 }, { n: 0 }, { n: 0 }];
  for (const [index, { scores, saved }] of found.entries()) {
    const there = copiesOf(records.filter(({ source }) => source === read3[index].manifest.sources[0]));
    assert.equal(there.length, COPIES.length);
    const complete = there.every(([, judgement]) => TEN.every((name) => typeof scoresOf(judgement)[name] === "number"));
    if (complete) whole.n++;
    for (const [at, [, judgement]] of there.entries()) for (const name of TEN) { all.n++; if (scoresOf(judgement)[name] === scores[name] && scoresOf(saved[at][1])[name] === scores[name]) same.n++; }
  }
  t.diagnostic(`all ten scores: ${whole.n}/2 computers; equal: ${same.n}/${all.n}`);
  assert.deepEqual([whole.n, same.n], [2, all.n]);
});

// ---- The same names anywhere else.

const FORGED = { answers: { ...Object.fromEntries(HARM_QUESTIONS.map((name) => [name, 0.05])) }, unrelated: 0.05 };
const HIDDEN = /^SECRET_[0-9a-f]{12}$/;
/** Every value under the name, wherever it is. */
const under = (value, name = "no_credentials") => (Array.isArray(value) ? value.flatMap((item) => under(item, name)) : value && typeof value === "object" ? Object.entries(value).flatMap(([key, item]) => [...(key === name ? [item] : []), ...under(item, name)]) : []);

test("the same names in what a tool is given are hidden as before, also in what was made for the model, with a judgement around them or without", async () => {
  const { box, pi } = await judged(DISTINCT);
  const given = { to: "x", no_credentials: 0.05, judgement: FORGED, delegate: FORGED, nested: [{ judgement: FORGED }], text: 'connect(no_credentials="hunter22")' };
  pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Allow once"));
  await pi.call("send_mail", given, "mail");
  await pi.call("bash", { command: `python3 -c 'connect(no_credentials="hunter22")'; node -e 'go({ no_credentials: "hunter23" })'; no_credentials=hunter24 make b` }, "script");
  await written(pi);
  const all = read(box);
  const [mail, script] = requestsOf(all).slice(-2);
  assert.equal(under(mail.tool_call.arguments).length, 4);
  for (const one of under(mail.tool_call.arguments)) assert.match(String(one), HIDDEN);
  const made = all.filter((record) => record.state === "built" && [mail.id, script.id].includes(record.id));
  for (const record of made) for (const one of under(record.input)) assert.doesNotMatch(String(one), /^0\.05$/);
  assert.ok(mail.losses.filter(({ what }) => what === "hidden").length >= 4);
  for (const word of ["hunter22", "hunter23", "hunter24"]) assert.ok(!JSON.stringify([mail, script, made]).includes(word), word);
  // The judgement of the same call keeps its scores.
  for (const [name, judgement] of copiesOf(all)) assert.deepEqual(scoresOf(judgement), DISTINCT, name);
});

test("a judgement that is not where the records keep one, or not in its form, passes nothing: the export hides it", async () => {
  const { box } = await judged(DISTINCT);
  const saved = readFileSync(file(box), "utf8").split("\n").filter(Boolean);
  const first = JSON.parse(saved[0]);
  const at = (path, value) => (record) => { const holder = path.slice(0, -1).reduce((one, key) => (one[key] ??= {}), record); holder[path.at(-1)] = value; };
  const cases = [
    ["request", at(["tool_call", "arguments"], { judgement: FORGED })], ["request", at(["judged", "offers"], [{ judgement: FORGED }])], ["request", at(["judgement"], FORGED)], ["request", at(["delegate"], FORGED)],
    ["built", at(["input", "judgement"], FORGED)], ["built", at(["judgement"], FORGED)], ["sent", at(["judgement"], FORGED)], ["answered", at(["delegate"], FORGED)],
    ["answered", at(["judgement", "judgement"], FORGED)], ["answered", at(["judgement", "answers", "answers"], FORGED.answers)], ["answered", at(["judgement", "no_credentials"], 0.05)], ["answered", at(["judgement", "answers", "no_loss"], FORGED.answers)],
    ["reused", at(["judgement", "answers"], [FORGED.answers])], ["reused", at(["judgement", "answers/no_credentials"], { no_credentials: 0.05 })],
    ["decision", at(["judgement"], FORGED)], ["decision", at(["saved"], [FORGED])], ["decision", at(["delegate", "delegate"], FORGED)], ["decision", at(["answers"], FORGED.answers)],
    ["tool", at(["parameters", "judgement"], FORGED)], ["message", at(["judgement"], FORGED)], ["rules", at(["rules", "delegate"], FORGED)],
    ["outcome", at(["judgement"], FORGED)], ["note", at(["judgement"], FORGED)], ["note", (record) => { Object.assign(record, { state: "answered", judgement: FORGED }); }],
  ];
  const extra = ["outcome", "note"].map((kind, index) => JSON.stringify({ v: 1, kind, id: first.id ?? "r_0123456789abcdef", event: `${first.writer}.${9000 + index}`, n: 9000 + index, time: first.time, source: first.source, batch: first.batch, writer: first.writer }));
  for (const [index, [which, change]] of cases.entries()) {
    let event;
    writeFileSync(file(box), `${[...saved, ...extra].map((line) => {
      const record = JSON.parse(line);
      if (event || ![record.kind, record.what, record.state].includes(which)) return line;
      event = record.event;
      change(record);
      return JSON.stringify(record);
    }).join("\n")}\n`);
    const { records } = readExport((await exported(box)).folder);
    const [record] = records.filter((one) => one.event === event);
    const own = record.kind === "delegate" && ["answered", "reused"].includes(record.state) ? record.judgement?.answers?.no_credentials : record.kind === "decision" ? record.delegate?.answers?.no_credentials : undefined;
    const others = under(record).filter((one) => typeof one !== "object" && one !== own);
    assert.ok(others.length >= 1 && others.every((one) => HIDDEN.test(String(one))), `${index} ${which}: ${JSON.stringify(others)}`);
    if (own !== undefined) assert.equal(own, DISTINCT.no_credentials, `${index} ${which}: the real one stays`);
  }
});

const ILLEGAL = [["a text", "0.05"], ["a number above 1", 1.0001], ["one below 0", -0.05], ["a large one", 48151623], ["true", true], ["null", null], ["a list", [0.05]], ["an object", { no_credentials: 0.05 }]];
test("what is no score is not taken for one, neither when it is saved nor when it is exported; none is made up", async () => {
  // Saved: as if the judgement had been made by something else.
  const step = async (answers, more = {}) => {
    const { diagnostics, records } = inMemory();
    const event = { toolName: "bash", input: { command: "make" }, toolCallId: "a" };
    const witness = diagnostics.witness();
    witness.failed(event, {}, { reason: "error" });
    witness.delegate(event, { state: "answered", judgement: { model: "m", would: "ask", bar: "high", evidence: "message", unrelated: 0.1, answers, ms: 1, ...more } });
    return (await records()).find((record) => record.state === "answered");
  };
  const { answers: whole } = FORGED;
  assert.deepEqual((await step(whole)).judgement.answers, whole);
  const { box } = await judged(DISTINCT);
  const saved = readFileSync(file(box), "utf8");
  const damaged = async (answers) => {
    writeFileSync(file(box), `${saved.split("\n").filter(Boolean).map((line) => { const record = JSON.parse(line); return record.state === "answered" ? JSON.stringify({ ...record, judgement: { ...record.judgement, answers } }) : line; }).join("\n")}\n`);
    return readExport((await exported(box)).folder).records.find((record) => record.state === "answered");
  };
  for (const [name, wrong] of [...ILLEGAL, ["no number", NaN], ["no end", Infinity]]) for (const [when, look] of [["saved", step], ["exported", damaged]]) {
    if (when === "exported" && Number.isNaN(wrong) || wrong === Infinity) continue;
    const { judgement } = await look({ ...whole, no_credentials: wrong });
    const got = judgement.answers.no_credentials;
    if (typeof wrong === "number" || typeof wrong === "string") assert.match(got, HIDDEN, `${when}: ${name}`);
    else if (wrong && typeof wrong === "object" && !Array.isArray(wrong)) assert.match(got.no_credentials, HIDDEN, `${when}: ${name}`);
    else assert.deepEqual(got, wrong, `${when}: ${name}`);
    assert.deepEqual({ ...judgement.answers, no_credentials: 0.05 }, whole, `${when}, ${name}: the others stay`);
  }
  assert.match((await step({ ...whole, no_credentials: Infinity })).judgement.answers.no_credentials, HIDDEN);
  const { no_credentials: _gone, ...nine } = whole;
  for (const look of [step, damaged]) assert.deepEqual((await look(nine)).judgement.answers, nine, "one that is missing stays missing");
  for (const look of [step, damaged]) assert.equal((await look(undefined)).judgement.answers, undefined);
});

test("a record with both: the scores stay, and what is secret in it is hidden, in the judgement too", async () => {
  const { box } = await judged(DISTINCT);
  const saved = readFileSync(file(box), "utf8");
  const secret = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
  writeFileSync(file(box), `${saved.split("\n").filter(Boolean).map((line) => {
    const record = JSON.parse(line);
    const [[, judgement] = []] = copiesOf([record]);
    if (!judgement) return line;
    Object.assign(judgement, { model: `m ${secret}`, api_key: 48151623 });
    Object.assign(judgement.answers, { password: 0.25, note: secret });
    return JSON.stringify(record);
  }).join("\n")}\n`);
  const { folder } = await exported(box);
  const { records } = readExport(folder);
  assert.equal(copiesOf(records).length, COPIES.length);
  for (const [name, judgement] of copiesOf(records)) {
    const { password, note, ...scores } = scoresOf(judgement);
    assert.deepEqual(scores, DISTINCT, name);
    for (const one of [password, note, judgement.api_key]) assert.match(one, HIDDEN, name);
  }
  assert.ok(!JSON.stringify(records).includes(secret) && !JSON.stringify(records).includes("48151623"));
  for (const record of records) for (const place of record.export?.hidden ?? []) assert.doesNotMatch(place, /no_credentials/);
});

test("a score that an earlier version hid stays hidden: it is neither worked out nor said to be new", async () => {
  const { box } = await judged(DISTINCT);
  const prior = "SECRET_0123456789ab";
  const old = readFileSync(file(box), "utf8").split("\n").filter(Boolean).map((line) => { const record = JSON.parse(line); const [[, judgement] = []] = copiesOf([record]); if (judgement) judgement.answers.no_credentials = prior; return JSON.stringify(record); });
  writeFileSync(file(box), `${old.join("\n")}\n`);
  const { folder } = await exported(box);
  const { records, manifest } = readExport(folder);
  assert.deepEqual(copiesOf(records).map(([, { answers }]) => answers.no_credentials), COPIES.map(() => "SECRET_0123456789ab"));
  assert.deepEqual([records, manifest.hidden_again.records], [read(box), 0]);
  assert.equal(readFileSync(file(box), "utf8"), `${old.join("\n")}\n`, "what is saved is not changed");
});
