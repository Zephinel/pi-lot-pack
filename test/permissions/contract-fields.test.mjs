// The contract matrix of the mutation run beyond the decision's kind, which test/permissions/corpus/contracts.jsonl
// holds: the fields a decision passes on (why, whether the delegate may answer, what an answer remembers, the facts),
// that what a question offers to remember lets the line through next time, where cp and mv put files, and how a
// command's secrets are hidden. Each case is written out here, not read from the tables of the code it checks.
import assert from "node:assert/strict";
import { test } from "node:test";

import { redactCommand, redactInput, redactOutgoing, redactText } from "../../src/redact/index.ts";
import { ruleOf } from "../../src/permissions/rules/model.ts";
import { evaluate } from "../../src/permissions/evaluate/index.ts";
import { onlyReads } from "../../src/toolsets/read-only.ts";
import { evaluateCorpusCase, fakeEnvironment, HOME, PROJECT, rulesFor } from "./support/corpus-fixture.mjs";

const bash = (command, extra = {}, level = "balanced") => evaluateCorpusCase({ tool: "bash", dir: "read-and-change", input: { command }, ...extra }, level);

// M5: what a decision passes on, for one line of each kind. The delegate reads `reason` and `delegable`; the question
// offers `suggestion` and `more`; the delegate and the log read `facts.network`.
const FIELDS = [
  ["curl https://example.com", { kind: "ask", reason: "network-command", delegable: true, network: true, suggestion: { kind: "command", prefix: ["curl"] } }],
  ["git push", { kind: "ask", reason: "network-command", delegable: true, network: true, suggestion: { kind: "command", prefix: ["git", "push"] } }],
  ["make build", { kind: "ask", reason: "no-command-rule", delegable: true, network: false, suggestion: { kind: "command", prefix: ["make", "build"] } }],
  ["npm run build", { kind: "ask", reason: "no-command-rule", delegable: true, network: false, suggestion: { kind: "command", prefix: ["npm", "run", "build"] } }],
  ["rtk git status", { kind: "ask", reason: "no-command-rule", delegable: true, network: false, suggestion: { kind: "command", prefix: ["rtk", "git", "status"] } }],
  ["cat /work/private.txt", { kind: "ask", reason: "outside-directories", delegable: true, network: false, suggestion: { kind: "directory", path: "/work", access: "read-only" } }],
  ["touch a.txt", { kind: "ask", reason: "readonly-directory", delegable: true, network: false, suggestion: { kind: "directory", path: PROJECT, access: "read-and-change" } }, { dir: "read-only" }],
  ["rm /tmp/plp-x", { kind: "ask", reason: "shared-removal", delegable: true, network: false, suggestion: undefined }],
  ["echo $(id)", { kind: "ask", reason: "complex-shell", delegable: true, network: false, suggestion: { kind: "command-exact", text: "echo $(id)" } }],
  ["export HOME=/tmp; ls", { kind: "ask", reason: "complex-shell", delegable: true, network: false, suggestion: { kind: "command-exact", text: "export HOME=/tmp; ls" } }],
  ["sudo ls", { kind: "confirm", reason: "dangerous-command", delegable: false, network: false, suggestion: undefined }],
  ["cat .env", { kind: "deny", reason: "secret-path", delegable: false, network: false, suggestion: undefined }],
  ["cat v*/p.txt", { kind: "deny", reason: "user-deny-rule", delegable: false, network: false, suggestion: undefined }, { refused: ["vault"] }],
  ["git remote", { kind: "allow", reason: "readonly-command", delegable: false, network: false, suggestion: undefined }],
  ["ls && make && cat /work/private.txt", { kind: "ask", reason: "no-command-rule", delegable: true, network: false, suggestion: { kind: "command", prefix: ["make"] }, more: [{ kind: "directory", path: "/work", access: "read-only" }] }],
];

test("the fields of a decision, one line of each kind", () => {
  for (const [line, want, extra] of FIELDS) {
    const decision = bash(line, extra);
    const got = { kind: decision.kind, reason: decision.reason, delegable: decision.delegable, network: decision.facts.network, suggestion: decision.suggestion, ...(want.more ? { more: decision.more } : {}) };
    assert.deepEqual(got, want, line);
    if (!want.more) assert.equal(decision.more, undefined, `${line}: ${JSON.stringify(decision.more)}`);
  }
});

// "Always allow git push" would also cover a push that deletes a branch or every branch: a push that names what it
// pushes is offered as itself.
test("a push that names its branch offers a rule for that push alone; one that names none offers git push", () => {
  for (const [line, prefix] of [
    ["git push origin main", ["git", "push", "origin", "main"]],
    ["git push origin feature/x-1.2 2>&1 | tail -5", ["git", "push", "origin", "feature/x-1.2"]],
    ["git push -u origin HEAD:main", ["git", "push", "-u", "origin", "HEAD:main"]],
    ["git push origin --delete old", ["git", "push", "origin", "--delete", "old"]],
    ["git -C . push origin main", ["git", "push", "origin", "main"]],
    ["rtk git push origin main", ["rtk", "git", "push", "origin", "main"]],
    ["git push", ["git", "push"]],
    ["git push origin", ["git", "push"]],
    ["git push -u origin", ["git", "push"]],
    // What is not a plain name stays out of a rule that is saved: a password in an address, a variable, a wildcard.
    ["git push https://me:hunter2pw@git.example/r.git main", ["git", "push"]],
    ["git push origin 'refs/heads/*'", ["git", "push"]],
    ["git push -o token=hunter2pw origin main", ["git", "push"]],
  ]) {
    const decision = bash(line);
    assert.deepEqual([decision.kind, decision.suggestion], ["ask", { kind: "command", prefix }], line);
    assert.equal(bash(line, { rules: remembered(decision).commands }).kind, "allow", `${line}: the answer lets it through next time`);
  }
});

test("a question that can be answered only once offers nothing to remember", () => {
  // A part of the line may write a protected file: asked about each time.
  const decision = bash('echo "$USER" > .env; rtk npm test');
  assert.equal(decision.kind, "ask");
  assert.deepEqual([decision.suggestion, decision.more, decision.alternatives], [undefined, undefined, undefined]);
});

/** The rules of a case with the rules an answer that takes `suggestion` and `more` would store. */
function remembered(decision) {
  const commands = [], directories = [];
  for (const offered of [decision.suggestion, ...(decision.more ?? [])]) {
    const rule = ruleOf(offered);
    if (rule.type === "directory") directories.push({ path: rule.path, access: rule.access });
    else { const { type: _type, ...rest } = rule; commands.push(rest); }
  }
  return { commands, directories };
}

test("what a question offers to remember lets the same line through next time, and offers no more than it needs", () => {
  for (const [line, extra] of [["ls && make && cat /work/private.txt"], ["make build && curl https://example.com"], ["echo $(id)"], ["touch a.txt", { dir: "read-only" }], ["cat /work/private.txt"], ["cat /etc/hosts /work/Outside/a.txt"]]) {
    const asked = bash(line, extra);
    assert.equal(asked.kind, "ask", line);
    const { commands, directories } = remembered(asked);
    const rules = rulesFor("balanced", extra?.dir ?? "read-and-change", { commands });
    rules.directories.push(...directories);
    const again = evaluate({ tool: "bash", input: { command: line } }, rules, fakeEnvironment(), { builtin: true });
    assert.equal(again.kind, "allow", `${line}: ${again.reason} ${again.detail}`);
  }
  // A line the reader cannot follow is remembered word for word: no prefix that would cover other lines.
  const unread = bash("echo $(id)");
  assert.equal(unread.suggestion.kind, "command-exact");
  assert.equal(unread.more, undefined);
  assert.equal(bash("echo $(whoami)", { rules: remembered(unread).commands }).kind, "ask");
});

// M3: where cp and mv put files: what is copied is read, what is moved is removed where it was, and each lands under its
// own name in the target folder.
// What else a question is about, as the sandbox and the question read it: which reasons, not their order or count.
const reasons = (also) => [...new Set(also ?? [])].sort();
const facts = (line, extra) => bash(line, extra).facts.paths.map((path) => `${path.access}${path.removes ? "-remove" : ""} ${path.resolved}`).sort();

test("the GNU target folder of cp and mv is where the files go, in each spelling", () => {
  for (const spelling of ["-t /work/Outside", "-t/work/Outside", "-vt /work/Outside", "-vSt.bak -t /work/Outside", "--target-directory /work/Outside", "--target-directory=/work/Outside"]) {
    assert.deepEqual(facts(`cp ${spelling} a.txt notes.txt`), ["read /work/project/a.txt", "read /work/project/notes.txt", "write /work/Outside/a.txt", "write /work/Outside/notes.txt"], spelling);
    assert.deepEqual(facts(`mv ${spelling} a.txt`), ["write /work/Outside/a.txt", "write-remove /work/project/a.txt"], spelling);
  }
  // Without a target folder, the last word is the target: a folder the files go into, or the new name of one file.
  assert.deepEqual(facts("cp a.txt notes.txt /work/Outside"), ["read /work/project/a.txt", "read /work/project/notes.txt", "write /work/Outside/a.txt", "write /work/Outside/notes.txt"]);
  assert.deepEqual(facts("cp a.txt /work/Outside/new.txt"), ["read /work/project/a.txt", "write /work/Outside/new.txt"]);
  // -S takes the next letter as its value: `-vSt` names a suffix, not a target folder. After `--`, `-t` is a file.
  assert.deepEqual(facts("cp -vSt a.txt /work/Outside"), ["read /work/project/a.txt", "write /work/Outside/a.txt"]);
  assert.deepEqual(facts("cp -- -t a.txt src"), ["read /work/project/-t", "read /work/project/a.txt", "write /work/project/src/-t", "write /work/project/src/a.txt"]);
});

test("an option of cp and mv that is not followed makes every word a guess, also the value attached to it", () => {
  const decision = bash("cp --target=vault a.txt", { refused: ["vault"] });
  assert.equal(decision.reason, "secret-guess");
  assert.deepEqual(decision.facts.paths.map((path) => `${path.access}${path.unsure ? "?" : ""} ${path.resolved}`).sort(), ["write? /work/project/a.txt", "write? /work/project/vault"]);
});

// M6: hiding a command's secrets. The values are short, so that no detector of random-looking text hides them instead.
test("a header's secret is hidden in each spelling of curl's header option, an ordinary header is kept", () => {
  for (const option of ["--header ", "-H ", "--header="]) {
    assert.equal(redactCommand(`curl ${option}"Authorization: Bearer hunter2pw" https://x.example`), `curl ${option}"Authorization: Bearer ******" https://x.example`, option);
    assert.equal(redactCommand(`curl ${option}"X-Api-Key: hunter2pw" https://x.example`), `curl ${option}"X-Api-Key: ******" https://x.example`, option);
    assert.equal(redactCommand(`curl ${option}"Accept: text/plain" https://x.example`), `curl ${option}"Accept: text/plain" https://x.example`, option);
  }
  assert.equal(redactCommand("curl --user bob:hunter2pw https://x.example"), "curl --user bob:****** https://x.example");
});

test("each word that names a secret hides the value after it; ordinary settings are kept", () => {
  for (const word of ["token", "secret", "password", "passwd", "passphrase", "pwd", "credential", "credentials", "cookie", "authorization", "auth", "private", "salt", "signing", "dsn", "apikey", "accesskey"]) {
    assert.equal(redactText(`MY_${word.toUpperCase()}=hunter2pw`), `MY_${word.toUpperCase()}=******`, word);
    assert.equal(redactText(`${word}: hunter2pw`), `${word}: ******`, word);
  }
  for (const pair of ["API_KEY", "ACCESS_KEY"]) assert.equal(redactText(`MY_${pair}=hunter2pw`), `MY_${pair}=******`, pair);
  for (const plain of ["MY_KEY=hunter2pw", "MY_TOKEN_URL=https://x.example/a", "DB_HOST=localhost", "AUTH_ENABLED=true", "PASSWORD_FILE=/run/secret"]) assert.equal(redactText(plain), plain);
});

// The second matrix, from what the incremental mutation run left. Each case was first seen failing on
// the mutant it is written for.

// M9: every file protected by default is asked about when written, also where the user allowed its folder; a file beside
// it is not. The folder itself is protected too: replaced whole, what is in it changes.
const write = (path, grant) => {
  const rules = rulesFor("relaxed");
  if (grant) rules.directories.push({ path: grant, access: "read-and-change" });
  rules.directories.push({ path: "/tmp", access: "read-and-change", shared: true });
  return evaluate({ tool: "bash", input: { command: `echo x >> ${path}` } }, rules, fakeEnvironment(), { builtin: true });
};

test("each file protected by default is asked about when written, also inside a folder the user allowed", () => {
  const protectedFiles = [
    [`${HOME}/.pi/agent/settings.json`, HOME], [`${PROJECT}/.pi/settings.json`], [`${PROJECT}/.git/hooks/pre-commit`], [`${PROJECT}/.git/config`],
    [`${PROJECT}/.git/modules/m/hooks/pre-commit`], [`${PROJECT}/.git/modules/m/config`], [`${PROJECT}/.git/info/attributes`],
    [`${HOME}/.agents/skills/a/SKILL.md`, HOME], [`${PROJECT}/.agents/skills/a/SKILL.md`],
    [`${HOME}/.zshrc`, HOME], [`${HOME}/.zprofile`, HOME], [`${HOME}/.zshenv`, HOME], [`${HOME}/.bashrc`, HOME], [`${HOME}/.bash_profile`, HOME],
    [`${HOME}/.profile`, HOME], [`${HOME}/.config/fish/config.fish`, HOME], [`${HOME}/.gitconfig`, HOME],
  ];
  for (const [path, grant] of protectedFiles) {
    const decision = write(path, grant);
    assert.deepEqual([decision.kind, decision.reason], ["ask", "protected-config"], path);
  }
  // The grant is real: a file beside a protected one is written without a question.
  assert.deepEqual([write(`${HOME}/.zprofile.local`).kind, write(`${HOME}/.zprofile.local`, HOME).kind], ["ask", "allow"]);
  assert.deepEqual([write(`${PROJECT}/.git/description`).kind], ["allow"]);
});

test("a protected folder itself is protected, a folder beside it is not", () => {
  for (const command of ["mv scripts .git/hooks", "mv scripts .agents/skills"]) {
    const decision = bash(command, {}, "relaxed");
    assert.deepEqual([decision.kind, decision.reason], ["ask", "protected-config"], command);
  }
  assert.equal(bash("mv scripts tools/hooks", {}, "relaxed").kind, "allow");
});

// M10: hiding does not take ordinary words: -u and --user are a password only with a colon.
test("-u and --user followed by an ordinary word are kept; a password after a colon is hidden", () => {
  for (const plain of ["sort -u input.txt", "uniq -u notes.txt", "curl --user alice https://x.example", "curl -u alice https://x.example"]) assert.equal(redactCommand(plain), plain);
  assert.equal(redactCommand("curl -u bob:pw1 https://x.example"), "curl -u bob:****** https://x.example");
});

// M11: fields a reader downstream takes from a decision.
test("a command with subcommands is remembered with its subcommand, and that rule does not cover a sibling", () => {
  for (const [line, prefix, sibling] of [
    ["npm run build", ["npm", "run", "build"], "npm run deploy"], ["pnpm build", ["pnpm", "build"], "pnpm deploy"], ["yarn build", ["yarn", "build"], "yarn deploy"],
    ["bun build", ["bun", "build"], "bun deploy"], ["cargo build", ["cargo", "build"], "cargo bench"], ["go build", ["go", "build"], "go generate"],
    ["docker build .", ["docker", "build"], "docker rm x"], ["gh pr list", ["gh", "pr"], "gh repo delete"], ["kubectl get pods", ["kubectl", "get"], "kubectl delete pods"],
    ["brew list", ["brew", "list"], "brew uninstall x"], ["pip list", ["pip", "list"], "pip uninstall x"], ["pip3 list", ["pip3", "list"], "pip3 uninstall x"],
    ["make build", ["make", "build"], "make deploy"], ["npx eslint .", ["npx", "eslint"], "npx prettier ."], ["uv sync", ["uv", "sync"], "uv pip uninstall x"],
    ["git -C . push", ["git", "push"], "git -C . reset --hard"],
  ]) {
    const asked = bash(line);
    assert.deepEqual(asked.suggestion, { kind: "command", prefix }, line);
    const rules = [{ prefix, decision: "allow" }];
    assert.equal(bash(line, { rules }).kind, "allow", `${line}: the rule it offers lets it through`);
    assert.notEqual(bash(sibling, { rules }).kind, "allow", `${sibling}: not covered by ${prefix.join(" ")}`);
  }
  // A command without subcommands is remembered by its name.
  assert.deepEqual(bash("mytool build").suggestion, { kind: "command", prefix: ["mytool"] });
});

test("what a search reads, and what uniq writes", () => {
  for (const [line, want] of [
    ["grep -r foo", ["read /work/project"]], ["grep -R foo src", ["read /work/project/src"]], ["grep foo a.txt", ["read /work/project/a.txt"]],
    ["rg foo", ["read /work/project"]], ["rg foo src", ["read /work/project/src"]], ["grep foo", []],
    ["uniq a.txt b.txt", ["read /work/project/a.txt", "write /work/project/b.txt"]], ["uniq a.txt", ["read /work/project/a.txt"]],
  ]) assert.deepEqual(facts(line), want, line);
  assert.equal(bash("uniq a.txt /etc/x").reason, "outside-directories");
});

test("a moved file's target folder is what is offered, not the folder above it", () => {
  assert.deepEqual(bash("mv -vSt a.txt /work/Outside").suggestion, { kind: "directory", path: "/work/Outside", access: "read-and-change" });
});

test("a question about a runner says whether what it runs reaches the network", () => {
  for (const level of ["relaxed", "balanced"]) {
    for (const line of ["rtk git push", "npx -y curl https://x", "uv run --with x curl https://x", "rtk curl https://x"]) {
      const decision = bash(line, {}, level);
      assert.deepEqual([decision.kind, decision.facts.network, decision.delegable], ["ask", true, true], `${level} ${line}`);
    }
    for (const line of ["npx -y eslint .", "uv run --with x pytest", "rtk make build"]) assert.equal(bash(line, {}, level).facts.network, false, `${level} ${line}`);
    // The line asks about something else of its own; what the runner runs still reaches the network.
    assert.equal(bash("cat /work/Outside/a | rtk git push", {}, level).facts.network, true, `${level} cat … | rtk git push`);
  }
});

test("who may answer a question about a runner, and about a folder outside", () => {
  // The relaxed level asks about what the runner runs: why, and what is offered, are those of the network command.
  for (const line of ["npx -y curl https://x", "uv run --with x curl https://x"]) {
    const decision = bash(line, {}, "relaxed");
    assert.deepEqual([decision.reason, decision.suggestion], ["network-command", { kind: "command", prefix: line.split(" ").slice(0, -1) }], line);
  }
  // Both the runner and what it runs ask: the delegate may answer, as for either alone.
  assert.equal(bash("npx tsc --noEmit").delegable, true);
  // A path outside the user's folders: the delegate may answer a question about listing it.
  assert.equal(bash("ls ~/.ssh").delegable, true);
});

test("at relaxed, a write outside asks about the folder only; the command itself is not asked about", () => {
  const decision = bash("ln -s /etc/passwd x", {}, "relaxed");
  assert.deepEqual([decision.reason, decision.suggestion, decision.more], ["outside-directories", { kind: "directory", path: "/etc", access: "read-and-change" }, undefined]);
  const balanced = bash("ln -s /etc/passwd x");
  assert.deepEqual([balanced.reason, balanced.suggestion, balanced.more], ["no-command-rule", { kind: "command", prefix: ["ln"] }, [{ kind: "directory", path: "/etc", access: "read-and-change" }]]);
});

// M11: the read-only tool set takes a line as reading only by its reason, its write paths and whether it was read whole
// (src/toolsets/read-only.ts): each of those, for ordinary lines.
test("ordinary lines that only read, and ones that write, as the read-only tool set sees them", () => {
  for (const line of ["ls | head -5", "ls -la", "sort input.txt", "find . -name '*.ts'", "git show HEAD", "sed -n 1,5p README.md", "wc -l < input.txt",
    "grep -f patterns.txt README.md", "[[ -f a.ts ]] && cat a.ts", "echo PWD; cd src && cat a.ts"]) assert.equal(onlyReads(line, PROJECT, HOME), true, line);
  for (const line of ["sort -o out.txt input.txt", "uniq a.txt b.txt", "cat a.txt > b.txt", "echo hi > out.txt", "mkdir -p build/out", "sed -i s/a/b/ notes.txt",
    "git -c core.x=y push", "sed --expression='r notes.txt' input.txt"]) assert.equal(onlyReads(line, PROJECT, HOME), false, line);
});

test("the paths ordinary lines read, list, write and remove", () => {
  for (const [line, want] of [
    ["ls | head -5", ["list /work/project"]], ["ls src", ["list /work/project/src"]], ["find . -name '*.ts'", ["list /work/project"]],
    ["git show HEAD", ["read /work/project"]], ["git diff /etc/a /etc/b", ["read /etc/a", "read /etc/b", "read /work/project"]],
    ["sort -o out.txt input.txt", ["read /work/project/input.txt", "write /work/project/out.txt"]], ["mkdir -p build/out", ["write /work/project/build/out"]],
    ["cat a.txt > b.txt", ["read /work/project/a.txt", "write /work/project/b.txt"]], ["wc -l < input.txt", ["read /work/project/input.txt"]],
    ["grep -f patterns.txt README.md", ["read /work/project/README.md", "read /work/project/patterns.txt"]],
    ["[[ -f a.ts ]] && cat a.ts", ["list /work/project/a.ts", "read /work/project/a.ts"]], ["echo PWD; cd src && cat a.ts", ["list /work/project/src", "read /work/project/src/a.ts"]],
    ["rm -rf /tmp/build-cache", ["write-remove /tmp/build-cache"]],
  ]) assert.deepEqual(facts(line), want, line);
  assert.deepEqual(bash("git diff /etc/a /etc/b").suggestion, { kind: "directory", path: "/etc", access: "read-only" });
});

test("A name removed from the root is that name at the root, however the folder is written", () => {
  for (const line of ["rm /x", "rm ../../x", "unlink ../../x", "rm link-out/../../x", "rm /tmp/../x"]) {
    const decision = bash(line, {}, "relaxed");
    assert.deepEqual(decision.facts.paths.map((path) => [path.resolved, path.zone, path.shared]), [["/x", "outside", undefined]], line);
    assert.equal(decision.reason, "outside-directories", line);
  }
  assert.deepEqual(bash("rm -rf /tmp/../etc", {}, "relaxed").facts.paths.map((path) => [path.resolved, path.zone]), [["/etc", "outside"]]);
});

test("what ordinary questions offer to remember, and who may answer them", () => {
  for (const [line, suggestion] of [
    ["npm install left-pad", { kind: "command", prefix: ["npm", "install"] }], ["./tool --version", { kind: "command", prefix: ["./tool"] }],
    ["todo add rm the old branch", { kind: "command", prefix: ["todo"] }], ["rtk bash -c \"echo ok\"", { kind: "command-exact", text: "rtk bash -c \"echo ok\"" }],
    ["mytool 'read(\".env\")'", { kind: "command-exact", text: "mytool 'read(\".env\")'" }],
  ]) {
    const decision = bash(line);
    assert.deepEqual([decision.kind, decision.suggestion], ["ask", suggestion], line);
    assert.equal(decision.more, undefined, line);
  }
  // A runner and what it runs both ask, with one thing to remember: nothing more is offered.
  assert.deepEqual([bash("npx tsc --noEmit").suggestion, bash("npx tsc --noEmit").more], [{ kind: "command", prefix: ["npx", "tsc"] }, undefined]);
  // A removal in a shared folder offers nothing to remember, by any program.
  for (const line of ["trash /tmp/a", "unlink /tmp/s.sock", "rm -rf /tmp/build-cache"]) assert.deepEqual([bash(line).reason, bash(line).suggestion], ["shared-removal", undefined], line);
  // The user's own ask rule is the user's to answer, also when it names what a runner runs.
  for (const rules of [[{ exact: "npx tsc --noEmit", decision: "ask" }], [{ prefix: ["npx", "tsc"], decision: "ask" }], [{ prefix: ["tsc"], decision: "ask" }]]) {
    const decision = bash("npx tsc --noEmit", { rules });
    assert.deepEqual([decision.kind, decision.delegable], ["ask", false], JSON.stringify(rules));
  }
  // A tool of another extension with no rule: the tool is offered to remember.
  assert.deepEqual(evaluateCorpusCase({ tool: "batch_edit", dir: "read-and-change", input: { edits: [{ path: "src/a.ts", oldText: "a", newText: "b" }] } }, "relaxed").suggestion, { kind: "tool", tool: "batch_edit" });
});

// F2: what the whole call does is kept whichever part's decision is chosen: the line's own, the runner's
// command's, or an exact allow of the line.
test("the network and the paths of a line with a runner, whichever decision is chosen", () => {
  // An exact allow of the line settles the question; the push still reaches the network.
  assert.deepEqual([bash("rtk git push", { rules: [{ exact: "rtk git push", decision: "allow" }] }).kind, bash("rtk git push", { rules: [{ exact: "rtk git push", decision: "allow" }] }).facts.network], ["allow", true]);
  // What the runner runs asks at relaxed and its question is chosen: the file the line reads is still among the paths.
  const piped = bash("cat README.md | rtk git push", {}, "relaxed");
  assert.deepEqual([piped.reason, piped.facts.network], ["network-command", true]);
  assert.deepEqual(facts("cat README.md | rtk git push", {}).filter((path) => path.includes("README")), ["read /work/project/README.md"]);
  assert.ok(piped.facts.paths.some((path) => path.resolved === "/work/project/README.md"));
  // A read-only command inside a runner adds the folder it reads, and no network.
  assert.deepEqual([bash("rtk git status", {}, "relaxed").facts.network, bash("rtk git status", {}, "relaxed").facts.paths.map((path) => `${path.access} ${path.resolved}`)], [false, ["read /work/project"]]);
});

test("protected configuration a runner writes asks under an exact allow of the line, for its reason; the file's own allow settles it", () => {
  for (const line of ["rtk tee .git/config", "rtk npx tee .git/config"]) {
    const rules = rulesFor("balanced", "read-and-change", { commands: [{ exact: line, decision: "allow" }] });
    const decision = evaluate({ tool: "bash", input: { command: line } }, rules, fakeEnvironment(), { builtin: true });
    assert.deepEqual([decision.kind, decision.reason], ["ask", "protected-config"], line);
    const allowed = evaluate({ tool: "bash", input: { command: line } }, { ...rules, configExceptions: [`${PROJECT}/.git/config`] }, fakeEnvironment(), { builtin: true });
    assert.equal(allowed.kind, "allow", `${line} with the file allowed`);
  }
});

test("one fact per path in a line with a runner keeps what either part knows of it", () => {
  // Touched by the line, removed by what the runner runs: still a removal.
  assert.deepEqual(facts("touch notes.txt && rtk rm notes.txt"), ["write-remove /work/project/notes.txt"]);
  // An unknown program's command is a guess: what it would read, when allowed, is not the line's.
  assert.deepEqual(facts("todo git status"), []);
  assert.deepEqual(facts("rtk git status"), ["read /work/project"]);
});

test("One file under two names: a write through the protected name is asked about, and the question offers that file", () => {
  // `alias.txt` is protected configuration and a link to `notes.txt`, an ordinary file of the project.
  const env = fakeEnvironment();
  const real = env.realpath;
  env.realpath = (path) => (path === `${PROJECT}/alias.txt` ? `${PROJECT}/notes.txt` : real(path));
  for (const [line, exact] of [["tee notes.txt alias.txt"], ["tee alias.txt notes.txt"], ["echo x > notes.txt; rtk tee alias.txt", true], ["rtk tee notes.txt alias.txt", true]]) {
    const rules = rulesFor("balanced", "read-and-change", { commands: exact ? [{ exact: line, decision: "allow" }] : [], configPaths: [...rulesFor("balanced").configPaths, `${PROJECT}/alias.txt`] });
    const decision = evaluate({ tool: "bash", input: { command: line } }, rules, env, { builtin: true });
    assert.deepEqual([decision.kind, decision.reason], ["ask", "protected-config"], line);
    assert.ok(decision.facts.paths.some((path) => path.zone === "config" && path.access === "write" && path.resolved === `${PROJECT}/notes.txt`), line);
  }
});

test("an exact allow of the whole line settles an ask rule for what its runner runs; without a runner the ask rule holds", () => {
  const ask = { prefix: ["git", "push"], decision: "ask" };
  for (const line of ["npx -y caffeinate git push", "uv run git push"]) {
    for (const level of ["relaxed", "balanced", "strict"]) assert.equal(bash(line, { rules: [ask, { exact: line, decision: "allow" }] }, level).kind, "allow", `${level} ${line}`);
  }
  assert.equal(bash("git push", { rules: [ask, { exact: "git push", decision: "allow" }] }).reason, "user-ask-rule");
});

// From the mutation run of the changed lines.
test("strict: a question turned into a refusal offers nothing and is not the delegate's", () => {
  for (const line of ["rtk make build", "make build", "cat /work/private.txt"]) {
    const decision = bash(line, {}, "strict");
    assert.deepEqual([decision.kind, decision.delegable, decision.suggestion, decision.more, decision.once, decision.also, decision.facts.unlisted], ["deny", false, undefined, undefined, undefined, undefined, undefined], line);
  }
});

test("an exact rule names the whole line, never what a runner runs", () => {
  assert.equal(bash("rtk git push", { rules: [{ exact: "git push", decision: "allow" }] }).kind, "ask");
  assert.equal(bash("npx tsc --noEmit", { rules: [{ exact: "tsc --noEmit", decision: "allow" }] }).kind, "ask");
});

test("the facts kept where two parts name one place", () => {
  // An unknown program and the command it may run both ask: the command's paths are the line's too.
  assert.ok(facts("todo cat /work/Outside/a").includes("read /work/Outside/a"));
  // Written by the line, removed in a shared folder by what the runner runs: a shared removal (the sandbox reads both).
  const removed = bash("touch /tmp/x && rtk rm /tmp/x").facts.paths.find((path) => path.resolved === "/tmp/x");
  assert.deepEqual([removed.removes, removed.shared], [true, true]);
  // A guess by the line, certain in what the runner runs: certain; unsure in either: unsure.
  const named = bash("mytool a.txt; rtk tee a.txt").facts.paths.filter((path) => path.resolved === "/work/project/a.txt" && path.access === "write");
  assert.deepEqual(named.map((path) => [path.guessed ?? false, path.unsure ?? false]), [[false, true]]);
  // Neither mark is made up: a removal in the project is not shared, a path certain in both parts is not unsure.
  const own = bash("touch a.txt && rtk rm a.txt").facts.paths.find((path) => path.resolved === "/work/project/a.txt");
  assert.deepEqual([own.removes, own.shared ?? false], [true, false]);
  assert.deepEqual(bash("cat a.txt; rtk cat a.txt").facts.paths.map((path) => [path.access, path.unsure ?? false, path.guessed ?? false, path.removes ?? false]), [["read", false, false, false]]);
  // A guess in both parts stays a guess.
  assert.deepEqual(bash("mytool a.txt && rtk mytool2 a.txt").facts.paths.map((path) => [path.access, path.guessed ?? false]), [["write", true]]);
  const script = bash("echo x > /work/Outside/check.ts; npx tsx /work/Outside/check.ts").facts.paths.filter((path) => path.resolved === "/work/Outside/check.ts" && path.access === "write");
  assert.deepEqual(script.map((path) => path.unsure ?? false), [true]);
});

test("cp and mv with an option not followed: every word is a guess, the target and an abbreviation's value among them", () => {
  assert.ok(facts("cp --targ=/work/Outside a.txt").some((path) => path.endsWith(" /work/Outside")));
  assert.ok(facts("cp -t /work/Outside --bogus=x/y a.txt").some((path) => path.endsWith(" /work/Outside")));
  assert.equal(bash("cp -t /work/Outside --bogus=x/y a.txt").reason, "complex-shell");
});

// Round 6 with the design Codex: the observable differences the last mutation run of the changed lines
// left, each at the branch the run mutated.
test("An exact allow of the line passes down only what the line was allowed: its own ask rule keeps what the runner runs asked about", () => {
  // The line is asked about by the user's rule for `rtk`: nothing is allowed, so the push is still a question.
  const ruled = bash("rtk git push", { rules: [{ exact: "rtk git push", decision: "allow" }, { prefix: ["rtk"], decision: "ask" }] });
  assert.deepEqual([ruled.kind, ruled.reason, reasons(ruled.also)], ["ask", "user-ask-rule", ["network-command"]]);
  // R17-1: a runner inside a runner is not matched against the exact rule: the push stays a question.
  const nested = bash("npx rtk git push", { rules: [{ prefix: ["rtk"], decision: "allow" }, { exact: "rtk git push", decision: "allow" }] });
  assert.deepEqual([nested.kind, nested.reason, reasons(nested.also)], ["ask", "no-command-rule", ["network-command"]]);
});

test("The facts of an unknown program's command: taken when it is the question, not when it is allowed or the line is refused", () => {
  // The user allowed `todo`; what it runs is the question, and it reaches the network.
  const pushed = bash("todo git push", { rules: [{ prefix: ["todo"], decision: "allow" }] });
  assert.deepEqual([pushed.kind, pushed.reason, pushed.facts.network], ["ask", "network-command", true]);
  // Both allowed: what the command would read is not the line's.
  const status = bash("todo git status", { rules: [{ prefix: ["todo"], decision: "allow" }] });
  assert.deepEqual([status.kind, status.facts.paths], ["allow", []]);
  // The line is refused, or confirmed for another command: a guessed command's network is not the line's.
  assert.deepEqual([bash("todo curl https://x", { rules: [{ prefix: ["todo"], decision: "deny" }] }).kind, bash("todo curl https://x", { rules: [{ prefix: ["todo"], decision: "deny" }] }).facts.network], ["deny", false]);
  assert.deepEqual([bash("sudo ls; todo curl https://x").kind, bash("sudo ls; todo curl https://x").facts.network], ["confirm", false]);
});

test("A guessed refusal in what an unknown program runs: asked once, also about the program itself, and nothing else", () => {
  const decision = bash("caffeinate git push", { rules: [{ prefix: ["git", "push"], decision: "deny" }] });
  assert.deepEqual([decision.kind, decision.reason, decision.once, reasons(decision.also)], ["ask", "deny-rule-guess", true, ["no-command-rule"]]);
});

test("cp and mv: a long option not known, with a path for its value, makes that path a guess; cp alone names nothing", () => {
  assert.ok(facts("cp --target-dirctory=./out a.txt").includes("write /work/project/out"));
  assert.ok(bash("cp --target-dirctory=./out a.txt").facts.paths.some((path) => path.resolved === "/work/project/out" && path.unsure));
  assert.deepEqual(bash("cp").facts.paths, []);
});

test("cp and mv: -S takes no value, as on macOS (GNU's suffix is --suffix=), so what follows it is a source", () => {
  const outside = bash("cp -S /work/Outside/a.txt notes.txt");
  assert.deepEqual([outside.kind, outside.reason], ["ask", "outside-directories"]);
  assert.deepEqual(facts("cp -S /work/Outside/a.txt notes.txt"), ["read /work/Outside/a.txt", "write /work/project/notes.txt"]);
  // GNU's cp in a group: the rest of the word is the suffix, not `-t`.
  assert.deepEqual(facts("cp -vSt /work/Outside/a.txt notes.txt"), ["read /work/Outside/a.txt", "write /work/project/notes.txt"]);
  // macOS's mv has no -S, so only GNU's reading runs: the word after it is the suffix, and with nothing left to move
  // nothing is written; with a source, it is moved.
  assert.deepEqual(facts("mv -S /work/Outside/a.txt notes.txt"), []);
  assert.deepEqual(facts("mv -S .bak a.txt b.txt"), ["write /work/project/b.txt", "write-remove /work/project/a.txt"]);
  assert.equal(bash("cp -S a.txt b.txt").kind, "allow");
  // GNU's --suffix takes the next word, which names no file.
  assert.deepEqual(facts("cp --suffix .orig a.txt b.txt"), ["read /work/project/a.txt", "write /work/project/b.txt"]);
});

test("What the whole call does does not hang on the order of its runners", () => {
  const rules = [{ prefix: ["git", "status"], decision: "deny" }];
  for (const line of ["caffeinate curl https://example.org; rtk git status", "rtk git status; caffeinate curl https://example.org"]) {
    const decision = bash(line, { rules });
    assert.deepEqual([decision.kind, decision.reason, decision.facts.network], ["deny", "user-deny-rule", false], line);
  }
  // Both guesses are why the line is asked: the network of one and the path of the other, in either order.
  for (const line of ["caffeinate curl https://example.org; todo cat /work/Outside/a.txt", "todo cat /work/Outside/a.txt; caffeinate curl https://example.org"]) {
    const decision = bash(line);
    assert.deepEqual([decision.kind, decision.facts.network, decision.facts.paths.some((path) => path.resolved === "/work/Outside/a.txt")], ["ask", true, true], line);
  }
});

// An option takes the next word as its value only where macOS's and GNU's tools both do; the expected facts are written
// from their manuals (macOS's ls -T, -w and -I take none, and `ls -lT ~/.ssh` was allowed even at strict).
test("An option macOS and GNU read differently never hides the path after it", () => {
  // macOS lists the word after it, a guess (it may be GNU's value); GNU, with no other operand, lists the folder it runs in.
  for (const option of ["-T", "-w", "-I", "-lT"]) {
    assert.deepEqual(facts(`ls ${option} /work/Outside`), ["list /work/Outside", "list /work/project"], option);
    assert.ok(bash(`ls ${option} /work/Outside`).facts.paths.some((path) => path.resolved === "/work/Outside" && path.guessed), option);
    assert.deepEqual(bash(`ls ${option} /work/Outside`, {}, "strict").kind, "deny", option);
  }
  // GNU's own syntax (`--width`) leaves GNU's reading only: `-I vault` hides the refused folder, as `--ignore=vault` does.
  assert.deepEqual([bash("ls --width=80 -I vault", { refused: ["vault"] }).kind, bash("ls --width=80 --ignore=vault", { refused: ["vault"] }).kind], ["allow", "allow"]);
  assert.deepEqual(facts("ls -w 80"), ["list /work/project", "list /work/project/80"]);
  // The folder GNU lists is written `.` (the log shows it); `-` is a file's name to ls; basename and dirname name no file.
  assert.deepEqual(bash("ls -T").facts.paths.map((path) => [path.raw, path.resolved]), [[".", "/work/project"]]);
  assert.deepEqual(facts("ls -"), ["list /work/project/-"]);
  assert.deepEqual([facts("basename"), facts("dirname"), facts("mv")], [[], [], []]);
  // macOS's cp -S takes no value: the word after it is a source one may be; a refused folder there is asked about.
  assert.deepEqual([bash("cp -S vault/x notes.txt", { refused: ["vault"] }).kind, bash("cp -S vault/x notes.txt", { refused: ["vault"] }).reason], ["ask", "secret-guess"]);
  // An abbreviation of a listed long option (`--col` for `--color`): what it is is not known, so the line asks.
  assert.deepEqual([bash("ls --col=auto").kind, bash("ls --col=auto").reason], ["ask", "complex-shell"]);
  assert.deepEqual([bash("ls -lT ~/.ssh").kind, bash("ls -lT ~/.ssh").reason], ["ask", "outside-directories"]);
  // GNU's value, attached or long: what it names is no file, and inside the project nothing is asked.
  assert.deepEqual(facts("ls -w80 src"), ["list /work/project/src"]);
  assert.deepEqual(facts("ls --width 80 src"), ["list /work/project/src"]);
  assert.deepEqual(facts("ls -I '*.o' src"), ["list /work/project/*.o", "list /work/project/src"]);
  assert.equal(bash("ls -T src").kind, "allow");
  // GNU's grep --context without `=` (BSD's takes no value): a number after it is skipped and the line asks; a file is read.
  assert.deepEqual(facts("grep --context foo /work/Outside/a.txt"), ["read /work/Outside/a.txt"]);
});

test("What a line does names each place once, with or without runners, its marks merged", () => {
  assert.deepEqual(facts("ls src; ls src"), ["list /work/project/src"]);
  assert.deepEqual(facts("ls src; rtk ls src"), ["list /work/project/src"]);
  assert.deepEqual(facts("touch a.txt; rm a.txt"), ["write-remove /work/project/a.txt"]);
});

// ls and cp read two ways: as macOS's tools do (getopt stops at the first operand; their own options:
// cp `-HLPRacfilNnprSsvXx`, ls `-@ABCFGHILOPRSTUWXabcdefghiklmnopqrstuvwxy1%,`, ls `-D format`, ls `--color[=when]` and its
// abbreviations; checked on macOS 27.2.1) and as GNU's do (options anywhere; cp `-S suffix`, `-t folder`; ls `-I pattern`,
// `-w cols`, `-T cols`; from the manual). A reading the command breaks is dropped; a word one reading alone lists or
// reads is a guess; a write either reading makes is certain. `?` marks a guess.
const marked = (decision) => decision.facts.paths.map((path) => `${path.access}${path.removes ? "-remove" : ""}${path.guessed ? "?" : ""} ${path.resolved}`).sort();
const judgeIn = (command, directories) => {
  const rules = rulesFor("balanced");
  rules.directories.push(...directories);
  return evaluate({ tool: "bash", input: { command } }, rules, fakeEnvironment(), { builtin: true });
};
const READINGS = [
  // ls: macOS lists what follows -I, -w, -T; GNU takes it as the value and lists the folder it runs in: each a guess.
  ["ls -I vault", ["list? /work/project", "list? /work/project/vault"], { refused: ["vault"] }, "ask"],
  ["ls --width=80 -I vault", ["list /work/project"], { refused: ["vault"] }, "allow"],
  ["ls -w 80", ["list? /work/project", "list? /work/project/80"]],
  ["ls -w80 src", ["list /work/project/src"]],
  ["ls -lT ~/.ssh", ["list? /homes/u/.ssh", "list? /work/project"], {}, "ask"],
  ["ls -T src", ["list? /work/project", "list? /work/project/src"]],
  ["ls -T", ["list /work/project"]],
  // macOS stops at the first operand: `-T` after it is a file's name to macOS, GNU's tab size.
  ["ls src -T x", ["list /work/project/src", "list? /work/project/-T", "list? /work/project/x"]],
  // macOS's -D takes a format; GNU's -D takes none.
  ["ls -D %F src", ["list /work/project/src", "list? /work/project/%F"]],
  ["ls -- -T", ["list /work/project/-T"]],
  // macOS's ls has --color and its abbreviations (`--c`), and stops at `--` too; its -D value may be attached.
  ["ls --color=auto -T src", ["list? /work/project", "list? /work/project/src"]],
  ["ls --c -T src", ["list? /work/project", "list? /work/project/src"], {}, "ask"],
  ["ls -lT -- -x.txt", ["list? /work/project", "list? /work/project/-x.txt"]],
  ["ls -l -- x", ["list /work/project/x"]],
  ["ls -lD%F src", ["list /work/project/src"]],
  // Two readings that name one place in different words agree on it; one reading naming a place twice does not.
  ["ls -I ./", ["list /work/project"]],
  ["ls -I /work/project", ["list /work/project"]],
  ["ls -I ./x -T x", ["list? /work/project", "list? /work/project/-T", "list? /work/project/x"]],
  // A copy into a folder lands under the name of what is copied, its final slashes left out; `.`, `..` and `/` name none,
  // so the folder itself is written. macOS copies what is in a folder written with a final slash into the target itself.
  ["cp -R src/ docs/", ["read /work/project/src", "write /work/project/docs", "write /work/project/docs/src"]],
  ["cp -R src// docs/", ["read /work/project/src", "write /work/project/docs", "write /work/project/docs/src"]],
  ["cp -R . docs/", ["read /work/project", "write /work/project/docs"]],
  ["cp -R .. docs/", ["read /work", "write /work/project/docs"], {}, "ask"],
  ["cp -R / docs/", ["read /", "write /work/project/docs"], {}, "ask"],
  ["cp -R /tmp/evil/ .git/", ["read /tmp/evil", "write /work/project/.git", "write /work/project/.git/evil"], {}, "ask"],
  ["cp -R a.txt /tmp/evil/ .git/", ["read /tmp/evil", "read /work/project/a.txt", "write /work/project/.git", "write /work/project/.git/a.txt", "write /work/project/.git/evil"], {}, "ask"],
  // Without --parents a copy lands under the name of what is copied.
  ["cp src/a.ts docs/", ["read /work/project/src/a.ts", "write /work/project/docs/a.ts"]],
  // `src/.` copies what is in src into the target itself, beside what another source puts there by name.
  ["cp -R src/. a.txt docs/", ["read /work/project/a.txt", "read /work/project/src", "write /work/project/docs", "write /work/project/docs/a.txt"]],
  // A glob ends in `/.` as the shell passes it on (`src/.`): into the folder itself too.
  ["cp src/*.ts docs/", ["read /work/project/src/a.ts", "read /work/project/src/b.ts", "write /work/project/docs/a.ts", "write /work/project/docs/b.ts"]],
  ["cp -R sr*/. a.txt docs/", ["read /work/project/a.txt", "read /work/project/src", "write /work/project/docs", "write /work/project/docs/a.txt"]],
  // Only a `.` at the end is kept: `./.gith*/ci.yml` names a file, which lands under its name.
  ["cp ./.gith*/ci.yml docs/", ["read /work/project/.github/ci.yml", "write /work/project/docs/ci.yml"]],
  ["cp -R sr*/./ a.txt docs/", ["read /work/project/a.txt", "read /work/project/src", "write /work/project/docs", "write /work/project/docs/a.txt"]],
  ["cp -R ./sr*/. a.txt docs/", ["read /work/project/a.txt", "read /work/project/src", "write /work/project/docs", "write /work/project/docs/a.txt"]],
  // cp: macOS's -S takes no value, GNU's takes the suffix; -b, -t and long options are GNU's only.
  ["cp -S /work/Outside/a.txt notes.txt", ["read? /work/Outside/a.txt", "write /work/project/notes.txt"], {}, "ask"],
  ["cp --backup a.txt src/ -S .bak", ["read /work/project/a.txt", "write /work/project/src/a.txt"], {}, "allow"],
  ["cp -b -S .bak a.txt src", ["read /work/project/a.txt", "write /work/project/src/a.txt"]],
  ["cp -S .bak a.txt src", ["read /work/project/a.txt", "read? /work/project/.bak", "write /work/project/src/.bak", "write /work/project/src/a.txt"]],
  // macOS's cp -r, as -R (its manual leaves it out): macOS's reading stands, and writes the file `-v`.
  ["cp -r a.txt src/ -v", ["read /work/project/a.txt", "read? /work/project/src", "write /work/project/-v", "write /work/project/src/a.txt"]],
  ["cp -vSt /work/Outside/a.txt notes.txt", ["read /work/Outside/a.txt", "write /work/project/notes.txt"]],
  ["cp a.txt src/ -v", ["read /work/project/a.txt", "read? /work/project/src", "write /work/project/-v", "write /work/project/src/a.txt"]],
  ["cp -S vault/x notes.txt", ["read? /work/project/vault/x", "write /work/project/notes.txt"], { refused: ["vault"] }, "ask"],
  ["cp -S .env notes.txt", ["read? /work/project/.env", "write /work/project/notes.txt"], {}, "deny"],
  ["cp -S a.txt .git/config", ["read? /work/project/a.txt", "write /work/project/.git/config"], {}, "ask"],
];

test("ls and cp: what each of macOS's and GNU's readings does, together", () => {
  for (const [line, want, extra = {}, kind] of READINGS) {
    const decision = bash(line, extra);
    assert.deepEqual(marked(decision), want, line);
    if (kind) assert.equal(decision.kind, kind, line);
  }
  // A write only GNU's reading makes is certain: into a read-only folder it is asked about.
  const readOnly = [{ path: "/work/Outside", access: "read-only" }];
  assert.deepEqual([judgeIn("cp --backup a.txt /work/Outside/ -S .bak", readOnly).kind, judgeIn("cp --backup a.txt /work/Outside/ --suffix .bak", readOnly).kind], ["ask", "ask"]);
  // At strict a guess outside is refused, as every question is; GNU's line with its own syntax is not.
  assert.deepEqual([bash("ls -T /work/Outside", {}, "strict").kind, bash("ls --width=80 -I vault", { refused: ["vault"] }, "strict").kind], ["deny", "allow"]);
  // An exact allow settles the guessed outside read, not the protected file it writes.
  assert.equal(bash("cp -S /work/Outside/a.txt notes.txt", { rules: [{ exact: "cp -S /work/Outside/a.txt notes.txt", decision: "allow" }] }).kind, "allow");
  assert.deepEqual([bash("cp -S a.txt .git/config", { rules: [{ exact: "cp -S a.txt .git/config", decision: "allow" }] }).kind], ["ask"]);
});

// A folder on the way to what a built-in pattern protects (`.git` of `**/.git/config`), written whole, writes what is
// protected in it: a tree copied or unpacked there, a `.git` file that points git elsewhere. Asked about as
// protected configuration, before a command rule, and only once: remembering `.git` would let it be replaced whole again.
const allowing = (name) => ({ rules: [{ prefix: [name], decision: "allow" }] });
const CONTAINERS = [
  ["cp -R .git src/", allowing("cp")], ["cp -R /tmp/x/.git ./", allowing("cp")], ["rsync -a /tmp/x/ .git/", allowing("rsync")],
  ["tar -xf /tmp/x.tar -C .git", allowing("tar")], ["unzip /tmp/x.zip -d .git", allowing("unzip")], ["ditto /tmp/x .git", allowing("ditto")],
  ["cp -R .git src/", { rules: [{ exact: "cp -R .git src/", decision: "allow" }] }],
  ["echo 'gitdir: /tmp/x' > .git", {}], ["mkdir .agents", {}], ["mkdir -p ~/.config/fish", {}], ["mkdir -p .git/info", {}], ["cp -R x .git/modules", {}],
  ["rm -rf /tmp/x/.git", {}],
  // A known overestimate: rsync's source is counted as written too.
  ["rsync -a .git/ /tmp/x/", allowing("rsync")],
];
test("A folder on the way to protected configuration, written whole, is asked about once as protected configuration", () => {
  for (const [line, extra] of CONTAINERS) {
    const decision = bash(line, extra);
    assert.deepEqual([decision.kind, decision.reason, decision.once, decision.suggestion], ["ask", "protected-config", true, undefined], line);
  }
  assert.deepEqual([bash("cp -R .git src/", {}, "strict").kind, bash("cp -R .git src/", {}, "strict").reason], ["deny", "protected-config"]);
  assert.equal(bash("cp -R .git src/").detail, "protected configuration: /work/project/src/.git");
  // GNU's cp --parents puts each file under its whole path: not modelled, so the line is asked about, and a protected
  // or refused place it may write to is asked about as such.
  for (const [line, reason, once] of [["cp --parents src/a.ts docs/", "complex-shell", undefined], ["cp --parents hooks/pre-commit .git/", "protected-config", true], ["cp --parents src/a.ts vault/", "secret-guess", undefined]]) {
    const decision = bash(line, { refused: ["vault"] });
    assert.deepEqual([decision.kind, decision.reason, decision.once], ["ask", reason, once], line);
  }
  const written = (command, env) => evaluate({ tool: "bash", input: { command } }, rulesFor("balanced"), env, { builtin: true }).facts.paths.filter((path) => path.access === "write").map((path) => path.resolved);
  // Removing a link removes the link, an ordinary name: what it leads to (`.git`) does not make the line's question
  // about protected configuration a once-only one.
  const plain = fakeEnvironment();
  const repoLink = { ...plain, realpath: (path) => (path === "/work/project/repo-link" ? "/work/project/.git" : path.startsWith("/work/project/repo-link/") ? `/work/project/.git${path.slice("/work/project/repo-link".length)}` : plain.realpath(path)) };
  const unlinked = evaluate({ tool: "bash", input: { command: "unlink repo-link; tee .git/config" } }, rulesFor("balanced"), repoLink, { builtin: true });
  assert.deepEqual([unlinked.reason, unlinked.once, unlinked.facts.paths.find((path) => path.removes)?.container], ["protected-config", undefined, undefined]);
  // A glob that cannot be listed lands nowhere but in the folder itself; a word not followed (`$X`) lands nowhere known.
  const unlisted = { ...fakeEnvironment(), glob: () => undefined };
  assert.deepEqual([written("cp src/*.ts docs/", unlisted), facts("cp $X docs/")], [["/work/project/docs"], ["write /work/project/docs"]]);
  // Removing such a folder stays a dangerous command where it was one; its fact says what it is.
  for (const line of ["rm -rf .git", "rm -rf vendor/x/.git", "rm -rf .agents"]) {
    const decision = bash(line);
    assert.deepEqual([decision.kind, decision.facts.paths.map((path) => path.zone)], ["confirm", ["config"]], line);
  }
  // A folder a pattern names itself is asked about as before, and may be remembered (`.pi`, also `~/.pi`; `.git/hooks`).
  for (const line of ["cp -R /tmp/x/hooks .git/", "cp -R /tmp/x/.pi ./", "mkdir -p ~/.pi"]) assert.deepEqual([bash(line).reason, bash(line).once], ["protected-config", undefined], line);
  // A file a pattern names, reached through a link (a dotfiles folder), may be remembered too: its name is protected.
  const base = fakeEnvironment();
  const linked = { ...base, realpath: (path) => (path === "/work/project/.git/config" ? "/work/project/dotfiles/git-config" : base.realpath(path)) };
  const viaLink = evaluate({ tool: "bash", input: { command: "tee .git/config" } }, rulesFor("balanced"), linked, { builtin: true });
  assert.deepEqual([viaLink.reason, viaLink.once], ["protected-config", undefined]);
  // What only Pi loads from a trusted folder stays open in a temporary one; what is beside or inside, as before.
  for (const [line, kind] of [["mkdir -p /tmp/x/.pi", "allow"], ["mkdir /tmp/x/.agents", "allow"], ["cp -R src dst", "allow"], ["cp x.txt .git/objects/x", "allow"], ["mkdir -p src/lib", "allow"], ["ls .git", "allow"], ["cat .git/HEAD", "allow"]]) assert.equal(bash(line).kind, kind, line);
  for (const line of ["cp x.txt ~/.config/foo.json", "cp -R x ~/.config/", "cp -R x ~/"]) assert.deepEqual([bash(line).reason], ["outside-directories"], line);
  // A known limit: a folder an inner `**` stands for (a submodule's, under .git/modules) is not on the way to anything.
  assert.equal(bash("cp -R x .git/modules/foo").kind, "allow");
  // A pattern of the user's names no folder on its way, only the built-in ones do: `/work/project/tools` stays the project's.
  const own = (command) => { const rules = rulesFor("balanced"); rules.configPaths = [...rules.configPaths, "/work/project/tools/cfg/x.json"]; return evaluate({ tool: "bash", input: { command } }, rules, fakeEnvironment(), { builtin: true }); };
  assert.deepEqual([own("mkdir -p tools/cfg").kind, own("touch tools/cfg/x.json").reason], ["allow", "protected-config"]);
});

// The second full mutation run: what the facts, reasons and offers are on ordinary lines that its surviving
// mutants changed without changing the decision's kind. The sandbox, the delegate, the read-only tool set and the
// question read these.
const call = (tool, input, extra = {}, level = "balanced") => evaluateCorpusCase({ tool, dir: "read-and-change", input, ...extra }, level);
const zoned = (decision) => decision.facts.paths.map((path) => `${path.access}${path.removes ? "-remove" : ""}${path.guessed ? "?" : ""}${path.unsure ? "~" : ""} ${path.zone} ${path.resolved}`);

test("The places ordinary lines and tools name, with their zone and marks", () => {
  for (const [decision, want, what] of [
    [bash("sed -i '' 's/a/b/' notes.txt"), ["write trusted /work/project/notes.txt"], "BSD sed's empty suffix is no file, nor is the script after it"],
    [bash("sed -e 's/a/b/' input.txt"), ["read trusted /work/project/input.txt"], "with -e the first operand is a file"],
    [bash("sed -e 's/a/b/' /etc/hosts"), ["read outside /etc/hosts"], "with -e the first operand is a file"],
    [bash("sed --expression=s/a/b/ input.txt"), ["read trusted /work/project/input.txt"], "with --expression= the first operand is a file"],
    [bash("grep --file=patterns.txt notes.txt"), ["read trusted /work/project/notes.txt", "read trusted /work/project/patterns.txt"], "the patterns' file and the file searched"],
    [bash("find . ! -name x"), ["list trusted /work/project"], "find's folders end at the first test, ! among them"],
    [bash("rg --file=patterns.txt /etc/hosts"), ["read outside /etc/hosts", "read trusted /work/project/patterns.txt"], "rg's patterns' file and the file searched"],
    [bash("jq --from-file=f.jq /etc/hosts"), ["read outside /etc/hosts", "read trusted /work/project/f.jq"], "jq's filter file and the file read"],
    [bash("tree"), ["list trusted /work/project"], "a lister given no folder lists the one it runs in"],
    [bash("du"), ["list trusted /work/project"], "a lister given no folder lists the one it runs in"],
    [bash("ls ../.."), ["list outside /"], "the root, reached by going up"],
    [bash("[[ 1 -eq 1 ]] && ls /etc"), ["list outside /etc"], "a test that is not followed keeps what comes after it"],
    [bash("git -C /etc status"), ["read outside /etc"], "the folder git runs in, and nothing else"],
    [bash("git diff /etc/a"), ["read trusted /work/project", "read outside /etc/a"], "a word after git diff written as a path is a path, no guess"],
    [bash("git -c user.name=x commit -m msg"), [], "words that name no file are no guess"],
    [bash("mytool https://example.com out.txt -v"), ["write?~ trusted /work/project/out.txt"], "an address and an option are no file"],
    [bash("mytool 'read(\".env\")'"), [], "a word with .env inside it does not end in an extension"],
    [bash("/work/Outside/run.sh"), ["write~ outside /work/Outside/run.sh"], "a program run by its path is that file"],
    [bash("env -C /etc cat hosts"), ["write~ outside /etc"], "what runs in another folder may change anything there"],
    [bash("mytool -o/etc/x out=/etc/y"), ["write~ outside /etc/x", "write?~ trusted /work/project/out=/etc/y", "write~ outside /etc/y"], "a short option's value written as a path, and what follows a name's ="],
    [call("read", { path: "src/index.ts" }), ["read trusted /work/project/src/index.ts"], "a file tool reads its path"],
    [call("grep", { path: "." }), ["read trusted /work/project"], "a search reads its folder"],
    [call("grep", { pattern: "API_KEY", glob: ".env*" }), ["read trusted /work/project", "read secret /work/project/.env"], "a search reads the files its glob picks"],
    [call("mcp", { tool: "filesystem.read", args: { path: ".env" } }), ["read? secret /work/project/.env"], "a tool of another extension reads what its input names"],
  ]) assert.deepEqual(zoned(decision), want, what);
  assert.equal(call("read", { path: "src/index.ts" }).facts.network, false);
});

test("Why each decision is made, where the first table of reasons does not reach", () => {
  const exact = (command, decision) => ({ rules: [{ exact: command, decision }] });
  for (const [decision, want, what] of [
    [bash("mkdir -p build/out"), ["allow", "inside-directory"], "a write inside the project"],
    [bash("sort -o out.txt input.txt"), ["allow", "inside-directory"], "a command that writes is not one that only reads"],
    [bash("ls -la", exact("ls -la", "allow")), ["allow", "user-allow-rule"], "an exact rule of the user's"],
    [bash("python <<'PY'\nimport os\nos.system('rm -rf src')\nPY"), ["confirm", "dangerous-command"], "a dangerous command in a script given on standard input"],
    [bash("emulate sh"), ["ask", "complex-shell"], "a builtin that changes how later words run"],
    [bash("mytool 'read(\".env\")'"), ["ask", "complex-shell"], "an unknown program whose words name a secret"],
    [bash("todo add rm the old branch", { rules: [{ prefix: ["rm"], decision: "deny" }] }), ["ask", "deny-rule-guess"], "a deny rule matched in what an unknown program may run"],
    [bash("mytool cat vault/p.txt", { refused: ["vault"] }), ["ask", "secret-guess"], "a blocked folder in what an unknown program may run is a guessed path"],
    [bash("cd ~ && ls"), ["ask", "outside-directories"], "the home folder, reached by cd"],
    [bash("sed -e 's/a/b/' /etc/hosts"), ["ask", "outside-directories"], "a file read outside"],
    [call("read", { path: "src/index.ts" }), ["allow", "inside-directory"], "a file tool inside the project"],
    [call("codemode", { code: "return 1" }), ["allow", "builtin-tool"], "a tool of Pi's own"],
    [call("batch_edit", { edits: [{ path: "src/a.ts", oldText: "a", newText: "b" }] }, { tools: [{ tool: "batch_edit", decision: "allow" }] }), ["allow", "user-allow-rule"], "a tool rule of the user's"],
    [call("grep", { pattern: "API_KEY", glob: ".env*" }), ["deny", "secret-path"], "a search whose glob picks a secret"],
  ]) assert.deepEqual([decision.kind, decision.reason], want, what);
  // The home folder is too wide to offer; a folder outside is offered to read, also where an option names the patterns.
  assert.equal(bash("cd ~ && ls").suggestion, undefined);
  for (const line of ["sed -e 's/a/b/' /etc/hosts", "rg --file=patterns.txt /etc/hosts", "jq --from-file=f.jq /etc/hosts"]) {
    const asked = bash(line);
    assert.deepEqual([asked.reason, asked.suggestion], ["outside-directories", { kind: "directory", path: "/etc", access: "read-only" }], line);
  }
  // A line not followed that names a secret inside a program is for the user alone, and the sandbox does not take it over.
  const named = bash(`node -e "console.log(require('fs').readFileSync('.env','utf8'))"`);
  assert.deepEqual([named.reason, named.delegable, named.facts.mentionsProtected], ["complex-shell", false, true]);
});

test("What a question offers to remember names the program and what it runs, as each shell and runner reads it", () => {
  for (const shell of ["sh", "bash", "zsh", "dash", "fish", "ksh"]) {
    const script = bash(`${shell} tests/x.sh`);
    assert.deepEqual([script.suggestion, script.alternatives], [{ kind: "command", prefix: [shell, "tests/x.sh"] }, [{ kind: "scripts", path: `${PROJECT}/tests` }]], shell);
    const inline = bash(`${shell} -c "cat /etc/hosts"`);
    assert.deepEqual([inline.reason, inline.suggestion], ["complex-shell", { kind: "command-exact", text: `${shell} -c "cat /etc/hosts"` }], shell);
  }
  assert.deepEqual(bash("pnpm exec tsc").suggestion, { kind: "command", prefix: ["pnpm", "exec", "tsc"] });
  // A line remembered whole is the line as written, the runner and the quotes with it, so that it comes through next time.
  for (const line of ['rtk bash -c "echo ok"', 'mise exec -- bash -c "echo ok"']) for (const level of ["relaxed", "balanced"]) {
    const asked = bash(line, {}, level);
    assert.deepEqual(asked.suggestion, { kind: "command-exact", text: line }, `${line} ${level}`);
    assert.equal(bash(line, { rules: remembered(asked).commands }, level).kind, "allow", `${line} ${level}`);
  }
  // The user's own ask rule is asked each time: the question offers nothing to remember.
  for (const rule of [{ exact: "./tool --version", decision: "ask" }, { prefix: ["./tool"], decision: "ask" }]) {
    const asked = bash("./tool --version", { rules: [rule] });
    assert.deepEqual([asked.reason, asked.suggestion, asked.more, asked.alternatives], ["user-ask-rule", undefined, undefined, undefined], JSON.stringify(rule));
  }
});

test("Every construct of the shell keeps what the commands in it name, followed or not", () => {
  const wraps = [(x) => x, (x) => `true; ${x}`, (x) => `true && ${x}`, (x) => `false || ${x}`, (x) => `${x} | cat`, (x) => `echo a | ${x}`, (x) => `${x} &`,
    (x) => `(${x})`, (x) => `{ ${x}; }`, (x) => `if true; then ${x}; fi`, (x) => `for i in 1; do ${x}; done`, (x) => `while false; do ${x}; done`,
    (x) => `case a in a) ${x};; esac`, (x) => `f() { ${x}; }; f`, (x) => `echo "$(${x})"`, (x) => `echo \`${x}\``, (x) => `[[ -f a.txt ]] && ${x}`,
    (x) => `time ${x}`, (x) => `! ${x}`, (x) => `true\n${x}`];
  for (const [inner, place] of [["cat /etc/hosts", "read outside /etc/hosts"], ["rm /work/Outside/x", "write-remove outside /work/Outside/x"], ["cat .env", "read secret /work/project/.env"], ["ls src", "list trusted /work/project/src"]]) {
    for (const wrap of wraps) {
      const line = wrap(inner);
      const named = bash(line).facts.paths.map((path) => `${path.access}${path.removes ? "-remove" : ""} ${path.zone} ${path.resolved}`);
      assert.ok(named.includes(place), `${JSON.stringify(line)}: ${named.join(", ")}`);
    }
  }
});

// What hiding makes of forms that once let a secret out, written out whole. Earlier tests hold
// only that the secret is gone; these hold too that nothing ordinary is taken with it and that what is left still
// reads as the command it was, its quotes and what runs in view.
test("what hiding leaves of each form, written out", () => {
  for (const [text, want] of [
    ["export OPENAI_API_KEY=plainvalue42 && node run.js", "export OPENAI_API_KEY=pl******42 && node run.js"],
    ["MYAPP_TOKEN_TTL=3600 npm start && sleep 3600", "MYAPP_TOKEN_TTL=3600 npm start && sleep 3600"],
    ["psql postgres://admin:topsecret@db.example.com/prod", "psql postgres://admin:******@db.example.com/prod"],
    ["curl https://example.com/a/Zq8rT2mX9kLp4Vn7Bw3Y", "curl https://example.com/a/Zq******3Y"],
    ["curl https://Zq8rT2mX9kLp4Vn7Bw3Y.example.com/", "curl https://Zq8rT2mX9kLp4Vn7Bw3Y.example.com/"],
    ["cat > .env.local <<EOF\nOPENAI_API_KEY=hunter2pw\nEOF", "cat > .env.local <<EOF\nOPENAI_API_KEY=******\nEOF"],
    ['FOO_PASSWORD="correct horse battery" ./run', 'FOO_PASSWORD="co******ry" ./run'],
    ['docker run -e PASSWORD="two words hunter2pwXYZ" img', 'docker run -e PASSWORD="tw******YZ" img'],
    ['mysql --password="two words hunter2pwXYZ" db', 'mysql --password="tw******YZ" db'],
    ["gh auth login --with-token --token tok_live_9f8e7d6c", "gh auth login --with-token --token to******6c"],
    ['wget --header="Authorization: Bearer hunter2pw" https://api.example.com', 'wget --header="Authorization: Bearer ******" https://api.example.com'],
    ["wget --header='Authorization: Bearer hunter2pw' https://api.example.com", "wget --header='Authorization: Bearer ******' https://api.example.com"],
    [`bash -c 'curl -H "Authorization: Bearer hunter2pw" https://api.example.com'`, `bash -c 'curl -H "Authorization: Bearer ******" https://api.example.com'`],
    ['echo "$(TOKEN=hunter2pwXYZ ./get)"', 'echo "$(TOKEN=hu******YZ ./get)"'],
    ['curl -H "Authorization: Basic $(printf %s alice:hunter2secret | base64)" https://example.com', 'curl -H "Authorization: Basic ******$(printf %s al******et | base64)" https://example.com'],
    ['curl -H "Authorization: Basic $(echo -n alice:hunter2secret | base64)" https://example.com', 'curl -H "Authorization: Basic ******$(echo -n al******et | base64)" https://example.com'],
    [`curl -H "Authorization: Basic $(printf %s 'alice:correct horse battery staple' | base64)" https://example.com`, `curl -H "Authorization: Basic ******$(printf %s 'al******le' | base64)" https://example.com`],
    ['curl -H "Authorization: Basic $(echo -n "alice:two words here" | base64)" https://example.com', 'curl -H "Authorization: Basic ******$(echo -n "al******re" | base64)" https://example.com'],
    [`curl -H "Authorization: Basic $(printf -- '%s' hunter2secret | base64)" https://example.com`, `curl -H "Authorization: Basic ******$(printf -- '%s' hu******et | base64)" https://example.com`],
    // A word that stands alone as NAME=value is hidden whatever the parser makes of the line: an assignment it drops before a function, a comment.
    ["TOKEN=hunter2pwXYZ f() { ls; }", "TOKEN=hu******YZ f() { ls; }"],
    ["ls # TOKEN=hunter2pwXYZ", "ls # TOKEN=hu******YZ"],
  ]) assert.equal(redactCommand(text), want, text);
  assert.equal(redactText("export OPENAI_API_KEY=plainvalue42"), "export OPENAI_API_KEY=pl******42");
  assert.equal(redactOutgoing("aws key AKIAZ7Q2MN4KX5RT3WEY"), "aws key AK******EY");
  for (const [input, want] of [
    [{ value: "user-ask-rule", list: ["task-runner"] }, { value: "user-ask-rule", list: ["task-runner"] }],
    [{ value: "Zq8rT2mX9kLp4Vn7Bw3Y1234" }, { value: "Zq******34" }], [{ value: "1234Zq8rT2mX9kLp4Vn7Bw3Y" }, { value: "12******3Y" }],
    [{ value: "12345678", password: "12345678" }, { value: "12345678", password: "******" }],
    [{ password: "curl https://example.com" }, { password: "cu******om" }], [{ password: "file://" }, { password: "file://" }],
    [{ password: "hunter2pwXYZ" }, { password: "hu******YZ" }], [{ password: "hunter2" }, { password: "******" }],
    [{ password: "curl --user bob:hunter2pw https://x.example" }, { password: "curl --user bob:****** https://x.example" }],
    [{ password: "`date` hunter2pwXYZ" }, { password: "`date` h******YZ" }], [{ password: "<(ls) hunter2pwXYZ" }, { password: "<(ls) h******YZ" }],
    [{ password: "line1secret\nline2\nline3" }, { password: "******\n\n" }], [{ authorization: "Bearer hunter2pwXYZ" }, { authorization: "Bearer hu******YZ" }],
    [{ args: ["--password", "hunter2pwXYZ", "--name", "plainname"] }, { args: ["--password", "hu******YZ", "--name", "plainname"] }],
  ]) assert.deepEqual(redactInput(input), want, JSON.stringify(input));
});

test("a name that ends in a word of plain settings keeps its value; an option named by a pair of words hides the value after it", () => {
  for (const ending of ["url", "uri", "endpoint", "host", "port", "domain", "path", "file", "dir", "name", "version", "region", "mode", "telemetry", "tracing", "enabled", "timeout", "ttl", "type", "method", "provider"]) {
    const line = `MY_TOKEN_${ending.toUpperCase()}=plainvalue`;
    assert.equal(redactText(line), line, ending);
  }
  for (const option of ["--api-key", "--access-key", "--secret-key", "--client-secret", "--auth-token"]) assert.equal(redactCommand(`mytool ${option} hunter2pw x`), `mytool ${option} ****** x`, option);
  for (const plain of ["mytool --key value x", "curl --auth-type basic https://example.com", "mytool --keys a b"]) assert.equal(redactCommand(plain), plain);
});

test("settings in a here-document are hidden line by line, in each form a settings file has", () => {
  for (const [text, want] of [
    ["cat > config.yml <<EOF\nname: app\npassword: hunter2pw\nEOF", "cat > config.yml <<EOF\nname: app\npassword: ******\nEOF"],
    ['cat > .env <<EOF\nA=1\nAPI_KEY="two words here"\nEOF', 'cat > .env <<EOF\nA=1\nAPI_KEY="tw******re"\nEOF'],
    ["cat > .env <<EOF\n# c\n  export DB_PASSWORD=hunter2pw\nEOF", "cat > .env <<EOF\n# c\n  export DB_PASSWORD=******\nEOF"],
  ]) assert.equal(redactCommand(text), want, text);
  // A value with a word of an authorization scheme inside it is hidden whole; only a scheme at its start stays.
  assert.deepEqual(redactInput({ password: "correct basic horse" }), { password: "co******se" });
  // What printf prints into a header is hidden, the user's name with the password; the program stays.
  const basic = redactCommand(`curl -H "Authorization: Basic $(printf '%s:%s' alice -hunter2secret | base64)" https://example.com`);
  assert.ok(basic.includes("$(printf ") && !basic.includes("alice") && !basic.includes("hunter2secret"), basic);
});
