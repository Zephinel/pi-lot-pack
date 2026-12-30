// What the export of permission diagnostics must not take on trust: values that were not recognized when they were saved,
// lines that are not as they were written, folders that are links, records that name what is not there or have another
// form, and files with no record at all. Everything here is made up, and damaged on purpose.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";

import { diagnosticsText as words } from "../../extensions/permissions/diagnostics-copy.ts";
import { openExport } from "../../extensions/permissions/pages/diagnostics.ts";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { createHider, OURS } from "../../src/permissions/diagnostics/hide.ts";
import { createStatistics, statisticsOf } from "../../src/permissions/diagnostics/statistics.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { temporary } from "../support/temporary.mjs";
import { collecting, exported, filesOf, folderOf, instead, read, requestsOf, treeOf, writes, written } from "./support/diagnostics.mjs";
import { merge, readExport, replay } from "./support/exports.mjs";
import { mergeSettings } from "./support/settings.mjs";

const file = (box, index = 0) => join(folderOf(box), filesOf(box)[index]);
const linesOf = (box) => readFileSync(file(box), "utf8").split("\n").filter(Boolean);
/** Saves the records of a machine again, each as `change` gives it: a record, a line, or nothing. */
const damaged = (box, change) => writeFileSync(file(box), linesOf(box).map((line) => change(JSON.parse(line), line)).filter((made) => made !== undefined).map((made) => `${typeof made === "string" ? made : JSON.stringify(made)}\n`).join(""));
/** All that an export holds, as one text. */
const everythingIn = (folder) => treeOf(folder).filter((name) => /\.\w+$/.test(name) && existsSync(join(folder, name))).map((name) => { try { return readFileSync(join(folder, name), "utf8"); } catch { return ""; } }).join("\n");
const real = async (prefix) => realpathSync(await temporary(prefix));

/** A machine with one call of a user who wrote before it. */
async function one({ messages = ["Look around."], call = ["bash", { command: "git status" }], ...options } = {}) {
  const { box, pi } = await collecting(options);
  for (const message of messages) await writes(pi, message);
  await pi.call(call[0], call[1], "a");
  await written(pi);
  return { box, pi };
}
const MODEL = { findOfType: (_type, provider, id) => ({ provider, id }), getAvailableOfType: async () => [{ provider: "typesafe", id: "jev-latest" }], classify: async () => ({ provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 1, output: 1, totalTokens: 2, cost: { total: 0 } }, answers: Object.fromEntries(["relevant", "no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"].map((key) => [key, { type: "bool", probability: 0.05 }])) }) };
/** A machine on which Approve for me answered two calls, one of them with its earlier answer. */
async function delegated() {
  const { box, pi } = await collecting({ modelRegistry: MODEL });
  mergeSettings(box.runtimeDir, { delegate: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  pi.permissions.rules.checkStale(true);
  await writes(pi, "Build it.");
  await pi.call("bash", { command: "make a" }, "a");
  await pi.call("bash", { command: "make a" }, "again");
  await written(pi);
  return { box, pi };
}

// ---- Values that are secrets.

/** Arguments as a version that recognized less could have saved them, and the values in them that are secrets. */
const GIVEN = [
  [{ argv: ["--token", "hunter-two"] }, ["hunter-two"]],
  [{ argv: ["login", "-password", "hunter-two", "--verbose"] }, ["hunter-two"]],
  [{ nested: [{ args: ["--api-key", "hunter-two"] }] }, ["hunter-two"]],
  [{ argv: ["--pin-token", 48151623] }, ["48151623"]],
  [{ password: 48151623 }, ["48151623"]],
  [{ options: { client_secret: 4815162342108421 } }, ["4815162342108421"]],
  [{ password: 48151623, note: "it is 48151623" }, ["48151623"]],
  [{ note: "it is 48151623", password: 48151623 }, ["48151623"]],
  [{ note: "sk-abc-def" }, ["sk-abc-def"]],
  [{ note: "a1B2c3D4e5F6g7H8i9J0k" }, ["a1B2c3D4e5F6g7H8i9J0k"]],
  [{ password: "hunter-two" }, ["hunter-two"]],
];
/** What looks like it and is none. */
const PLAIN = [
  { argv: ["--token-file", "notes.txt"] }, { argv: ["--verbose", "yes"] }, { count: 48151623 }, { tokens: 4815 }, { path: "/work/a1B2c3D4e5F6g7H8i9J0k/x" }, { password: true, token: null }, { argv: ["--token", "$TOKEN"] },
];

test("what the records hide, the export hides: a value after its option, a number under a secret's name, and one known by its form", async () => {
  const { box } = await one({ call: ["send_mail", { to: "x" }] });
  const saved = readFileSync(file(box), "utf8");
  const wasHidden = (given) => { const hide = createHider("0".repeat(64), { home: "", user: "", host: "" }).record(); return [hide.value("arguments", given), hide.losses.some(({ what }) => what === "hidden")]; };
  for (const [given, secrets] of GIVEN) {
    const name = JSON.stringify(given);
    assert.equal(wasHidden(given)[1], true, `the records hide ${name}`);
    writeFileSync(file(box), saved);
    damaged(box, (record) => (record.kind === "request" ? { ...record, tool_call: { ...record.tool_call, arguments: given } } : record));
    const { folder, complete } = await exported(box);
    const { records, problems, manifest } = readExport(folder);
    assert.deepEqual([problems, complete, manifest.hidden_again.records], [[], true, 1], name);
    for (const secret of secrets) assert.ok(!everythingIn(folder).includes(secret), `${name}: ${secret}`);
    const [request] = requestsOf(records);
    assert.ok(request.export.hidden.length > 0 && request.export.hidden.every((place) => place.startsWith("/tool_call/arguments/")), JSON.stringify(request.export));
    assert.deepEqual([request.operation_evidence_complete.value, request.decision_replayable.value], [false, "unknown"], name);
    assert.deepEqual([request.id, request.event, request.call], [requestsOf(read(box))[0].id, requestsOf(read(box))[0].event, "a"], "what links it stays");
  }
  for (const given of PLAIN) {
    writeFileSync(file(box), saved);
    damaged(box, (record) => (record.kind === "request" ? { ...record, tool_call: { ...record.tool_call, arguments: given } } : record));
    assert.equal(wasHidden(given)[1], false, JSON.stringify(given));
    assert.deepEqual(requestsOf(readExport((await exported(box)).folder).records)[0], requestsOf(read(box))[0], JSON.stringify(given));
  }
});

/** Where records have a value: a number or a text that is it, or a text with it as a word of its own. What is a part of a longer name (`r_4815…`) is that name. */
const having = (records, value) => {
  const found = [];
  const word = new RegExp(`(?<![A-Za-z0-9])${value}(?![A-Za-z0-9])`);
  const walk = (one, at) => {
    if (typeof one === "object" && one !== null) for (const [key, item] of Object.entries(one)) { if (word.test(key)) found.push(`${at}/${key}`); walk(item, `${at}/${key}`); }
    else if ((typeof one === "number" || typeof one === "string") && word.test(String(one))) found.push(at);
  };
  for (const record of records) walk(record, record.kind);
  return found;
};
test("a short number under a secret's name is hidden, and names of records that happen to have its digits are no leak", async () => {
  const { box } = await one({ call: ["send_mail", { to: "x" }] });
  const saved = readFileSync(file(box), "utf8");
  const [{ id }] = requestsOf(read(box)), named = "r_4815481548154815";
  // Every name of the record has the digits: no luck is needed for the two to meet.
  const giving = (given) => { writeFileSync(file(box), saved.replaceAll(id, named)); damaged(box, (record) => (record.kind === "request" ? { ...record, tool_call: { ...record.tool_call, arguments: given } } : record)); };
  giving({ options: { client_secret: 4815 }, note: "the code is 4815." });
  const { folder } = await exported(box);
  const { records } = readExport(folder);
  const [request] = requestsOf(records);
  assert.equal(request.id, named);
  assert.ok(everythingIn(folder).includes("4815"), "a search in the whole text finds the name, though nothing leaked");
  assert.match(request.tool_call.arguments.options.client_secret, OURS);
  assert.deepEqual(request.export.hidden, ["/tool_call/arguments/options/client_secret"]);
  assert.deepEqual([request.operation_evidence_complete.value, request.decision_replayable.value], [false, "unknown"]);
  // So short a number is hidden where its name says what it is, and nowhere else.
  assert.deepEqual(having(records, 4815), ["request/tool_call/arguments/note"]);
  // The same look does find one that is left.
  giving({ options: { count: 4815 } });
  assert.deepEqual(having(readExport((await exported(box)).folder).records, 4815), ["request/tool_call/arguments/options/count"]);
});

test("wherever a record has what was given to a tool, to the rules or by them, a key is known by its form; the names that link records stay", async () => {
  const { box } = await delegated();
  const saved = linesOf(box);
  const [first] = read(box);
  const extra = [["outcome", { id: "r_0123456789abcdef", call: "a" }], ["grant", { added: [], removed: [], rules: "c_0123456789ab", rules_before: "c_0123456789ab" }]]
    .map(([kind, more], index) => JSON.stringify({ v: 1, kind, event: `${first.writer}.${9000 + index}`, n: 9000 + index, time: first.time, source: first.source, batch: first.batch, writer: first.writer, ...more }));
  const secret = "sk-abc-def";
  const places = [
    ["request", ["tool_call", "arguments"]], ["request", ["judged", "offers"]], ["built", ["input"]], ["answered", ["judgement"]], ["decision", ["saved"]], ["decision", ["delegate"]], ["outcome", ["command"]], ["outcome", ["why"]], ["grant", ["added"]], ["grant", ["removed"]],
    ["tool", ["description"]], ["tool", ["parameters"]], ["tool", ["annotations"]], ["tool", ["from"]], ["rules", ["rules", "x"]], ["rules", ["entries"]], ["rules", ["tools"]], ["rules", ["assignable"]],
  ];
  for (const [which, at] of places) {
    const name = `${which} ${at.join("/")}`;
    let put = false;
    writeFileSync(file(box), `${[...saved, ...extra].map((line) => {
      const record = JSON.parse(line);
      if (put || ![record.kind, record.what, record.state].includes(which)) return line;
      put = true;
      at.slice(0, -1).reduce((value, key) => value[key], record)[at.at(-1)] = { note: secret };
      return JSON.stringify(record);
    }).join("\n")}\n`);
    const { folder } = await exported(box);
    assert.ok(put && !everythingIn(folder).includes(secret), name);
    assert.ok(readExport(folder).records.some((record) => record.export?.hidden.includes(`/${at.join("/")}/note`)), name);
  }
  // A secret that is also a part of a record's name.
  const [digits, { id }] = ["48151623", requestsOf(saved.map((line) => JSON.parse(line)))[0]];
  const named = saved.map((line) => line.replaceAll(id, `r_${digits}00000000`)).map((line) => { const record = JSON.parse(line); return JSON.stringify(record.kind === "request" && record.id.includes(digits) ? { ...record, tool_call: { ...record.tool_call, arguments: { password: Number(digits) } } } : record); });
  writeFileSync(file(box), `${named.join("\n")}\n`);
  const linked = readExport((await exported(box)).folder);
  assert.deepEqual([linked.manifest.hidden_again.records, linked.manifest.missing.records, linked.records.filter((record) => record.id === `r_${digits}00000000`).length], [1, 0, named.filter((line) => JSON.parse(line).id === `r_${digits}00000000`).length]);
  // As random as a key: names that Pi gave, and a path that the call is known to use.
  const [call, path] = ["toolu_01A09q90qw90lq917835lq9", "/work/a1B2c3D4e5F6g7H8i9J0k/x"];
  writeFileSync(file(box), `${saved.join("\n")}\n`);
  damaged(box, (record) => (record.kind === "request" ? { ...record, call, leaf: call, session: call, tool_call: { ...record.tool_call, arguments: { target: path }, paths: [{ path, written: path }] } } : record));
  assert.deepEqual(readExport((await exported(box)).folder).records, read(box));
});

test("a value that a line says twice is not in the export: what was looked at is what is written", async () => {
  const { box } = await one({ call: ["send_mail", { to: "x" }] });
  const saved = readFileSync(file(box), "utf8");
  const cases = {
    "a secret under a name that comes again": [(text) => text.replace('"arguments":{"to":"x"}', '"arguments":{"password":"hunter-two","password":"","to":"x"}'), "hunter-two"],
    "all of the arguments again": [(text) => text.replace('"arguments":{"to":"x"}', '"arguments":{"password":"hunter-two"},"arguments":{"to":"x"}'), "hunter-two"],
    "written in another way": [(text) => text.replace('"to":"x"', '"to":"\\u0078"'), "\\u0078"],
  };
  for (const [name, [change, gone]] of Object.entries(cases)) {
    writeFileSync(file(box), change(saved));
    assert.ok(readFileSync(file(box), "utf8").includes(gone), name);
    const { folder, complete } = await exported(box);
    const { records, problems, manifest } = readExport(folder);
    assert.ok(!everythingIn(folder).includes(gone), name);
    assert.deepEqual([problems, complete, manifest.incomplete_because, manifest.not_as_saved], [[], false, ["not-as-saved"], 1], name);
    const [request] = requestsOf(records);
    assert.equal(request.export.rewritten, true, name);
    for (const measure of ["decision_replayable", "authorization_context_complete", "operation_evidence_complete"]) assert.deepEqual([request[measure].value, request[measure].why.at(-1), request.export.recorded[measure].value], [false, "rewritten-in-export", true], `${name}: ${measure}`);
    assert.equal(request.id, requestsOf(read(box))[0].id);
  }
  // Only the line itself: every other one is as it was.
  writeFileSync(file(box), `\ufeff${saved}`);
  const { folder } = await exported(box);
  assert.ok(everythingIn(folder).includes(saved.split("\n").slice(1).join("\n")));
  assert.ok(!everythingIn(folder).includes("\ufeff"));
});

test("what names a line that was not as it was saved is no longer complete; each measure says what it was before all of it", async () => {
  const { box } = await delegated();
  const saved = readFileSync(file(box), "utf8");
  const spaced = (which) => { writeFileSync(file(box), saved); damaged(box, (record, line) => (which(record) ? line.replace(',"time"', ', "time"') : line)); };
  for (const [what, measure, value] of [["rules", "decision_replayable", "unknown"], ["tool", "decision_replayable", "unknown"], ["message", "authorization_context_complete", false]]) {
    spaced((record) => record.what === what);
    const [request] = requestsOf(readExport((await exported(box)).folder).records);
    assert.deepEqual([request[measure].value, request.export], [value, { hidden: [], lowered: [measure], recorded: { [measure]: requestsOf(read(box))[0][measure] } }], what);
  }
  spaced((record) => record.state === "built");
  const sent = readExport((await exported(box)).folder).records.find((record) => record.state === "sent");
  assert.deepEqual([sent.delegate_input_complete.value, sent.export.lowered], [false, ["delegate_input_complete"]]);
  // Hidden, rewritten and with its rules gone, all at once.
  writeFileSync(file(box), saved);
  damaged(box, (record) => (record.what === "rules" ? undefined : record.kind === "request" ? JSON.stringify({ ...record, tool_call: { ...record.tool_call, arguments: { password: 4815 } } }).replace(',"time"', ', "time"') : record));
  const [request] = requestsOf(readExport((await exported(box)).folder).records);
  assert.deepEqual([request.decision_replayable, request.export.recorded.decision_replayable], [{ value: false, why: ["hidden-in-export", "rewritten-in-export", "missing-in-export"], verified: false }, { value: true, why: [], verified: false }]);
});

// ---- Folders that are links.

test("a diagnostics folder that is a link is neither exported nor counted, and what it leads to is not read", async () => {
  const { box, pi } = await one();
  const [root, away] = [folderOf(box), join(await real("plp-away-"), "elsewhere")];
  renameSync(root, away);
  symlinkSync(away, root);
  const { failed, into } = await exported(box);
  assert.deepEqual([failed, treeOf(into)], ["linked", []]);
  await assert.rejects(statisticsOf(root), { name: "Linked" });
  await pi.page("diagnostics", "Statistics");
  assert.equal(pi.ui.notices.at(-1).message, words.statistics.linked);
  rmSync(root);
  writeFileSync(root, "not a folder");
  assert.equal((await exported(box)).failed, "linked");
  // Above it, a link is the user's own way to keep their settings: the same folder, whichever way it is reached.
  rmSync(root);
  renameSync(away, root);
  const [agent, moved] = [dirname(dirname(box.runtimeDir)), join(await real("plp-away-"), "agent")];
  renameSync(agent, moved);
  symlinkSync(moved, agent);
  assert.equal(readExport((await exported(box)).folder).problems.length, 0);
});

test("a folder that becomes a link while it is read: nothing from outside is in the export", async () => {
  const secret = "OUTSIDE THE DIAGNOSTICS";
  const cases = {
    "the diagnostics folder": (box) => folderOf(box),
    "a collection's folder": (box) => dirname(file(box)),
  };
  for (const [name, which] of Object.entries(cases)) for (const when of ["listed", "opened"]) {
    const { box } = await one();
    const [at, away] = [which(box), join(await real("plp-away-"), "other")];
    const data = file(box);
    // As large as the file it takes the place of, and with the same names in it.
    const instance = `${readFileSync(data, "utf8").replaceAll("git status", secret.slice(0, 10))}${secret}`;
    const swap = () => {
      if (existsSync(away)) return;
      renameSync(at, `${at}-own`);
      const place = join(away, data.slice(at.length + 1));
      mkdirSync(dirname(place), { recursive: true });
      writeFileSync(place, instance);
      symlinkSync(away, at);
    };
    const result = when === "listed"
      ? await instead("readdir", (own) => async (path, ...rest) => { const found = await own(path, ...rest); if (/b_[0-9a-f]{16}$/.test(String(path))) swap(); return found; }, () => exported(box))
      : await instead("open", (own) => async (path, ...rest) => { if (String(path).endsWith(basename(data)) && !String(path).includes("-incomplete")) swap(); return own(path, ...rest); }, () => exported(box));
    assert.ok(existsSync(away), `${name}, ${when}: it was changed`);
    assert.deepEqual([result.failed, treeOf(result.into)], ["changed", []], `${name}, ${when}`);
  }
});

test("a collection's folder is another one only while it is read, and itself again at the end: what was in the other is not exported", async () => {
  const { box } = await one();
  const [data, away] = [file(box), await real("plp-away-")];
  const at = dirname(data);
  writeFileSync(join(away, basename(data)), readFileSync(data, "utf8").replaceAll("git status", "git secret"));
  const result = await instead("readdir", (own) => async (path, ...rest) => { const found = await own(path, ...rest); if (String(path) === at) { renameSync(at, `${at}-own`); symlinkSync(away, at); } return found; },
    () => instead("open", (own) => async (path, ...rest) => { if (String(path).endsWith("manifest.json")) { rmSync(at); renameSync(`${at}-own`, at); } return own(path, ...rest); }, () => exported(box)));
  assert.deepEqual([result.failed, treeOf(result.into)], ["changed", []]);
});

test("a file that is changed between the two readings ends the export: what was there would no longer be true", async () => {
  const { box } = await one();
  const result = await instead("statfs", (own) => async (...given) => {
    const lines = readFileSync(file(box), "utf8").split("\n");
    writeFileSync(file(box), lines.map((line) => (line.includes('"what":"rules"') ? " ".repeat(Buffer.byteLength(line)) : line)).join("\n"));
    return own(...given);
  }, () => exported(box));
  assert.deepEqual([result.failed, treeOf(result.into)], ["changed", []]);
});

test("only links where the files should be: not nothing, but nothing that can be read", async () => {
  const { box } = await one();
  const away = join(await real("plp-away-"), "file");
  renameSync(file(box), away);
  symlinkSync(away, join(folderOf(box), readdirSync(folderOf(box))[0], `2030-01-01.w_${"0".repeat(16)}.0.jsonl`));
  assert.equal((await exported(box)).failed, "unreadable");
});

test("the folder that was shown is the one that is used, also when another would be found by now", async () => {
  const folders = ["/shown", "/other"];
  const used = [];
  const control = { canTurnOn: () => true, state: () => ({ on: false, bytes: 1, folder: "/x", lost: 0 }), exportsTo: () => folders.shift(), export: async (into) => { used.push(into); return { failed: "stopped" }; } };
  await openExport({ ui: { notify: () => {} } }, { ask: async (page) => { assert.match(page().title, /new folder in \/shown\./); assert.match(page().title, /new folder in \/shown\./); return "agree"; } }, control, "/home/u");
  assert.deepEqual(used, ["/shown"]);
});

test("the export goes where the user agreed to: a linked Downloads is said by where it leads, and a link is never written through", async () => {
  const { box, pi } = await one();
  const [away, other] = [await real("plp-away-"), await real("plp-other-")];
  symlinkSync(away, join(box.home, "Downloads"));
  const shown = await pi.page("diagnostics export", "Cancel");
  assert.ok(shown.at(-1).title.includes(`goes into a new folder in ${away}.`), "the folder itself, not the link");
  // The link leads elsewhere once the user agreed.
  await instead("statfs", (own) => async (...given) => { rmSync(join(box.home, "Downloads")); symlinkSync(other, join(box.home, "Downloads")); return own(...given); }, () => pi.page("diagnostics export", "Export", "Close"));
  assert.deepEqual([treeOf(away).filter((name) => !name.includes("/")).length, treeOf(other)], [1, []]);
  const link = join(await real("plp-links-"), "link");
  symlinkSync(away, link);
  const before = treeOf(away);
  assert.equal((await exported(box, { into: link })).failed, "moved");
  assert.equal((await exported(box, { into: join(link, "below") })).failed, "moved");
  assert.deepEqual(treeOf(away), before);
});

test("the export's folder is replaced while it is made: nothing is written into the other, and nothing in it is deleted", async () => {
  const { box } = await one();
  const cases = {
    "the export's own folder": (into) => join(into, treeOf(into).find((name) => name.endsWith("-incomplete"))),
    "the folder that it goes into": (into) => into,
    "the folder of the data": (into) => join(into, treeOf(into).find((name) => name.endsWith("/data"))),
  };
  for (const [name, which] of Object.entries(cases)) for (const at of ["data", "manifest.json"]) {
    const into = await real("plp-export-");
    const away = await real("plp-away-");
    writeFileSync(join(away, "mine.txt"), "mine");
    let swapped = false;
    const swap = () => { if (swapped) return; swapped = true; const place = which(into); renameSync(place, `${place}-moved`); symlinkSync(away, place); };
    const hit = (path) => (at === "data" ? /\.jsonl$/.test(path) && path.includes("-incomplete") : path.endsWith("manifest.json"));
    const result = await instead("open", (own) => async (path, ...rest) => { if (hit(String(path))) swap(); return own(path, ...rest); }, () => exported(box, { into }));
    assert.deepEqual([swapped, result.failed], [true, "moved"], `${name}, ${at}`);
    assert.equal(readFileSync(join(away, "mine.txt"), "utf8"), "mine");
    assert.equal(everythingIn(away).replace("mine", "").trim(), "", `${name}, ${at}: no content is written there`);
  }
  assert.match(words.export.failed("moved"), /moved or replaced/);
  // A folder of someone else in its place, no link: it stays, with all that is in it.
  for (const when of ["open", "rename"]) {
    const into = await real("plp-export-");
    let mine;
    const swap = () => { if (mine) return; const name = treeOf(into).find((one) => one.endsWith("-incomplete")); renameSync(join(into, name), join(into, "moved")); mkdirSync(join(into, name)); writeFileSync(join(into, name, "mine.txt"), "mine"); mine = name; };
    const result = await instead(when, (own) => async (path, ...rest) => { if (when === "rename" || String(path).endsWith("manifest.json")) swap(); return own(path, ...rest); }, () => exported(box, { into }));
    assert.deepEqual([result.failed, result.left], ["moved", undefined], when);
    assert.ok(treeOf(into).some((name) => name.endsWith("/mine.txt")), when);
  }
});

// ---- Records that name what is not there.

test("a call whose rules, tool or messages are not in the export does not say that it can be judged again", async () => {
  const { box, pi } = await collecting();
  await writes(pi, "The first message.");
  // Saved with this call, which is then taken out: only what names the message in a list is left.
  await pi.call("bash", { command: "git log" }, "first");
  for (let index = 0; index < 6; index++) await writes(pi, `Message ${index}.`);
  await pi.call("bash", { command: "git status" }, "a");
  await written(pi);
  const { id: gone } = requestsOf(read(box))[0];
  damaged(box, (record) => (record.id === gone ? undefined : record));
  const saved = readFileSync(file(box), "utf8");
  const whole = await exported(box);
  const was = readExport(whole.folder);
  assert.deepEqual([whole.complete, was.manifest.missing, was.manifest.incomplete_because], [true, { calls: 0, records: 0, references: {} }, []]);
  const before = requestsOf(was.records)[0];
  assert.deepEqual([before.decision_replayable.value, before.export], [true, undefined]);
  const [current, near] = [before.messages.current.id, before.messages.before[0].id];
  const first = was.records.find((record) => record.what === "earlier-messages").messages[0].id;
  const cases = [
    ["rules", (record) => record.what === "rules", "decision_replayable"], ["tool", (record) => record.what === "tool", "decision_replayable"],
    ["message", (record) => record.id === current, "authorization_context_complete"], ["message", (record) => record.id === near, "authorization_context_complete"],
    ["message", (record) => record.id === first, "authorization_context_complete"], ["earlier-messages", (record) => record.what === "earlier-messages", "authorization_context_complete"],
  ];
  for (const [what, gone, measure] of cases) {
    writeFileSync(file(box), saved);
    damaged(box, (record) => (record.kind === "context" && gone(record) ? undefined : record));
    const { folder, complete } = await exported(box);
    const { manifest, records, problems } = readExport(folder);
    const [request] = requestsOf(records);
    assert.deepEqual([problems, complete, manifest.complete, manifest.incomplete_because, manifest.missing], [[], false, false, ["missing-context"], { calls: 1, records: 1, references: { [what]: 1 } }], what);
    assert.deepEqual([request[measure], request.export], [{ ...before[measure], value: false, why: [...before[measure].why, "missing-in-export"] }, { hidden: [], lowered: [], missing: [what], recorded: { [measure]: before[measure] } }], `${what}: what it is now, and what it was`);
    for (const other of ["decision_replayable", "authorization_context_complete", "operation_evidence_complete"]) if (other !== measure) assert.deepEqual(request[other], before[other], `${what}: ${other}`);
    assert.equal(replay(records).sure.judged, measure === "decision_replayable" ? 0 : 1, "judged again only where the record says that it can be");
    // Put together with an export from before the loss, it is whole again, in either order.
    for (const order of [[readExport(whole.folder), readExport(folder)], [readExport(folder), readExport(whole.folder)]]) {
      const merged = merge(order);
      assert.deepEqual([merged.conflicts, requestsOf(merged.records)[0], merged.records.length], [[], before, was.records.length], what);
    }
  }
});

test("what was not saved when the call was judged is no loss of the export", async () => {
  // Written before collecting began: only that it was there is known.
  const { box, pi } = await collecting({ on: true, since: Date.parse("2100-01-01") });
  for (const message of ["Before.", "Now."]) await writes(pi, message);
  await pi.call("bash", { command: "git status" }, "a");
  await written(pi);
  const { folder, complete } = await exported(box);
  const { manifest, records } = readExport(folder);
  assert.deepEqual([complete, manifest.missing.records, requestsOf(records)[0].export], [true, 0, undefined]);
  assert.equal(requestsOf(records)[0].authorization_context_complete.value, false, "it said so itself");
  // An earlier message that no call had named before: the call said that it is not kept.
  const other = await one({ messages: Array.from({ length: 8 }, (_, index) => `Message ${index}.`) });
  const [request] = requestsOf(read(other.box));
  assert.deepEqual(request.authorization_context_complete.why, ["earlier-messages-not-kept"]);
  assert.equal((await exported(other.box)).complete, true);
  // The same call again names one before it that chance left out.
  damaged(other.box, (record) => (record.kind === "request" ? { ...record, same_before: { id: "r_0123456789abcdef" }, written: [{ path: "x", by: "r_0123456789abcdef", means: "same-path" }], parent: "gone" } : record));
  assert.equal((await exported(other.box)).complete, true, "what is only good to know is not needed");
});

test("what Approve for me was given, the call itself, and the rules of a later check: each that is not there is said", async () => {
  const { box } = await delegated();
  const saved = readFileSync(file(box), "utf8");
  const all = read(box);
  assert.deepEqual(all.filter((record) => record.kind === "delegate").map(({ state }) => state), ["built", "sent", "answered", "built", "reused"]);
  assert.equal((await exported(box)).complete, true);
  const sent = all.find((record) => record.state === "sent");
  damaged(box, (record) => (record.id === sent.id && record.state === "built" ? undefined : record));
  const input = readExport((await exported(box)).folder);
  const of = (state) => input.records.find((record) => record.state === state);
  assert.deepEqual([of("sent").delegate_input_complete, of("sent").export], [{ value: false, why: ["missing-in-export"] }, { hidden: [], lowered: [], missing: ["delegate-input"], recorded: { delegate_input_complete: { value: true, why: [] } } }]);
  assert.deepEqual([of("reused").delegate_input_complete.value, of("reused").export.missing], ["unknown", ["delegate-input"]], "nothing was sent for it, but what its answer was given for is not there");
  assert.deepEqual(input.manifest.missing, { calls: 2, records: 2, references: { "delegate-input": 2 } });
  // The call itself.
  writeFileSync(file(box), saved);
  damaged(box, (record) => (record.id === sent.id && record.kind === "request" ? undefined : record));
  const call = readExport((await exported(box)).folder);
  assert.deepEqual([call.manifest.incomplete_because, call.manifest.missing], [["missing-context"], { calls: 1, records: 4, references: { request: 4 } }], "three steps and the decision");
  assert.deepEqual(call.records.find((record) => record.state === "sent").delegate_input_complete.value, true, "what was sent is there");
  // The rules of a later check, and those before a change of them.
  const [first] = all;
  const { id: rules } = all.find((record) => record.what === "rules");
  for (const [kind, names] of [["rejudged", { id: sent.id, rules: "c_000000000000" }], ["grant", { rules, rules_before: "c_000000000000" }], ["grant", { rules: "c_000000000000", rules_before: rules }]]) {
    writeFileSync(file(box), `${saved}${JSON.stringify({ v: 1, kind, event: `${first.writer}.9000`, n: 9000, time: first.time, source: first.source, batch: first.batch, writer: first.writer, ...names })}\n`);
    const later = readExport((await exported(box)).folder);
    assert.deepEqual([later.manifest.missing, later.records.at(-1).export], [{ calls: kind === "grant" ? 0 : 1, records: 1, references: { rules: 1 } }, { hidden: [], lowered: [], missing: ["rules"] }], kind);
  }
  // A context of another computer with the same name is none of this one's.
  writeFileSync(file(box), saved);
  damaged(box, (record) => (record.what === "rules" ? { ...record, source: `s_${"0".repeat(16)}` } : record));
  assert.equal((await exported(box)).complete, false);
});

/** Every order of a few things. */
const orders = (all) => (all.length < 2 ? [all] : all.flatMap((one, index) => orders(all.toSpliced(index, 1)).map((rest) => [one, ...rest])));

test("a call that lacks more than one thing: each reason once, and what is missing is told apart from how many calls lack it", async () => {
  const { box, pi } = await collecting();
  for (let index = 0; index < 3; index++) await writes(pi, `Message ${index}.`);
  for (const id of ["a", "b"]) await pi.call("bash", { command: `git log ${id}` }, id);
  await written(pi);
  const messages = read(box).filter(({ what }) => what === "message").map(({ id }) => id);
  damaged(box, (record) => (record.what === "rules" || record.what === "tool" || messages.slice(0, 2).includes(record.id) ? undefined : record.kind === "request" ? { ...record, decision_replayable: { ...record.decision_replayable, value: "unknown", why: ["hidden"] } } : record));
  const { folder } = await exported(box);
  const { manifest, records } = readExport(folder);
  const made = requestsOf(records);
  assert.equal(made.length, 2);
  for (const request of made) {
    assert.deepEqual([request.decision_replayable, request.authorization_context_complete], [{ value: false, why: ["hidden", "missing-in-export"], verified: false }, { value: false, why: ["missing-in-export"] }]);
    assert.deepEqual(request.export, { hidden: [], lowered: [], missing: ["rules", "tool", "message"], recorded: { decision_replayable: { value: "unknown", why: ["hidden"], verified: false }, authorization_context_complete: { value: true, why: [] } } });
  }
  assert.deepEqual(manifest.missing, { calls: 2, records: 2, references: { rules: 2, tool: 2, message: 4 } });
  const statistics = createStatistics();
  for (const record of records) statistics.add(record, record);
  assert.deepEqual([...statistics.totals().measures.get("decision_replayable").why], [["hidden", 2], ["missing-in-export", 2]], "a reason counts calls");
  // The call itself is gone: its later records are more than one, the call is one.
  damaged(box, (record, line) => (record.kind === "request" && record.call === "a" ? undefined : record.kind === "decision" ? `${line}\n${JSON.stringify({ ...record, kind: "failure", event: `${record.writer}.9${record.n}` })}` : record));
  assert.deepEqual(readExport((await exported(box)).folder).manifest.missing, { calls: 2, records: 3, references: { request: 2, rules: 1, tool: 1, message: 2 } });
});

test("a measure that the export lowers in several ways has each reason once, and says what it was before all of them", async () => {
  const { box } = await one();
  damaged(box, (record) => (record.what === "rules" || record.what === "tool" ? undefined : record.kind === "request" ? JSON.stringify({ ...record, tool_call: { ...record.tool_call, arguments: { password: 4815 } } }).replace(',"time"', ', "time"') : record));
  const [request] = requestsOf(readExport((await exported(box)).folder).records);
  assert.deepEqual([request.decision_replayable, request.export.recorded.decision_replayable], [{ value: false, why: ["hidden-in-export", "rewritten-in-export", "missing-in-export"], verified: false }, { value: true, why: [], verified: false }]);
  assert.deepEqual(request.export.missing, ["rules", "tool"]);
});

test("two copies whose own measures differ are a conflict, whatever the exports lowered, in any order; what only an export lowered is none", async () => {
  const { box } = await one();
  const saved = readFileSync(file(box), "utf8");
  /** An export of the machine as `measure` and `lacks` make it. */
  const made = async (measure, lacks = []) => {
    writeFileSync(file(box), saved);
    damaged(box, (record) => (lacks.includes(record.what) ? undefined : record.kind === "request" ? { ...record, decision_replayable: { ...record.decision_replayable, ...measure } } : record));
    return readExport((await exported(box)).folder);
  };
  const yes = { value: true, why: [] };
  const conflicting = {
    "another value, both lowered": [await made(yes, ["rules"]), await made({ value: false, why: ["cut"] }, ["rules"])],
    "another value, one lowered": [await made(yes, ["rules"]), await made({ value: false, why: ["cut"] })],
    "another value, the other lowered": [await made(yes), await made({ value: false, why: ["cut"] }, ["tool"])],
    "another reason, both lowered": [await made({ value: false, why: ["cut"] }, ["rules"]), await made({ value: false, why: ["too-long"] }, ["rules"])],
    "another reason, one lowered": [await made({ value: "unknown", why: ["hidden"] }, ["rules"]), await made({ value: "unknown", why: ["not-judged"] })],
    "one more of three": [await made(yes, ["rules"]), await made(yes), await made({ value: false, why: ["cut"] }, ["rules"])],
  };
  for (const [name, exports] of Object.entries(conflicting)) for (const order of orders(exports)) {
    const { conflicts, records } = merge(order);
    assert.deepEqual([conflicts.length, conflicts[0]?.folders.length, requestsOf(records).length], [1, exports.length, 0], name);
  }
  const [whole, noRules, noTool, neither] = [await made(yes), await made(yes, ["rules"]), await made(yes, ["tool"]), await made(yes, ["rules", "tool"])];
  const request = ({ records }) => requestsOf(records)[0];
  for (const order of orders([whole, noRules, noTool, neither])) {
    const { conflicts, records } = merge(order);
    assert.deepEqual([conflicts, requestsOf(records)], [[], [request(whole)]], "the copy that lacks nothing");
  }
  const kept = orders([noRules, noTool, neither]).map((order) => { const { conflicts, records } = merge(order); assert.deepEqual(conflicts, []); return JSON.stringify(requestsOf(records)); });
  assert.equal(new Set(kept).size, 1, "the same one in every order");
  assert.deepEqual(JSON.parse(kept[0])[0].export.missing.length, 1, "one that lacks the least");
  // Hidden in one, lacking something in the other: the same record, and it stays hidden.
  writeFileSync(file(box), saved.replaceAll("Look around.", "Use ghp_abcdefghijklmnopqrstuvwxyz0123456789 now."));
  const hidden = readExport((await exported(box)).folder);
  const before = { folder: "before", records: read(box) };
  for (const order of [[hidden, before], [before, hidden]]) assert.deepEqual([merge(order).conflicts, merge(order).records], [[], hidden.records]);
  const other = structuredClone(before);
  request(other).authorization_context_complete = { value: "unknown", why: ["author-unknown"] };
  for (const order of [[hidden, other], [other, hidden]]) assert.equal(merge(order).conflicts.length, 1, "what the hidden one was before says so");
});

// ---- Records of another form.

const WRONG = [7, "text", null, true, [], [1], [null], {}, { id: 3 }];
test("a record with a field of another form is left out and counted, and all the others are exported", async () => {
  const { box } = await one();
  const saved = readFileSync(file(box), "utf8");
  const all = read(box);
  for (const before of [7, null, "text", {}, [7]]) {
    writeFileSync(file(box), saved);
    damaged(box, (record) => (record.kind === "request" ? { ...record, messages: { ...record.messages, before } } : record));
    const { folder, complete, failed } = await exported(box);
    assert.equal(failed, undefined, JSON.stringify(before));
    const { manifest, records, problems } = readExport(folder);
    assert.deepEqual([problems, complete, manifest.skipped.lines, manifest.incomplete_because], [[], false, { "wrong-shape": 1 }, ["left-out", "missing-context"]]);
    assert.deepEqual([records.length, records.some((record) => record.kind === "request")], [all.length - 1, false]);
    assert.equal((await statisticsOf(folderOf(box))).bad.get("wrong-shape"), 1);
  }
});

test("any field of any record with any other value, or nested too deep: never the end of the whole export", async () => {
  const { box, pi } = await delegated();
  await pi.bash("npm run build");
  await written(pi);
  const saved = linesOf(box);
  const kinds = new Map(saved.map((line) => { const record = JSON.parse(line); return [`${record.kind} ${record.what ?? record.state ?? ""}`, line]; }));
  const [first] = saved.map((line) => JSON.parse(line));
  const own = (n, more) => JSON.stringify({ v: 1, event: `${first.writer}.${n}`, n, time: first.time, source: first.source, batch: first.batch, writer: first.writer, ...more });
  kinds.set("tally", own(9001, { kind: "tally", why: "left-to-chance", rate: 0.1, counts: [{ tool: "bash", reason: "x", count: 2 }] }));
  kinds.set("gap", own(9002, { kind: "gap", since: first.time, counts: { queue: 2 } }));
  kinds.set("rejudged", own(9003, { kind: "rejudged", id: "r_0123456789abcdef", rules: "c_0123456789ab", judged: null }));
  kinds.set("grant", own(9004, { kind: "grant", added: [], removed: [], rules_before: "c_0123456789ab", rules: "c_0123456789ab" }));
  let made = 0;
  // Every field, down to the third level, in the place of its own value; all the damaged lines of a kind in one file.
  for (const [kind, line] of kinds) {
    const lines = [];
    const visit = (at, depth) => {
      const target = at.reduce((value, key) => value?.[key], JSON.parse(line));
      if (!target || typeof target !== "object" || depth > 2) return;
      for (const key of Object.keys(target)) {
        for (const wrong of WRONG) { const copy = JSON.parse(line); at.reduce((value, one) => value[one], copy)[key] = wrong; lines.push(JSON.stringify(copy)); }
        visit([...at, key], depth + 1);
      }
    };
    visit([], 0);
    made += lines.length;
    writeFileSync(file(box), `${[...saved, ...lines].join("\n")}\n`);
    const { folder, failed, records } = await exported(box);
    assert.equal(failed, undefined, kind);
    const found = readExport(folder);
    assert.deepEqual(found.problems, [], kind);
    assert.ok(records >= saved.length, kind);
    assert.equal(records + Object.values(found.manifest.skipped.lines).reduce((sum, more) => sum + more, 0), saved.length + lines.length, `${kind}: every line is there or counted`);
    replay(found.records.slice(0, saved.length));
    await statisticsOf(folderOf(box));
  }
  assert.ok(made > 1000, `${made}`);
  const deep = (levels) => `${'{"a":'.repeat(levels)}1${"}".repeat(levels)}`;
  const request = saved.find((line) => line.includes('"kind":"request"'));
  writeFileSync(file(box), `${[...saved, request.replace('"kind":"request",', `"kind":"request","x":${deep(100_000)},`)].join("\n")}\n`);
  const { folder, records } = await exported(box);
  assert.deepEqual([records, readExport(folder).manifest.skipped.lines], [saved.length, { "wrong-shape": 1 }]);
});

test("an error of the disk while reading or writing, and a stop, still end the export", async () => {
  const { box } = await one();
  damaged(box, (record) => (record.kind === "decision" ? { ...record, id: 7 } : record));
  const failing = (own) => async (path, ...rest) => { const handle = await own(path, ...rest); if (!String(path).includes("-incomplete")) handle.read = async () => { throw Object.assign(new Error("EIO"), { code: "EIO" }); }; return handle; };
  const broken = await instead("open", failing, () => exported(box));
  assert.deepEqual([broken.failed, treeOf(broken.into)], ["failed", []]);
  const stop = new AbortController();
  stop.abort();
  const stopped = await exported(box, { signal: stop.signal });
  assert.deepEqual([stopped.failed, treeOf(stopped.into)], ["stopped", []]);
});

// ---- Nothing to export.

test("files with no whole record: no export, and it says why; with one record beside a half line, an export", async () => {
  const { box, pi } = await one();
  const saved = readFileSync(file(box), "utf8");
  const [header] = saved.split("\n");
  for (const [name, text] of [["a half line", header.slice(0, 40)], ["an empty file", ""], ["damaged lines", '{"broken\nnot json\n'], ["only what a file begins with", `${header}\n`], ["that, and a half line", `${header}\n{"v":1,"ki`]]) {
    writeFileSync(file(box), text);
    const { failed, into, folder } = await exported(box);
    assert.deepEqual([failed, folder, treeOf(into)], ["no-records", undefined, []], name);
  }
  await pi.page("diagnostics export", "Export", "Close");
  assert.equal(pi.ui.notices.at(-1).message, words.export.failed("no-records"));
  assert.deepEqual(treeOf(box.home).filter((name) => name.includes("Export")), []);
  // The tail of a file that is being written is no loss.
  writeFileSync(file(box), `${saved}{"v":1,"ki`);
  const { folder, complete } = await exported(box);
  assert.deepEqual([complete, readExport(folder).manifest.incomplete_because, readExport(folder).manifest.skipped.unfinished_files], [true, [], 1]);
});

test("the page says apart: all of it, a part of it and why, or nothing", () => {
  const made = { folder: "/x", records: 3, bytes: 1, hidden: 0 };
  const said = (because) => words.export.done({ ...made, because });
  assert.match(said([]), /^The export is ready \(3 records/);
  assert.doesNotMatch(said([]), /not complete/);
  for (const because of [["left-out"], ["not-as-saved"], ["missing-context"]]) assert.match(said(because), /^The export is ready, but it is not complete \(3 records/);
  assert.equal(new Set([["left-out"], ["not-as-saved"], ["missing-context"]].map(said)).size, 3, "each reason has its own words");
  assert.notEqual(words.export.failed("no-records"), words.export.failed("nothing"));
});
