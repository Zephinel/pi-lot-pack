// Commands in permission diagnostics: only a word that a subcommand of git takes as a commit or another object keeps its
// long id, and every place that has a command looks at it in the same way, saved and exported, each on its own. Every value
// is made up, and no command is run.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createHider, TEXT } from "../../src/permissions/diagnostics/hide.ts";
import { filesOf, folderOf, inMemory, ran, read, requestsOf, textOf, written } from "./support/diagnostics.mjs";
import { answering, copyOf } from "./support/diagnostics-machine.mjs";
import { replay } from "./support/exports.mjs";
import { mergeSettings, readSettings } from "./support/settings.mjs";

const SHORT = "7d3e91ac04f25b68c1e0d97a3b5f482c6e19a0d8";
const LONG = "9c1f0a7be3d25846f1c09e7ab4d3528617fe0c9b8a7d6e5f4c3b2a190817263f";
const RANDOM = "a1B2c3D4e5F6g7H8i9J0k";
const SLASHED = "wJalrXUtnFEMI/K7MDENG9bPxRfiCYEXAMPLEKEY1x";
const NAME = "SECRET_[0-9a-f]{12}";
const file = (box) => join(folderOf(box), filesOf(box)[0]);
const built = (records) => records.filter((record) => record.state === "built");
const sent = (records) => records.filter((record) => record.state === "sent");
const YES = { value: true, why: [] };
const fill = (form, id) => form.replaceAll("X", id);
function made(of, place, given) {
  const hide = createHider("0".repeat(64), { home: "", user: "", host: "" }).record();
  return hide.finish(hide.field(place.join("."), given, of, ...place));
}

// ---- What a word of git is. X: the id.

const OBJECTS = [
  "git show X", "git show X^", "git show X~2", "git show X:src/a.ts", "git show X:a.ts X~1:a.ts", "git show --stat X", "git show --format=fuller X", "git show -U10 X", "git log X", "git log -5 X", "git log -n 5 X", "git log -n5 X", "git log --oneline --graph X",
  "git log --author me X", "git log -S needle X", "git log X..HEAD", "git log ..X", "git log ^X HEAD", "git log HEAD X", "git log X -- src", "git rev-list --count X", "git diff X", "git diff X X", "git diff X..X", "git diff X...HEAD --stat", "git diff HEAD~2 X", "git diff --name-only 55c60d2 X",
  "git checkout X", "git checkout -q --detach X", "git checkout -b fix X", "git checkout X src/a.ts", "git switch --detach X", "git switch -c fix X", "git reset --hard X", "git restore --source X src/a.ts", "git cherry-pick X", "git cherry-pick -m 1 X", "git cherry-pick X^..X", "git revert --no-edit X",
  "git merge X", "git merge --no-ff -m text X", "git merge-base main X", "git merge-base --is-ancestor X HEAD", "git rebase X", "git rebase --onto X X", "git rebase -i X", "git rev-parse X", "git rev-parse --verify X", "git cat-file -p X", "git cat-file -t X", "git cat-file commit X", "git ls-tree -r X", "git archive -o a.tar X",
  "git tag v1 X", "git tag -a v1 -m text X", "git tag -f v1 X", "git tag --points-at X", "git tag --contains X", "git branch fix X", "git branch -f fix X", "git branch --contains X", "git branch -a --contains X", "git worktree add ../fix X", "git worktree add -b fix ../fix X", "git worktree add --detach ../fix X",
  "git bisect start X X", "git bisect good X", "git bisect bad X", "git bisect skip X", "git bisect reset X", "git fetch origin X", "git push origin X:refs/heads/fix", "git push --force origin X:main", "git commit --fixup X", "git commit --amend --no-edit --reuse-message X", "git blame X -- a.ts", "git blame X a.ts", "git describe --tags X",
  "git format-patch -1 X", "git diff-tree --no-commit-id -r X", "git name-rev X", "git -C ../x show X", "git --no-pager log X", "/usr/bin/git show X",
];
const OTHERS = [
  // Another program's words.
  "make X", "git bisect run make X", "git bisect run python3 check.py X", "git bisect run ./check-login alice X", "git bisect run git show X", "git bisect run sh -x X", "git rebase -x X HEAD", "git submodule foreach X", "git difftool -x X HEAD", "sudo git show X", "legit show X",
  // Names, folders, remotes and lists of names.
  "git tag X", "git tag -a X", "git tag -a -m text X", "git tag X HEAD", "git tag -d X", "git tag -d v1 X", "git tag -v X", "git tag -l X", "git tag v1 X -l", "git tag --contains HEAD v1 X", "git tag v1 X --list", "git branch X", "git branch X HEAD", "git branch -5 a X", "git branch -d X", "git branch -D a X", "git branch -m a X", "git branch a X --list", "git branch --merged HEAD a X",
  "git branch -u X", "git checkout -b X", "git checkout -b X HEAD", "git checkout --orphan X", "git switch X", "git switch -c X", "git worktree add X", "git worktree add X HEAD", "git worktree add -b X ../a", "git worktree remove X", "git worktree lock --reason X a", "git push X", "git push X:main", "git push X main", "git push origin X", "git push origin main:X", "git push origin --delete X", "git push -o X origin main",
  "git fetch X", "git fetch origin main:X", "git remote add X u", "git clone X", "git stash push -m X", "git bisect X", "git bisect terms X", "git bisect start --term-old X", "git bisect replay X", "git bisect log X", "git cat-file X", "git cat-file --batch X", "git config a.b X", "git notes add -m X", "git show-ref X", "git ls-remote origin X",
  // Text to look for, numbers, files.
  "git log -n X", "git log --max-count X", "git log --skip X", "git log --grep X", "git log -S X", "git log -SX", "git log -G X", "git log --author X", "git log --since X", "git log --grep=X", "git log --pretty=X", "git log -L X HEAD", "git show -S X HEAD", "git diff -G X", "git diff -U X", "git diff -O X", "git commit -m X", "git commit -am X", "git commit -F X",
  "git commit X", "git merge -m X HEAD", "git merge -s X HEAD", "git cherry-pick -m X HEAD", "git revert -m X HEAD", "git describe --match X", "git blame -L X a.ts", "git blame X", "git blame a.ts X", "git grep X", "git show -- X", "git log -- X", "git log HEAD -- X", "git checkout -- X", "git checkout HEAD X", "git checkout HEAD -- X", "git reset HEAD X", "git restore X", "git add X", "git rm X",
  "git log src/a.ts X", "git diff src/a.ts X", "git diff --no-index X X", "git diff a b --no-index X", "git diff --output X", "git rev-parse --sq-quote X", "git rev-parse --default X", "git show HEAD:X", "git show xX", "git show X-a", "git show ../..X", "git tag -a v1 X -m X",
  // What a shell makes of a word can be an option too.
  "git tag $A v1 X", "git show \"$A\" X", "git tag v1 X $(cat a)", "git -c a.b=c show X", "git --git-dir X show", "git --git-dir a show X", "GIT show X", "git Show X", "git X", "git",
];
/** The words of a command that has nothing to be read by a shell. */
const plain = (form) => !/["$']/.test(form);

test("the id of an object of git stays where the subcommand takes one, and nowhere else: as a text, as a list of words, and in each record", (t) => {
  for (const [forms, stays] of [[OBJECTS, true], [OTHERS, false]]) for (const form of forms) for (const id of [SHORT, LONG, RANDOM]) {
    const command = fill(form, id);
    const known = stays && id !== RANDOM;
    const places = {
      request: made("request", ["tool_call", "command"], { text: command }).text, delegate: made("delegate", ["input", "tool_call"], { command }).command, offer: made("request", ["judged", "offers"], [{ text: command }])[0].text, again: made("rejudged", ["judged", "offers"], [{ text: command }])[0].text,
      exact: made("rules", [], { rules: { commands: [{ exact: command }] } }).rules.commands[0].exact, entry: made("rules", [], { entries: [{ rule: { exact: command } }] }).entries[0].rule.exact, saved: made("decision", ["saved"], [{ rule: { exact: command } }])[0].rule.exact, granted: made("grant", ["added"], [{ rule: { exact: command } }])[0].rule.exact,
      ...(plain(form) ? { prefix: made("rules", [], { rules: { commands: [{ prefix: command.split(" ") }] } }).rules.commands[0].prefix.join(" "), offered: made("request", ["judged", "offers"], [{ prefix: command.split(" ") }])[0].prefix.join(" ") } : {}),
    };
    for (const [place, is] of Object.entries(places)) {
      if (known) assert.equal(is, command, place);
      else {
        assert.ok(!is.includes(id), `${place}: ${is}`);
        assert.equal(is.replace(/SECRET_[0-9a-f]{12}(?:"|(?=\s|$))/g, "").split(" ")[0], command.split(" ")[0], `${place}: the rest stays: ${is}`);
      }
    }
  }
  t.diagnostic(`stay: ${OBJECTS.length} forms, hidden: ${OTHERS.length} forms, each with 40, 64 and other characters`);
});

// ---- The whole way: saved, and exported.

/** Commands with something that has to be hidden, and what is left of them. */
const SEARCHES = [`git log -S X`, `git log --grep X`, `git log -G X -5`, `git log -S X && git status`, `git log --oneline | grep X`, `git -C /work/other log -S X`, `git bisect run make X`, `git bisect run python3 check.py X`, `git bisect run ./check-login alice X`, `git tag X`, `git branch X`, `git worktree add X`, `git push X`, `cd sub && deploy X`, `git log -n X`, `git commit -m X`, `make X`, `git checkout ${SHORT.replace("7d", "8e")} && deploy X`];
const EACH = { SHORT, LONG, RANDOM, SLASHED };

test("what is searched for or given to another program is in no record, saved or exported, and each record says what it lost", async (t) => {
  const { box, runs } = await answering();
  const forms = SEARCHES.flatMap((form) => Object.values(EACH).map((secret) => [form, secret]));
  const all = await runs(...forms.map(([form, secret]) => fill(form, secret)));
  const { records, manifest } = await copyOf(box);
  for (const [where, text] of [["saved", textOf(box)], ["exported", JSON.stringify(records)]]) for (const [name, secret] of Object.entries(EACH)) assert.ok(!text.includes(secret), `${name} ${where}`);
  // Nor a half of it, as the name of a folder that was looked up.
  for (const part of SLASHED.split("/")) assert.ok(!textOf(box).includes(part), part);
  assert.deepEqual([records, manifest.hidden_again.records], [all, 0], "the export has nothing more to hide");

  const requests = requestsOf(all);
  assert.equal(requests.length, forms.length);
  let asked = 0;
  for (const [index, [form]] of forms.entries()) {
    const request = requests[index];
    assert.match(request.tool_call.command.text, new RegExp(`^${form.replace(/[|.]/g, "\\$&").replace("X", NAME)}$`));
    assert.ok(request.losses.some(({ at, what }) => at === "tool_call.command" && what === "hidden"), form);
    assert.deepEqual([request.operation_evidence_complete.value, request.operation_evidence_complete.why.includes("hidden"), request.decision_replayable, request.authorization_context_complete], [false, true, { value: "unknown", why: ["hidden"], verified: false }, YES], form);
    for (const one of all.filter(({ id, state }) => id === request.id && state === "built")) { asked++; assert.equal(one.input.tool_call.command, request.tool_call.command.text); assert.ok(one.losses.some(({ at }) => at === "input.tool_call.command")); }
    for (const one of sent(all).filter(({ id }) => id === request.id)) assert.deepEqual(one.delegate_input_complete, { value: false, why: ["hidden-again"] });
  }
  assert.ok(asked > SEARCHES.length);
  t.diagnostic(`${forms.length} calls, ${asked} also made for the model: nothing of what was hidden is in ${all.length} records`);
});

test("a call with no offer, no model and nothing after it hides what is in its command by itself", async () => {
  // Allowed without a question; refused by the rules; refused before them.
  for (const [settings, command] of [[{}, `git log -S ${RANDOM}`], [{}, `git log --grep ${SHORT}`], [{ level: "strict" }, `make ${LONG}`]]) {
    const { box, pi, runs } = await answering();
    mergeSettings(box.runtimeDir, { delegate: {}, ...settings });
    pi.permissions.rules.checkStale(true);
    pi.ui.answer = () => "Deny";
    const all = await runs(command);
    const [request] = requestsOf(all);
    assert.deepEqual([all.filter(({ kind }) => kind === "delegate").length, JSON.stringify(request.judged.offers ?? []).includes("SECRET_")], [0, false], command);
    assert.match(request.tool_call.command.text, new RegExp(`${NAME}$`));
    assert.equal(request.operation_evidence_complete.value, false);
    // The one record alone, as it is saved.
    for (const secret of [RANDOM, SHORT, LONG]) assert.ok(!textOf(box).includes(secret));
  }
  const { diagnostics, records } = inMemory();
  diagnostics.refused({ toolName: "bash", input: { command: `git log -S ${RANDOM}` }, toolCallId: "c" }, "/work/project", "closed");
  assert.match((await records()).find(({ kind }) => kind === "request").tool_call.command.text, new RegExp(`^git log -S ${NAME}$`));
});

test("a long command is looked at whole and then cut, and its end alone keeps no id: what a word there is depends on what is gone", async () => {
  const filler = `${"echo some words\n".repeat(9000)}`;
  const { box, runs } = await answering();
  const all = await runs(`git show ${SHORT}\n${filler}git log -S ${RANDOM}\ngit show ${SHORT}`);
  const { command } = requestsOf(all)[0].tool_call;
  assert.ok(command.length > TEXT.most && command.end);
  assert.ok(!textOf(box).includes(RANDOM));
  assert.ok(command.text.startsWith(`git show ${SHORT}\n`) && command.end.endsWith(`git show ${SHORT}`));
  const [exported] = requestsOf((await copyOf(box)).records);
  assert.match(exported.tool_call.command.end, new RegExp(`git log -S ${NAME}\\ngit show ${NAME}$`));
  assert.ok(exported.export.hidden.includes("/tool_call/command/end"));
});

test("the export looks by itself: a record as a version that hid less saved it, or as somebody wrote it, is hidden, and says so", async () => {
  const { box, runs } = await answering();
  const all = await runs("git checkout HEAD~1", "make demo", `git -C /work/other log ${SHORT.replace("7d", "8e")}`);
  const saved = readFileSync(file(box), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const [request] = requestsOf(all), [input] = built(all), [asked] = sent(all);
  const change = async (event, edit) => {
    writeFileSync(file(box), `${saved.map((record) => { const one = structuredClone(record); if (one.event === event) edit(one); return JSON.stringify(one); }).join("\n")}\n`);
    return copyOf(box);
  };
  assert.deepEqual((await change("none", () => {})).records, all);
  for (const secret of Object.values(EACH)) for (const form of ["git log -S X", "git log --grep X", "git log -S X && git status", "git bisect run make X", "git tag X", "git push X"]) {
    const command = fill(form, secret), left = new RegExp(`^${form.replace("X", NAME)}$`);
    // Only the request has it.
    for (const put of [(one) => { one.tool_call.command.text = command; }, (one) => { one.tool_call.command = command; }, (one) => { one.tool_call.command = { text: "git status", end: ` ${command}`, length: 200_000 }; }]) {
      const { records } = await change(request.event, put);
      const one = records.find(({ event }) => event === request.event);
      assert.ok(!JSON.stringify(records).includes(secret), command);
      const { hidden, lowered, recorded } = one.export;
      assert.match(hidden.join(), /^\/tool_call\/command(?:\/text|\/end)?$/);
      assert.deepEqual([lowered.sort(), recorded.operation_evidence_complete.value, one.operation_evidence_complete], [["decision_replayable", "operation_evidence_complete"], true, { value: false, why: ["hidden-in-export"] }]);
      assert.deepEqual([one.decision_replayable, one.authorization_context_complete], [{ value: "unknown", why: ["hidden-in-export"], verified: false }, YES]);
      // What the model was sent has nothing of it, so nothing is said to be lost there.
      assert.deepEqual(sent(records)[0].delegate_input_complete, YES);
    }
    // Beside it, what it was taken for.
    const cwd = request.tool_call.working_directory;
    const { records: taken } = await change(request.event, (one) => { one.tool_call.command.text = command; one.tool_call.paths = [{ path: `${cwd}/${secret}`, written: secret, access: "unknown", area: "trusted", guessed: true }]; one.answers.realpath = [[`${cwd}/${secret}`, null], [`${cwd}/${secret.split("/")[0]}`, null], [cwd, cwd]]; });
    for (const part of secret.split("/")) assert.ok(!JSON.stringify(taken).includes(part), `${command}: ${part}`);
    assert.deepEqual(requestsOf(taken)[0].answers.realpath.at(-1), [cwd, cwd]);
    // The same words are in another field before, where nothing says that they are a command.
    const { records: twice } = await change(request.event, (one) => { one.leaf = command; one.tool_call.command.text = command; });
    assert.ok(!JSON.stringify(twice).includes(secret));
    // Only what was made for the model has it.
    const { records } = await change(input.event, (one) => { one.input.tool_call.command = command; });
    assert.ok(!JSON.stringify(records).includes(secret));
    assert.match(built(records)[0].input.tool_call.command, left);
    assert.deepEqual([requestsOf(records)[0], sent(records).find(({ event }) => event === asked.event).delegate_input_complete], [request, { value: false, why: ["hidden-in-export"] }]);
    // Only a rule has it, or what a call saved.
    const rules = all.filter(({ what }) => what === "rules").at(-1);
    const ruled = await change(rules.event, (one) => { one.rules.commands = [{ exact: command, decision: "allow" }]; one.entries = [{ scope: "global", rule: { type: "command", prefix: command.split(" "), decision: "allow" } }]; });
    assert.ok(!JSON.stringify(ruled.records).includes(secret), `${command}: a rule`);
    assert.equal(requestsOf(ruled.records)[0].decision_replayable.value, "unknown");
  }
});

test("a key that one record of a call names as one is hidden in those after it, also where they have it as any commit", async () => {
  const command = `API_TOKEN=${SHORT} git checkout ${SHORT}`;
  const { box, runs } = await answering();
  const all = await runs(`git checkout ${SHORT}`);
  // As a version that did not share it saved them: in what was sent, the first is hidden already.
  writeFileSync(file(box), `${all.length ? readFileSync(file(box), "utf8").split("\n").filter(Boolean).map((line) => {
    const one = JSON.parse(line);
    if (one.kind === "request") one.tool_call.command.text = command;
    if (one.state === "built") one.input.tool_call.command = `API_TOKEN=7d******d8 git checkout ${SHORT}`;
    return JSON.stringify(one);
  }).join("\n") : ""}\n`);
  const { records } = await copyOf(box);
  assert.ok(!JSON.stringify(records).includes(SHORT));
  assert.equal(sent(records)[0].delegate_input_complete.value, false);
});

test("how a command ended is hidden with what the call's request hid", async () => {
  const { box, pi } = await answering();
  const secret = "hunter2Secret";
  await pi.call("bash", { command: `deploy --token ${secret}` }, "c");
  (await pi.permissions.diagnostics()).ran("c", { where: "inside", code: 1, blockedPaths: [`/work/${secret}/x`] });
  await ran(pi, "c");
  await written(pi);
  const [outcome] = read(box).filter(({ kind }) => kind === "outcome");
  assert.match(outcome.command.blockedPaths[0], new RegExp(`^/work/${NAME}/x$`));
  assert.ok(!textOf(box).includes(secret));
});

test("a value that is far longer than any key is hidden with the others, and the call is still saved", async () => {
  const value = `${"a.1-".repeat(20_000)}${RANDOM}`;
  const { box, runs } = await answering();
  const all = await runs(`make ${value} && deploy --token hunter2Secret`, `echo ${value}`);
  assert.deepEqual([requestsOf(all).length, all.filter(({ kind }) => kind === "gap" || kind === "failure").length], [2, 0]);
  assert.match(requestsOf(all)[0].tool_call.command.text, new RegExp(`^make ${NAME} && deploy --token ${NAME}$`));
  for (const secret of [value, RANDOM, "hunter2Secret"]) assert.ok(!textOf(box).includes(secret));
});

// ---- Rules that many calls share.

test("rules that name what one call hides: that call has them hidden, every other names them as they are and can be judged again", async () => {
  const rule = { exact: `git show ${SHORT}`, decision: "deny" };
  const { box, runs } = await answering({ commands: [rule] });
  const all = await runs(`make ${SHORT}`, "git status", `git show ${SHORT}`);
  const [first, second, third] = requestsOf(all);
  const rulesOf = ({ rules }) => all.filter(({ what, id }) => what === "rules" && id === rules);
  assert.deepEqual([rulesOf(first).length, rulesOf(second).length], [1, 1]);
  assert.match(rulesOf(first)[0].rules.commands[0].exact, new RegExp(`^git show ${NAME}$`));
  assert.ok(rulesOf(first)[0].losses.length, "it says that it is not as it was");
  assert.deepEqual([rulesOf(second)[0].rules.commands[0].exact, rulesOf(second)[0].losses, second.rules === third.rules], [rule.exact, undefined, true]);
  assert.deepEqual([first, second, third].map(({ decision_replayable: one }) => one.value), ["unknown", true, true]);
  const again = replay((await copyOf(box)).records);
  assert.deepEqual([again.sure, again.different], [{ judged: 2, same: 2 }, []]);

  // Judged again by other rules while the user is asked: in those it is hidden too.
  const other = await answering();
  mergeSettings(other.box.runtimeDir, { delegate: {} });
  other.pi.permissions.rules.checkStale(true);
  other.pi.ui.answer = async () => {
    mergeSettings(other.box.runtimeDir, { rules: { ...readSettings(other.box.runtimeDir).rules, commands: [rule] } });
    other.pi.permissions.rules.checkStale(true);
    return "Allow once";
  };
  const later = await other.runs(`make ${SHORT}`);
  const [rejudged] = later.filter(({ kind }) => kind === "rejudged");
  assert.match(later.find(({ id }) => id === rejudged.rules).rules.commands[0].exact, new RegExp(`^git show ${NAME}$`));
});

test("a folder or a file that is named by a commit or a build: a command keeps it as a path, and no other word because of it", async () => {
  const { box, runs } = await answering();
  const kept = [`cat /work/other/${SHORT}/notes`, `cat /work/builds/${RANDOM}/x.js`, `cat dist/${RANDOM}/x.js`, "cat /work/3f2504e0-4f89-41d3-9a0c-0305e82c3301/x", `make /private/var/folders/78/${RANDOM}/T/x`, `/work/example/${SHORT}/run.sh --all`];
  const all = await runs(...kept);
  assert.deepEqual([requestsOf(all).map(({ tool_call: call }) => call.command.text), all.flatMap(({ losses = [] }) => losses), (await copyOf(box)).records], [kept, [], all]);
  const hide = createHider("0".repeat(64), { home: "", user: "", host: "" }).record();
  hide.knowPaths([`/work/${SHORT}`], `/work/${SHORT}`);
  assert.match(hide.command("c", `make ${SHORT}`).text, new RegExp(`^make ${NAME}$`), "the name of the folder it is in");
  const inside = createHider("0".repeat(64), { home: "", user: "", host: "" }).record();
  inside.knowPaths([], `/work/x/${SHORT}`);
  assert.match(inside.command("c", `make x/${SHORT}`).text, new RegExp(`^make ${NAME}$`), "the end of the folder it is in");
  assert.match(inside.command("c", `git show ${LONG} && deploy a-${LONG}`).text, new RegExp(`^git show ${NAME} && deploy ${NAME}$`), "as a part of another word");
  // The folders above it that are plain words stay in every other path.
  assert.match(inside.command("c", `make src/lib/${RANDOM}/x`).text, new RegExp(`^make ${NAME}$`));
  assert.match(inside.text("c", `/work/src/lib/a /work/src/lib/${RANDOM} /w/src/lib/${RANDOM}/x`).text, new RegExp(`^/work/src/lib/a /work/${NAME} /w/${NAME}$`));
  // Where git says that it is a file, as a name alone it is still one that can be anything.
  hide.knowPaths([SHORT, `/work/${LONG}/b`, `/${SLASHED}`]);
  for (const [command, left] of [[`git show -- ${SHORT}`, "git show -- "], [`cat ${SHORT}`, "cat "], [`make /${SLASHED}`, "make "]]) assert.match(hide.command("c", command).text, new RegExp(`^${left}${NAME}$`));
  assert.match(hide.command("c", `cat x/${SHORT}`).text, new RegExp(`^cat ${NAME}$`));
});
