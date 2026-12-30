// The name before a value in a command (`KEY=…`, `--env=KEY=…`) and the signs that fill up encoded text at its end (`…==`):
// what looks random is hidden whichever of the two an equals sign is, saved and exported, and an ordinary assignment stays.
// Every value is made up, and no command is run.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { looksRandom } from "../../src/permissions/diagnostics/encoded.ts";
import { createHider } from "../../src/permissions/diagnostics/hide.ts";
import { filesOf, folderOf, read, requestsOf, textOf, written } from "./support/diagnostics.mjs";
import { answering, copyOf } from "./support/diagnostics-machine.mjs";
import { asSent, left, made, NAME, PLACES, PREFIXES } from "./support/diagnostics-places.mjs";
import { mergeSettings } from "./support/settings.mjs";

const bytes = Buffer.from("Q7gT8YxLk3vUw9RjBf5sChM2dNp0ZqX3Fh6CSzY31FA=", "base64");
const encoded = (count, how = "base64", from = bytes) => from.subarray(0, count).toString(how);
const COMMIT = "7d3e91ac04f25b68c1e0d97a3b5f482c6e19a0d8";
/** Values that look random to what looks for them; each is one word of a shell. In the last ones a sign breaks every row of 20 letters and digits. */
const VALUES = {
  "two signs": encoded(22), "one sign": encoded(23), "a whole key": encoded(32), "no sign": encoded(24), "first a digit": `7${encoded(22).slice(1)}`, "no sign needed for a random word": "a1B2c3D4e5F6g7H8i9J0k=", "two signs after it": "a1B2c3D4e5F6g7H8i9J0k==",
  "with a plus": `${encoded(22).slice(0, 26)}+x9Q==`, "with a slash": `${encoded(22).slice(0, 26)}/x9Q==`, "for addresses, a line": `${encoded(22).slice(0, 26)}-x9Q==`, "for addresses, a low line": `x9_${encoded(22).slice(0, 26)}Q=`, "a commit's form": `${COMMIT}=`,
  "broken, two signs": "Qw7/tY9+LkZ3vUw/RjBf+sChMg==", "broken, one sign": "Zk3+vUw9RjBf5sC/hM2dNp0+Q7g=", "broken, a sign first": "+Q7gT8YxLk3vU/w9RjBf5sChM/2dNp0Zg==", "broken, no sign": "Qw7/tY9+LkZ3vUw/RjBf+sCh", "broken, for addresses": "Qw7_tY9-LkZ3vUw_RjBf-sChMg", "broken, for addresses, filled up": "Qw7_tY9-LkZ3vUw_RjBf-sChMg==",
};
/** The part of a value that must be nowhere. */
const core = (value) => value.match(/[A-Za-z0-9]{20,}/)?.[0] ?? value.replace(/=+$/, "");
const YES = { value: true, why: [] };
const file = (box) => join(folderOf(box), filesOf(box)[0]);
const built = (records) => records.filter(({ state }) => state === "built");
const sent = (records) => records.filter(({ state }) => state === "sent");
const FORMS = [
  "git log -S X", "git log --grep X", "git log --grep=X", "git log -S X && git status", "make X", "echo X", "deploy a X b", "deploy --id=X --force", "deploy --id X --force", "KEY=X make", "export KEY=X", "deploy --env=KEY=X", "A=B=X make", "deploy --set=a.b=c=X", "deploy a=X b=X", "deploy a:b=X", "deploy a:b=c=X", "deploy {a=X}", "deploy 'a=X b=X'", "echo X | base64 -d", "echo X > a.txt",
  "git log -S 'X'", "git log -S \"X\"", "KEY='X' make", "KEY=\"X\" make", "deploy --id=\"X\"", "bash -c 'git log -S X'", "sh -c \"make X && git status\"", "x=$(echo X) make", "cat a\necho X\nmake", "make X X",
];
test("a random value is hidden with the signs that fill it up, wherever it is in a command; the names before it and the rest stay", () => {
  for (const [what, value] of Object.entries(VALUES)) {
    assert.ok(looksRandom(value), what);
    for (const form of FORMS) for (const [place, look] of Object.entries(PLACES)) assert.match(look(form.replaceAll("X", value)), left(form), `${what}, ${place}`);
    for (const [place, look] of Object.entries(PREFIXES)) for (const words of [["git", "log", "-S", "X"], ["make", "X"], ["deploy", "a", "X"]]) {
      const is = look(words.map((word) => (word === "X" ? value : word)));
      assert.ok(is.every((word, index) => (words[index] === "X" ? new RegExp(`^${NAME}$`).test(word) : word === words[index])), `${what}, ${place}: ${is}`);
    }
  }
  // Written onto its option, the two cannot be told apart: all of the word goes.
  for (const value of Object.values(VALUES)) for (const look of Object.values(PLACES)) assert.ok(!look(`git log -S${value}`).includes(core(value)));
  for (const form of ["python3 -c 'f(\"X\")'", "node -e 'f(\"X\")'", "API_TOKEN=X make", "deploy --token X"]) for (const value of Object.values(VALUES)) for (const look of Object.values(PLACES)) assert.ok(!look(form.replace("X", value)).includes(core(value)), form);
  // One that is known by how it begins, short as it is: where a shell reads no name, or nothing is given to it.
  for (const key of ["sk-abc-def==", "sk-abc-def=", "sk-abc-def=1", "sk_live_abc==", "sk_live_abc=", "sk_live_abc", "ghp_abc=="]) for (const after of [" now", "", ";now", "\tnow"]) for (const look of Object.values(PLACES)) assert.match(look(`${key}${after}`), left(`X${after}`), key);
  // A name that is random itself is no name that is known.
  for (const command of [`${VALUES["no sign"]}=a make`, `make ${VALUES["no sign"]}=a`, `deploy --${VALUES["no sign"]}=a`, `make KEY=${VALUES["no sign"]}=a`]) for (const look of Object.values(PLACES)) assert.ok(!look(command).includes(VALUES["no sign"]), command);
});

test("several values in one command each have a name of their own, and one that is there twice has one", () => {
  const [one, two, three] = [VALUES["two signs"], VALUES["two signs after it"], encoded(32).replace(/^Q7g/, "xK2")];
  const { is, losses } = made("request", ["tool_call", "command"], { text: `git log -S ${one} && make ${two} KEY=${three} && echo ${one}` });
  const names = is.text.match(new RegExp(NAME, "g"));
  assert.match(is.text, left("git log -S X && make X KEY=X && echo X"));
  assert.deepEqual([names.length, new Set(names).size, names[0] === names[3], losses], [4, 3, true, [{ at: "tool_call.command.text", what: "hidden", count: 4 }]]);
  // Known without its signs too.
  assert.ok(!made("request", ["tool_call", "command"], { text: `git log -S ${one} && echo a.${core(one)}` }).is.text.includes(core(one)));
});

/** Assignments whose names begin like known keys, at the start of a command: a key is known there by its first letters. */
const NAMED = ["pk_id=1 make", "sk_mode=dev make", "PK_ID=1 make", "pk_id=1 sk_mode=dev make --all", "sk_mode='dev a' make", "sk_mode=\"dev\" make", "pk_id=$ID make", "pk_id=$(id -u) make", "rk_a=b=c make", "ghp_x=/work/a make", "pk_id=1"];
const ORDINARY = [
  ...NAMED,
  "FOO= make", "FOO='' make", "DEBUG=false npm test", "NODE_ENV=production npm run build", "deploy --format=json", "deploy --env=MODE=development", "deploy --set=a.b=c=d", "A=B=C make", "KEY='a b' make", "KEY=\"a b\" make", "export PATH=/usr/bin:/bin", "make a== b=", "deploy --empty=", "[ a = b ] && [[ $a == b ]]", "echo aGVsbG8= | base64 -d", "x=$((1+2)) make",
  `git show ${COMMIT}`, `git log ${COMMIT}..HEAD --format=%H`, `git diff --stat ${COMMIT} HEAD`, `git checkout -b fix ${COMMIT}`, `git tag v1 ${COMMIT}`, `GIT_PAGER=cat git show ${COMMIT}`, `/work/example/${COMMIT}/run.sh --all`, `bash /work/example/${COMMIT}/run.sh --env=MODE=a`, "deploy --id=3f2504e0-4f89-41d3-9a0c-0305e82c3301", "make --directory=/work/builds/release-2026",
];
test("an ordinary assignment, an empty one, an object of git and a script's folder stay, and so do the words of rules", () => {
  for (const command of ORDINARY) for (const [place, look] of Object.entries(PLACES)) assert.equal(look(command), command, place);
  for (const words of [["git", "show", COMMIT], ["deploy", "--env=MODE=development"], ["bash", `/work/example/${COMMIT}/run.sh`], ["FOO=", "make"]]) for (const look of Object.values(PREFIXES)) assert.deepEqual(look(words), words);
  assert.deepEqual(made("rules", [], { rules: { commands: [{ scripts: `/work/example/${COMMIT}` }] } }).losses, []);
  // A path that the call is known to use, beside an assignment.
  const hide = createHider("0".repeat(64), { home: "", user: "", host: "" }).record();
  hide.knowPaths([`/work/builds/${core(VALUES["no sign"])}/a`]);
  const command = `MODE=a make -C /work/builds/${core(VALUES["no sign"])}/a`;
  assert.equal(hide.command("c", command).text, command);
});

test("a record of such an assignment is whole, saved and exported, unless a key is given to the name", async () => {
  const { box, runs } = await answering();
  const all = await runs(...NAMED);
  const { records, manifest } = await copyOf(box);
  assert.deepEqual([records, manifest.hidden_again.records], [all, 0]);
  for (const [index, request] of requestsOf(all).entries()) {
    assert.deepEqual([request.tool_call.command.text, request.losses], [NAMED[index], undefined]);
    // What a variable of the shell holds is not known to the check either.
    if (!NAMED[index].includes("$")) assert.deepEqual(request.operation_evidence_complete, YES);
    for (const { why } of [request.operation_evidence_complete, request.decision_replayable]) assert.ok(!why.includes("hidden"));
  }
  for (const value of KEYS) for (const look of Object.values(PLACES)) assert.match(look(`pk_id=${value} make`), left("pk_id=X make"));
});

test("what was hidden for its name, its form or its place is hidden as before", () => {
  const cases = {
    "API_TOKEN=X make": "hunter2Secret", "deploy --password=X": "hunter2Secret", "deploy --token X": "hunter2Secret", "curl -u me:X https://x.example/": "hunter2Secret", "curl -H 'Authorization: Bearer X' https://x.example/": "hunter2Secret", "git fetch https://me:X@x.example/r": "hunter2Secret",
    "curl 'https://x.example/?token=X'": "hunter2Secret", "python3 -c 'connect(password=\"X\")'": "hunter2Secret", "node -e 'login({ password: \"X\" })'": "hunter2Secret", "deploy X": "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  };
  for (const [form, secret] of Object.entries(cases)) for (const [place, look] of Object.entries(PLACES)) assert.match(look(form.replace("X", secret)), left(form), place);
});

// ---- The whole way.

const CALLS = ["git log -S X", "git log --grep X", "git log --grep=X", "git log -S X && git status", "make X", "echo X", "deploy a X", "deploy --id=X", "KEY=X make", "deploy --env=KEY=X", "bash -c 'git log -S X'", "git -C /work/other log -S X"];
const KEYS = [VALUES["two signs"], VALUES["one sign"], VALUES["a whole key"], VALUES["with a slash"], VALUES["for addresses, a line"], VALUES["broken, two signs"], VALUES["broken, for addresses"]];
test("such a value is in no record, saved or exported, and each record says what it lost and nothing more", async (t) => {
  const { box, runs } = await answering();
  const calls = CALLS.flatMap((form) => KEYS.map((value) => [form, value]));
  const all = await runs(...calls.map(([form, value]) => form.replace("X", value)));
  const { records, manifest } = await copyOf(box);
  for (const value of KEYS) for (const text of [textOf(box), JSON.stringify(records)]) assert.ok(!text.includes(core(value)));
  assert.deepEqual([records, manifest.hidden_again.records], [all, 0]);
  const requests = requestsOf(all);
  assert.equal(requests.length, calls.length);
  for (const [index, [form]] of calls.entries()) {
    const request = requests[index];
    assert.match(request.tool_call.command.text, left(form));
    assert.ok(request.losses.some(({ at, what }) => at === "tool_call.command" && what === "hidden"));
    assert.deepEqual([request.operation_evidence_complete.value, request.operation_evidence_complete.why.includes("hidden"), request.decision_replayable, request.authorization_context_complete], [false, true, { value: "unknown", why: ["hidden"], verified: false }, YES], form);
    for (const one of built(all).filter(({ id }) => id === request.id)) {
      const { command } = one.input.tool_call;
      assert.match(command, asSent(form));
      // Of what was sent, nothing is lost where all of it was hidden before.
      assert.deepEqual(sent(all).find(({ id }) => id === request.id).delegate_input_complete, JSON.stringify(one.input).includes("SECRET_") ? { value: false, why: ["hidden-again"] } : YES);
    }
  }
  assert.ok(sent(all).length >= KEYS.length * 6);
  t.diagnostic(`${calls.length} calls, ${sent(all).length} sent to a model of the test's own: no value in ${all.length} saved and ${records.length} exported records`);
});

test("a request alone hides it, and the same value in the user's message and in other places of the call goes too", async () => {
  for (const form of ["git log -S X", "make X", "echo X"]) {
    const value = VALUES["two signs"];
    const { box, pi, runs } = await answering({ message: `Look for ${value} in ${core(value)}.` });
    mergeSettings(box.runtimeDir, { delegate: {}, ...(form === "make X" ? { level: "strict" } : {}) });
    pi.permissions.rules.checkStale(true);
    pi.ui.answer = () => "Deny";
    await runs(form.replace("X", value));
    await written(pi);
    const all = read(box);
    assert.equal(all.filter(({ kind }) => kind === "delegate").length, 0);
    assert.match(requestsOf(all)[0].tool_call.command.text, left(form));
    for (const text of [textOf(box), JSON.stringify((await copyOf(box)).records)]) assert.ok(!text.includes(core(value)));
    // Its message lost something too, and says so.
    assert.equal(requestsOf(all)[0].authorization_context_complete.value, false);
  }
});

test("the export hides it by itself in a record that was saved with it, and says what of the record is no longer true", async () => {
  const { box, runs } = await answering();
  const all = await runs("git checkout HEAD~1", "make demo");
  const saved = readFileSync(file(box), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const [request] = requestsOf(all), [input] = built(all), rules = all.filter(({ what }) => what === "rules").at(-1);
  const change = async (event, edit) => {
    writeFileSync(file(box), `${saved.map((record) => { const one = structuredClone(record); if (one.event === event) edit(one); return JSON.stringify(one); }).join("\n")}\n`);
    return (await copyOf(box)).records;
  };
  assert.deepEqual(await change("none", () => {}), all);
  for (const value of KEYS) for (const form of ["git log -S X", "git log --grep X", "make X", "bash -c 'echo X'"]) {
    const command = form.replace("X", value);
    const exported = await change(request.event, (one) => { one.tool_call.command.text = command; });
    const one = requestsOf(exported)[0];
    assert.ok(!JSON.stringify(exported).includes(core(value)), command);
    assert.match(one.tool_call.command.text, left(form));
    assert.deepEqual([one.export.hidden, [...one.export.lowered].sort(), one.export.recorded], [["/tool_call/command/text"], ["decision_replayable", "operation_evidence_complete"], { operation_evidence_complete: request.operation_evidence_complete, decision_replayable: request.decision_replayable }]);
    assert.deepEqual([one.operation_evidence_complete, one.decision_replayable, one.authorization_context_complete], [{ value: false, why: ["hidden-in-export"] }, { value: "unknown", why: ["hidden-in-export"], verified: false }, YES]);
    assert.deepEqual([requestsOf(exported)[1], sent(exported)[0].delegate_input_complete], [requestsOf(all)[1], YES], "no other call, and nothing of what the model was sent");

    const asked = await change(input.event, (other) => { other.input.tool_call.command = command; });
    assert.ok(!JSON.stringify(asked).includes(core(value)));
    assert.deepEqual([requestsOf(asked)[0], sent(asked)[0].delegate_input_complete, sent(asked)[0].export.lowered], [request, { value: false, why: ["hidden-in-export"] }, ["delegate_input_complete"]]);

    const ruled = await change(rules.event, (other) => { other.rules.commands = [{ exact: command, decision: "allow" }]; other.entries = [{ scope: "global", rule: { type: "command", prefix: command.split(" "), decision: "allow" } }]; });
    assert.ok(!JSON.stringify(ruled).includes(core(value)));
    assert.deepEqual([requestsOf(ruled)[0].decision_replayable.value, requestsOf(ruled)[0].operation_evidence_complete], ["unknown", request.operation_evidence_complete]);
  }
});
