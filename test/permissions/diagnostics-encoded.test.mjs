// Encoded bytes (base64, and its form for web addresses) whose signs break every long row of letters and digits: hidden in
// commands, in what other tools are given and in web addresses, while names, paths and objects of git stay. Every value is
// made up, and no command is run.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { looksEncoded, looksRandom } from "../../src/permissions/diagnostics/encoded.ts";
import { TEXT } from "../../src/permissions/diagnostics/hide.ts";
import { random, RUN } from "../../src/redact/classify.ts";
import { filesOf, folderOf, read, requestsOf, textOf, written } from "./support/diagnostics.mjs";
import { answering, copyOf } from "./support/diagnostics-machine.mjs";
import { hider, left, made, NAME, PLACES, PREFIXES } from "./support/diagnostics-places.mjs";

const sample = (seed, index, size, how) => createHash("sha256").update(seed + index).digest().subarray(0, size).toString(how);
/** Whether the rule for long rows of letters and digits knows a text by itself. */
const inRows = (text) => [...text.matchAll(RUN)].some(([run]) => random(run));
const YES = { value: true, why: [] };
const WHOLE = new RegExp(`^${NAME}$`);

test("of random bytes, less than one in a hundred is missed at every length, whatever they are made from", (t) => {
  const count = 1500;
  for (const how of ["base64", "base64url"]) for (const size of [16, 22, 23, 24, 32]) {
    const said = [];
    for (const seed of ["review", "another seed "]) {
      let rows = 0, missed = 0;
      for (let index = 0; index < count; index++) {
        const value = sample(seed, index, size, how);
        if (!inRows(value)) rows++;
        if (hider().command("c", `git log -S ${value}`).text.includes(value)) missed++;
      }
      assert.ok(missed < count / 100, `${how}, ${size} bytes: ${missed} of ${count}`);
      assert.ok(rows > count / 10, "and by its rows of letters and digits alone far more would be");
      said.push(`${missed} (${rows})`);
    }
    t.diagnostic(`${how}, ${size} bytes, missed of ${count} (by rows alone): ${said.join(", ")}`);
  }
});

/** One of each form, none of which has a long row; a sign at every place where one can be. */
const VALUES = ["Qw7/tY9+LkZ3vUw/RjBf+sChMg==", "Zk3+vUw9RjBf5sC/hM2dNp0+Q7g=", "Qw7/tY9+LkZ3vUw/RjBf+sCh", "Qw7_tY9-LkZ3vUw_RjBf-sChMg", "Qw7_tY9-LkZ3vUw_RjBf-sChMg==", "x_Qw7tY9LkZ3vUw-RjBf2sChM-", "+Qw7tY9LkZ3vUw+RjBf2sCh/M/", "hQvZkXbTq/YwRnLpSdGm+JcKfW"];
test("a sign can be anywhere in the value, and what is around it stays", () => {
  for (const value of VALUES) {
    assert.ok(!inRows(value) && looksRandom(value) && looksEncoded(value), value);
    for (const form of ["git log -S X", "git log --grep=X", "KEY=X make", "deploy --env=KEY='X' --all", "echo \"X\" | base64 -d", "python3 -c 'f(\"X\")'", "node -e 'f(`X`)'", "make X && deploy X", "bash -c 'deploy --id X'"]) for (const [place, look] of Object.entries(PLACES)) assert.match(look(form.replaceAll("X", value)), left(form), place);
    for (const look of Object.values(PREFIXES)) assert.ok(WHOLE.test(look(["git", "log", "-S", value])[3]));
  }
  // The same characters in the long rows that make a word, or in one that comes again and again, are none.
  for (const text of ["getStateToPostToWebviewAsJson", "xXxXxXxXxXxXxXxXxXxXxX", "aB1aB1aB1aB1aB1aB1aB1aB1"]) assert.ok(!looksEncoded(text), text);
});

test("in what another tool is given it is hidden too, also in a web address, and one value has one name everywhere", () => {
  // Of an address only that part goes, whichever rule finds it.
  assert.match(made("request", ["tool_call", "arguments"], { url: "https://x.example/a/a1B2c3D4e5F6g7H8i9J0k/b" }).is.url, left("https://x.example/a/X/b"));
  for (const value of VALUES) {
    const { is, losses } = made("request", ["tool_call", "arguments"], { note: value, list: ["--id", value], deep: { text: `use ${value} now` }, path: "src/index.ts", count: 3 });
    assert.ok(WHOLE.test(is.note) && is.list[1] === is.note && is.list[0] === "--id" && !JSON.stringify(is).includes(value), value);
    assert.deepEqual([is.path, is.count, losses.length], ["src/index.ts", 3, 3]);
    assert.match(made("request", ["tool_call", "arguments"], { url: `https://x.example/a?z=1&k=${value}&y=2` }).is.url, /^https:\/\/x\.example\/a\?z=1&k=SECRET_\w{12}&y=2$/);
    if (/[+/]/.test(value)) continue;
    for (const address of ["https://x.example/a/X/b?z=1", "https://x.example/a?k=X", "https://x.example/a#X"]) assert.match(made("request", ["tool_call", "command"], { text: `curl ${address.replace("X", value)} -o a` }).is.text, left(`curl ${address} -o a`));
  }
});

/** What looks a little like it and is none: names that people and tools write. */
const COMMIT = "7d3e91ac04f25b68c1e0d97a3b5f482c6e19a0d8", COMMIT64 = "9c1f0a7be3d25846f1c09e7ab4d3528617fe0c9b8a7d6e5f4c3b2a190817263f";
const ORDINARY = [
  "cat src/permissions/diagnostics/command-words.ts", "node /work/app/packages/HttpClientFactory/src/TypeScriptServerHost.ts", "ls apps/vscode/src/core/controller/state/getStateToPostToWebview.ts", "cat /private/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/Test-1", "ls /tmp/TemporaryDirectory.x8aQ2z/out",
  "npm install @aws-sdk/client-s3@3.876.0 @types/node@24.1.0", "pip install scikit-learn==1.4.2 PyYAML==6.0.1", "brew install --cask visual-studio-code", "docker run -p 8080:80 ghcr.io/owner/ImageName-Alpine3.20:v1.2.3-rc.1", "tar xzf Python-3.13.0a1-macos11.0-arm64.tar.gz", "xcodebuild -scheme MyAppUITests -destination 'platform=iOS Simulator,name=iPhone 16 Pro' test",
  `git show ${COMMIT}`, `git show ${COMMIT64}`, `git log ${COMMIT}..${COMMIT} --format=%H`, `git show ${COMMIT}:src/HttpServer.ts`, "git push origin feature/JIRA-1234-AddOAuth2-LoginForV2Api", "git checkout -b fix/HTTPServer-TLS-Handshake", "git worktree add ../wt-UserAuthV2 main", "git bisect run ./scripts/testAll.sh", "git log -S getElementsByTagNameNS", "git log --grep Merge_PullRequest_From_MainBranch", "git tag v2026.12.30-RC1", "git branch --contains HEAD~3",
  "deploy --id=3F2504E0-4F89-41D3-9A0C-0305E82C3301", "deploy --id 3f2504e0-4f89-41d3-9a0c-0305e82c3301", "ls build/Debug-iphonesimulator/MyAppTests.xctest", `/work/example/${COMMIT}/run.sh`, "curl https://api.github.com/repos/ReactiveX/RxJS/commits/0c76e64", "open https://developer.apple.com/documentation/UIKit/UIViewControllerTransitionCoordinator", "curl -L https://github.com/BurntSushi/ripgrep/releases/download/14.1.0/ripgrep-14.1.0-x86_64-apple-darwin.tar.gz",
  "java -Dorg.gradle.jvmargs=-Xmx2g -XX:+UseG1GC -jar GradleWrapperMain.jar", "grep -rn 'SetNoticeHideRateLimitModelNudge\\|GetFinalPathNameByHandleW' src", "echo SGVsbG8= | base64 -d", "date +%Y-%m-%dT%H:%M:%SZ", "deploy --from 2026-12-30T09:51:37Z", "NODE_ENV=production npm run build -- --target=ES2022,Chrome120,Safari17",
];
test("paths, packages, versions, names, addresses and objects of git stay as they are, and nothing is lost of their records", async () => {
  for (const command of ORDINARY) for (const [place, look] of Object.entries(PLACES)) assert.equal(look(command), command, place);
  // Capitals, small letters and digits packed this close are taken for encoded bytes: the price of finding those.
  assert.ok(looksEncoded("HTTPServerTLSv1_3Handshake"));
  for (const text of ORDINARY.filter((one) => !inRows(one))) assert.deepEqual(made("request", ["tool_call", "arguments"], { note: text }).losses, [], text);
  for (const words of [["node", "packages/HttpClientFactory/src/TypeScriptServerHost.ts"], ["npm", "install", "@aws-sdk/client-s3@3.876.0"], ["git", "show", COMMIT]]) for (const look of Object.values(PREFIXES)) assert.deepEqual(look(words), words);
  const { box, runs } = await answering();
  const all = await runs(...ORDINARY);
  for (const [index, request] of requestsOf(all).entries()) {
    assert.deepEqual([request.tool_call.command.text, request.losses], [ORDINARY[index], undefined]);
    // The check itself cannot tell everything that some of them do.
    for (const { why } of [request.operation_evidence_complete, request.decision_replayable]) assert.ok(!why.includes("hidden"));
  }
  assert.ok(requestsOf(all).filter((one) => one.operation_evidence_complete.value === true).length > ORDINARY.length / 2);
  assert.deepEqual((await copyOf(box)).records, all);
});

test("a path that the call is known to use stays, and a value that is known by its name is hidden though it is in one", () => {
  const folder = "/work/builds/Qw7_tY9-LkZ3vUw_RjBf-sChMg";
  const hide = hider();
  hide.knowPaths([`${folder}/a`]);
  assert.equal(hide.command("c", `make -C ${folder}/a`).text, `make -C ${folder}/a`);
  assert.ok(!hide.command("c", `make -C ${folder}/a API_TOKEN=${folder}/a`).text.includes(`API_TOKEN=${folder}`));
  assert.ok(!hider().command("c", `make -C ${folder}/a`).text.includes("Qw7_"), "not known");
});

test("in a long command it is hidden wherever it is, also in the end that is kept, and long texts of one kind do no harm", () => {
  const [value] = VALUES;
  for (const filler of ["echo ordinary words\n".repeat(9000), "a=".repeat(2000), "xXxX/".repeat(30_000), "aB1+".repeat(30_000), "/".repeat(150_000), "Ab-1_".repeat(30_000)]) {
    const kept = hider().command("c", `deploy ${value}\n${filler}\ndeploy --id=${value} && make ${value}`);
    assert.ok(!JSON.stringify(kept).includes(value), filler.slice(0, 6));
    assert.ok(kept.text !== undefined, filler.slice(0, 6));
  }
  assert.equal(hider().command("c", `deploy ${value} ${"a ".repeat(TEXT.whole)}`).omitted, "too-long");
});

// ---- The whole way.

const file = (box) => join(folderOf(box), filesOf(box)[0]);
test("neither what is saved nor its export has one, and only the call that had it is said to have lost something", async (t) => {
  const { box, runs, pi } = await answering();
  const commands = VALUES.flatMap((value) => [`git log -S ${value}`, "git status --short", `deploy --id=${value} && echo ${value}`]);
  const all = await runs(...commands);
  for (const [index, value] of VALUES.entries()) await pi.call("send_mail", { to: "x", note: value, list: ["--id", value] }, `m${index}`);
  await written(pi);
  const { records, manifest } = await copyOf(box);
  for (const value of VALUES) for (const text of [textOf(box), JSON.stringify(records)]) assert.ok(!text.includes(value.replace(/=+$/, "")), value);
  assert.deepEqual([records, manifest.hidden_again.records], [read(box), 0]);
  for (const [index, request] of requestsOf(all).entries()) {
    if (index % 3 === 1) { assert.deepEqual([request.operation_evidence_complete, request.losses, request.tool_call.command.text], [YES, undefined, "git status --short"]); continue; }
    assert.deepEqual([request.operation_evidence_complete.value, request.decision_replayable.value, request.authorization_context_complete], [false, "unknown", YES]);
    assert.ok(request.losses.some(({ at, what }) => at === "tool_call.command" && what === "hidden"));
  }
  for (const request of requestsOf(read(box)).slice(commands.length)) assert.deepEqual([request.operation_evidence_complete.value, WHOLE.test(request.tool_call.arguments.note)], [false, true]);
  t.diagnostic(`${commands.length + VALUES.length} calls, ${records.length} records`);
});

test("the export hides it by itself where a version that knew less saved it, in every kind of record", async () => {
  const { box, runs } = await answering();
  const all = await runs("git checkout HEAD~1", "make demo");
  const saved = readFileSync(file(box), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const [request] = requestsOf(all), input = all.find(({ state }) => state === "built"), rules = all.filter(({ what }) => what === "rules").at(-1);
  const change = async (event, edit) => {
    writeFileSync(file(box), `${saved.map((record) => { const one = structuredClone(record); if (one.event === event) edit(one); return JSON.stringify(one); }).join("\n")}\n`);
    return (await copyOf(box)).records;
  };
  for (const value of VALUES) {
    const gone = (records) => assert.ok(!JSON.stringify(records).includes(value.replace(/=+$/, "")), value);
    const asked = await change(request.event, (one) => { one.tool_call.command.text = `git log -S ${value}`; one.judged.offers = [{ text: `git log -S ${value}`, prefix: ["git", "log", "-S", value] }]; });
    gone(asked);
    const [one, other] = requestsOf(asked);
    assert.match(one.tool_call.command.text, left("git log -S X"));
    assert.deepEqual([one.export.hidden.sort(), [...one.export.lowered].sort(), one.export.recorded], [["/judged/offers/0/prefix/3", "/judged/offers/0/text", "/tool_call/command/text"], ["decision_replayable", "operation_evidence_complete"], { operation_evidence_complete: request.operation_evidence_complete, decision_replayable: request.decision_replayable }]);
    assert.deepEqual([one.authorization_context_complete, other], [YES, requestsOf(all)[1]]);
    const made = await change(input.event, (each) => { each.input.tool_call.command = `make ${value}`; });
    gone(made);
    assert.deepEqual([requestsOf(made)[0], made.find(({ state }) => state === "sent").delegate_input_complete], [request, { value: false, why: ["hidden-in-export"] }]);
    const ruled = await change(rules.event, (each) => { each.rules.commands = [{ exact: `make ${value}`, decision: "allow" }]; each.entries = [{ scope: "global", rule: { type: "command", prefix: ["make", value], decision: "allow" } }]; });
    gone(ruled);
    assert.equal(requestsOf(ruled)[0].decision_replayable.value, "unknown");
  }
});
