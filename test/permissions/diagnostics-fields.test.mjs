// The fields that permission diagnostics fill themselves, with folders and commits whose names look as random as a key: a
// rule's folder of scripts, and a command that names a commit. They stay, when saved and when exported; what is secret in
// them, and the same names in what anybody else wrote, is hidden as before. Every value is made up, and no command is run.
import assert from "node:assert/strict";
import { cpSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createHider, pathsOfRules } from "../../src/permissions/diagnostics/hide.ts";
import { quick } from "../support/pace.mjs";
import { temporary } from "../support/temporary.mjs";
import { filesOf, folderOf, read, requestsOf, textOf, written } from "./support/diagnostics.mjs";
import { answering, copyOf } from "./support/diagnostics-machine.mjs";
import { merge, readExport, replay } from "./support/exports.mjs";
import { mergeSettings, readSettings } from "./support/settings.mjs";

const A = "7d3e91ac04f25b68c1e0d97a3b5f482c6e19a0d8";
const B = "b81f6c20e9d7435a0c6be2f1947d8a35f0c2e6b9";
const LONG = "9c1f0a7be3d25846f1c09e7ab4d3528617fe0c9b8a7d6e5f4c3b2a190817263f";
const RANDOM = "a1B2c3D4e5F6g7H8i9J0k";
const GITHUB = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
const HIDDEN = /^SECRET_[0-9a-f]{12}$/;
const file = (box) => join(folderOf(box), filesOf(box)[0]);
const contextsOf = (records, what) => records.filter((record) => record.what === what);
const built = (records) => records.filter((record) => record.state === "built");
const sent = (records) => records.filter((record) => record.state === "sent");
const YES = { value: true, why: [] };

/** One value in a field of a kind of record, made as a record is. */
function field(of, place, given, { names = { home: "", user: "", host: "" }, paths = [] } = {}) {
  const hide = createHider("0".repeat(64), names).record();
  hide.knowPaths(paths);
  return { made: hide.finish(hide.field(place.join("."), given, of, ...place)), losses: hide.losses };
}
/** A command as it is kept of what was made for the model. */
const kept = (command, paths) => field("delegate", ["input", "tool_call", "command"], command, { paths }).made;

// ---- Folders in rules.

const PLAIN_CALLS = ["git status", "git show", "make demo"];
const FOLDERS = {
  "an ordinary one": "/work/example/release", "a short commit": "/work/example/7d3e91ac", "a full commit": `/work/example/${A}`, "a longer id": `/work/example/${LONG}/scripts`, "a UUID": "/work/example/3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  "a build's name": `/work/builds/${RANDOM}/bin`, "one below": `/work/example/${A}/tools/ci`, "one beside": `/work/example/${B}`,
};

test("a rule for the scripts of a folder: calls that have nothing to do with it can be judged again, whatever the folder is called", async (t) => {
  let same = 0;
  for (const [name, folder] of Object.entries(FOLDERS)) {
    const { box, runs } = await answering({ commands: [{ scripts: folder, decision: "allow" }] });
    const all = await runs(...PLAIN_CALLS);
    const [rules] = contextsOf(all, "rules").slice(-1);
    assert.deepEqual([rules.rules.commands.map((rule) => rule.scripts), rules.entries.flatMap(({ rule }) => rule.scripts ?? []), rules.losses], [[folder], [folder], undefined], name);
    assert.deepEqual(requestsOf(all).map((one) => one.decision_replayable), PLAIN_CALLS.map(() => ({ ...YES, verified: false })), name);
    const { records, manifest } = await copyOf(box);
    assert.deepEqual([records, manifest.hidden_again.records], [all, 0], name);
    const again = replay(records);
    assert.deepEqual([again.sure, again.unsure.judged, again.different], [{ judged: 3, same: 3 }, 0, []], name);
    same += again.sure.same;
  }
  t.diagnostic(`said to be ready to judge again, and judged the same: ${same}/${Object.keys(FOLDERS).length * PLAIN_CALLS.length}`);
});

test("a rule's folder with a key in it, or in the home folder: the key and the user's name are hidden in every copy", async () => {
  const { box, runs } = await answering({ commands: [{ scripts: `/work/${GITHUB}/x`, decision: "allow" }] });
  const all = await runs("git status");
  const { records } = await copyOf(box);
  for (const found of [all, records]) {
    assert.ok(!JSON.stringify(found).includes(GITHUB));
    const [rules] = contextsOf(found, "rules").slice(-1);
    assert.match(rules.rules.commands[0].scripts, /^\/work\/SECRET_\w{12}\/x$/);
    assert.equal(rules.entries.at(-1).rule.scripts, rules.rules.commands[0].scripts);
    assert.deepEqual(requestsOf(found)[0].decision_replayable, { value: "unknown", why: ["hidden"], verified: false });
  }
  const names = { home: "/Users/somebody", user: "somebody", host: "Somebodys-Mac.local" };
  const { made, losses } = field("rules", [], { rules: { commands: [{ scripts: `/Users/somebody/${A}`, decision: "allow" }] } }, { names });
  assert.match(made.rules.commands[0].scripts, new RegExp(`^/Users/user_\\w{12}/${A}$`));
  assert.deepEqual(losses, []);
});

test("every list of paths that rules have is known as one, and what a rule is about as a command, a folder or a package", () => {
  const path = `/work/${A}/x`;
  const rules = { directories: [{ path }], secrets: [`${path}/1`], ownSecrets: [`${path}/2`], secretExceptions: [`${path}/3`], configPaths: [`${path}/4`], configExceptions: [`${path}/5`], pi: { folder: `${path}/6`, reads: [`${path}/7`] } };
  assert.deepEqual(pathsOfRules(rules).sort(), [path, ...[1, 2, 3, 4, 5, 6, 7].map((index) => `${path}/${index}`)]);
  const rule = [{ exact: `git show ${A}` }, { prefix: ["git", "show", A] }, { prefix: [`/work/${A}/run.sh`] }, { prefix: ["bash", `/work/${A}/run.sh`] }, { prefix: ["python3", `/work/${A}/x.py`, "--check"] }, { scripts: path }, { tool: "x", source: `/work/${A}/ext` }, { tool: "x", source: `git:github.com/a/b@${A}` }];
  for (const one of rule) for (const [of, place, given] of [["rules", [], { rules: { commands: [one] }, entries: [{ scope: "global", rule: one }] }], ["grant", ["added"], [{ scope: "session", rule: one }]], ["grant", ["removed"], [{ scope: "session", rule: one }]], ["decision", ["saved"], [{ scope: "global", rule: one }]]]) {
    if (one.source && of === "rules") delete given.rules;
    const { made, losses } = field(of, place, given);
    assert.deepEqual([made, losses], [given, []], `${of}: ${JSON.stringify(one)}`);
  }
  for (const [of, place, given] of [["rules", ["tools"], [{ tool: "x", source: `../${A}/ext` }]], ["tool", ["from"], { source: `git:github.com/a/b@${A}`, scope: "user" }], ["delegate", ["input", "tool_call"], { extension: `git:github.com/a/b@${A}`, working_directory: `<project>/${A}` }]]) assert.deepEqual(field(of, place, given).made, given);
  for (const of of ["request", "rejudged"]) for (const offer of [{ kind: "command-exact", text: `git show ${A}` }, { kind: "command", prefix: ["git", "show", A] }]) assert.deepEqual(field(of, ["judged", "offers"], [offer]), { made: [offer], losses: [] });
  // The model's scores are at home in a judgement only.
  assert.match(field("delegate", [], { answers: { no_credentials: 0.05 } }).made.answers.no_credentials, HIDDEN);
  // Not in the form of what the field holds, or random in another part of it.
  for (const one of [{ scripts: RANDOM }, { source: RANDOM }, { source: `git:${RANDOM}/b@${A}` }, { source: `git:github.com/a/b@${RANDOM}` }, { prefix: ["deploy", RANDOM] }, { prefix: ["deploy", "--token", "/work/x"] }, { prefix: ["git", "show", RANDOM] }, { prefix: ["git", "show", `x${A}`] }, { prefix: ["git", "show", "--password", A] }]) assert.ok(field("decision", ["saved"], [{ rule: one }]).losses.length, JSON.stringify(one));
});

test("answered for longer: what a call saves and what the rules then are have the script's folder, and the next call can be judged again", async () => {
  const { box, pi, runs } = await answering();
  mergeSettings(box.runtimeDir, { delegate: {} });
  pi.permissions.rules.checkStale(true);
  pi.ui.answer = (_title, labels) => labels.find((label) => /session/i.test(label)) ?? labels[0];
  const all = await runs(`/work/example/${A}/run.sh`, "git status");
  const [decision] = all.filter((record) => record.kind === "decision" && record.saved?.length);
  assert.ok(JSON.stringify(decision.saved).includes(`/work/example/${A}`), JSON.stringify(decision));
  const [grant] = all.filter((record) => record.kind === "grant" && record.added.length);
  assert.ok(JSON.stringify(grant.added).includes(`/work/example/${A}`));
  assert.deepEqual([decision.losses, grant.losses, requestsOf(all).at(-1).decision_replayable.value], [undefined, undefined, true]);
  assert.deepEqual((await copyOf(box)).records, all);
});

// ---- The same names where anybody can write them.

test("a field of the same name in what a tool is given is no field of ours: saved or exported, what looks like a key is hidden", async () => {
  const forged = {
    scripts: `/work/${A}`, command: `git show ${A}`, exact: `git show ${A}`, prefix: ["git", "show", A], source: `git:github.com/a/b@${A}`,
    rule: { scripts: `/work/${A}`, exact: `git show ${A}` }, rules: { commands: [{ scripts: `/work/${A}` }] }, entries: [{ rule: { scripts: `/work/${A}` } }],
    input: { tool_call: { command: `git show ${A}`, working_directory: `/work/${A}` } }, judged: { offers: [{ text: `git show ${A}` }] }, saved: [{ rule: { exact: `git show ${A}` } }],
    "input/tool_call/command": `git show ${A}`,
  };
  const count = JSON.stringify(forged).split(A).length - 1;
  const { box, pi } = await answering();
  await pi.call("send_mail", { to: "x", ...forged }, "mail");
  await written(pi);
  const all = read(box);
  assert.ok(!textOf(box).includes(A));
  const [request] = requestsOf(all);
  assert.equal(JSON.stringify(request.tool_call.arguments).split("SECRET_").length - 1, count);
  assert.deepEqual([request.operation_evidence_complete.value, sent(all)[0]?.delegate_input_complete.value], [false, false]);

  // As a version that hid less could have saved them, and wherever a record of ours has no such field.
  const saved = readFileSync(file(box), "utf8").split("\n").filter(Boolean);
  const put = (path, value) => (record) => { const holder = path.slice(0, -1).reduce((one, key) => (one[key] ??= {}), record); holder[path.at(-1)] = value; };
  const cases = [
    ["request", put(["tool_call", "arguments"], forged)], ["request", put(["judged", "offers"], [{ rule: forged.rule, scripts: forged.scripts }])], ["request", put(["input"], forged.input)], ["built", put(["input", "tool_call", "arguments"], forged)],
    ["built", put(["input", "command"], forged.command)], ["built", put(["input", "tool_call", "nested"], { command: forged.command })], ["built", put(["saved"], forged.saved)], ["decision", put(["saved"], [forged])], ["decision", put(["delegate"], forged)],
    ["tool", put(["parameters"], forged)], ["tool", put(["description"], forged.command)], ["rules", put(["entries"], [forged])], ["rules", put(["assignable"], [forged.command])], ["rules", put(["tools"], [{ scripts: forged.scripts }])],
  ];
  for (const [index, [which, change]] of cases.entries()) {
    let event;
    writeFileSync(file(box), `${saved.map((line) => { const record = JSON.parse(line); if (event || ![record.kind, record.what, record.state].includes(which)) return line; event = record.event; change(record); return JSON.stringify(record); }).join("\n")}\n`);
    assert.ok(event, which);
    const { records } = await copyOf(box);
    // Below the one place where the field would be ours, it is: a rule's own commands and folders.
    const { rules: _rules, entries, ...others } = records.find((record) => record.event === event);
    const rest = which === "rules" ? { ...others, entries: entries.map(({ rule: _rule, ...entry }) => entry) } : { ...others, entries };
    assert.ok(!JSON.stringify(rest).includes(A), `${index} ${which}: ${JSON.stringify(rest).slice(0, 1500)}`);
  }
});

// ---- Commands.

const GIT = [
  `git show ${A}`, `git log ${A}`, `git diff ${A} ${B}`, `git diff ${A}..${B}`, `git diff ${A}...${B} --stat`, `git rev-parse ${A}`, `git cat-file -p ${A}`, `git cat-file -t ${LONG}`, `git checkout ${A}`, `git cherry-pick ${A}`, `git cherry-pick ${A}^..${B}`,
  `git show ${A}:src/a.ts`, `git show "${A}^{commit}"`, `git show '${A}~2' -- src/a.ts`, `git log --oneline -5 ${A}`, `git log ^${A} HEAD`, `git reset --hard ${A}`, `git revert --no-edit ${A}`, `git checkout -b fix ${A}`, `git rebase --onto ${A} ${B}`, `git branch --contains ${A}`,
  `git commit --fixup ${A}`, `git restore --source ${A} src/a.ts`, `git merge-base --is-ancestor ${A} HEAD`, `git fetch origin ${A}`, `git push origin ${A}:refs/heads/fix`, `git --no-pager show ${A}`, `git -C ../other show ${A}`, `git -C <project> show ${A}`, `/usr/bin/git show ${A}`,
  `git show ${A} | head -20`, `cd <project>/sub && git show ${A} > out.txt; make demo`, `for i in 1 2; do git show ${A}; done`, `x=$(git rev-parse ${A}) && echo "$x"`, `set -e\ngit fetch\ngit checkout ${A}\nnpm test\n`, `bash -c 'git show ${A} | wc -l'`, `sh -ec "cd x && git checkout ${A}"`, `FOO=1 git show ${A}`,
];
test("a command that names a commit to git stays whole in what was made for the model, saved and exported", async (t) => {
  for (const command of GIT) assert.equal(kept(command), command);
  // The way through a session. What git only shows is allowed without a question in the project, so it is asked elsewhere.
  const asked = [`git show ${A}`, `git log ${A}`, `git diff ${A} ${B}`, `git rev-parse ${A}`, `git cat-file -p ${A}`, `git checkout ${A}`, `git cherry-pick ${A}`].map((command) => command.replace("git ", "git -C /work/other "));
  // Also a path that only the call's own list of paths explains.
  const others = [`git checkout ${B}`, `bash -c 'git checkout ${A}'`, `cat /work/other/${RANDOM}/notes`];
  const { box, runs } = await answering();
  const all = await runs(...asked, ...others);
  assert.deepEqual(built(all).map(({ input }) => input.tool_call.command), [...asked, ...others]);
  assert.deepEqual(requestsOf(all).map(({ tool_call: call }) => call.command.text), built(all).map(({ input }) => input.tool_call.command));
  assert.deepEqual(sent(all).map((one) => one.delegate_input_complete), built(all).map(() => YES));
  assert.deepEqual(requestsOf(all).map((one) => [one.operation_evidence_complete.value === false, one.authorization_context_complete, one.decision_replayable.value]), built(all).map(() => [false, YES, true]));
  assert.deepEqual(all.flatMap(({ losses = [] }) => losses), []);
  const { records, manifest } = await copyOf(box);
  assert.deepEqual([records, manifest.hidden_again.records], [all, 0]);
  t.diagnostic(`whole: ${GIT.length}/${GIT.length} forms, ${sent(all).length}/${sent(all).length} sent`);
});

test("random words that nothing explains are hidden alone; the command around them stays", () => {
  const cases = {
    [`make ${A}`]: /^make (\S+)$/, [`deploy --release ${RANDOM} --force`]: /^deploy --release (\S+) --force$/, [`docker pull app@sha256:${LONG}`]: /^docker pull app@sha256:(\S+)$/, [`run --id=${RANDOM} x`]: /^run --id=(\S+) x$/,
    // A text for git, and no commit.
    [`git log -S ${A}`]: /^git log -S (\S+)$/, [`git log --grep ${A} -5`]: /^git log --grep (\S+) -5$/, [`git log -S${A}`]: /^git log (\S+)$/, [`git commit -m ${A}`]: /^git commit -m (\S+)$/, [`git tag -u ${A} v1`]: /^git tag -u (\S+) v1$/, [`git show -- ${A}`]: /^git show -- (\S+)$/,
    [`git config user.key ${A}`]: /^git config user\.key (\S+)$/, [`git -c alias.show=x show ${A}`]: /^git -c alias\.show=x show (\S+)$/, [`git show ${RANDOM}`]: /^git show (\S+)$/, [`git show ${A.toUpperCase()}`]: /^git show (\S+)$/, [`git show ${A}ab`]: /^git show (\S+)$/, [`git show x${A}`]: /^git show (\S+)$/, [`git checkout fix-${A}`]: /^git checkout (\S+)$/, [`git checkout ${A}-fix`]: /^git checkout (\S+)$/, [`git show -- a ${A}`]: /^git show -- a (\S+)$/, [`git --git-dir /x show ${A}`]: /^git --git-dir \/x show (\S+)$/, [`bash x.sh 'git show ${A}'`]: /^bash x\.sh 'git show (\w+)'$/, [`curl https://x.example/a/${RANDOM}/b`]: /^curl https:\/\/x\.example\/a\/(\w+)\/b$/,
    [`git commit --fixup=${A}`]: /^git commit --fixup=(\S+)$/, [`git show HEAD:${A}`]: /^git show HEAD:(\S+)$/, [`git show "$X" "-S$X" ${A}`]: /^git show "\$X" "-S\$X" (\S+)$/, [`legit show ${A}`]: /^legit show (\S+)$/, [`echo git show ${A}`]: /^echo git show (\S+)$/, [`git show ${A} "`]: /^git show (\S+) "$/,
    [`git show ${A} && make ${RANDOM}`]: new RegExp(`^git show ${A} && make (\\S+)$`), [`a ${RANDOM} | b ${RANDOM}`]: /^a (\S+) \| b \1$/,
    [`python3 -c 'import subprocess as s; s.run(["git", "show", "${A}"])'`]: /^python3 -c 'import subprocess as s; s\.run\(\["git", "show", "(\w+)"\]\)'$/, [`node -e 'x.execSync("git show ${A}")'`]: /^node -e 'x\.execSync\("git show (\w+)"\)'$/,
    [`cat <<'EOF' > n.txt\ngit show ${A}\nEOF`]: /^cat <<'EOF' > n\.txt\ngit show (\S+)\nEOF$/, [`cat x/${RANDOM}/y`]: /^cat (\S+)$/, [`sk-abc-def now`]: /^(\S+) now$/,
  };
  for (const [command, form] of Object.entries(cases)) {
    const made = kept(command);
    assert.match(form.exec(made)?.[1] ?? "", HIDDEN, `${command} → ${made}`);
    assert.equal(kept(made), made, "looked at again, it is the same");
  }
  // A path that the call is known to use, whole or from the folder it is in, and the file that runs.
  for (const [command, paths] of [[`cat x/${RANDOM}/y`, [`<project>/x/${RANDOM}/y`]], [`cat ./x/${RANDOM}/y`, [`<project>/x/${RANDOM}/y`]], [`cp a /w/${A}/b`, [`/w/${A}/b`]], [`/w/${A}/run.sh --all`, []], [`bash /w/${A}/run.sh`, []], [`X=1 ./${RANDOM}/bin/tool x`, []]]) assert.equal(kept(command, paths), command);
  assert.notEqual(kept(`cat ${RANDOM}/y`, [`<project>/x${RANDOM}/y`]), `cat ${RANDOM}/y`, "a part of a folder's name is not the folder");
});

const PASSWORD = "hunter2Secret";
test("a commit and a secret in one command: the secret is hidden, the commit stays, and the command can still be read", () => {
  const cases = {
    [`git checkout ${A} && deploy --token ${PASSWORD} --force`]: [PASSWORD], [`git checkout ${A} && API_TOKEN=${PASSWORD} ./deploy`]: [PASSWORD], [`git show ${A} && curl -u admin:${PASSWORD} https://x.example/a`]: [PASSWORD],
    [`git fetch https://bob:${PASSWORD}@x.example/r.git ${A}`]: [PASSWORD], [`git show ${A}; curl -H "Authorization: Bearer ${PASSWORD}" https://x.example`]: [PASSWORD], [`git show ${A} && curl "https://x.example/x?token=${PASSWORD}"`]: [PASSWORD],
    [`git show ${A} | python3 -c 'connect(password="${PASSWORD}")'`]: [PASSWORD], [`git show ${A}\nnode -e 'login({ password: "${PASSWORD}" })'\n`]: [PASSWORD], [`git show ${A} && gh auth login --with-token ${GITHUB}`]: [GITHUB], [`mysql -u root -p${PASSWORD} shop; git show ${A}`]: [PASSWORD],
    [`git show ${A} && deploy ${RANDOM}`]: [RANDOM],
  };
  for (const [command, secrets] of Object.entries(cases)) {
    const made = kept(command);
    for (const secret of secrets) assert.ok(!made.includes(secret), made);
    assert.equal(made.replace(/SECRET_\w{12}/, secrets[0]), command, "nothing else is changed");
    assert.ok(made.includes(A));
  }
  // The same characters as a commit's, where a secret is: then they are one everywhere.
  for (const command of [`API_TOKEN=${A} git show ${A}`, `git show ${A} && deploy --token ${A}`, `git show ${A} && curl -u me:${A} https://x.example`, `export DB_PASSWORD=${A}; git show ${A}`, `git -c http.extraHeader="Authorization: Bearer ${A}" show ${A}`, `git show --password ${A}`]) assert.ok(!JSON.stringify(field("delegate", ["input", "tool_call", "command"], command).made).includes(A), command);
});

test("a secret that the model was sent in a hidden form, or that the user named, is hidden in all that is said of the call", async () => {
  // What is sent has the first already hidden, so there the second alone looks like any commit.
  for (const [command, message] of [[`API_TOKEN=${A} git checkout ${A}`, "Build it."], [`git checkout ${A} && deploy --token ${A}`, "Build it."], [`git checkout ${A}`, `The token is ${A}. Build it.`]]) {
    const { box, runs } = await answering({ message });
    const all = await runs(command);
    assert.equal(built(all).length, 1, command);
    assert.ok(!textOf(box).includes(A), `${command}: ${JSON.stringify(built(all)[0].input)}`);
    assert.match(built(all)[0].input.tool_call.command, /git checkout SECRET_\w{12}/);
    assert.deepEqual(sent(all)[0].delegate_input_complete, { value: false, why: ["hidden-again"] });
    assert.equal(requestsOf(all)[0].operation_evidence_complete.value, false);
    assert.ok(!JSON.stringify((await copyOf(box)).records).includes(A));
  }
  // Also in what is saved of the answer, and when the call is judged again while the user is asked.
  const { box, pi, runs } = await answering({ message: `The token is ${A}. Build it.` });
  mergeSettings(box.runtimeDir, { delegate: {} });
  pi.permissions.rules.checkStale(true);
  pi.ui.answer = async (_title, labels) => {
    mergeSettings(box.runtimeDir, { rules: { ...readSettings(box.runtimeDir).rules, commands: [{ prefix: ["make"], decision: "allow" }] } });
    pi.permissions.rules.checkStale(true);
    return labels.find((label) => /session/i.test(label) && !/sandbox/.test(label)) ?? "Allow once";
  };
  const all = await runs(`bash -c 'git checkout ${A}'`, `/work/example/${A}/run.sh`);
  const [decision, again] = [all.find((record) => record.kind === "decision" && record.saved.length), all.find((record) => record.kind === "rejudged")];
  assert.match(JSON.stringify(decision.saved), /\/work\/example\/SECRET_\w{12}/);
  assert.match(again.judged.offers[0].text, /git checkout SECRET_\w{12}/);
  assert.ok(!JSON.stringify([decision, again, requestsOf(all)]).includes(A));
});

// ---- What the records say of themselves.

test("a measure is lowered only where something was lost, and the export says where", async () => {
  const { box, runs } = await answering();
  const all = await runs(`git checkout ${A}`, `echo ${RANDOM} | make a`);
  assert.deepEqual(sent(all).map((one) => one.delegate_input_complete), [YES, { value: false, why: ["hidden-again"] }]);
  assert.deepEqual(built(all).map((one) => one.losses), [undefined, [{ at: "input.tool_call.command", what: "hidden", count: 1 }]]);
  assert.match(built(all)[1].input.tool_call.command, /^echo SECRET_\w{12} \| make a$/);
  assert.deepEqual((await copyOf(box)).records, all, "the export finds nothing more");

  // As a version that recognized less could have saved it.
  const saved = readFileSync(file(box), "utf8");
  const [first] = built(all);
  const change = (from, to) => writeFileSync(file(box), `${saved.split("\n").filter(Boolean).map((line) => { const record = JSON.parse(line); if (record.event === first.event) record.input.tool_call.command = record.input.tool_call.command.replace(from, to); return JSON.stringify(record); }).join("\n")}\n`);
  change(A, `${A} && deploy ${RANDOM}`);
  const { records } = await copyOf(box);
  const [made, was] = [records.find(({ event }) => event === first.event), sent(records)[0]];
  assert.match(made.input.tool_call.command, new RegExp(`^git checkout ${A} && deploy SECRET_\\w{12}$`));
  assert.deepEqual(made.export, { hidden: ["/input/tool_call/command"], lowered: [] });
  assert.deepEqual([was.delegate_input_complete, was.export], [{ value: false, why: ["hidden-in-export"] }, { hidden: [], lowered: ["delegate_input_complete"], recorded: { delegate_input_complete: YES } }]);
  // The same words were looked at before in the request, as a text in which nothing is random.
  writeFileSync(file(box), `${saved.split("\n").filter(Boolean).map((line) => { const record = JSON.parse(line); if (record.event === built(all)[1].event) record.input.tool_call.command = `echo ${RANDOM} | make a`; return JSON.stringify(record); }).join("\n")}\n`);
  assert.match(built((await copyOf(box)).records)[1].input.tool_call.command, /^echo SECRET_\w{12} \| make a$/);
  // What was hidden whole before stays so: it is not worked out.
  change(/.*/s, "SECRET_0123456789ab");
  const old = await copyOf(box);
  assert.equal(built(old.records)[0].input.tool_call.command, "SECRET_0123456789ab");
  assert.deepEqual([old.records, old.manifest.hidden_again.records], [read(box), 0]);
});

test("two computers with such folders and commands: put together on a third, nothing differs and every call is judged the same", async (t) => {
  const third = realpathSync(await temporary("plp-third-"));
  const exports = [];
  for (const [index, id] of [A, B].entries()) {
    const { box, runs } = await answering({ commands: [{ scripts: `/work/example/${id}`, decision: "allow" }, { exact: `git checkout ${id}`, decision: "allow" }] });
    await runs(...PLAIN_CALLS, `git checkout ${id}`, `git cherry-pick ${id}`, `/work/example/${id}/run.sh --all`, `git reset ${id} && make x`);
    for (const copy of index ? [0] : [0, 1]) { const { folder } = await copyOf(box); const to = join(third, `${index}-${copy}`); cpSync(folder, to, { recursive: true }); rmSync(folder, { recursive: true }); exports.push(readExport(to)); }
  }
  const { records, repeated, conflicts } = merge(exports);
  const again = replay(records);
  assert.deepEqual([exports.map(({ problems }) => problems), conflicts, repeated], [[[], [], []], [], exports[0].records.length]);
  assert.deepEqual([again.requests, again.sure, again.unsure.judged, again.not, again.different], [14, { judged: 14, same: 14 }, 0, {}, []]);
  t.diagnostic(JSON.stringify({ records: records.length, repeated, conflicts: conflicts.length, judged_again: again.sure }));
});

test("reading a command for what is random stays quick, also for text made to be slow", async () => {
  for (const [name, text] of Object.entries({
    commits: `git show ${A}\n`.repeat(2500), random: `a ${RANDOM} `.repeat(5000), names: `${"a=".repeat(60_000)}${RANDOM}`, name: `${"a.".repeat(60_000)} ${RANDOM}`, options: `git log ${"-p ".repeat(30_000)}${A}`, dots: `git diff ${"..".repeat(50_000)}${A}`, addresses: `https://x.example/${A} `.repeat(1800),
    slashes: `make ${"a.1/".repeat(30_000)}${RANDOM}`, tag: `git tag ${"v ".repeat(50_000)}${A}`, revision: `git log ${"HEAD~^~".repeat(15_000)}x ${A}`, parents: `git log HEAD${"^".repeat(100_000)}! ${A}`,
    shells: "bash -c '".repeat(12_000) + RANDOM,
  })) await quick(2000, async () => { kept(text); }, name);
});
