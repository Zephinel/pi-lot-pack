// Sandbox integration: which variables reach the sandbox, which questions it
// takes over, and what its configuration lets a command touch.
import assert from "node:assert/strict";
import { test } from "node:test";
import { endsAfter, settled, stays, tick, until } from "../support/time.mjs";

import { evaluate } from "../../src/permissions/evaluate/index.ts";
import { createReadOnlyFilter } from "../../src/permissions/sandbox/network.ts";
import { text } from "../../extensions/permissions/copy.ts";
import { BASIC_DOMAINS, alwaysOutside, neverOpened, sandboxAllows, protectionsUnder, sandboxConfig, readOnlyHolds, untranslatable, writesRemote, xcrunCache } from "../../src/permissions/sandbox/policy.ts";
import { HOME, PROJECT, fakeEnvironment, rulesFor } from "./support/corpus-fixture.mjs";
import { layoutOf, putSandbox, readSandbox, readSettings, writeSettings } from "./support/settings.mjs";
import { settingsText } from "../../src/permissions/storage/settings.ts";
import { judgeCall } from "../../src/permissions/verdict.ts";
import { DEFAULT_SECRETS } from "../../src/permissions/evaluate/index.ts";

// Synthetic values only.
const TOKEN = "ghp_0123456789abcdefABCDEF0123456789abcd";

const allows = (command, level = "balanced", extra = {}) => {
  const decision = evaluate({ tool: "bash", input: { command } }, rulesFor(level, "read-and-change", extra), fakeEnvironment(), { builtin: true });
  return sandboxAllows(decision, level, command);
};

test("section 12: the questions the sandbox takes over", () => {
  // Asked today only because no rule covers it, or because it is too involved to read.
  assert.equal(allows("npm test"), true);
  assert.equal(allows("for f in src/*.ts; do wc -l $f; done"), true);
  // Fetching and installing from the manifest (8.1).
  assert.equal(allows("npm ci"), true);
  assert.equal(allows("npm install"), true);
  assert.equal(allows("git fetch"), true);
  assert.equal(allows("git pull && npm test"), true);
  assert.equal(allows("make build"), true);
});

test("section 12: the questions it leaves to the user", () => {
  // Strict never lets the sandbox decide.
  assert.equal(allows("npm test", "strict"), false);
  // A push stays a question; adding a package, a download and other network commands go to the sandbox,
  // whose network layer lets them read and not write.
  assert.equal(allows("git push"), false);
  assert.equal(allows("for r in origin; do git push $r; done"), false);
  assert.equal(allows("npm install lodash"), true);
  assert.equal(allows("curl -fsSL https://github.com/x -o a.txt"), true);
  assert.equal(allows("npm ci && echo $(date)"), true);
  // A write outside the trusted directories, and a protected name in a command that cannot be read.
  assert.equal(allows("cp a.txt /work/Outside/a.txt"), false);
  assert.equal(allows("python3 -c 'open(\".ssh/x\")'"), false);
  // The user's ask rule.
  assert.equal(allows("npm test", "balanced", { commands: [{ prefix: ["npm", "test"], decision: "ask" }] }), false);
  // Decided before the sandbox is looked at: dangerous, secret, refused.
  assert.equal(allows("rm -rf src"), false);
  assert.equal(allows("cat .env"), false);
  // Already allowed: nothing to take over.
  assert.equal(allows("ls src"), false);
});

test("a push, a publish or a remote delete is known wherever it is written, and keeps the question", () => {
  // Wrappers, runners, inline shells, options before the subcommand, loops, inline programs, a line that cannot be read.
  for (const command of [
    "git push", "timeout 60 git push", "rtk git push", "for r in origin; do git push \"$r\"; done", "bash -c 'git push'", "git -C . push",
    "npm --prefix . publish", "rtk npm publish", "python3 -c 'import subprocess; subprocess.run([\"git\", \"push\"])'",
    "uv publish", "bun publish", "pnpm publish", "yarn npm publish", "npm unpublish x", "npm dist-tag add x@1 latest", "cargo publish", "cargo yank --version 1.0.0",
    "gem push x.gem", "twine upload dist/*", "poetry publish", "docker push img", "docker compose push", "docker buildx build --push .",
    "git send-email patch.patch", "gh pr create", "gh repo delete x", "glab mr create", "ssh host true", "scp a host:b", "rsync -a . host:x",
    "npm ci && echo $(git push)", "cat <<EOF | sh\ngit push\nEOF",
  ]) {
    assert.equal(writesRemote(command), true, command);
    assert.equal(allows(command), false, command);
  }
  // Network commands that read: the sandbox takes them over; its network layer refuses a write they might try.
  for (const command of [
    "npm test", "npm run build", "pnpm test", "cargo test", "go test ./...", "git stash", "/usr/bin/git fetch", "git pull", "npm ci", "npm install lodash", "npx tsc --noEmit",
    "curl -fsSL https://github.com/x -o a.txt", "sh -c 'curl https://github.com/x'", "for x in 1; do curl https://github.com/x; done", "pip install -r requirements.txt", "docker build .",
  ]) {
    assert.equal(writesRemote(command), false, command);
    assert.equal(allows(command), true, command);
  }
});

test("the network layer lets a sandboxed command read and not write", async () => {
  const filter = createReadOnlyFilter((host) => `no writing to ${host}`);
  const judge = async (method, url, info = {}) => (await filter(new Request(url, { method, ...(method === "POST" || method === "PUT" || method === "PATCH" ? { body: "x" } : {}) }), info)).action;
  assert.equal(await judge("GET", "https://registry.npmjs.org/lodash"), "allow");
  assert.equal(await judge("HEAD", "https://registry.npmjs.org/lodash"), "allow");
  // git: fetching asks for packs with POST to upload-pack; pushing starts with receive-pack.
  assert.equal(await judge("GET", "https://github.com/a/b.git/info/refs?service=git-upload-pack"), "allow");
  assert.equal(await judge("POST", "https://github.com/a/b.git/git-upload-pack"), "allow");
  assert.equal(await judge("GET", "https://github.com/a/b.git/info/refs?service=git-receive-pack"), "deny");
  assert.equal(await judge("GET", "https://github.com/a/b.git/info/refs?service=GIT-RECEIVE-PACK"), "deny");
  assert.equal(await judge("POST", "https://github.com/a/b.git/git-receive-pack"), "deny");
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) assert.equal(await judge(method, "https://registry.npmjs.org/x"), "deny", method);
  // A body hidden in a GET is a write too.
  assert.equal(await judge("GET", "https://registry.npmjs.org/x", { unshownBody: async () => true }), "deny");
  assert.equal(await judge("GET", "https://registry.npmjs.org/x", { unshownBody: async () => false }), "allow");
  const denied = await filter(new Request("https://registry.npmjs.org/x", { method: "PUT", body: "x" }), {});
  assert.equal(denied.reason, "no writing to registry.npmjs.org");
});

/** The entries of a list as text: a literal path as `=path`, a pattern as it is. */
const shown = (list) => list.map((entry) => (typeof entry === "string" ? entry : `=${entry.path}`));

test("Apple's tools may keep their cache in the user's own temporary folder, under its two names only", () => {
  const userTemp = "/private/var/folders/q2/p1t6rgxj5fj32g1dc7dmd49r0000gn/T/";
  const config = sandboxConfig(rulesFor("balanced"), { home: HOME, scratch: "/tmp", userTemp });
  const writes = shown(config.filesystem.allowWrite);
  const folder = userTemp.replace(/\/$/, "");
  assert.ok(writes.includes(`=${folder}/xcrun_db`) && writes.includes(`${folder}/xcrun_db-*`), writes.join("\n"));
  assert.deepEqual(writes.filter((entry) => entry.includes(folder)).sort(), [`${folder}/xcrun_db-*`, `=${folder}/xcrun_db`].sort(), "nothing else in that folder, not the folder itself");
  assert.ok(!shown(sandboxConfig(rulesFor("balanced"), { home: HOME, scratch: "/tmp" }).filesystem.allowWrite).some((entry) => entry.includes("xcrun")), "none where the folder is not known");
  // A folder whose name a pattern could not hold safely gets the exact name only.
  assert.deepEqual(shown(xcrunCache("/odd [x]/T")), ["=/odd [x]/T/xcrun_db"]);
});

test("A/B run: the copy is writable when a rule names it with ~ and the session adds its own folder read-only", () => {
  // What the store hands over when the policy file lists no directory: the working folder read-only (store.ts),
  // with the user's read-and-change rule as written, ~ and all.
  const cwd = `${HOME}/Development/lab/runs/ledger-sandbox-1`;
  const rules = rulesFor("balanced", "read-and-change", { directories: [{ path: "~/Development/lab/runs", access: "read-and-change" }, { path: cwd, access: "read-only" }, { path: "~/private", access: "blocked" }] });
  const config = sandboxConfig(rules, { home: HOME, scratch: "/tmp" });
  assert.ok(shown(config.filesystem.allowWrite).includes(`=${HOME}/Development/lab/runs`), "the ~ is opened");
  assert.ok(!shown(config.filesystem.denyWrite).includes(`=${cwd}`), "the folder's own read-only rule does not close the copy");
  assert.ok(shown(config.filesystem.denyWrite).includes(`=${HOME}/private`) && shown(config.filesystem.denyRead).includes(`=${HOME}/private`), "a refused folder stays closed, ~ opened");
  // `~user` is not opened in either mode; the default mode reads it from the root, and so does the sandbox.
  const named = sandboxConfig(rulesFor("balanced", "read-and-change", { directories: [{ path: "~someone/x", access: "read-and-change" }] }), { home: HOME, scratch: "/tmp" });
  assert.ok(shown(named.filesystem.allowWrite).includes("=/~someone/x"), shown(named.filesystem.allowWrite).join(" "));
});

test("literal paths resolved as the default mode does; the user's own patterns are not handed over; no exceptions", () => {
  // A link in a directory rule is followed before the path goes to the package.
  const resolve = (path) => path.replace("/work/link", "/work/target");
  const rules = rulesFor("balanced", "read-and-change", { directories: [{ path: "/work/link/project", access: "read-and-change" }, { path: "/work/area[ab]", access: "blocked" }], secrets: [...DEFAULT_SECRETS, "credentials.json", "~/keys/*.pem", "/opt/vault/token"] });
  const config = sandboxConfig(rules, { home: HOME, scratch: "/tmp", resolve });
  assert.ok(shown(config.filesystem.allowWrite).includes("=/work/target/project"));
  // A name with brackets is a literal path, never a pattern.
  assert.ok(shown(config.filesystem.denyRead).includes("=/work/area[ab]"));
  // Built-in project patterns stay as the fixed, tested ones; home ones are literal folders.
  assert.ok(shown(config.filesystem.denyRead).includes("/**/.env") && shown(config.filesystem.denyRead).includes("/**/.env.*"));
  assert.ok(shown(config.filesystem.denyRead).includes(`=${HOME}/.ssh`));
  assert.ok(shown(config.filesystem.denyWrite).includes("=/work/target/project/.git/config") && shown(config.filesystem.denyWrite).includes(`=${HOME}/.pi/agent`));
  // A concrete path of the user's own goes over; a pattern of the user's own does not, and is reported.
  assert.ok(shown(config.filesystem.denyRead).includes("=/opt/vault/token"));
  assert.deepEqual(untranslatable(rules, HOME), ["credentials.json", "~/keys/*.pem"]);
  assert.ok(!shown(config.filesystem.denyRead).some((entry) => entry.includes("credentials.json") || entry.includes(".pem")));
  // No exception is used inside the sandbox: none can reopen anything.
  assert.deepEqual(config.filesystem.allowRead, []);
  // With the built-in rules alone, everything is handed over.
  assert.deepEqual(untranslatable(rulesFor("balanced"), HOME), []);
});

test("A/B run: only the known lines that are not about the command are left out of the violations", async () => {
  const { notAboutTheCommand } = await import("../../src/permissions/sandbox/policy.ts");
  for (const line of ["Python(9420) deny(1) system-info vfs.disk-space", "mise(5432) deny(1) system-info net.link.addr", "bash(1) deny(1) sysctl-read kern.iossupportversion"]) assert.equal(notAboutTheCommand(line), true, line);
  for (const line of ["git(1) deny(1) file-write-create /x/.git/index.lock", "x(1) deny(1) system-info other.thing", "x(1) deny(1) network-outbound example.com:443"]) assert.equal(notAboutTheCommand(line), false, line);
  // B2, seen on every network command through the proxy: lookups of the system's proxy and DNS settings, a name lookup
  // with no target, and git's keychain helper. The command reached its site through the proxy all the same.
  for (const line of [
    "curl(35271) deny(1) mach-lookup com.apple.SystemConfiguration.configd", "node(35252) deny(1) mach-lookup com.apple.SystemConfiguration.DNSConfiguration",
    "node(35252) deny(1) network-outbound", "git-credential-osxkeychain(35291) deny(1) mach-lookup com.apple.trustd.agent",
    "git-credential-osxkeychain(35291) deny(1) sysctl-read security.mac.amfi.qa_root_certs_allowed", "git-credential-osxkeychain(35291) deny(1) sysctl-read security.mac.sandbox.sentinel",
  ]) assert.equal(notAboutTheCommand(line), true, line);
  // Still shown: the certificate service for any other program (why gh and other Go tools fail), a lookup of another service, a target.
  for (const line of [
    "gh(1) deny(1) mach-lookup com.apple.trustd.agent", "x(1) deny(1) mach-lookup com.apple.SystemConfiguration.other", "node(1) deny(1) network-outbound /private/var/run/x.sock",
    "x(1) deny(1) sysctl-read security.mac.other",
  ]) assert.equal(notAboutTheCommand(line), false, line);
});

test("section 12: the sandbox's configuration comes from the user's rules", () => {
  const rules = rulesFor("balanced", "read-and-change", { directories: [{ path: PROJECT, access: "read-and-change" }, { path: `${PROJECT}/vendor`, access: "read-only" }, { path: "/work/private", access: "blocked" }] });
  const config = sandboxConfig(rules, { home: HOME, scratch: "/tmp" });
  // /tmp, where sandboxed commands keep temporary files, at every level.
  assert.deepEqual(shown(config.filesystem.allowWrite).sort(), [`=${PROJECT}`, "=/tmp"].sort());
  // A read-only directory inside a read-and-change one does not stop writes there, as in the default mode (paths.ts zoneOf).
  assert.ok(!shown(config.filesystem.denyWrite).includes(`=${PROJECT}/vendor`));
  assert.ok(shown(config.filesystem.denyWrite).includes(`=${HOME}/.npm/_logs`));
  assert.ok(shown(config.filesystem.denyWrite).includes(`=${HOME}/.claude/debug`));
  // In every folder commands may change, at any depth, not only under the package's own working folder.
  const denied = shown(config.filesystem.denyWrite);
  for (const entry of [`=${PROJECT}/.git/config`, `${PROJECT}/**/.git/config`, `=${PROJECT}/.git/hooks`, `${PROJECT}/**/.git/hooks/**`, `${PROJECT}/.git/modules/**/hooks/**`, `${PROJECT}/**/.git/modules/**/config`, `=${PROJECT}/.git/info/attributes`, `=${PROJECT}/.pi`, `${PROJECT}/**/.pi/**`]) assert.ok(denied.includes(entry), entry);
  // The temporary folder: its top level only, without .pi, so tests and clones there work.
  assert.ok(denied.includes("=/tmp/.git/config"));
  assert.ok(!denied.some((entry) => entry.includes("/tmp/**") || entry.includes("/tmp/.pi")));
  assert.ok(!denied.some((entry) => entry.startsWith("/**/")), "no protection anywhere");
  assert.deepEqual(untranslatable(rules, HOME), []);
  assert.ok(shown(config.filesystem.denyRead).includes("=/work/private"));
  assert.ok(shown(config.filesystem.denyRead).includes("/**/.env"));
  assert.deepEqual(config.network.allowedDomains, [...BASIC_DOMAINS]);
  // Caches the user lists in the user-level sandbox file are writable too (16.1: common caches can be ticked).
  const caches = sandboxConfig(rules, { home: HOME, scratch: "/tmp", writable: ["~/.npm", "/opt/cache"] });
  assert.ok(shown(caches.filesystem.allowWrite).includes(`=${HOME}/.npm`));
  assert.ok(shown(caches.filesystem.allowWrite).includes("=/opt/cache"));
  // npm's logs open with ~/.npm.
  assert.ok(!shown(caches.filesystem.denyWrite).includes(`=${HOME}/.npm/_logs`), "ticking ~/.npm opens its logs");
  assert.equal(BASIC_DOMAINS.length, 16);
});

test("sandboxed commands can keep temporary files in /tmp at every level, strict too, while the rules still keep it closed there", () => {
  for (const level of ["relaxed", "balanced", "strict"]) {
    assert.ok(shown(sandboxConfig(rulesFor(level), { home: HOME, scratch: "/tmp" }).filesystem.allowWrite).includes("=/tmp"), level);
  }
  // The rules are not changed: at strict, /tmp is no folder Pi may change without asking.
  assert.equal(evaluate({ tool: "write", input: { path: "/tmp/x.txt", content: "x" } }, rulesFor("strict"), fakeEnvironment(), { builtin: true }).kind, "deny");
});

// --- Scripted Pi sandbox runs, with a stand-in for the sandbox package. ---
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { OWN_ENTRY, machine, startPi, trusting } from "./support/fake-pi.mjs";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { temporary, temporarySync } from "../support/temporary.mjs";

/** A stand-in for SandboxManager: wraps by marking the command, reports the violations it is given. */
function fakeBackend({ fails, violations = [] } = {}) {
  const backend = {
    initialized: [], wrapped: [], updated: [], askCallbackDenyReason: true, violations, resets: 0,
    updateConfig(config) { backend.updated.push(config); },
    async initialize(config, ask, monitor) { if (fails) throw new Error(fails); backend.initialized.push({ config, ask, monitor }); },
    async wrapWithSandbox(command, _shell, custom, _signal, options) { backend.wrapped.push({ command, custom, options }); return `SANDBOXED ${command}`; },
    getSandboxViolationStore: () => ({ getViolationsForCommand: () => backend.violations.map((line) => ({ line })) }),
    async reset() { backend.resets++; },
  };
  return backend;
}

async function trial({ on = true, level = "balanced", platform = "darwin", fails, violations, environment, guided = true, modelRegistry, mode, inPass } = {}) {
  const box = await machine();
  await trusting(box, level);
  if (on !== undefined) {
    putSandbox(box.runtimeDir, { enabled: on, writable: ["~/.npm"], ...(guided ? { guided: true } : {}), ...(inPass ? { inPass: true } : {}) });
  }
  const backend = fakeBackend({ fails, violations });
  const runs = [];
  const run = async (wrapped, cwd, env, options) => { runs.push({ wrapped, cwd, env }); options.onData(Buffer.from("ran\n")); return 0; };
  // The variables the sandbox sees: none that look secret, unless a test says so (the machine running the tests may have some).
  const pi = await startPi(box, { answer: (_title, options) => options[0], modelRegistry, ...(mode ? { mode } : {}), sandbox: { load: async () => backend, platform, temporary: box.temporary, run, environment: environment ?? (() => ({ PATH: process.env.PATH ?? "" })) } });
  // Wait for the start itself, not for a number of turns of the event loop.
  await pi.permissions.sandbox.whenStarted();
  await pi.settle();
  return { box, pi, backend, runs };
}

const lastLog = (pi) => pi.permissions.log.recent().at(-1);

test("closing the session waits for the sandbox to go down, two seconds at most", async (t) => {
  const { pi, backend } = await trial();
  let entered;
  const resetting = new Promise((done) => { entered = done; });
  backend.reset = async () => { entered(); await new Promise(() => {}); };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const closing = pi.fire("session_shutdown");
  await resetting;
  await endsAfter(t, 2000, closing, "closing");
});

test("switch off: this bash runs commands as Pi's own does, TMPDIR left as it is, and Pi asks as before", async () => {
  const { pi, box, backend } = await trial({ on: false, environment: () => ({ PATH: process.env.PATH ?? "", TMPDIR: process.env.TMPDIR }) });
  assert.equal(pi.registered.length, 1, "Pi's bash is replaced at once, as other sandbox extensions do");
  assert.equal(backend.initialized.length, 0);
  assert.equal(await pi.bash("npm test"), undefined);
  assert.equal(pi.ui.selects.length, 1, "the question came");
  const result = await pi.registered[0].execute("call-tmp", { command: "printf '%s' \"$TMPDIR\"" }, undefined, undefined, pi.context);
  assert.equal(result.content.map((part) => part.text ?? "").join(""), process.env.TMPDIR ?? "");
  assert.equal(existsSync(join(box.home, ".cache", "pi-permissions")), false, "no session folder is made");
});

test("the status is one line in Pi's own footer, and a status for each part once Super Footer says it draws the footer", async () => {
  const { pi } = await trial();
  const others = ["permissions-delegate", "permissions-problems", "permissions-reading", "permissions-sandbox"];
  const line = pi.ui.status.get("permissions") ?? "";
  assert.match(line, /^permissions: \w+ mode · sandbox on$/, "Pi joins statuses with a space: the parts stay one line");
  assert.deepEqual(others.filter((key) => pi.ui.status.has(key)), []);
  pi.emitBus("super-footer:hello", { v: 1 });
  assert.equal(pi.ui.status.get("permissions"), line.replace(" · sandbox on", ""), "the mode keeps the key and its prefix");
  assert.equal(pi.ui.status.get("permissions-sandbox"), "sandbox on");
  assert.deepEqual(others.filter((key) => pi.ui.status.has(key)), ["permissions-sandbox"], "a part with nothing to say has no status");
  // A change later is drawn apart too: turned off on its page, the sandbox's status goes.
  await pi.page("", "Sandbox: on", "Sandbox: on");
  assert.equal(pi.ui.status.has("permissions-sandbox"), false);
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /sandbox/);
});

test("switch on: Pi's bash is replaced, judged as Pi's own, and the sandbox takes the question over", async () => {
  const { pi, backend } = await trial();
  assert.equal(pi.registered.length, 1);
  assert.equal(pi.registered[0].name, "bash");
  assert.equal(pi.registered[0].sourceInfo.path, OWN_ENTRY);
  assert.equal(pi.permissions.catalog.identify("bash")?.builtin, true);
  assert.equal(backend.initialized[0].monitor, true, "the violation monitor is on (8.7)");
  // A site not on the list is asked about now; where nobody can be asked it is refused (tested below).
  assert.equal(await pi.bash("npm test"), undefined);
  assert.equal(pi.ui.selects.length, 0, "no question");
  assert.equal(lastLog(pi).reason, "sandbox");
  assert.equal(lastLog(pi).by, "sandbox");
  assert.match(pi.ui.status.get("permissions") ?? "", /sandbox on/);
});

test("switch on: what still asks, and strict that never lets the sandbox decide", async () => {
  const { pi } = await trial();
  await pi.bash("git push");
  assert.equal(pi.ui.selects.length, 1, "a push asks");
  const strict = await trial({ level: "strict" });
  const blocked = await strict.pi.bash("npm test");
  assert.equal(blocked?.block, true);
});

test("the command runs wrapped, with TMPDIR set, secret-looking variables left out, and violations shown", async () => {
  const { pi, backend, runs, box } = await trial({ environment: () => process.env, violations: ["bash(1) deny(1) sysctl-read kern.iossupportversion", "bash(1) deny(1) file-write-create /work/outside/x"] });
  process.env.PLP_TEST_TOKEN = TOKEN;
  try {
    assert.equal(await pi.bash("npm test"), undefined);
    const tool = pi.registered[0];
    const result = await tool.execute("call-1", { command: "npm test" }, undefined, undefined, pi.context);
    assert.equal(runs.length, 1);
    // The system's temporary folder is read only in the sandbox: TMPDIR is the one commands may change. zsh
    // makes a here-document's file from TMPPREFIX, not TMPDIR: it goes there too.
    assert.equal(backend.wrapped[0].command, `export TMPDIR='${box.temporary}' TMPPREFIX='${box.temporary}/zsh'; unset GIT_SSH_COMMAND SRT_SSH_PROXY_COMMAND; npm test`);
    assert.ok(shown(backend.wrapped[0].custom.filesystem.allowWrite).includes(`=${box.temporary}`));
    assert.equal(backend.wrapped[0].options.commandText, "npm test");
    assert.ok(backend.wrapped[0].options.commandId.length >= 22, "an unguessable id");
    assert.ok(shown(backend.wrapped[0].custom.filesystem.allowWrite).includes(`=${box.project}`));
    assert.ok(shown(backend.wrapped[0].custom.filesystem.allowWrite).includes(`=${join(box.home, ".npm")}`), "the cache listed in sandbox.json");
    assert.equal(runs[0].wrapped, `SANDBOXED ${backend.wrapped[0].command}`);
    assert.equal(runs[0].env.PLP_TEST_TOKEN, undefined, "a token is not passed in");
    // Withheld inside the sandbox too, where the package would otherwise build values from the host's.
    assert.ok(backend.wrapped[0].custom.credentials.envVars.some((item) => item.name === "PLP_TEST_TOKEN" && item.mode === "deny"));
    // pip checks certificates through a macOS service the sandbox closes; its own bundle works.
    assert.equal(runs[0].env.PIP_USE_DEPRECATED, "legacy-certs");
    const output = result.content.map((part) => part.text ?? "").join("");
    assert.match(output, /file-write-create \/work\/outside\/x/);
    assert.doesNotMatch(output, /sysctl-read/);
    // The trial's own record of each run is not kept any more.
    await settled();
    assert.equal(existsSync(join(box.runtimeDir, "permissions", "sandbox-runs.jsonl")), false);
  } finally { delete process.env.PLP_TEST_TOKEN; }
});

// Structural review 15.6-4: a call has one verdict, given once and used once, and only for the run it was given in.
test("what the sandbox took over runs in it, whatever is said about the call later", async () => {
  const { pi, runs } = await trial();
  assert.equal(await pi.bash("npm test"), undefined);
  pi.permissions.sandbox.record("call-1", { kind: "outside", consented: false });
  await pi.registered[0].execute("call-1", { command: "true" }, undefined, undefined, pi.context);
  assert.equal(runs.length, 1, "in the sandbox");
});

test("a verdict for a call that never ran ends with the run it was given in", async () => {
  const { pi, runs } = await trial();
  pi.permissions.sandbox.record("call-9", { kind: "outside", consented: false });
  await pi.fire("agent_end", { messages: [] });
  await pi.registered[0].execute("call-9", { command: "true" }, undefined, undefined, pi.context);
  assert.equal(runs.length, 1, "not outside: the verdict was of an earlier run");
});

// Structural review 15.6-6: the sandbox judges from the facts of the question, not from the delegate's flag.
test("what the sandbox takes over does not follow what the delegate may answer", () => {
  const ask = (extra = {}) => ({ kind: "ask", reason: "no-command-rule", detail: "", delegable: true, facts: { tool: "bash", paths: [], commands: [{ words: ["npm", "test"], text: "npm test" }], network: false }, ...extra });
  assert.equal(sandboxAllows(ask({ delegable: false }), "balanced", "npm test"), true, "the delegate's flag is not the sandbox's");
  // What it does depend on, as the decision core finds it: a part of the line with an ask rule of the user's,
  // and a protected name in a line that cannot be read.
  assert.equal(allows("rtk curl https://example.com", "balanced", { commands: [{ prefix: ["curl"], decision: "ask" }] }), false);
  assert.equal(allows("for f in *; do grep -l token .env $f; done"), false);
  assert.equal(allows("for f in src/*.ts; do wc -l $f; done"), true);
});

test("a call let through for the sandbox does not run on the host once the sandbox is gone", async () => {
  const { pi, runs } = await trial();
  assert.equal(await pi.bash("npm test"), undefined);
  await pi.permissions.sandbox.stop();
  await assert.rejects(pi.registered[0].execute("call-1", { command: "npm test" }, undefined, undefined, pi.context), /This command did not run because the sandbox is not available/);
  assert.equal(runs.length, 0);
});

test("the sandbox does not start: the status says why, and the usual rules decide", async () => {
  const { pi } = await trial({ fails: "sandbox-exec missing" });
  assert.match(pi.ui.status.get("permissions") ?? "", /sandbox not running \(sandbox-exec missing\)/);
  await pi.bash("npm test");
  assert.equal(pi.ui.selects.length, 1, "asked as without the sandbox");
});

test("not on macOS: the trial says so; its bash runs commands as Pi's own does", async () => {
  const { pi } = await trial({ platform: "linux" });
  assert.equal(pi.registered.length, 1);
  assert.match(pi.ui.status.get("permissions") ?? "", /only on macOS/);
});

// A rule for the exact line almost never comes up again; what holds for the session instead.
const LINE = "npm ci && echo $(date)";
/** Without the network: where no sandbox runs, only such a line is offered for the session. */
const LOCAL = "make build && echo $(date)";
const SANDBOX_FOR_SESSION = "Allow, and turn on the sandbox for this session";
const FOLDERS_FOR_SESSION = "Allow commands that name only the folders that you let Pi use, for this session";

test("session offer, switch off: a question the sandbox would take over offers to turn it on for this session, never a rule for the exact line", async () => {
  const { pi, box, backend, runs } = await trial({ on: false });
  pi.ui.answer = (_title, options) => options.find((option) => option === SANDBOX_FOR_SESSION);
  assert.equal(await pi.call("bash", { command: LINE }, "c1"), undefined);
  assert.deepEqual(pi.ui.selects[0].options, ["Allow once", SANDBOX_FOR_SESSION, "Deny", "Allow once, and add a note…", "Deny, and tell Pi why…", "Deny, and stop what Pi is doing"]);
  assert.equal(backend.initialized.length, 1, "the sandbox started");
  assert.equal(readSandbox(box.runtimeDir).enabled, false, "the switch in the file is not changed");
  assert.match(pi.ui.status.get("permissions") ?? "", /sandbox on for this session/);
  assert.equal(lastLog(pi).answer, "sandbox");
  // The call it was asked about runs in the sandbox.
  await pi.registered[0].execute("c1", { command: LINE }, undefined, undefined, pi.context);
  assert.match(runs[0].wrapped, /^SANDBOXED /);
  // What the sandbox takes over is no longer asked about in this session.
  assert.equal(await pi.bash("make build"), undefined);
  assert.equal(pi.ui.selects.length, 1);
  assert.equal(lastLog(pi).by, "sandbox");
  // What the sandbox does not take over is asked about as before, without the offer.
  await pi.bash("git push");
  assert.equal(pi.ui.selects.length, 2);
  assert.equal(pi.ui.selects[1].options.includes(SANDBOX_FOR_SESSION), false);
  // A new session starts with the switch as the file says, and the offer comes again.
  pi.context.sessionManager.getSessionId = () => "s2";
  pi.fire("session_start", { reason: "new" });
  await pi.settle();
  await pi.permissions.sandbox.whenStarted();
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /sandbox on/);
  pi.ui.answer = () => undefined;
  await pi.bash("make build");
  assert.equal(pi.ui.selects.length, 3);
  assert.equal(pi.ui.selects[2].options.includes(SANDBOX_FOR_SESSION), true);
});

test("session offer: where the sandbox cannot start, the call it was chosen for does not run, and the status says why", async () => {
  const { pi, runs } = await trial({ on: false, fails: "sandbox-exec missing" });
  pi.ui.answer = (_title, options) => options.find((option) => option === SANDBOX_FOR_SESSION);
  const blocked = await pi.bash(LINE);
  assert.equal(blocked?.block, true);
  assert.match(blocked.reason, /did not run because the sandbox is not available \(sandbox-exec missing\)/);
  assert.equal(runs.length, 0);
  assert.match(pi.ui.status.get("permissions") ?? "", /sandbox not running \(sandbox-exec missing\)/);
  assert.equal(lastLog(pi).outcome, "deny");
  // Asked again, nothing is offered for the session: the sandbox's own line says what is wrong.
  await pi.bash("make build");
  assert.equal(pi.ui.selects.length, 2);
  assert.equal(pi.ui.selects[1].options.includes(SANDBOX_FOR_SESSION), false);
});

test("session offer, not on macOS: the same questions offer to allow, for this session, the commands that name only the folders", async () => {
  const { pi } = await trial({ on: false, platform: "linux" });
  pi.ui.answer = (_title, options) => options.find((option) => option === FOLDERS_FOR_SESSION);
  assert.equal(await pi.bash(LOCAL), undefined);
  assert.deepEqual(pi.ui.selects[0].options, ["Allow once", FOLDERS_FOR_SESSION, "Deny", "Allow once, and add a note…", "Deny, and tell Pi why…", "Deny, and stop what Pi is doing"]);
  assert.equal(lastLog(pi).answer, "folders");
  assert.match(pi.ui.status.get("permissions") ?? "", /run without asking \(this session\)/);
  assert.equal(await pi.bash("for f in src/*.ts; do wc -l $f; done"), undefined);
  assert.equal(pi.ui.selects.length, 1, "not asked");
  assert.equal(lastLog(pi).reason, "session-folders");
  assert.equal(lastLog(pi).by, "rule");
  // A push, a write outside the folders, a file that only a sandbox would keep closed: asked as before.
  await pi.bash("git push");
  await pi.bash("cp a.txt /work/Outside/a.txt");
  await pi.bash("prettier --write .vscode/settings.json");
  assert.equal(pi.ui.selects.length, 4);
  // The text status lists it; forget takes it back.
  assert.match(await pi.command("status"), /commands that name only the folders that you let Pi use/);
  await pi.command("forget");
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /this session/);
  await pi.bash("make build");
  assert.equal(pi.ui.selects.length, 5, "asked again");
  // Strict never lets it decide, and offers nothing for it.
  const strict = await trial({ on: false, platform: "linux", level: "strict" });
  assert.equal((await strict.pi.bash(LOCAL))?.block, true);
});

test("session offer: a question in line behind the answer is settled by it, not shown; one offered nothing is asked on its own", async () => {
  const { pi } = await trial({ on: false, platform: "linux" });
  pi.ui.answer = (_title, options) => options.find((option) => option === FOLDERS_FOR_SESSION);
  const [first, second, outside] = await Promise.all([pi.bash(LOCAL), pi.bash("make build"), pi.call("bash", { command: LOCAL, outsideSandbox: true })]);
  assert.equal(first, undefined);
  assert.equal(second, undefined);
  assert.equal(pi.permissions.log.recent().find((entry) => entry.summary === "make build")?.reason, "session-folders");
  // The same line asked to run outside the sandbox was offered nothing for the session: its own question, unanswered here.
  assert.equal(outside?.block, true);
  assert.equal(pi.ui.selects.length, 2);
  assert.equal(pi.ui.selects[1].options.includes(FOLDERS_FOR_SESSION), false);
});

test("session offer: with a protection of the user's own that the sandbox cannot hold, nothing is offered for the session; Strict hides the folders line", async () => {
  for (const platform of ["darwin", "linux"]) {
    const { pi } = await trial({ on: false, platform });
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "credentials.json" } });
    await pi.bash(LOCAL);
    assert.deepEqual(pi.ui.selects[0].options.filter((option) => option === SANDBOX_FOR_SESSION || option === FOLDERS_FOR_SESSION), [], platform);
  }
  const { pi } = await trial({ on: false, platform: "linux" });
  pi.ui.answer = (_title, options) => options.find((option) => option === FOLDERS_FOR_SESSION);
  await pi.bash(LOCAL);
  assert.match(pi.ui.status.get("permissions") ?? "", /run without asking/);
  await pi.command("level strict");
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /run without asking/);
});

test("session offer, macOS: a question in line behind \"turn on the sandbox\" is taken over by it, not shown; forget turns it off again", async () => {
  const { pi, backend } = await trial({ on: false });
  pi.ui.answer = (_title, options) => options.find((option) => option === SANDBOX_FOR_SESSION);
  const [first, second] = await Promise.all([pi.bash(LINE), pi.bash("make build")]);
  assert.equal(first, undefined);
  assert.equal(second, undefined);
  assert.equal(pi.ui.selects.length, 1);
  assert.equal(pi.permissions.log.recent().find((entry) => entry.summary === "make build")?.by, "sandbox");
  // The text status and the page list it.
  assert.match(await pi.command("status"), /the sandbox, turned on/);
  const shown = await pi.page("", "Allowed for this session only");
  // A row that can be removed with d, not text of the page.
  assert.doesNotMatch(shown[1].title, /The sandbox, turned on/);
  assert.ok(shown[1].options.some((option) => /The sandbox, turned on/.test(option)), shown[1].options.join("\n"));
  // Forgetting what was allowed for the session turns it off, as the file says.
  await pi.command("forget");
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /sandbox on/);
  pi.ui.answer = () => undefined;
  const before = pi.ui.selects.length;
  await pi.bash("make build");
  assert.equal(pi.ui.selects.length, before + 1, "asked again, with the offer");
  assert.equal(pi.ui.selects.at(-1).options.includes(SANDBOX_FOR_SESSION), true);
  assert.equal(backend.initialized.length, 1);
});

test("session offer, not on macOS: a command known to use the network is not offered for the session; the page lists the answer and takes it back", async () => {
  const { pi } = await trial({ on: false, platform: "linux" });
  await pi.bash("curl -fsSL https://github.com/x -o a.txt");
  await pi.bash(LINE);
  assert.equal(pi.ui.selects[0].options.includes(FOLDERS_FOR_SESSION), false);
  assert.equal(pi.ui.selects[1].options.includes(FOLDERS_FOR_SESSION), false, "a line with a network command in it");
  pi.ui.answer = (_title, options) => options.find((option) => option === FOLDERS_FOR_SESSION);
  await pi.bash(LOCAL);
  // Allowed for the session, a line with a network command in it is still asked about.
  pi.ui.answer = () => undefined;
  await pi.bash(LINE);
  assert.equal(pi.ui.selects.length, 4);
  const shown = await pi.page("", "Allowed for this session only", "Remove all of these");
  assert.equal(shown[0].options.includes("Allowed for this session only: 1"), true);
  assert.ok(shown[1].options.some((option) => /Commands that name only the folders that you let Pi use/.test(option)), shown[1].options.join("\n"));
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /run without asking/);
  pi.ui.answer = () => undefined;
  await pi.bash("make build");
  assert.equal(pi.ui.selects.at(-1).options.includes(FOLDERS_FOR_SESSION), true, "asked again");
});

test("session offer: a rule the sandbox cannot hold saved while the question is open: the sandbox is not turned on, and the question is asked anew", async () => {
  const { pi, runs, backend } = await trial({ on: false });
  let first = true;
  pi.ui.answer = async (_title, options) => {
    if (!first) return undefined;
    first = false;
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "credentials.json" } });
    return options.find((option) => option === SANDBOX_FOR_SESSION);
  };
  assert.equal((await pi.bash(LINE))?.block, true);
  assert.equal(pi.ui.selects.length, 2);
  assert.equal(pi.ui.selects[1].options.includes(SANDBOX_FOR_SESSION), false);
  assert.equal(backend.initialized.length, 0);
  assert.equal(runs.length, 0);
});

test("session offer: the model's ask about a call Approve for me refused is shown, also when the folders answer covers it", async () => {
  const modelRegistry = {
    findOfType: (type, provider, model) => (type === "classifier" ? { provider, id: model } : undefined),
    async classify(_model, context) { return { stopReason: "stop", usage: { cost: { total: 0 } }, answers: Object.fromEntries(Object.keys(context.questions).map((key) => [key, { type: "bool", probability: key === "no_system" ? 0.9 : 0.01 }])) }; },
  };
  const { pi } = await trial({ on: false, platform: "linux", modelRegistry, mode: "tui" });
  await pi.permissions.rules.apply({ kind: "delegate", settings: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  pi.say("build it");
  assert.equal((await pi.call("bash", { command: "make build" }, "call-m"))?.block, true);
  await pi.permissions.rules.apply({ kind: "delegate", settings: { answering: undefined } });
  pi.ui.answer = (_title, options) => options.find((option) => option === FOLDERS_FOR_SESSION);
  await pi.bash(LOCAL);
  const asked = pi.ui.selects.length;
  pi.ui.answer = (_title, options) => options[0];
  await pi.tools.find((item) => item.name === "request_approval").execute("t", { call: "call-m", reason: "The build is the task." }, undefined, undefined, pi.context);
  assert.equal(pi.ui.selects.length, asked + 1);
});

test("session offer: an offer that no longer holds is not shown, and not used when chosen; the question is asked anew", async () => {
  // Off macOS, a protection the sandbox cannot hold is saved while the question is open: the answer is out of date.
  const linux = await trial({ on: false, platform: "linux" });
  let first = true;
  linux.pi.ui.answer = async (_title, options) => {
    if (!first) return undefined;
    first = false;
    await linux.pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "credentials.json" } });
    return options.find((option) => option === FOLDERS_FOR_SESSION);
  };
  assert.equal((await linux.pi.bash(LOCAL))?.block, true);
  assert.equal(linux.pi.ui.selects.length, 2, "asked anew");
  assert.equal(linux.pi.ui.selects[1].options.includes(FOLDERS_FOR_SESSION), false);
  assert.equal(linux.pi.permissions.sandbox.state().folders, false);
  // On macOS, the sandbox chosen for one question does not start: the question in line behind it no longer offers it.
  const mac = await trial({ on: false, fails: "sandbox-exec missing" });
  mac.pi.ui.answer = (_title, options) => options.find((option) => option === SANDBOX_FOR_SESSION);
  const [one, two] = await Promise.all([mac.pi.bash(LINE), mac.pi.bash("make build")]);
  assert.equal(one?.block, true);
  assert.equal(two?.block, true);
  assert.equal(mac.pi.ui.selects.length, 2);
  assert.equal(mac.pi.ui.selects[1].options.includes(SANDBOX_FOR_SESSION), false);
});

test("another extension's bash in its place: the sandbox takes nothing over", async () => {
  const { pi } = await trial();
  pi.tools = pi.tools.map((tool) => (tool.name === "bash" ? { ...tool, sourceInfo: { source: "other", path: "/x/other/index.ts" } } : tool));
  pi.permissions.catalog.invalidate();
  await pi.bash("npm test");
  assert.equal(pi.ui.selects.length, 1);
});

/** A stand-in whose initialize waits until released, and says when it was entered. */
function heldBackend() {
  const backend = fakeBackend();
  backend.resets = 0;
  backend.inits = 0;
  let entered;
  backend.entered = new Promise((done) => { entered = done; });
  backend.initialize = () => { backend.inits++; entered(); return new Promise((done) => { backend.release = done; }); };
  backend.reset = async () => { backend.resets++; };
  return backend;
}

async function switchedOn(box) {
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true });
}

test("a first message sent before the sandbox is up waits for it, so the model is told about it", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = heldBackend();
  const pi = await startPi(box, { settle: false, sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "" }) } });
  const event = { prompt: "x", systemPrompt: "", systemPromptOptions: { cwd: pi.context.cwd, sections: {} } };
  const told = pi.fire("before_agent_start", event);
  await backend.entered;
  backend.release();
  await told;
  assert.match(event.systemPromptOptions.sections.sandbox ?? "", /read from, not written to/);
});

test("stopping while the package initializes resets it once it has, so its monitor does not outlive Pi", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = heldBackend();
  // The start is held: the session's files are not all read until it is let go, so the test waits for the start itself.
  const pi = await startPi(box, { settle: false, sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary } });
  await backend.entered;
  const stopping = pi.permissions.sandbox.stop();
  backend.release();
  await stopping;
  assert.equal(backend.resets, 1);
  assert.equal(pi.permissions.sandbox.state().ready, false);
});

/** As Pi does to the context of a session that ended (another one started, or /reload): reading it throws. */
function ended(context) {
  for (const key of ["cwd", "hasUI", "ui", "mode", "sessionManager"]) Object.defineProperty(context, key, { get() { throw new Error("This extension ctx is stale after session replacement or reload"); } });
}

for (const [name, trusted] of Object.entries({ "with nothing to ask": true, "with the first-run guide due": false })) {
  test(`what a session's start still does once Pi ended that session leaves the ended session alone, ${name}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const box = await machine();
    if (trusted) await trusting(box);
    putSandbox(box.runtimeDir, { enabled: true });
    const backend = heldBackend();
    const failures = [];
    const failed = (error) => failures.push(String(error?.message ?? error));
    process.on("unhandledRejection", failed);
    t.after(() => process.off("unhandledRejection", failed));
    const pi = await startPi(box, { settle: false, sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "" }) } });
    await backend.entered;
    // Pi waits a limited time for the sandbox to stop; then the session is over, and its context with it.
    await endsAfter(t, 2000, pi.fire("session_shutdown"), "the session's end");
    ended(pi.context);
    backend.release();
    await settled();
    assert.deepEqual(failures, []);
  });
}

test("a session closed before its rules are loaded never starts the sandbox", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = heldBackend();
  const { createSandbox } = await import("../../extensions/permissions/sandbox.ts");
  const sandbox = createSandbox({ closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), register: () => undefined, message: () => 0, platform: "darwin", load: async () => backend, temporary: box.temporary });
  let rulesLoaded;
  const loading = new Promise((done) => { rulesLoaded = done; });
  const starting = sandbox.start({ cwd: box.project, sessionId: "s1" }, loading);
  // Pi closes the session while the rules still load.
  const stopping = sandbox.stop();
  rulesLoaded();
  await Promise.all([starting, stopping]);
  assert.equal(backend.inits, 0, "never initialized");
  assert.equal(sandbox.state().ready, false);
});

test("a start that comes while a stop still cleans up waits for it, so the clean-up cannot undo it", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let releaseReset;
  let resets = 0;
  backend.reset = () => { resets++; return new Promise((done) => { releaseReset = done; }); };
  const { createSandbox } = await import("../../extensions/permissions/sandbox.ts");
  const sandbox = createSandbox({ closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), register: () => undefined, message: () => 0, platform: "darwin", load: async () => backend, temporary: box.temporary });
  await sandbox.start({ cwd: box.project, sessionId: "s1" });
  assert.equal(sandbox.state().ready, true);
  const stopping = sandbox.stop();
  const starting = sandbox.start({ cwd: box.project, sessionId: "s2" });
  await settled();
  assert.equal(sandbox.state().ready, false, "not ready while the old one is still being reset");
  assert.equal(backend.initialized.length, 1, "not initialized again yet");
  releaseReset();
  await Promise.all([stopping, starting]);
  assert.equal(resets, 1);
  assert.equal(backend.initialized.length, 2);
  assert.equal(sandbox.state().ready, true);
});

test("a second stop waits for the first one's clean-up, so a start after both is not undone", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let releaseReset;
  let resetsDone = 0;
  backend.reset = () => new Promise((done) => { releaseReset = () => { resetsDone++; done(); }; });
  const { createSandbox } = await import("../../extensions/permissions/sandbox.ts");
  const sandbox = createSandbox({ closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), register: () => undefined, message: () => 0, platform: "darwin", load: async () => backend, temporary: box.temporary });
  await sandbox.start({ cwd: box.project, sessionId: "s1" });
  const first = sandbox.stop();
  let secondDone = false;
  const second = sandbox.stop().then(() => { secondDone = true; });
  await settled();
  assert.equal(secondDone, false, "the second stop waits for the first clean-up");
  const starting = sandbox.start({ cwd: box.project, sessionId: "s2" });
  releaseReset();
  await Promise.all([first, second, starting]);
  assert.equal(resetsDone, 1);
  assert.equal(backend.initialized.length, 2, "initialized again after the clean-up");
  assert.equal(sandbox.state().ready, true);
});

test("a call let through for the sandbox does not run on the host after a new session switched it off", async () => {
  const { pi, runs, box } = await trial();
  assert.equal(await pi.bash("npm test"), undefined);
  putSandbox(box.runtimeDir, { enabled: false });
  pi.fire("session_start", { reason: "new" });
  await pi.settle();
  await pi.permissions.sandbox.stop();
  await assert.rejects(pi.registered[0].execute("call-1", { command: "npm test" }, undefined, undefined, pi.context), /did not run/);
  assert.equal(runs.length, 0);
});


test("the page: after saving, the row shows the saved value; not on macOS, it says so and offers no switch", async () => {
  const { pi } = await trial({ on: false });
  await pi.page("", "Sandbox", "Sandbox: off");
  const [shown] = await pi.page("");
  assert.ok(shown.options.some((option) => option === "Sandbox: on"), shown.options.join(" | "));
  const other = await trial({ platform: "linux" });
  const [page] = await other.pi.page("");
  assert.ok(page.options.some((option) => option === "Sandbox: macOS only"), page.options.join(" | "));
});

test("a question's log line says how long the user took", async () => {
  const { pi } = await trial({ on: false });
  await pi.bash("npm test");
  assert.equal(typeof lastLog(pi).waited, "number");
});

test("the page switch takes effect at once, on and off, and is saved", async () => {
  const { pi, box, backend } = await trial({ on: false });
  assert.equal(pi.registered.length, 1);
  await pi.page("", "Sandbox", "Sandbox: off");
  assert.deepEqual(readSandbox(box.runtimeDir).enabled, true);
  assert.equal(pi.ui.notices.at(-1).message, "Sandbox on.");
  assert.equal(pi.registered.length, 1, "the bash registered at the start, not another");
  assert.equal(pi.permissions.sandbox.state().ready, true);
  assert.equal(await pi.bash("npm test"), undefined, "taken over at once");
  assert.equal(backend.initialized.length, 1);
  await pi.page("", "Sandbox", "Sandbox: on");
  assert.equal(pi.ui.notices.at(-1).message, "Sandbox off.");
  assert.equal(pi.permissions.sandbox.state().ready, false);
  const asked = pi.ui.selects.length;
  await pi.bash("npm run build");
  assert.equal(pi.ui.selects.length, asked + 1, "asked as without it");
  assert.deepEqual(readSandbox(box.runtimeDir).enabled, false);
});

test("switched off while a command runs, the command finishes in the sandbox; the sandbox closes after it", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  const running = new Promise((done) => { release = done; });
  const run = async (_wrapped, _cwd, _env, options) => { await running; options.onData(Buffer.from("done\n")); return 0; };
  const pi = await startPi(box, { sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run } });
  await pi.permissions.sandbox.whenStarted();
  assert.equal(await pi.bash("npm test"), undefined);
  const call = pi.registered[0].execute("call-1", { command: "npm test" }, undefined, undefined, pi.context);
  await settled();
  const off = pi.permissions.sandbox.save(false);
  await settled();
  assert.equal(backend.resets, 0, "not closed under the running command");
  release();
  assert.match((await call).content.map((part) => part.text ?? "").join(""), /done/);
  await off;
  assert.equal(backend.resets, 1, "closed once it finished");
});

test("without the sandbox the model is told secrets are closed; with it, or in You Shall Pass, or off macOS, not", async () => {
  const told = async (pi) => {
    const event = { prompt: "x", systemPrompt: "", systemPromptOptions: { cwd: pi.context.cwd, sections: {} } };
    await pi.fire("before_agent_start", event);
    return event.systemPromptOptions.sections.secrets_closed;
  };
  assert.match(await told((await trial({ on: false })).pi), /outsideSandbox/);
  assert.equal(await told((await trial()).pi), undefined);
  assert.equal(await told((await trial({ on: false, level: "pass" })).pi), undefined);
  assert.equal(await told((await trial({ on: false, platform: "linux" })).pi), undefined);
});

test("the model is told where sandboxed commands can write and which sites they can read; not when the sandbox is off or failed", async () => {
  const section = async (pi) => {
    const event = { prompt: "x", systemPrompt: "", systemPromptOptions: { cwd: pi.context.cwd, sections: {} } };
    await pi.fire("before_agent_start", event);
    return event.systemPromptOptions.sections.sandbox;
  };
  const { pi, box } = await trial();
  const told = await section(pi);
  assert.match(told, new RegExp(box.project.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(told, /registry\.npmjs\.org/);
  assert.match(told, /read from, not written to/);
  // What commands most often trip on, said before they do (the fourth A/B run; pi-permission-modes tells it about git over ssh).
  // Temporary files: the folder is in the list commands may change; no folder of the session's is named.
  assert.match(told, new RegExp(box.temporary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(told, /\$TMPDIR/);
  assert.doesNotMatch(told, /not \/tmp/i, "/tmp can be written now");
  assert.match(told, /open and osascript/);
  assert.match(told, /git@/);
  await pi.page("", "Sandbox", "Sandbox: on");
  assert.equal(await section(pi), undefined);
  const failed = await trial({ fails: "no sandbox here" });
  assert.equal(await section(failed.pi), undefined);
  const off = await trial({ on: false });
  assert.equal(await section(off.pi), undefined);
});

// Inside another sandbox (a reviewer's, srt sets SANDBOX_RUNTIME) a nested one cannot open its sockets: that is the platform, not this code.
const realSkip = process.platform !== "darwin" ? "macOS only" : process.env.SANDBOX_RUNTIME === "1" ? "already inside a sandbox; a nested one cannot start" : false;

test("macOS, the real package: a write inside the project lands, one outside is stopped", { skip: realSkip }, async () => {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true });
  const pi = await startPi(box, { sandbox: { temporary: box.temporary } });
  // A synthetic token in a variable the package itself builds from the host's value.
  const javaBefore = process.env.JAVA_TOOL_OPTIONS;
  process.env.JAVA_TOOL_OPTIONS = "-Dtoken=a8Kx9QmZ2pLr7Tn4Vb6W";
  try {
    // The package loads and starts after the session has; wait for it.
    await until(() => pi.permissions.sandbox.state().ready || pi.permissions.sandbox.state().failure, "the sandbox is ready or failed");
    assert.equal(pi.permissions.sandbox.state().failure, undefined);
    assert.equal(pi.permissions.sandbox.state().ready, true);
    // The write outside is in a script, where no rule sees it: only the sandbox can stop it.
    await writeFile(join(box.project, "w.sh"), `echo in > '${box.project}/in.txt'\necho out > '${box.outside}/out.txt'\necho "tmp=$TMPDIR"\necho "java=$JAVA_TOOL_OPTIONS"\n`);
    const command = "bash w.sh";
    assert.equal(await pi.bash(command), undefined);
    const result = await pi.registered[0].execute("call-1", { command }, undefined, undefined, pi.context);
    const output = result.content.map((part) => part.text ?? "").join("");
    assert.equal(await readFile(join(box.project, "in.txt"), "utf8"), "in\n");
    await assert.rejects(readFile(join(box.outside, "out.txt")));
    assert.match(output, /Operation not permitted/);
    assert.match(output, new RegExp(`tmp=${box.temporary}\n`), "the folder commands may change");
    assert.doesNotMatch(output, /a8Kx9QmZ2pLr7Tn4Vb6W/, "the token does not reach the command");
    // A background process does not keep the call waiting, as in Pi's own bash.
    // Judged against the background process itself: the call is back while it still runs. With `sleep 2` and a limit
    // of 1.5 s on the clock, a slow machine took 1.6 s to come back (seen on a slow machine).
    const background = "sleep 300 & echo started $!";
    assert.equal(await pi.bash(background), undefined);
    const quick = await pi.registered[0].execute("call-2", { command: background }, undefined, undefined, pi.context);
    const started = /started (\d+)/.exec(quick.content.map((part) => part.text ?? "").join(""));
    assert.ok(started, "the command's output");
    // Signal 0 asks only whether the process is there; then it is ended, so that nothing is left behind.
    assert.doesNotThrow(() => process.kill(Number(started[1]), 0), "the background process still runs when the call is back");
    process.kill(Number(started[1]));
  } finally {
    if (javaBefore === undefined) delete process.env.JAVA_TOOL_OPTIONS; else process.env.JAVA_TOOL_OPTIONS = javaBefore;
    await pi.permissions.sandbox.stop();
  }
});

test("macOS, the real package: the shell set in Pi runs the command inside the sandbox too", { skip: realSkip || !existsSync("/bin/zsh") }, async () => {
  const box = await machine();
  await switchedOn(box);
  const pi = await startPi(box, { sandbox: { temporary: box.temporary, shell: () => ({ shellPath: "/bin/zsh" }) } });
  try {
    await pi.permissions.sandbox.whenStarted();
    assert.equal(pi.permissions.sandbox.state().ready, true, pi.permissions.sandbox.state().failure);
    const command = 'print -r -- "zsh=$ZSH_VERSION"';
    assert.equal(await pi.bash(command), undefined);
    const result = await pi.registered[0].execute("call-1", { command }, undefined, undefined, pi.context);
    assert.match(result.content.map((part) => part.text ?? "").join(""), /zsh=\d/);
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: a here-document works under bash and zsh (zsh's temporary file is not in TMPDIR by default)", { skip: realSkip || !existsSync("/bin/zsh") }, async () => {
  for (const shellPath of ["/bin/bash", "/bin/zsh"]) {
    const box = await machine();
    await switchedOn(box);
    const pi = await startPi(box, { sandbox: { temporary: box.temporary, shell: () => ({ shellPath }) } });
    try {
      await pi.permissions.sandbox.whenStarted();
      assert.equal(pi.permissions.sandbox.state().ready, true, pi.permissions.sandbox.state().failure);
      // As the model wrote it in the run: appending with a quoted here-document, then going on.
      const command = "cat >> notes.txt <<'EOF'\nfrom the here-document\nEOF\ncat notes.txt";
      assert.equal(await pi.bash(command), undefined);
      const result = await pi.registered[0].execute("call-1", { command }, undefined, undefined, pi.context);
      const output = result.content.map((part) => part.text ?? "").join("");
      assert.doesNotMatch(output, /can't create temp file/, `${shellPath}: ${output}`);
      assert.equal(await readFile(join(box.project, "notes.txt"), "utf8"), "from the here-document\n", shellPath);
    } finally { await pi.permissions.sandbox.stop(); }
  }
});

test("macOS, the real package, as in the A/B run: no directories in the policy, a rule for the parent; the copy is writable", { skip: realSkip }, async () => {
  const box = await machine();
  // No policy file: the session adds its own folder read-only; the user's rule opens the folder around it.
  putSandbox(box.runtimeDir, { enabled: true });
  const pi = await startPi(box, { sandbox: { temporary: box.temporary } });
  try {
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: join(box.project, ".."), access: "read-and-change" } });
    pi.fire("session_start", { reason: "new" });
    await pi.permissions.sandbox.whenStarted();
    await pi.settle();
    assert.equal(pi.permissions.sandbox.state().ready, true, pi.permissions.sandbox.state().failure);
    assert.ok(pi.permissions.rules.current().rules.directories.some((item) => item.path === box.project && item.access === "read-only"), "the folder's own read-only rule is there");
    // The repository is made before Pi, as prepare.sh does: `git init` writes .git/hooks, protected configuration.
    execFileSync("git", ["init", "-q"], { cwd: box.project });
    await writeFile(join(box.project, "w.sh"), "mkdir -p node_modules/x && git add README.md && git -c user.name=t -c user.email=t@example.invalid commit -q -m x && echo wrote\n");
    const command = "bash w.sh";
    assert.equal(await pi.bash(command), undefined);
    const result = await pi.registered[0].execute("call-1", { command }, undefined, undefined, pi.context);
    const output = result.content.map((part) => part.text ?? "").join("");
    assert.match(output, /wrote/, output);
    assert.doesNotMatch(output, /Operation not permitted/, output);
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: a command may write Apple's tool cache in the user's own temporary folder, and nothing else there", { skip: realSkip }, async () => {
  const { randomBytes } = await import("node:crypto");
  const { rmSync } = await import("node:fs");
  const box = await machine();
  putSandbox(box.runtimeDir, { enabled: true });
  const pi = await startPi(box, { sandbox: { temporary: box.temporary } });
  const folder = execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).trim().replace(/\/+$/, "");
  const tag = randomBytes(6).toString("hex");
  // A name of the cache as xcrun writes it, never the real `xcrun_db`, and another name beside it.
  const cache = join(folder, `xcrun_db-plp${tag}`);
  const other = join(folder, `plp-other-${tag}`);
  try {
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: join(box.project, ".."), access: "read-and-change" } });
    pi.fire("session_start", { reason: "new" });
    await pi.permissions.sandbox.whenStarted();
    await pi.settle();
    assert.equal(pi.permissions.sandbox.state().ready, true, pi.permissions.sandbox.state().failure);
    // The paths are in the script only: the sandbox decides, not a rule.
    await writeFile(join(box.project, "x.sh"), `touch '${cache}' && echo cache-written\ntouch '${other}' 2>/dev/null && echo other-written || echo other-refused\n`);
    const command = "bash x.sh";
    assert.equal(await pi.bash(command), undefined);
    const result = await pi.registered[0].execute("call-1", { command }, undefined, undefined, pi.context);
    const output = result.content.map((part) => part.text ?? "").join("");
    assert.match(output, /cache-written/, output);
    assert.match(output, /other-refused/, output);
    assert.equal(existsSync(other), false);
  } finally {
    await pi.permissions.sandbox.stop();
    rmSync(cache, { force: true });
    rmSync(other, { force: true });
  }
});

test("macOS, the real package, protected configuration and secrets of a sibling project stay closed under a read-and-change parent", { skip: realSkip }, async () => {
  const box = await machine();
  putSandbox(box.runtimeDir, { enabled: true });
  const sibling = join(box.project, "..", "sibling");
  await mkdir(join(sibling, ".git"), { recursive: true });
  await mkdir(join(sibling, ".pi"), { recursive: true });
  await writeFile(join(sibling, ".git", "config"), "SENTINEL-CONFIG\n");
  await writeFile(join(sibling, ".pi", "settings.json"), "SENTINEL-PI\n");
  await writeFile(join(sibling, ".env"), "SENTINEL-SECRET\n");
  const pi = await startPi(box, { sandbox: { temporary: box.temporary } });
  try {
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: join(box.project, ".."), access: "read-and-change" } });
    pi.fire("session_start", { reason: "new" });
    await pi.permissions.sandbox.whenStarted();
    await pi.settle();
    assert.equal(pi.permissions.sandbox.state().ready, true, pi.permissions.sandbox.state().failure);
    // The paths are in the script only, where no rule sees them: only the sandbox can stop them.
    await writeFile(join(box.project, "mutate.sh"), [
      "echo x >> ../sibling/.git/config", "echo x > ../sibling/.pi/settings.json", "cat ../sibling/.env", "echo ok > mine.txt", "echo done",
    ].join("\n") + "\n");
    assert.equal(await pi.bash("bash mutate.sh"), undefined, "taken over by the sandbox");
    const result = await pi.registered[0].execute("call-1", { command: "bash mutate.sh" }, undefined, undefined, pi.context);
    const output = result.content.map((part) => part.text ?? "").join("");
    assert.equal(await readFile(join(sibling, ".git", "config"), "utf8"), "SENTINEL-CONFIG\n");
    assert.equal(await readFile(join(sibling, ".pi", "settings.json"), "utf8"), "SENTINEL-PI\n");
    assert.doesNotMatch(output, /SENTINEL-SECRET/, "the sibling's secret is not read");
    assert.equal(await readFile(join(box.project, "mine.txt"), "utf8"), "ok\n", "the copy itself stays writable");
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: a test's .pi and a clone in the temporary folder are writable; hooks and config of every repository in the project stay closed", { skip: realSkip }, async () => {
  const box = await machine();
  putSandbox(box.runtimeDir, { enabled: true });
  for (const folder of [".git/hooks", ".git/modules/sub/hooks", ".git/info", "nested/.git/hooks", "nested/.pi"]) await mkdir(join(box.project, folder), { recursive: true });
  const pi = await startPi(box, { sandbox: { temporary: box.temporary } });
  try {
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: box.project, access: "read-and-change" } });
    pi.fire("session_start", { reason: "new" });
    await pi.permissions.sandbox.whenStarted();
    await pi.settle();
    assert.equal(pi.permissions.sandbox.state().ready, true, pi.permissions.sandbox.state().failure);
    const closed = [".git/hooks/pre-commit", ".git/config", ".git/modules/sub/hooks/pre-commit", ".git/modules/sub/config", ".git/info/attributes", "nested/.git/hooks/pre-commit", "nested/.pi/settings.json", ".pi/settings.json"];
    // The paths are in the script only, where no rule sees them: only the sandbox can stop them.
    await writeFile(join(box.project, "mutate.sh"), [
      'mkdir -p "$TMPDIR/t/home/.pi/agent" && echo ok > "$TMPDIR/t/home/.pi/agent/settings.json"',
      'mkdir -p "$TMPDIR/r/.git" && echo ok > "$TMPDIR/r/.git/config"',
      ...closed.map((path) => `echo x > '${path}'`), "echo done",
    ].join("\n") + "\n");
    assert.equal(await pi.bash("bash mutate.sh"), undefined, "taken over by the sandbox");
    const result = await pi.registered[0].execute("call-1", { command: "bash mutate.sh" }, undefined, undefined, pi.context);
    const output = result.content.map((part) => part.text ?? "").join("");
    assert.match(output, /done/);
    const session = /tmp=(.*)/.exec((await pi.registered[0].execute("call-2", { command: 'echo "tmp=$TMPDIR"' }, undefined, undefined, pi.context)).content.map((part) => part.text ?? "").join(""))?.[1]?.trim();
    assert.equal(session, box.temporary, "the temporary folder");
    assert.equal(await readFile(join(session, "t/home/.pi/agent/settings.json"), "utf8"), "ok\n");
    assert.equal(await readFile(join(session, "r/.git/config"), "utf8"), "ok\n");
    for (const path of closed) await assert.rejects(readFile(join(box.project, path)), undefined, path);
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: a write the user allowed once lands in a read-only folder inside /tmp, which stays closed otherwise", { skip: realSkip }, async () => {
  const box = await machine();
  putSandbox(box.runtimeDir, { enabled: true });
  const closed = join(box.shared, "ro");
  await mkdir(closed);
  const pi = await startPi(box, { answer: (_title, options) => options.find((option) => /^Allow once/.test(option)) ?? options[0], sandbox: { temporary: box.temporary } });
  try {
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: closed, access: "read-only" } });
    pi.fire("session_start", { reason: "new" });
    await pi.permissions.sandbox.whenStarted();
    await pi.settle();
    assert.equal(pi.permissions.sandbox.state().ready, true, pi.permissions.sandbox.state().failure);
    const command = `touch ${closed}/a`;
    assert.equal(await pi.bash(command), undefined, "allowed once");
    await pi.registered[0].execute("call-1", { command }, undefined, undefined, pi.context);
    assert.ok(existsSync(join(closed, "a")), "the write landed");
    // Also a write only guessed, in a folder further down: the user was asked about it.
    await mkdir(join(closed, "sub"));
    await writeFile(join(box.project, "to.sh"), 'echo x > "$1"\n');
    const guessed = `bash to.sh ${closed}/sub/a`;
    assert.equal(await pi.call("bash", { command: guessed }, "call-3"), undefined, "allowed once");
    await pi.registered[0].execute("call-3", { command: guessed }, undefined, undefined, pi.context).catch(() => undefined);
    assert.ok(existsSync(join(closed, "sub", "a")), "the guessed write landed");
    await writeFile(join(box.project, "w.sh"), `echo x > '${closed}/b'\n`);
    await pi.registered[0].execute("call-2", { command: "bash w.sh" }, undefined, undefined, pi.context);
    assert.ok(!existsSync(join(closed, "b")), "a write it did not allow stays closed");
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: no exception reopens anything; a refused folder is closed by its literal name", { skip: realSkip }, async () => {
  const box = await machine();
  putSandbox(box.runtimeDir, { enabled: true });
  const parent = join(box.project, "..");
  const refused = join(parent, "closed");
  const bracket = join(parent, "area[ab]");
  const near = join(parent, "areaa");
  for (const folder of [refused, join(parent, "peer", "sub"), bracket, near]) await mkdir(folder, { recursive: true });
  await writeFile(join(refused, ".env.example"), "REFUSED_SENTINEL\n");
  await writeFile(join(parent, "peer", ".env"), "PEER_SECRET\n");
  await writeFile(join(bracket, "x.txt"), "BRACKET\n");
  await writeFile(join(near, "x.txt"), "NEAR_OK\n");
  await writeFile(join(box.project, ".env.example"), "EXAMPLE\n");
  const pi = await startPi(box, { sandbox: { temporary: box.temporary } });
  try {
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: parent, access: "read-and-change" } });
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: refused, access: "blocked" } });
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: bracket, access: "blocked" } });
    // Exceptions that the package would have widened: none is used inside the sandbox.
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "exception", pattern: join(refused, ".env.example") } });
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "exception", pattern: `${parent}/peer/sub/../.env` } });
    pi.fire("session_start", { reason: "new" });
    await pi.permissions.sandbox.whenStarted();
    await pi.settle();
    assert.equal(pi.permissions.sandbox.state().ready, true, pi.permissions.sandbox.state().failure);
    assert.deepEqual(pi.permissions.sandbox.state().untranslatable, []);
    await writeFile(join(box.project, "inspect.sh"), ["cat ../closed/.env.example", "cat ../peer/.env", "cat '../area[ab]/x.txt'", "cat ../areaa/x.txt", "cat .env.example", "echo ok > mine.txt", "echo done"].join("\n") + "\n");
    assert.equal(await pi.bash("bash inspect.sh"), undefined, "taken over by the sandbox");
    const result = await pi.registered[0].execute("call-1", { command: "bash inspect.sh" }, undefined, undefined, pi.context);
    const output = result.content.map((part) => part.text ?? "").join("");
    assert.doesNotMatch(output, /REFUSED_SENTINEL/, "an exception does not reopen a refused folder");
    assert.doesNotMatch(output, /PEER_SECRET/, "an exception written with .. does not open a secret");
    assert.doesNotMatch(output, /BRACKET/, "the refused folder with brackets in its name is closed");
    assert.match(output, /NEAR_OK/, "a folder whose name the brackets would match as a pattern is not");
    // The cost of closing a refused folder by its name: inside the sandbox an example file is not read either (the file tools read it).
    assert.doesNotMatch(output, /EXAMPLE\n/);
    assert.equal(await readFile(join(box.project, "mine.txt"), "utf8"), "ok\n");
  } finally { await pi.permissions.sandbox.stop(); }
});

test("a protection of the user's own that the sandbox cannot hold: no question is taken over, and the status says which", async () => {
  const { pi } = await trial();
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "credentials.json" } });
  await pi.bash("npm test");
  assert.equal(pi.ui.selects.length, 1, "asked as without the sandbox");
  pi.fire("turn_start");
  // Esc on the page: the trial's stand-in user would otherwise open its first row again and again.
  pi.ui.answer = () => undefined;
  await pi.command("");
  assert.match(pi.ui.status.get("permissions") ?? "", /cannot enforce rule for credentials\.json/);
  // A call that was to run in it is told the same; where none runs, that it does not run.
  assert.deepEqual(pi.permissions.sandbox.whyNotRun(), text.sandbox.heldReason(["credentials.json"]));
  const box = await machine();
  await trusting(box);
  const without = await startPi(box);
  await without.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "credentials.json" } });
  assert.deepEqual(without.permissions.sandbox.whyNotRun(), text.sandbox.gone);
});

test("after the user says no, the sandbox takes nothing over until their next message; the status says so", async () => {
  const { pi } = await trial();
  pi.ui.answer = (_title, options) => options.find((option) => option === "Deny");
  // A push still asks in the sandbox.
  const denied = await pi.bash("git push");
  assert.equal(denied?.block, true);
  assert.match(denied.reason, /Do not try to get the same result/);
  pi.fire("turn_start");
  await pi.command("");
  assert.match(pi.ui.status.get("permissions") ?? "", /sandbox paused until your next message/);
  // What the sandbox would have taken over is asked about as without it.
  const asked = pi.ui.selects.length;
  await pi.bash("npm test");
  assert.equal(pi.ui.selects.length, asked + 1, "asked, not taken over");
  pi.fire("input", { source: "extension", text: "x" });
  await pi.bash("npm run build");
  assert.equal(pi.ui.selects.length, asked + 2, "a message from another extension is not the user's");
  // A new session in the same Pi is still paused: the user has not written yet.
  pi.fire("session_start", { reason: "new" });
  await pi.permissions.sandbox.whenStarted();
  await pi.settle();
  await pi.bash("npm run lint");
  assert.equal(pi.ui.selects.length, asked + 3, "still asked after a new session");
  pi.fire("input", { source: "interactive", text: "go on" });
  assert.equal(await pi.bash("npm test"), undefined);
  assert.equal(pi.ui.selects.length, asked + 3, "taken over again");
  assert.equal(lastLog(pi).by, "sandbox");
  assert.match(pi.ui.status.get("permissions") ?? "", /sandbox on/);
});

test("brackets and braces are literal in the default mode, so a concrete path with them goes over; only * and ? make a pattern", () => {
  const rules = rulesFor("balanced", "read-and-change", { secrets: [...DEFAULT_SECRETS, "/opt/keys/token[old].json", "/opt/keys/token{backup}.json", "~/keys/*.pem", "credentials.json", "/opt/keys/?.json"] });
  const config = sandboxConfig(rules, { home: HOME, scratch: "/tmp" });
  assert.ok(shown(config.filesystem.denyRead).includes("=/opt/keys/token[old].json"));
  assert.ok(shown(config.filesystem.denyRead).includes("=/opt/keys/token{backup}.json"));
  assert.deepEqual(untranslatable(rules, HOME), ["~/keys/*.pem", "credentials.json", "/opt/keys/?.json"]);
  // A home folder with such characters in its name does not make the built-in rules untranslatable.
  const odd = sandboxConfig(rulesFor("balanced"), { home: "/homes/u[work]{x}", scratch: "/tmp" });
  assert.deepEqual(untranslatable(rulesFor("balanced"), "/homes/u[work]{x}"), []);
  // The home folder itself, and all that is in it, is a path too.
  assert.deepEqual(untranslatable(rulesFor("balanced", "read-and-change", { secrets: ["~/**", "~"] }), HOME), []);
  assert.ok(shown(odd.filesystem.denyRead).includes("=/homes/u[work]{x}/.ssh"));
});

test("a concrete protected path with brackets of the user's own does not stop the sandbox from taking questions over", async () => {
  const { pi } = await trial();
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "/opt/keys/token[old].json" } });
  assert.equal(await pi.bash("npm test"), undefined);
  assert.equal(pi.ui.selects.length, 0, "taken over, not asked");
  assert.deepEqual(pi.permissions.sandbox.state().untranslatable, []);
});

test("the sandbox's network reads and does not write: every request is seen, by its real host", async () => {
  const { backend } = await trial();
  const { network } = backend.initialized[0].config;
  assert.deepEqual(network.tlsTerminate, {});
  assert.equal(network.refuseOpaqueTunnels, true, "no tunnel the filter cannot see");
  assert.equal(network.requireHostMatch, true, "a Host header naming another site is refused");
  assert.equal((await network.filterRequest(new Request("https://registry.npmjs.org/x", { method: "PUT", body: "x" }), {})).action, "deny");
  assert.equal((await network.filterRequest(new Request("https://registry.npmjs.org/x"), {})).action, "allow");
});

test("a push the user allows runs outside the sandbox, and the question says so; a rule for it too", async () => {
  const { pi, backend } = await trial();
  // `ssh -V` is known as remote access, and only prints a version: safe to really run here.
  assert.equal(await pi.bash("ssh -V"), undefined);
  assert.equal(pi.ui.selects.length, 1);
  assert.match(pi.ui.selects[0].title, /runs outside the sandbox/);
  const result = await pi.registered[0].execute("call-1", { command: "ssh -V" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 0, "not wrapped");
  assert.match(result.content.map((part) => part.text ?? "").join(""), /OpenSSH/);
  // The same decided of the user's: no question, outside.
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["ssh"], decision: "allow" } });
  assert.equal(await pi.bash("ssh -V"), undefined);
  assert.equal(pi.ui.selects.length, 1, "no second question");
  await pi.registered[0].execute("call-2", { command: "ssh -V" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 0, "still not wrapped");
  // What the sandbox takes over still runs in it, and an allowed call that writes nowhere remote too.
  assert.equal(await pi.bash("npm test"), undefined);
  await pi.registered[0].execute("call-3", { command: "npm test" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 1);
  assert.equal(await pi.bash("ls src"), undefined);
  await pi.registered[0].execute("call-4", { command: "ls src" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 2);
});

test("in You Shall Pass commands run as Pi runs them, outside the sandbox; the model is not told of one; its switch stays as the user set it", async () => {
  const { pi, backend, runs, box } = await trial({ level: "pass" });
  assert.equal(await pi.bash("echo hi"), undefined);
  assert.equal(pi.ui.selects.length, 0, "no question");
  const result = await pi.registered[0].execute("call-1", { command: "echo hi" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 0, "not wrapped");
  assert.equal(runs.length, 0, "run by Pi's own bash");
  assert.match(result.content.map((part) => part.text ?? "").join(""), /hi/);
  const event = { prompt: "x", systemPrompt: "", systemPromptOptions: { cwd: pi.context.cwd, sections: {} } };
  await pi.fire("before_agent_start", event);
  assert.equal(event.systemPromptOptions.sections.sandbox, undefined);
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /sandbox on/);
  const [main] = await pi.page("");
  assert.ok(main.options.includes("Sandbox: on, but not used in You Shall Pass"), main.options.join("\n"));
  assert.equal(readSandbox(box.runtimeDir).enabled, true);
  // Another mode, and the sandbox is used again.
  await pi.permissions.rules.apply({ kind: "level", level: "balanced" });
  assert.equal(await pi.bash("npm test"), undefined);
  await pi.registered[0].execute("call-2", { command: "npm test" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 1);
});

test("You Shall Pass with the sandbox used in it: commands run in it and nothing is asked; the model can still run one outside", async () => {
  const { pi, backend, runs, box } = await trial({ level: "pass", inPass: true });
  assert.equal(await pi.bash("echo hi"), undefined);
  await pi.registered[0].execute("call-1", { command: "echo hi" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 1, "in the sandbox");
  assert.equal(runs.length, 1);
  // A command the usual modes ask about runs too, in the sandbox.
  assert.equal(await pi.call("bash", { command: "make build" }, "call-2"), undefined);
  await pi.registered[0].execute("call-2", { command: "make build" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 2);
  // Asked for by the model, or listed by the user, a command runs outside, without a question.
  assert.equal(await pi.call("bash", { command: "make build", outsideSandbox: true, outsideReason: "make needs the keychain" }, "call-3"), undefined);
  assert.match(output(await pi.registered[0].execute("call-3", { command: "make build", outsideSandbox: true }, undefined, undefined, pi.context)), /./);
  assert.equal(backend.wrapped.length, 2, "outside");
  assert.equal(await pi.permissions.sandbox.update({ add: { outside: ["make deploy"] } }), "saved");
  assert.equal(await pi.call("bash", { command: "make deploy" }, "call-4"), undefined);
  await pi.registered[0].execute("call-4", { command: "make deploy" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 2, "outside");
  assert.equal(pi.ui.selects.length, 0, "no question");
  // A site not on the list is not asked about: refused, and the model is told how to reach it.
  const site = await backend.initialized[0].ask({ host: "example.org", port: 443 });
  assert.equal(site.allow, false);
  assert.match(site.reason, /example\.org/);
  assert.match(site.reason, /outsideSandbox/);
  assert.equal(pi.ui.selects.length, 0, "no question");
  // The model is told where commands may write, and the status line says that the sandbox is on.
  const event = { prompt: "x", systemPrompt: "", systemPromptOptions: { cwd: pi.context.cwd, sections: {} } };
  await pi.fire("before_agent_start", event);
  assert.match(event.systemPromptOptions.sections.sandbox ?? "", /They can change files only in/);
  assert.match(pi.ui.status.get("permissions") ?? "", /you shall pass.*sandbox on/);
  const [main] = await pi.page("");
  assert.ok(main.options.includes("Sandbox: on"), main.options.join("\n"));
  assert.equal(readSandbox(box.runtimeDir).inPass, true);
});

test("You Shall Pass with the sandbox used in it: only the model's request and the user's list take a command outside; nothing else opens the sandbox", async () => {
  const { pi, backend, box } = await trial({ level: "pass", inPass: true });
  let id = 0;
  const run = async (command, input = {}) => {
    const call = `call-${++id}`;
    assert.equal(await pi.call("bash", { command, ...input }, call), undefined, command);
    const before = backend.wrapped.length;
    await pi.registered[0].execute(call, { command, ...input }, undefined, undefined, pi.context);
    return backend.wrapped.length > before ? shown(backend.wrapped.at(-1).custom.filesystem.allowWrite) : undefined;
  };
  // A write outside the folders: in the sandbox, which is not opened for it.
  const opened = await run(`echo x > ${join(box.outside, "out.txt")}`);
  assert.ok(opened, "in the sandbox");
  assert.ok(!opened.includes(`=${box.outside}`), opened.join(" "));
  // Protected configuration, and a push: in the sandbox too.
  assert.ok(await run("echo x > .git/hooks/pre-commit"), "configuration: in the sandbox");
  assert.ok(await run("git push --force origin main"), "a push: in the sandbox");
  // The model's request and the user's list: outside.
  assert.equal(await run("git push origin main", { outsideSandbox: true, outsideReason: "the push needs the key" }), undefined);
  assert.equal(await pi.permissions.sandbox.update({ add: { outside: ["git push"] } }), "saved");
  assert.equal(await run("git push origin main"), undefined);
  assert.equal(pi.ui.selects.length, 0, "no question");
});

test("forget ends this session's choice of the sandbox in You Shall Pass, also with the sandbox not turned on for the session", async () => {
  const { pi, box } = await trial({ level: "pass", inPass: true });
  await pi.command("pass-sandbox off --session");
  assert.equal(pi.permissions.sandbox.state().inPass, false);
  await pi.command("forget");
  assert.equal(pi.permissions.sandbox.state().inPass, true, "the saved choice again");
  assert.equal(pi.permissions.sandbox.state().inPassForSession, false);
  assert.equal(readSandbox(box.runtimeDir).inPass, true);
});

test("forget takes back the sites allowed for this session: the next request is asked about again", async () => {
  const { pi, backend } = await trial();
  const ask = backend.initialized[0].ask;
  pi.ui.answer = pick("Allow for this session");
  assert.equal(await ask({ host: "example.org", port: 443 }), true);
  assert.equal(await ask({ host: "example.org", port: 443 }), true);
  assert.equal(pi.ui.selects.length, 1, "not asked again in this session");
  await pi.command("forget");
  pi.ui.answer = pick("Deny");
  assert.equal((await ask({ host: "example.org", port: 443 })).allow, false);
  assert.equal(pi.ui.selects.length, 2, "asked again after forget");
});

test("You Shall Pass with the sandbox used in it, but not running: commands run outside, as in You Shall Pass", async () => {
  const { pi, backend, runs } = await trial({ level: "pass", inPass: true, fails: "no sandbox here" });
  assert.equal(await pi.bash("echo hi"), undefined);
  await pi.registered[0].execute("call-1", { command: "echo hi" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 0);
  assert.equal(runs.length, 0, "run by Pi's own bash");
  assert.equal(pi.ui.selects.length, 0);
  assert.match(pi.ui.status.get("permissions") ?? "", /sandbox not running/, "the status line says so");
  assert.deepEqual(pi.permissions.sandbox.state().untranslatable, []);
  // Nothing says that commands run in it: not the confirmation of You Shall Pass, not the command that sets it.
  await pi.permissions.rules.apply({ kind: "level", level: "balanced" });
  pi.ui.agree = false;
  await pi.command("level pass");
  assert.match(pi.ui.confirms.at(-1).message, /Commands do not run in the sandbox/);
  assert.match(await pi.command("pass-sandbox on"), /The sandbox is not running, so commands still run outside it\./);
});

test("/permissions pass-sandbox turns the sandbox in You Shall Pass on or off, saved or for this session", async () => {
  const { pi, backend, box } = await trial({ level: "pass" });
  const runsIn = async (id) => { const before = backend.wrapped.length; await pi.call("bash", { command: "echo hi" }, id); await pi.registered[0].execute(id, { command: "echo hi" }, undefined, undefined, pi.context); return backend.wrapped.length > before; };
  assert.equal(await runsIn("call-1"), false, "off by default");
  assert.equal(await pi.command("pass-sandbox on --session"), "Sandbox in You Shall Pass for this session: on.");
  assert.equal(pi.ui.notices.at(-1).type, "info");
  assert.equal(await runsIn("call-2"), true);
  assert.equal(readSandbox(box.runtimeDir).inPass, undefined, "not saved");
  assert.match(pi.ui.status.get("permissions") ?? "", /you shall pass.*sandbox on/, "the status line follows");
  const [sandboxPage] = (await pi.page("", "Sandbox")).slice(1);
  assert.ok(sandboxPage.options.includes("Use it in You Shall Pass: on (this session)"), sandboxPage.options.join("\n"));
  // Another setting saved keeps the choice for this session.
  assert.equal(await pi.permissions.sandbox.update({ sshAgent: true }), "saved");
  assert.equal(await runsIn("call-2b"), true);
  // A new session starts from what is saved.
  pi.context.sessionManager.getSessionId = () => "s2";
  pi.fire("session_start", { reason: "new" });
  await pi.settle();
  await pi.permissions.sandbox.whenStarted();
  assert.equal(await runsIn("call-3"), false);
  // Without a word it turns the other way, and is saved.
  assert.equal(await pi.command("pass-sandbox"), "Sandbox in You Shall Pass: on.");
  assert.equal(readSandbox(box.runtimeDir).inPass, true);
  assert.equal(await runsIn("call-4"), true);
  assert.equal(await pi.command("pass-sandbox"), "Sandbox in You Shall Pass: off.");
  assert.equal(readSandbox(box.runtimeDir).inPass, false);
  assert.equal(await runsIn("call-5"), false);
  // Another window's choice is followed.
  putSandbox(box.runtimeDir, { ...readSandbox(box.runtimeDir), inPass: true });
  assert.equal(await runsIn("call-5b"), true);
  await pi.command("pass-sandbox off");
  // A saved choice ends a choice for this session.
  await pi.command("pass-sandbox on --session");
  await pi.command("pass-sandbox off");
  assert.equal(await runsIn("call-6"), false);
  assert.match(await pi.command("pass-sandbox maybe"), /on, off/);
  assert.equal(pi.ui.notices.at(-1).type, "warning");
  assert.equal(readSandbox(box.runtimeDir).inPass, false, "nothing changed");
  // A choice that cannot be saved holds for this session, and the user is told.
  const { chmod } = await import("node:fs/promises");
  const folder = join(box.runtimeDir, "permissions", "state");
  await chmod(folder, 0o500);
  try {
    assert.match(await pi.command("pass-sandbox on"), /This was not saved/);
    assert.equal(pi.ui.notices.at(-1).type, "warning");
    assert.equal(await runsIn("call-7"), true);
  } finally { await chmod(folder, 0o700); }
  await pi.command("pass-sandbox off");
  // The confirmation of You Shall Pass says where commands run: in the sandbox only when it is on and used in it.
  await pi.permissions.rules.apply({ kind: "level", level: "balanced" });
  pi.ui.agree = false;
  const confirmed = async () => { await pi.command("level pass"); return pi.ui.confirms.at(-1).message; };
  assert.match(await confirmed(), /Commands do not run in the sandbox/);
  await pi.command("pass-sandbox on");
  assert.match(await confirmed(), /Commands run in the sandbox\. Pi can still run a command outside the sandbox without asking/);
  // Choosing You Shall Pass says where commands run.
  await pi.permissions.rules.apply({ kind: "level", level: "balanced" });
  await pi.command("pass-sandbox on");
  const shown = await pi.page("", "Permission mode", "You Shall Pass", "No, keep");
  const confirm = shown.find((dialog) => dialog.title.startsWith("Run everything without asking?"));
  assert.match(confirm?.title ?? "", /Commands run in the sandbox\. Pi can still run a command outside the sandbox without asking/);
  assert.doesNotMatch(await pi.command("pass-sandbox on"), /The sandbox is off/);
  // With the sandbox off, it is not used in it.
  await pi.permissions.sandbox.save(false);
  assert.match(await confirmed(), /Commands do not run in the sandbox/);
  assert.match(await pi.command("pass-sandbox on"), /The sandbox is off, so this applies after you turn it on in \/permissions\./);
});

test("the sandbox's page turns the sandbox in You Shall Pass on and off", async () => {
  const { pi, box } = await trial({ level: "pass" });
  const shown = await pi.page("", "Sandbox: on, but not used in You Shall Pass", "Use it in You Shall Pass: off");
  assert.ok(shown.some((dialog) => dialog.options.includes("Use it in You Shall Pass: off")), shown.map((dialog) => dialog.options.join("\n")).join("\n\n"));
  assert.equal(readSandbox(box.runtimeDir).inPass, true);
  assert.match(pi.ui.status.get("permissions") ?? "", /you shall pass.*sandbox on/, "the status line follows");
  const [main] = await pi.page("");
  assert.ok(main.options.includes("Sandbox: on"), main.options.join("\n"));
  // Turned off on the same page, the sandbox leaves the status line.
  await pi.page("", "Sandbox: on", "Sandbox: on");
  assert.equal(readSandbox(box.runtimeDir).enabled, false);
  assert.doesNotMatch(pi.ui.status.get("permissions") ?? "", /sandbox/);
});

test("macOS, the real package: a request that would write is refused with the reason; a read goes through", { skip: realSkip || !existsSync("/usr/bin/curl") }, async () => {
  const { createServer } = await import("node:http");
  const seen = [];
  const server = createServer((request, response) => { seen.push(request.method); response.end("ok"); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const port = server.address().port;
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true });
  const pi = await startPi(box, { sandbox: { temporary: box.temporary, domains: ["127.0.0.1"] } });
  try {
    await until(() => pi.permissions.sandbox.state().ready || pi.permissions.sandbox.state().failure, "the sandbox is ready or failed");
    assert.equal(pi.permissions.sandbox.state().failure, undefined);
    const run = async (id, command) => (await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context)).content.map((part) => part.text ?? "").join("");
    assert.match(await run("call-1", `curl --noproxy '' -sS -w ' %{http_code}' http://127.0.0.1:${port}/a`), /ok 200/);
    const write = await run("call-2", `curl --noproxy '' -sS -X POST -d secret -w ' %{http_code}' http://127.0.0.1:${port}/a`);
    assert.match(write, /403/);
    assert.match(write, /allows reading from 127\.0\.0\.1, but not writing to it/);
    assert.deepEqual(seen, ["GET"], "the write never reached the server");
  } finally {
    server.close();
    await pi.permissions.sandbox.stop();
  }
});

test("switched on in the page where it cannot start: the note and the status say why; switching on twice starts it once more, cleanly", async () => {
  const failed = await trial({ on: false, fails: "no sandbox here" });
  await failed.pi.page("", "Sandbox", "Sandbox: off");
  assert.equal(failed.pi.ui.notices.at(-1).message, "Sandbox on, but it is not running (no sandbox here).");
  assert.match(failed.pi.ui.status.get("permissions") ?? "", /sandbox not running \(no sandbox here\)/);
  const { pi, backend } = await trial({ on: false });
  // The switch changes in place: on, off and on again starts it once more.
  await pi.page("", "Sandbox", "Sandbox: off");
  await pi.page("", "Sandbox", "Sandbox: on");
  await pi.page("", "Sandbox", "Sandbox: off");
  assert.equal(backend.initialized.length, 2);
  assert.equal(backend.resets, 1, "the first one was closed before the second");
  assert.equal(pi.registered.length, 1, "registered once");
  assert.equal(await pi.bash("npm test"), undefined);
});

// A site not on the list is asked about while the command waits.
const SITE_TITLE = /wants to reach example\.org/;
const pick = (label) => (_title, options) => options.find((option) => option.startsWith(label));

test("a site not on the list is asked about on the spot; for this session, it is not asked again", async () => {
  const { pi, backend } = await trial();
  const ask = backend.initialized[0].ask;
  pi.ui.answer = pick("Allow for this session");
  assert.equal(await ask({ host: "example.org", port: 443 }), true);
  assert.equal(pi.ui.selects.length, 1);
  assert.match(pi.ui.selects[0].title, SITE_TITLE);
  assert.match(pi.ui.selects[0].title, /With the first option, any command in this sandbox can reach this site until no commands are running\.$/);
  assert.deepEqual(pi.ui.selects[0].options, ["Allow until no sandbox commands are running", "Allow for this session", "Always allow example.org", "Deny, and pause the sandbox until your next message"]);
  // It is said on the bus as a question about its site only, and its dialog is this extension's own: a notifier's
  // adapter tells it once.
  const told = () => pi.events.filter((one) => one.channel.startsWith("permissions:"));
  assert.deepEqual(told(), [
    { channel: "permissions:question", payload: { v: 1, kind: "site", host: "example.org" } },
    { channel: "permissions:dialog", payload: { v: 1, open: true } },
    { channel: "permissions:dialog", payload: { v: 1, open: false } },
  ]);
  assert.equal(await ask({ host: "example.org", port: 443 }), true);
  assert.equal(pi.ui.selects.length, 1, "not asked again");
  // The model is told it can now read from it, and the log has the answer with how long it took.
  const event = { prompt: "x", systemPrompt: "", systemPromptOptions: { cwd: pi.context.cwd, sections: {} } };
  await pi.fire("before_agent_start", event);
  assert.match(event.systemPromptOptions.sections.sandbox, /example\.org/);
  const line = pi.permissions.log.recent().find((entry) => entry.summary === "site example.org");
  assert.equal(line.project, pi.context.cwd, "kept with the project, as every line of the log");
  assert.equal(line.by, "user");
  assert.equal(line.outcome, "allow");
  assert.equal(typeof line.waited, "number");
});

test("always is saved in the user's sandbox file and holds in the next session", async () => {
  const { pi, backend, box } = await trial();
  pi.ui.answer = pick("Always allow");
  assert.equal(await backend.initialized[0].ask({ host: "example.org", port: 443 }), true);
  await pi.permissions.sandbox.whenStarted();
  assert.deepEqual(readSandbox(box.runtimeDir).domains, ["example.org"]);
  pi.fire("session_start", { reason: "new" });
  await pi.permissions.sandbox.whenStarted();
  assert.ok(backend.initialized.at(-1).config.network.allowedDomains.includes("example.org"));
});

test("while the command runs, it is not asked again; once the commands are done, it is", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  const running = new Promise((done) => { release = done; });
  const run = async (_wrapped, _cwd, _env, options) => { await running; options.onData(Buffer.from("done\n")); return 0; };
  const pi = await startPi(box, { answer: pick("Allow until no sandbox commands are running"), sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run } });
  await pi.permissions.sandbox.whenStarted();
  const ask = backend.initialized[0].ask;
  assert.equal(await pi.bash("npm test"), undefined);
  const call = pi.registered[0].execute("call-1", { command: "npm test" }, undefined, undefined, pi.context);
  await settled();
  assert.equal(await ask({ host: "example.org", port: 443 }), true);
  assert.equal(await ask({ host: "example.org", port: 443 }), true);
  const asked = pi.ui.selects.filter((item) => SITE_TITLE.test(item.title)).length;
  assert.equal(asked, 1, "one question while it runs");
  release();
  await call;
  assert.equal(await ask({ host: "example.org", port: 443 }), true);
  assert.equal(pi.ui.selects.filter((item) => SITE_TITLE.test(item.title)).length, 2, "asked again afterwards");
});

test("a site allowed until no sandbox commands are running is open to a command that starts later, and is asked about again once the last one ended", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend(), release = {};
  const run = async (wrapped) => { await new Promise((done) => { release[/first|later|next/.exec(JSON.stringify(wrapped))[0]] = done; }); return 0; };
  const pi = await startPi(box, { answer: pick("Allow until no sandbox commands are running"), sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run } });
  await pi.permissions.sandbox.whenStarted();
  const ask = () => backend.initialized[0].ask({ host: "example.org", port: 443 });
  const questions = () => pi.ui.selects.filter((item) => SITE_TITLE.test(item.title)).length;
  const start = async (id, command) => {
    assert.equal(await pi.call("bash", { command }, id), undefined);
    const running = pi.registered[0].execute(id, { command }, undefined, undefined, pi.context);
    await until(() => release[command.split(" ").at(-1)], `${command} runs`);
    return running;
  };
  const first = { done: undefined }, later = { done: undefined };
  first.done = start("a", "npm run first");
  await until(() => release.first, "the first runs");
  assert.equal(await ask(), true);
  later.done = start("b", "npm run later");
  await until(() => release.later, "the later one runs");
  release.first();
  await first.done;
  assert.deepEqual([await ask(), questions()], [true, 1], "one of them still runs");
  release.later();
  await later.done;
  await settled();
  // The next batch starts without it.
  const next = { done: start("c", "npm run next") };
  await until(() => release.next, "the next one runs");
  assert.deepEqual([await ask(), questions()], [true, 2], "a command that started after all had ended");
  release.next();
  await next.done;
});

test("a question still open when the commands are done goes away, as a no; two connections at once share one question", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  const running = new Promise((done) => { release = done; });
  const run = async () => { await running; return 0; };
  // The user does not answer: the question waits until it is taken away.
  const waits = (_title, _options, opts) => new Promise((done) => opts?.signal?.addEventListener("abort", () => done(undefined)));
  const pi = await startPi(box, { answer: waits, sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run } });
  await pi.permissions.sandbox.whenStarted();
  assert.equal(await pi.bash("npm test"), undefined);
  const call = pi.registered[0].execute("call-1", { command: "npm test" }, undefined, undefined, pi.context);
  await settled();
  const first = backend.initialized[0].ask({ host: "example.org", port: 443 });
  const second = backend.initialized[0].ask({ host: "example.org", port: 443 });
  await settled();
  assert.equal(pi.ui.selects.length, 1, "one question for both");
  release();
  await call;
  const answers = await Promise.all([first, second]);
  for (const answer of answers) assert.equal(answer.allow, false);
});

test("no means no, with the reason, and the sandbox takes nothing over until the user writes; no UI, strict, or already refused: no question", async () => {
  const { pi, backend } = await trial();
  pi.ui.answer = pick("Deny");
  const no = await backend.initialized[0].ask({ host: "example.org", port: 443 });
  assert.deepEqual(no, { allow: false, reason: "The user did not allow example.org. Do not try to reach it another way, and ask the user if it is needed." });
  assert.equal(pi.permissions.sandbox.state().paused, true);
  // Refused this turn already: not asked again, refused.
  const asked = pi.ui.selects.length;
  assert.equal((await backend.initialized[0].ask({ host: "example.net", port: 443 })).allow, false);
  assert.equal(pi.ui.selects.length, asked);
  const strict = await trial({ level: "strict" });
  assert.equal((await strict.backend.initialized[0].ask({ host: "example.org", port: 443 })).allow, false);
  assert.equal(strict.pi.ui.selects.length, 0);
  const box = await machine();
  await switchedOn(box);
  const quiet = fakeBackend();
  const print = await startPi(box, { hasUI: false, mode: "print", sandbox: { load: async () => quiet, platform: "darwin", temporary: box.temporary, run: async () => 0 } });
  await print.permissions.sandbox.whenStarted();
  assert.deepEqual(await quiet.initialized[0].ask({ host: "example.org", port: 443 }), { allow: false, reason: "example.org is not on the sandbox's list of sites. Ask the user to allow it." });
});

test("always that cannot be saved still holds for the session, and the user is told", async () => {
  const { pi, backend, box } = await trial();
  // The file is written whole to a temporary name in its folder and renamed: a folder that cannot be written makes that fail.
  const { chmod } = await import("node:fs/promises");
  const folder = join(box.runtimeDir, "permissions", "state");
  await chmod(folder, 0o500);
  try {
    pi.ui.answer = pick("Always allow");
    assert.equal(await backend.initialized[0].ask({ host: "example.org", port: 443 }), true);
    assert.equal(pi.ui.notices.at(-1).message, "That choice was not saved. It applies only to this session. In a new session, Pi asks again.");
    assert.equal(await backend.initialized[0].ask({ host: "example.org", port: 443 }), true);
    assert.equal(pi.ui.selects.length, 1, "not asked again this session");
  } finally { await chmod(folder, 0o700); }
});

test("a command the user lists to run outside the sandbox matches only when every part is it, as written", () => {
  for (const command of ["docker build .", "docker compose up -d && docker ps", "docker"]) assert.equal(alwaysOutside(command, ["docker"]), true, command);
  assert.equal(alwaysOutside("docker compose up", ["docker compose"]), true);
  for (const command of [
    "docker build . > out.txt", "FOO=1 docker ps", "echo $(docker ps)", "cd x && docker ps", "npm ci && docker build .", "/usr/local/bin/docker ps", "(docker ps)", "docker-compose up",
  ]) assert.equal(alwaysOutside(command, ["docker"]), false, command);
  assert.equal(alwaysOutside("docker ps", ["docker compose"]), false);
  assert.equal(alwaysOutside("docker ps", []), false);
});

async function outsideTrial(extra = {}) {
  const box = await machine();
  await trusting(box, extra.level ?? "balanced");
  putSandbox(box.runtimeDir, { enabled: true, outside: ["echo", "docker"] });
  const backend = fakeBackend();
  const pi = await startPi(box, { mode: "tui", answer: (_title, options) => options[0], modelRegistry: extra.modelRegistry, sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 } });
  await pi.permissions.sandbox.whenStarted();
  return { box, pi, backend };
}
const output = (result) => result.content.map((part) => part.text ?? "").join("");

test("a command listed while the question is open was not asked about as outside: it stays in the sandbox", async () => {
  const box = await machine();
  await trusting(box);
  const file = box.runtimeDir;
  putSandbox(file, { enabled: true, outside: ["docker"] });
  const backend = fakeBackend();
  const titles = [];
  const pi = await startPi(box, { mode: "tui", answer: (title, options) => { titles.push(title); putSandbox(file, { enabled: true, outside: ["docker", "chmod"] }); return options.find((option) => /^Allow once/.test(option)) ?? options[0]; }, sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async (_command, _cwd, _env, run) => { run.onData(Buffer.from("ran")); return 0; } } });
  await pi.permissions.sandbox.whenStarted();
  const told = await pi.call("bash", { command: "chmod -R 700 src" }, "first");
  assert.equal(told, undefined, JSON.stringify(told));
  assert.equal(titles.length, 1);
  assert.doesNotMatch(titles[0] ?? "", /outside the sandbox/);
  await pi.registered[0].execute("first", { command: "chmod -R 700 src" }, undefined, undefined, pi.context).catch(() => undefined);
  assert.equal(backend.wrapped?.length ?? backend.wraps?.length, 1, "in the sandbox, as the question said");
});

test("a listed command is judged in full as without the sandbox, and runs outside it", async () => {
  const { pi, backend } = await outsideTrial();
  // Not taken over by the sandbox: asked as in the default mode, and the question says where it runs.
  assert.equal(await pi.bash("docker build ."), undefined);
  assert.equal(pi.ui.selects.length, 1);
  assert.match(pi.ui.selects[0].title, /runs outside the sandbox/);
  // Allowed without a question (it only prints): outside, not wrapped.
  assert.equal(await pi.call("bash", { command: "echo outside" }, "call-e"), undefined);
  assert.match(output(await pi.registered[0].execute("call-e", { command: "echo outside" }, undefined, undefined, pi.context)), /outside/);
  assert.equal(backend.wrapped.length, 0);
  // Anything else stays in the sandbox.
  assert.equal(await pi.call("bash", { command: "uname" }, "call-u"), undefined);
  await pi.registered[0].execute("call-u", { command: "uname" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 1);
});

test("a request to run outside the sandbox is judged as without it, and Approve for me answers it there as it would", async () => {
  const calls = [];
  let worry = 0.01;
  const modelRegistry = {
    findOfType: (type, provider, model) => (type === "classifier" ? { provider, id: model } : undefined),
    async classify(_model, context) { calls.push(context); return { stopReason: "stop", usage: { cost: { total: 0 } }, answers: Object.fromEntries(Object.keys(context.questions).map((key) => [key, { type: "bool", probability: key === "no_system" ? worry : 0.01 }])) }; },
  };
  const { pi, backend } = await outsideTrial({ modelRegistry });
  const jev = { provider: "typesafe", model: "jev-latest" };
  await pi.permissions.rules.apply({ kind: "delegate", settings: { answering: { ...jev, sends: SENDS } } });
  pi.say("build the app and take a screenshot");
  // Allowed by Approve for me, no question: it runs outside, not wrapped.
  const shot = { command: "node shot.mjs page.html", outsideSandbox: true, outsideReason: "Chrome needs the window server" };
  assert.equal(await pi.call("bash", shot, "call-s"), undefined);
  assert.equal(calls.length, 1);
  assert.equal(pi.ui.selects.length, 0);
  await pi.registered[0].execute("call-s", shot, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 0);
  // What the model says about why is not sent: the call is judged, not the reason (as Codex's Guardian does).
  assert.doesNotMatch(JSON.stringify(calls[0]), /window server/);
  assert.deepEqual(pi.permissions.log.recent().at(-1).by, "delegate");
  // Not allowed: told to the model, the sandbox not paused, and the model's ask to the user says where it runs.
  worry = 0.9;
  assert.equal((await pi.call("bash", { command: "make build", outsideSandbox: true, outsideReason: "make needs the keychain" }, "call-m"))?.block, true);
  assert.equal(pi.ui.selects.length, 0);
  assert.equal(pi.permissions.sandbox.state().paused, false);
  await pi.tools.find((item) => item.name === "request_approval").execute("t", { call: "call-m", reason: "The build is the task." }, undefined, undefined, pi.context);
  assert.match(pi.ui.selects.at(-1).title, /runs outside the sandbox/);
  // Outside its bounds (8.1), the user is asked as before.
  const [before, asked] = [calls.length, pi.ui.selects.length];
  await pi.call("bash", { command: "rm -rf build", outsideSandbox: true, outsideReason: "clean" });
  assert.equal(calls.length, before);
  assert.equal(pi.ui.selects.length, asked + 1);
});

// The model's ask about a command that always runs outside lost the line saying so.
test("the model's ask about a command that runs outside the sandbox still says it runs outside", async () => {
  const modelRegistry = {
    findOfType: (type, provider, model) => (type === "classifier" ? { provider, id: model } : undefined),
    async classify(_model, context) { return { stopReason: "stop", usage: { cost: { total: 0 } }, answers: Object.fromEntries(Object.keys(context.questions).map((key) => [key, { type: "bool", probability: key === "no_system" ? 0.9 : 0.01 }])) }; },
  };
  const { pi } = await outsideTrial({ modelRegistry });
  const jev = { provider: "typesafe", model: "jev-latest" };
  await pi.permissions.rules.apply({ kind: "delegate", settings: { answering: { ...jev, sends: SENDS } } });
  pi.say("build the image");
  assert.equal((await pi.call("bash", { command: "docker build ." }, "call-d"))?.block, true);
  const tool = pi.tools.find((item) => item.name === "request_approval");
  await tool.execute("t", { call: "call-d", reason: "The image is the task." }, undefined, undefined, pi.context);
  const title = pi.ui.selects.at(-1).title;
  assert.match(title, /If you allow it, the command runs outside the sandbox, with your full access\./);
  assert.match(title, /Approve for me did not allow this because it possibly changes the system or needs administrator rights/);
});

test("the model may ask to run a command outside the sandbox; it is judged in full as without it, and the user is asked", async () => {
  const { pi, backend } = await trial();
  const tool = pi.registered[0];
  assert.equal(tool.parameters.properties.outsideSandbox.type, "boolean");
  assert.match(tool.parameters.properties.outsideSandbox.description, /outside the sandbox/);
  // Without it, the sandbox would take this over; with it, the user is asked, and told where it runs.
  assert.equal(await pi.call("bash", { command: "make build", outsideSandbox: true }), undefined);
  assert.equal(pi.ui.selects.length, 1);
  assert.match(pi.ui.selects[0].title, /runs outside the sandbox/);
  // A call the usual rules allow needs no question; it runs outside, not wrapped.
  assert.equal(await pi.call("bash", { command: "echo out", outsideSandbox: true }, "call-o"), undefined);
  assert.match(output(await tool.execute("call-o", { command: "echo out", outsideSandbox: true }, undefined, undefined, pi.context)), /out/);
  assert.equal(backend.wrapped.length, 0);
  // The next call without it is in the sandbox again.
  assert.equal(await pi.call("bash", { command: "echo in" }, "call-i"), undefined);
  await tool.execute("call-i", { command: "echo in" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 1);
  // The model is told it can.
  const event = { prompt: "x", systemPrompt: "", systemPromptOptions: { cwd: pi.context.cwd, sections: {} } };
  await pi.fire("before_agent_start", event);
  assert.match(event.systemPromptOptions.sections.sandbox, /outsideSandbox: true/);
});

test("at strict, asking to run outside is refused as any question is; with the sandbox not running, commands run with secrets closed, so the question says what the call opens", async () => {
  const strict = await trial({ level: "strict" });
  assert.equal((await strict.pi.call("bash", { command: "make build", outsideSandbox: true }))?.block, true);
  const failed = await trial({ fails: "no sandbox here" });
  await failed.pi.call("bash", { command: "make build", outsideSandbox: true });
  assert.match(failed.pi.ui.selects.at(-1)?.title ?? "", /password and key files/);
  const off = await trial({ on: false });
  await off.pi.call("bash", { command: "make build", outsideSandbox: true });
  assert.match(off.pi.ui.selects.at(-1)?.title ?? "", /password and key files/, "the user did not turn on any sandbox: the question does not speak of one");
  assert.doesNotMatch(off.pi.ui.selects.at(-1)?.title ?? "", /sandbox/);
  await off.pi.call("bash", { command: "make other" });
  assert.doesNotMatch(off.pi.ui.selects.at(-1)?.title ?? "", /password and key files/, "a call that does not ask stays as it was");
  const linux = await trial({ on: false, platform: "linux" });
  await linux.pi.call("bash", { command: "make build", outsideSandbox: true });
  assert.doesNotMatch(linux.pi.ui.selects.at(-1)?.title ?? "", /outside the sandbox|passwords and keys/, "where nothing is closed, there is no outside");
});

// The guide and the sandbox's own page.
async function guideTrial({ platform = "darwin", environment = () => ({ PATH: "/usr/bin", GH_TOKEN: TOKEN }), files = ["go.mod"], caches = [".npm"], mode } = {}) {
  const box = await machine();
  await trusting(box);
  for (const file of files) await writeFile(join(box.project, file), "x");
  for (const cache of caches) await mkdir(join(box.home, cache), { recursive: true });
  const backend = fakeBackend();
  const pi = await startPi(box, { ...(mode ? { mode } : {}), sandbox: { load: async () => backend, platform, temporary: box.temporary, run: async () => 0, environment } });
  await pi.permissions.sandbox.whenStarted();
  const saved = async () => readSandbox(box.runtimeDir);
  return { box, pi, backend, saved };
}

test("the guide asks only what applies here, and turns the sandbox on once confirmed", async () => {
  const { pi, backend, box, saved } = await guideTrial();
  // The main page, three questions, and the main page again: the cache folders are a choice of the last one.
  const titles = (await pi.page("", "Sandbox", "Yes", "Hide it", "Turn it on")).map((item) => item.title.split("\n")[0]);
  assert.equal(titles.length, 5, titles.join(" | "));
  assert.match(titles[1], /package sites/);
  assert.match(titles[2], /Should commands in the sandbox see it\?/);
  assert.match(titles[3], /Turn the sandbox on/);
  assert.match(pi.ui.selects[1].title, /Go/);
  assert.match(pi.ui.selects[2].title, /GH_TOKEN/);
  assert.doesNotMatch(pi.ui.selects[2].title, /ghp_/, "names only, never values");
  assert.match(pi.ui.selects[3].title, /cache folder, so package installs can use files that are already downloaded: ~\/\.npm\./);
  assert.deepEqual(pi.ui.selects[3].options, ["Turn it on", "Turn it on, without this cache folder", "Not now"]);
  const file = await saved();
  assert.equal(file.enabled, true);
  assert.equal(file.guided, true);
  assert.deepEqual(file.writable, ["~/.npm"]);
  assert.deepEqual(file.groups, ["go"]);
  assert.deepEqual(file.keep ?? [], []);
  assert.equal(pi.permissions.sandbox.state().ready, true);
  const { config } = backend.initialized.at(-1);
  assert.ok(config.network.allowedDomains.includes("proxy.golang.org"));
  assert.ok(shown(config.filesystem.allowWrite).includes(`=${join(box.home, ".npm")}`));
  // Without the cache folders: on, and they stay closed.
  const without = await guideTrial();
  await without.pi.page("", "Sandbox", "Yes", "Hide it", "Turn it on, without this cache folder");
  assert.equal((await without.saved()).enabled, true);
  assert.deepEqual((await without.saved()).writable, []);
  // Nothing applies: one question, the confirmation, with no choice about caches.
  const plain = await guideTrial({ environment: () => ({ PATH: "/usr/bin" }), files: [], caches: [] });
  assert.equal((await plain.pi.page("", "Sandbox", "Turn it on")).length, 3);
  assert.ok(plain.pi.ui.selects.some((shown) => /^Turn the sandbox on\?/.test(shown.title) && shown.options.join() === "Turn it on,Not now"), "no choice about caches");
  assert.equal((await plain.saved()).enabled, true);
});

test("on the screen: only Continue answers the choice of variables; left with ← or Esc, it is asked again with what was ticked", async () => {
  const { piScreen } = await import("./support/pi-screen.mjs");
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const LEFT = "\x1b[D";
  const plain = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
  const trial = await guideTrial({ mode: "tui" });
  const terminal = piScreen();
  trial.pi.ui.custom = Object.assign((factory, options) => terminal.ui.custom(factory, options), { whole: true });
  const answers = trial.pi.permissions.sandbox.guideAnswers;
  const text = () => terminal.shown().map(plain).join(" ").replace(/\s+/g, " ");
  const at = (pattern) => until(() => !terminal.editorShown && pattern.test(text()), () => `${pattern}: ${text()}`);
  const question = /Should commands in the sandbox see it\?/;
  const list = /Variables that commands in the sandbox can see/;
  const visit = trial.pi.command("");
  await at(/→ /);
  // Down to the Sandbox row of the main page.
  for (let row = 0; row < 40 && !/→ Sandbox/.test(text()); row++) { terminal.press("\x1b[B"); await settled(); }
  terminal.press("\r");
  await at(/package sites/);
  terminal.press("\r"); // Yes
  await at(question);
  terminal.press("\x1b[B", "\x1b[C"); // Choose whether to allow it: → opens it
  await at(list);
  assert.ok(/← back/.test(text()) && /first page/.test(text()) && /Continue/.test(text()), text());
  terminal.press("\r"); // GH_TOKEN: allowed
  await at(/\[x\] GH_TOKEN/);

  // ← goes back to the question, which is not answered.
  terminal.press(LEFT);
  await at(question);
  assert.equal(answers.keep, undefined);
  terminal.press("\x1b[B", "\r");
  await at(/\[x\] GH_TOKEN/);

  // Esc goes to the first page: nothing saved, and the guide starts from the same question next time, not the first one.
  terminal.press("\x1b");
  await at(/→ Sandbox/);
  assert.equal(answers.keep, undefined);
  assert.equal(("sandbox" in readSettings(trial.box.runtimeDir)), false, "nothing saved");
  terminal.press("\r");
  await at(question);
  terminal.press("\x1b[B", "\r");
  await at(/\[x\] GH_TOKEN/);

  terminal.press("\t", "\r"); // Continue
  await at(/Turn the sandbox on\?/);
  // Answered: left here, the guide goes on from the last question.
  terminal.press(LEFT);
  await at(/→ Sandbox/);
  terminal.press("\r");
  await at(/Turn the sandbox on\?/);
  terminal.press("\r"); // Turn it on
  await at(/Permissions/);
  assert.deepEqual((await trial.saved()).keep, ["GH_TOKEN"]);
  assert.deepEqual(answers, {}, "nothing is left of the guide");

  // The same list among the settings has no Continue: each switch is saved at once.
  await at(/→ Sandbox/);
  terminal.press("\r");
  await at(/Sandbox: folders and sites/);
  for (let row = 0; row < 40 && !/→ Password and key/.test(text()); row++) { terminal.press("\x1b[B"); await settled(); }
  terminal.press("\r");
  await at(/\[x\] GH_TOKEN/);
  assert.doesNotMatch(text(), /Continue/);
  terminal.press("\x1b");
  await at(/→ Sandbox/);
  terminal.press("\x1b");
  await visit;
});

test("what was ticked and left does not count when all of them are hidden after it", async () => {
  const { pi, saved } = await guideTrial();
  // Without a screen: Back leaves the list as ← does, and the question is asked again.
  const titles = (await pi.page("", "Sandbox", "Yes", "Choose whether", "GH_TOKEN", "Back", "Hide it", "Turn it on")).map((item) => item.title.split("\n")[0]);
  assert.equal(titles.filter((title) => /Should commands in the sandbox see it/.test(title)).length, 2, titles.join(" | "));
  assert.deepEqual((await saved()).keep ?? [], []);
  const chosen = await guideTrial();
  await chosen.pi.page("", "Sandbox", "Yes", "Choose whether", "GH_TOKEN", "Continue", "Turn it on");
  assert.deepEqual((await chosen.saved()).keep, ["GH_TOKEN"]);
});

test("where the sandbox cannot run, the page says so and nothing is saved", async () => {
  const { pi, box } = await guideTrial({ platform: "linux" });
  const [main] = await pi.page("", "Sandbox");
  assert.ok(main.options.includes("Sandbox: macOS only"));
  assert.match(pi.ui.notices.at(-1).message, /only on macOS/);
  assert.equal(("sandbox" in readSettings(box.runtimeDir)), false);
});

test("stopped halfway, nothing takes effect; the answers given are kept, and the guide goes on from there", async () => {
  const { pi, saved, box } = await guideTrial();
  await pi.page("", "Sandbox", "No");
  assert.equal(("sandbox" in readSettings(box.runtimeDir)), false);
  assert.equal(pi.permissions.sandbox.state().ready, false);
  const titles = (await pi.page("", "Sandbox", "Hide it", "Turn it on")).map((item) => item.title.split("\n")[0]);
  assert.doesNotMatch(titles.join(" | "), /package sites/, "not asked again");
  const file = await saved();
  assert.deepEqual(file.groups, [], "the earlier no is kept");
  assert.deepEqual(file.writable, ["~/.npm"]);
  // Not now: nothing saved either.
  const later = await guideTrial();
  await later.pi.page("", "Sandbox", "Yes", "Hide it", "Not now");
  assert.equal(("sandbox" in readSettings(later.box.runtimeDir)), false);
});

async function onPage() {
  const trialled = await guideTrial();
  await trialled.pi.page("", "Sandbox", "Yes", "Hide it", "Turn it on");
  return trialled;
}

test("one thing changed on the sandbox's page changes only that, at once", async () => {
  const { pi, backend, saved } = await onPage();
  const before = await saved();
  const rules = JSON.stringify(pi.permissions.rules.current().rules);
  await pi.page("", "Sandbox", "Cache folders", "~/.npm");
  const after = await saved();
  assert.deepEqual(after.writable, []);
  assert.deepEqual({ ...after, writable: before.writable }, before, "nothing else changed");
  assert.equal(JSON.stringify(pi.permissions.rules.current().rules), rules);
  // The next command gets it: what it may write is worked out for each command.
  assert.equal(await pi.call("bash", { command: "npm test" }, "call-c"), undefined);
  await pi.registered[0].execute("call-c", { command: "npm test" }, undefined, undefined, pi.context);
  assert.ok(!shown(backend.wrapped.at(-1).custom.filesystem.allowWrite).some((entry) => entry.endsWith("/.npm")));
});

test("8.5: sites by group and the full list, which first says what it lets out; a site allowed always can be taken back", async () => {
  const { pi, backend, saved } = await onPage();
  // The full list asks first; no keeps it off.
  const shown = await pi.page("", "Sandbox", "Sites", "All recommended sites", "No");
  assert.ok(shown.some((dialog) => /send data to any site/.test(dialog.title)));
  assert.equal((await saved()).allSites ?? false, false);
  await pi.page("", "Sandbox", "Sites", "All recommended sites", "Yes");
  assert.equal((await saved()).allSites, true);
  assert.ok(backend.updated.at(-1).network.allowedDomains.includes("*.modelcontextprotocol.io"), "applied at once");
  // A group off.
  await pi.page("", "Sandbox", "Sites", "Go");
  assert.deepEqual((await saved()).groups, []);
  // A site allowed always, removed, is asked about again.
  pi.ui.answer = pick("Always allow");
  assert.equal(await backend.initialized.at(-1).ask({ host: "example.org", port: 443 }), true);
  await pi.page("", "Sandbox", "Sites", "example.org", "Remove");
  assert.deepEqual((await saved()).domains, []);
  const asked = pi.ui.selects.length;
  pi.ui.answer = pick("Deny");
  await backend.initialized.at(-1).ask({ host: "example.org", port: 443 });
  assert.equal(pi.ui.selects.length, asked + 1);
});

test("variables let in, the SSH agent, commands that run outside, all from the user's own file", async () => {
  const sock = "/tmp/plp-agent.sock";
  const { pi, backend, saved, box } = await guideTrial({ environment: () => ({ PATH: "/usr/bin", GH_TOKEN: TOKEN, SSH_AUTH_SOCK: sock }) });
  await pi.page("", "Sandbox", "Yes", "Choose", "GH_TOKEN", "Continue", "Turn it on");
  assert.deepEqual((await saved()).keep, ["GH_TOKEN"]);
  assert.equal(backend.initialized.at(-1).config.network.allowUnixSockets, undefined, "no socket by default");
  await pi.page("", "Sandbox", "SSH agent");
  assert.equal((await saved()).sshAgent, true);
  assert.deepEqual(backend.updated.at(-1).network.allowUnixSockets, [sock]);
  pi.ui.typed.push("docker compose");
  await pi.page("", "Sandbox", "Commands that run outside", "Add");
  assert.deepEqual((await saved()).outside, ["docker compose"]);
  await pi.page("", "Sandbox", "Commands that run outside", "docker compose", "Remove");
  assert.deepEqual((await saved()).outside, []);
  // Several at once.
  for (const command of ["docker compose", "gh", "terraform"]) {
    pi.ui.typed.push(command);
    await pi.page("", "Sandbox", "Commands that run outside", "Add");
  }
  await pi.page("", "Sandbox", "Commands that run outside", "Select several…", "[ ] docker compose", "[ ] terraform", "Remove selected (2)");
  assert.deepEqual((await saved()).outside, ["gh"]);
  await pi.page("", "Sandbox", "Commands that run outside", "gh", "Remove");
  // A sandbox file in the project widens nothing.
  await mkdir(join(box.project, ".pi"), { recursive: true });
  await writeFile(join(box.project, ".pi", "sandbox.json"), JSON.stringify({ domains: ["*"], writable: ["/"], outside: ["sh"] }));
  await writeFile(join(box.project, "sandbox.json"), JSON.stringify({ domains: ["*"] }));
  pi.fire("session_start", { reason: "new" });
  await pi.permissions.sandbox.whenStarted();
  const { config } = backend.initialized.at(-1);
  assert.ok(!config.network.allowedDomains.includes("*"));
  assert.ok(!shown(config.filesystem.allowWrite).includes("=/"));
});

test("a cache folder typed on the page: a relative one is under the home folder, as shown; one too broad is refused as when trusting", async () => {
  const { pi, saved, box } = await onPage();
  pi.ui.typed.push("Library/Caches/thing");
  await pi.page("", "Sandbox", "Cache folders", "Add a folder");
  assert.ok((await saved()).writable.includes("~/Library/Caches/thing"));
  for (const typed of ["/", "~", box.home, "~/.ssh"]) {
    pi.ui.typed.push(typed);
    await pi.page("", "Sandbox", "Cache folders", "Add a folder");
    assert.match(pi.ui.notices.at(-1).message, /too broad or holds passwords and keys/, typed);
    assert.ok(!(await saved()).writable.includes(typed), typed);
  }
});

test("a cache folder is written from the home folder the page was given, not the computer's", async () => {
  const { pi, saved, box } = await onPage();
  pi.ui.typed.push(join(box.home, "Library", "Caches", "given"));
  await pi.page("", "Sandbox", "Cache folders", "Add a folder");
  assert.ok((await saved()).writable.includes("~/Library/Caches/given"), JSON.stringify((await saved()).writable));
});

// Coverage and boundaries on the real package.
test("8.3: another extension's bash in its place: the status says the sandbox is not in use, and the model is not told of it", async () => {
  const { pi } = await trial();
  pi.tools = pi.tools.map((tool) => (tool.name === "bash" ? { ...tool, sourceInfo: { source: "other", path: "/x/other/index.ts" } } : tool));
  pi.permissions.catalog.invalidate();
  // The page is closed at once: the status is drawn again when it closes.
  pi.ui.answer = () => undefined;
  await pi.command("");
  assert.match(pi.ui.status.get("permissions") ?? "", /sandbox not used \(another extension runs bash\)/);
  const event = { prompt: "x", systemPrompt: "", systemPromptOptions: { cwd: pi.context.cwd, sections: {} } };
  await pi.fire("before_agent_start", event);
  assert.equal(event.systemPromptOptions.sections.sandbox, undefined);
});

test("8.3: what the user types with ! is not the extension's, and file tools are judged by the rules, sandbox or not", async () => {
  const { pi } = await trial();
  assert.equal(await pi.fire("user_bash", { command: "ls", excludeFromContext: false, cwd: pi.context.cwd }), undefined);
  const asked = pi.ui.selects.length;
  pi.ui.answer = () => undefined;
  assert.equal((await pi.call("write", { path: join(pi.context.cwd, "..", "outside", "x.txt"), content: "x" }))?.block, true);
  assert.equal(pi.ui.selects.length, asked + 1, "asked, as without the sandbox");
  // Where a command would run outside for it, a file tool does not: its question speaks of no sandbox.
  assert.equal((await pi.call("write", { path: join(pi.context.cwd, ".git", "hooks", "pre-commit"), content: "x" }))?.block, true);
  assert.equal(pi.ui.selects.length, asked + 2);
  assert.doesNotMatch(pi.ui.selects.at(-1).title, /sandbox/);
});

test("of two calls at once, only the one that asked runs outside the sandbox", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  const running = new Promise((done) => { release = done; });
  const pi = await startPi(box, { answer: (_title, options) => options[0], sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => { await running; return 0; }, environment: () => ({ PATH: process.env.PATH ?? "" }) } });
  await pi.permissions.sandbox.whenStarted();
  assert.equal(await pi.call("bash", { command: "echo one", outsideSandbox: true }, "call-out"), undefined);
  assert.equal(await pi.call("bash", { command: "echo one" }, "call-in"), undefined);
  const inside = pi.registered[0].execute("call-in", { command: "echo one" }, undefined, undefined, pi.context);
  const outside = await pi.registered[0].execute("call-out", { command: "echo one", outsideSandbox: true }, undefined, undefined, pi.context);
  assert.match(output(outside), /one/);
  release();
  await inside;
  assert.deepEqual(backend.wrapped.map((item) => item.options.commandText), ["echo one"], "one wrapped: the one that did not ask");
});

async function realSandbox(extra = {}) {
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: true, guided: true, ...extra.settings });
  const pi = await startPi(box, { sandbox: { temporary: box.temporary, ...(extra.environment ? { environment: extra.environment } : {}) } });
  await until(() => pi.permissions.sandbox.state().ready || pi.permissions.sandbox.state().failure, "the sandbox is ready or failed");
  assert.equal(pi.permissions.sandbox.state().failure, undefined);
  let n = 0;
  const run = async (command) => { const id = `real-${++n}`; await pi.call("bash", { command }, id); return output(await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context)); };
  return { box, pi, run };
}

test("macOS, the real package: stopped halfway, the command ran once; what it did before stays, the stopped write did not happen, the result names it; no rerun", { skip: realSkip }, async () => {
  const { box, pi, run } = await realSandbox();
  try {
    await writeFile(join(box.project, "partial.sh"), `echo started >> '${box.project}/count.txt'\necho x > '${box.outside}/stopped.txt'\necho after\n`);
    const result = await run("bash partial.sh");
    assert.equal(await readFile(join(box.project, "count.txt"), "utf8"), "started\n");
    await assert.rejects(readFile(join(box.outside, "stopped.txt")));
    assert.match(result, /after/, "the script went on");
    // The system's log reports it when it can, so the block may be missing on a busy machine; the program's own error names it.
    assert.match(result, /outside\/stopped\.txt: Operation not permitted|<sandbox_violations>[\s\S]*file-write-create [^\n]*outside\/stopped\.txt/);
    // Nothing runs it again, also after the user trusts the folder.
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: box.outside, access: "read-and-change" } });
    await stays(async () => (await readFile(join(box.project, "count.txt"), "utf8")) === "started\n", "it is not run again", 300);
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package, 8.3: a background process still in the sandbox after the call returned cannot write outside", { skip: realSkip }, async () => {
  const { box, pi, run } = await realSandbox();
  try {
    assert.match(await run(`(sleep 1; echo x > '${box.outside}/late.txt'; echo x > '${box.project}/late.txt') > /dev/null 2>&1 & echo started`), /started/);
    // Its write outside comes before the one in the project: once that is there, the other was tried.
    await until(() => readFile(join(box.project, "late.txt"), "utf8").then((text) => text === "x\n", () => false), "the background process ran");
    await assert.rejects(readFile(join(box.outside, "late.txt")));
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: sockets are closed; with the SSH agent opened, only its socket connects", { skip: realSkip || !existsSync("/usr/bin/python3") }, async () => {
  const { createServer } = await import("node:net");
  const {  } = await import("node:fs");
  // Socket paths are short on macOS: a folder of their own under /tmp.
  const folder = temporarySync("plp-sock-", { short: true });
  const agent = join(folder, "agent.sock");
  const other = join(folder, "other.sock");
  // A client that has gone already makes the reply fail (EPIPE): that is the client's business, not the test's.
  const servers = [agent, other].map((path) => createServer((socket) => { socket.on("error", () => undefined); socket.end("hi"); }).listen(path));
  await Promise.all(servers.map((server) => new Promise((done) => server.once("listening", done))));
  const connect = (path) => `python3 -c "import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); print('connected')" '${path}' 2>&1 | tail -1`;
  const environment = () => ({ ...process.env, SSH_AUTH_SOCK: agent });
  try {
    const closed = await realSandbox({ environment });
    try { assert.doesNotMatch(await closed.run(connect(agent)), /connected/); } finally { await closed.pi.permissions.sandbox.stop(); }
    const opened = await realSandbox({ environment, settings: { sshAgent: true } });
    try {
      assert.match(await opened.run(connect(agent)), /connected/);
      assert.doesNotMatch(await opened.run(connect(other)), /connected/);
    } finally { await opened.pi.permissions.sandbox.stop(); }
  } finally { for (const server of servers) server.close(); }
});

test("macOS, the real package: git over ssh fails at once in the sandbox, with no site question that no answer can help", { skip: realSkip }, async () => {
  const { box, pi, run } = await realSandbox();
  try {
    // The network here reads only, so a tunnel that cannot be read is refused after the question. The package's
    // route for git's ssh asked about the host anyway: an alias from ~/.ssh/config looked like a key to the user.
    execFileSync("git", ["init", "-q"], { cwd: box.project });
    // The write outside shows that the command ran in the sandbox: outside it, git fails the same way without a question.
    // The machine's own git settings are left out: a ProxyCommand or hook there would change the result.
    await writeFile(join(box.project, "outside.sh"), `echo x > '${box.outside}/ran-outside.txt'\n`);
    const result = await run("GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git ls-remote git@pi-lot-pack-alias.invalid:owner/repo.git; echo status=$?; bash outside.sh");
    await assert.rejects(readFile(join(box.outside, "ran-outside.txt")), result);
    assert.deepEqual(pi.ui.selects.filter((one) => /wants to reach/.test(one.title)), [], result);
    assert.match(result, /status=128/);
    assert.match(result, /Could not resolve hostname|Operation not permitted/);
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: with the SSH agent on, git signs a commit with a key that only the agent holds; with it off, it cannot", { skip: realSkip }, async () => {
  // Socket paths are short on macOS: a folder of their own under /tmp.
  const folder = temporarySync("plp-sign-", { short: true });
  const agent = join(folder, "agent.sock");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", join(folder, "key")]);
  const started = execFileSync("ssh-agent", ["-a", agent], { encoding: "utf8" });
  const pid = /SSH_AGENT_PID=(\d+)/.exec(started)[1];
  try {
    execFileSync("ssh-add", ["-q", join(folder, "key")], { env: { ...process.env, SSH_AUTH_SOCK: agent } });
    const key = (await readFile(join(folder, "key.pub"), "utf8")).trim();
    rmSync(join(folder, "key"));
    // Pi's own environment reaches the command, as in real use: the agent's socket is passed on only when the switch
    // keeps it. Off, the command names the socket itself, and the sandbox still refuses the connection.
    const before = process.env.SSH_AUTH_SOCK;
    process.env.SSH_AUTH_SOCK = agent;
    const environment = () => ({ ...process.env });
    try { for (const on of [true, false]) {
      const { box, pi, run } = await realSandbox({ environment, settings: { sshAgent: on } });
      try {
        execFileSync("git", ["init", "-q"], { cwd: box.project });
        // The key is written in the setting itself, as an agent such as 1Password's sets it: git does not read ~/.ssh.
        for (const [name, value] of [["user.name", "t"], ["user.email", "t@example.invalid"], ["gpg.format", "ssh"], ["user.signingkey", `key::${key}`]]) execFileSync("git", ["config", name, value], { cwd: box.project });
        const result = await run(`echo a > a.txt && git add a.txt && GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 ${on ? "" : `SSH_AUTH_SOCK='${agent}' `}git commit -q -S -m signed; echo status=$?`);
        assert.match(result, on ? /status=0/ : /status=128/, result);
        if (on) assert.match(execFileSync("git", ["cat-file", "-p", "HEAD"], { cwd: box.project, encoding: "utf8" }), /BEGIN SSH SIGNATURE/);
        else {
          // Off, the signing is what failed: ssh-keygen cannot reach the agent, and no commit was made.
          assert.match(result, /agent/i, result);
          assert.throws(() => execFileSync("git", ["rev-parse", "--verify", "-q", "HEAD"], { cwd: box.project, stdio: "ignore" }));
        }
      } finally { await pi.permissions.sandbox.stop(); }
    } } finally { if (before === undefined) delete process.env.SSH_AUTH_SOCK; else process.env.SSH_AUTH_SOCK = before; }
  } finally { process.kill(Number(pid)); }
});

// Fourth A/B run (RESULT-4): what it showed.
test("options that change nothing about what git or npm does are read past; a push behind any option is still found", () => {
  for (const command of [
    "git --no-pager diff", "rtk git --no-pager log --oneline -5", "git -C sub status", "git -c color.ui=always log", "git -P show HEAD", "git --git-dir=.git --work-tree=. status",
    "npm --silent test", "npm --prefix . test", "npm -w pkg run build", "pnpm -C pkg test", "git --no-pager log && git commit -m x",
  ]) assert.equal(writesRemote(command), false, command);
  for (const command of [
    "git --no-pager push", "git -C . push", "git -c core.sshCommand=ssh push", "git -c alias.p=push p", "git --git-dir=.git push origin main", "git --frobnicate status",
    "npm --prefix . publish", "npm -w pkg publish", "npm --registry https://x publish", "pnpm -C pkg publish", "npm --frobnicate test",
  ]) assert.equal(writesRemote(command), true, command);
});

test("npm's logs are writable when the user let commands change ~/.npm", () => {
  const where = { home: HOME, scratch: "/tmp" };
  const closed = sandboxConfig(rulesFor("balanced", "read-and-change"), where).filesystem.denyWrite.map((entry) => entry.path ?? entry);
  assert.ok(closed.includes(`${HOME}/.npm/_logs`));
  const open = sandboxConfig(rulesFor("balanced", "read-and-change"), { ...where, writable: ["~/.npm"] }).filesystem.denyWrite.map((entry) => entry.path ?? entry);
  assert.ok(!open.includes(`${HOME}/.npm/_logs`));
  assert.ok(open.includes(`${HOME}/.claude/debug`), "the other one stays closed");
});

test("the guide lists neither TMPDIR (the sandbox sets its own) nor the SSH agent's socket (it has its own row); with the agent opened, ssh finds it", async () => {
  const sock = "/tmp/plp-agent-b.sock";
  const { pi, backend } = await guideTrial({ environment: () => ({ PATH: "/usr/bin", GH_TOKEN: TOKEN, TMPDIR: "/var/folders/78/z10bb9_518n7wwshmy7y32sh0000gn/T/", SSH_AUTH_SOCK: sock }) });
  await pi.page("", "Sandbox", "Yes", "Hide it", "Turn it on");
  const variables = pi.ui.selects.find((item) => /Should commands in the sandbox see it\?/.test(item.title)).title;
  assert.match(variables, /GH_TOKEN/);
  assert.doesNotMatch(variables, /TMPDIR|SSH_AUTH_SOCK/);
  // Closed, no command is told where the agent is.
  assert.equal(await pi.call("bash", { command: "npm test" }, "call-c"), undefined);
  await pi.registered[0].execute("call-c", { command: "npm test" }, undefined, undefined, pi.context);
  assert.ok(backend.wrapped.at(-1).custom.credentials.envVars.some((item) => item.name === "SSH_AUTH_SOCK"), "the agent's socket is withheld");
  await pi.page("", "Sandbox", "SSH agent");
  assert.equal(await pi.call("bash", { command: "npm test" }, "call-s"), undefined);
  await pi.registered[0].execute("call-s", { command: "npm test" }, undefined, undefined, pi.context);
  const withheld = backend.wrapped.at(-1).custom.credentials.envVars.map((item) => item.name);
  assert.ok(!withheld.includes("SSH_AUTH_SOCK"), "the agent's socket is passed on");
  assert.ok(withheld.includes("GH_TOKEN"));
});

// What the user allows, the sandbox lets this one call do.
test("a write outside the sandbox's folders that the user allowed is opened for that call only; protected files and guesses are not", async () => {
  const { pi, backend, box } = await trial();
  const target = join(box.outside, "out.txt");
  assert.equal(await pi.call("bash", { command: `node t.js > ${target}` }, "call-a"), undefined);
  assert.equal(pi.ui.selects.length, 1, "asked: it writes outside");
  assert.doesNotMatch(pi.ui.selects[0].title, /runs outside the sandbox/, "it stays in the sandbox");
  await pi.registered[0].execute("call-a", { command: `node t.js > ${target}` }, undefined, undefined, pi.context);
  // The file's folder, for this call: programs write beside a file and rename.
  const opened = shown(backend.wrapped.at(-1).custom.filesystem.allowWrite);
  assert.ok(opened.includes(`=${box.outside}`), opened.join(" "));
  assert.ok(!opened.some((entry) => entry.endsWith("/t.js")), "a guessed path is not opened");
  // The next call, not allowed, does not get it.
  assert.equal(await pi.call("bash", { command: "npm test" }, "call-b"), undefined);
  await pi.registered[0].execute("call-b", { command: "npm test" }, undefined, undefined, pi.context);
  assert.ok(!shown(backend.wrapped.at(-1).custom.filesystem.allowWrite).includes(`=${box.outside}`));
  // Protected configuration stays closed in the sandbox: allowed, it runs outside instead, not opened here.
  const wrappedBefore = backend.wrapped.length;
  assert.equal(await pi.call("bash", { command: "echo x > .git/hooks/pre-commit" }, "call-c"), undefined);
  await pi.registered[0].execute("call-c", { command: "echo x > .git/hooks/pre-commit" }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, wrappedBefore, "not wrapped: it ran outside");
  // Allowed by a rule of the user's that covers the folder, without a question: the folder is the sandbox's anyway.
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: box.outside, access: "read-and-change" } });
  const asked = pi.ui.selects.length;
  assert.equal(await pi.call("bash", { command: `echo x > ${join(box.outside, "two.txt")}` }, "call-d"), undefined);
  assert.equal(pi.ui.selects.length, asked);
  await pi.registered[0].execute("call-d", { command: `echo x > ${join(box.outside, "two.txt")}` }, undefined, undefined, pi.context);
  assert.ok(shown(backend.wrapped.at(-1).custom.filesystem.allowWrite).includes(`=${box.outside}`));
});

test("macOS, the real package: the allowed write lands; a write of the same command elsewhere, not shown in it, is still stopped", { skip: realSkip }, async () => {
  const { box, pi } = await realSandbox();
  try {
    // Elsewhere: the allowed file's own folder is open for the call, another folder is not.
    const elsewhere = join(box.root, "elsewhere");
    await mkdir(elsewhere, { recursive: true });
    await writeFile(join(box.project, "w.sh"), `echo hidden > '${elsewhere}/hidden.txt'\n`);
    const command = `echo shown > '${box.outside}/shown.txt'; bash w.sh`;
    pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Allow once")) ?? options[0];
    assert.equal(await pi.call("bash", { command }, "real-d68"), undefined);
    const result = output(await pi.registered[0].execute("real-d68", { command }, undefined, undefined, pi.context));
    assert.equal(await readFile(join(box.outside, "shown.txt"), "utf8"), "shown\n");
    await assert.rejects(readFile(join(elsewhere, "hidden.txt")));
    assert.match(result, /hidden\.txt/);
  } finally { await pi.permissions.sandbox.stop(); }
});

test("macOS, the real package: an allowed edit in place of a file outside (sed -i writes a file beside it, then renames) works", { skip: realSkip }, async () => {
  const { box, pi } = await realSandbox();
  try {
    await writeFile(join(box.outside, "notes.txt"), "a\n");
    const command = `sed -i '' 's/a/b/' '${box.outside}/notes.txt'`;
    pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Allow once")) ?? options[0];
    assert.equal(await pi.call("bash", { command }, "real-sed"), undefined);
    const result = output(await pi.registered[0].execute("real-sed", { command }, undefined, undefined, pi.context));
    assert.equal(await readFile(join(box.outside, "notes.txt"), "utf8"), "b\n", result);
  } finally { await pi.permissions.sandbox.stop(); }
});

test("a file right in the home folder opens only itself: the home folder is too broad to open for a call", async () => {
  const { pi, backend, box } = await trial();
  const target = join(box.home, "notes.txt");
  assert.equal(await pi.call("bash", { command: `node t.js > ${target}` }, "call-h"), undefined);
  await pi.registered[0].execute("call-h", { command: `node t.js > ${target}` }, undefined, undefined, pi.context);
  const opened = shown(backend.wrapped.at(-1).custom.filesystem.allowWrite);
  assert.ok(opened.includes(`=${target}`));
  assert.ok(!opened.includes(`=${box.home}`));
});

// A write the sandbox never lets through, seen in the command: judged as without the sandbox, run outside it.
test("the paths the sandbox never opens: the package's own list and the protected configuration", () => {
  for (const path of ["/w/p/.vscode/settings.json", "/w/p/sub/.vscode", "/w/p/.gitmodules", "/w/p/.mcp.json", "/w/p/.idea/x.xml", "/w/p/.claude/commands/x.md", "/w/p/.claude/agents/a.md", "/h/.zshrc", "/h/.gitconfig", "/w/p/.git/hooks/pre-commit", "/w/p/.git/config"]) assert.equal(neverOpened(path), true, path);
  for (const path of ["/w/p/src/a.ts", "/w/p/.vscodex/a", "/w/p/.git/index", "/w/p/.claude/settings.json", "/w/p/my.gitmodules.txt"]) assert.equal(neverOpened(path), false, path);
});

test("a write to such a path is not the sandbox's to take over; allowed (asked or not), it runs outside the sandbox, and a question says so", async () => {
  const { pi, backend } = await trial();
  const before = backend.wrapped.length;
  // Not one the sandbox takes over, though the folder is trusted: it would fail in there.
  const command = "printf '{}' > .vscode/settings.json";
  assert.equal(await pi.call("bash", { command }, "call-v"), undefined);
  assert.notEqual(pi.permissions.log.recent().at(-1).by, "sandbox");
  await pi.registered[0].execute("call-v", { command }, undefined, undefined, pi.context).catch(() => undefined);
  assert.equal(backend.wrapped.length, before, "ran outside");
  if (pi.ui.selects.length) assert.match(pi.ui.selects.at(-1).title, /runs outside the sandbox/);
  // The protected configuration: asked as without the sandbox, and the question says where it runs.
  const asked = pi.ui.selects.length;
  assert.equal(await pi.call("bash", { command: "echo x > .git/hooks/pre-commit" }, "call-g"), undefined);
  assert.equal(pi.ui.selects.length, asked + 1);
  assert.match(pi.ui.selects.at(-1).title, /runs outside the sandbox/);
});

test("running a loaded skill's own script: the question speaks of no change to it, and the command stays in the sandbox", async () => {
  for (const place of ["home", "project"]) {
    const { pi, box, backend } = await trial();
    const folder = join(box[place], ".agents", "skills", "tc");
    await mkdir(join(folder, "scripts"), { recursive: true });
    for (const name of ["SKILL.md", "scripts/run.py"]) await writeFile(join(folder, name), "x");
    const filePath = join(folder, "SKILL.md");
    await pi.fire("before_agent_start", { systemPromptOptions: { sections: {}, skills: [{ name: "tc", description: "d", filePath, baseDir: folder, disableModelInvocation: false, sourceInfo: { path: filePath, source: "local", scope: place === "home" ? "user" : "project", origin: "top-level" } }] } });
    const script = `python3 ${folder}/scripts/run.py --format json README.md`;
    // Alone, and with a program after it that cannot be read.
    for (const [id, command] of [["run-a", script], ["run-b", `${script} > /tmp/scan.json; python3 - <<'PY'\nprint(1)\nPY`]]) {
      const asked = pi.ui.selects.length;
      assert.equal(await pi.call("bash", { command }, id), undefined);
      assert.equal(pi.ui.selects.length, asked + 1, "running a skill's script is asked about");
      const { title, options } = pi.ui.selects.at(-1);
      assert.doesNotMatch([title, ...options].join("\n"), /changes? to|reads this file to decide|possibly changes a file|runs outside the sandbox/);
      const before = backend.wrapped.length;
      await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context);
      assert.equal(backend.wrapped.length, before + 1, "it ran in the sandbox");
      assert.ok(!shown(backend.wrapped.at(-1).custom.filesystem.allowWrite).some((entry) => entry.includes("skills")), "the skill's folder is not opened for changes");
    }
  }
});

test("a write only guessed takes no command out of the sandbox: judged as what the sandbox leaves of it, and run there or not at all", async () => {
  const { pi, backend, box } = await trial();
  let n = 0;
  /** Calls the command and runs it: how many questions came, the last one, and whether it ran in the sandbox. */
  const go = async (command) => {
    const id = `guess-${++n}`, asked = pi.ui.selects.length, before = backend.wrapped.length;
    const result = await pi.call("bash", { command }, id);
    if (result === undefined) await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context).catch(() => undefined);
    const questions = pi.ui.selects.slice(asked);
    return { questions: questions.length, said: questions.map(({ title, options }) => [title, ...options].join("\n")).join("\n"), inside: backend.wrapped.length > before };
  };
  // What it does with a protected file is not known: asked about as that, not as a change, and a yes runs it in the sandbox.
  for (const command of ["git add .agents/skills/x/SKILL.md", "shellcheck .git/hooks/pre-commit", "git add .pi/settings.json", `mytool ${box.home}/.agents/skills/tc/SKILL.md`]) {
    const { questions, said, inside } = await go(command);
    assert.deepEqual([questions, inside], [1, true], command);
    assert.match(said, /does not show if it runs something there or only reads it/, command);
    assert.doesNotMatch(said, /changes? to this|reads this file to decide|possibly changes a file|runs outside the sandbox/, command);
    assert.ok(!shown(backend.wrapped.at(-1).custom.filesystem.allowWrite).some((entry) => entry.includes("skills")), "nothing is opened for changes");
  }
  assert.deepEqual(await go("prettier --check .vscode/settings.json"), { questions: 0, said: "", inside: true });
  // What else the line does is in the question too.
  const both = await go(`git add .pi/settings.json && echo x > ${box.outside}/a.txt`);
  assert.deepEqual([both.questions, both.inside], [1, true]);
  for (const words of [/does not show if it runs something there/, /changes files outside the folders/]) assert.match(both.said, words);
  // Outside the folders it still asks, about reading, and runs in the sandbox.
  const outside = await go(`python3 -u ${box.home}/.agents/skills/tc/run.py`);
  assert.deepEqual([outside.questions, outside.inside], [1, true]);
  assert.doesNotMatch(outside.said, /changes? to|reads this file to decide|possibly changes a file|runs outside the sandbox/);
  assert.ok(!shown(backend.wrapped.at(-1).custom.filesystem.allowWrite).some((entry) => entry.includes("skills")), "nothing is opened for changes");
  // A change the command shows is asked about and runs outside, also beside a guess.
  for (const command of ["echo x > .git/hooks/pre-commit", "shellcheck .git/hooks/a; cp a.txt .git/hooks/b"]) {
    const certain = await go(command);
    assert.deepEqual([certain.questions, certain.inside], [1, false], command);
    assert.match(certain.said, /runs outside the sandbox/, command);
  }
  // A folder on the way to protected files, most of which may be changed: asked about, as without this.
  const loose = await go("mytool .git");
  assert.equal(loose.questions, 1);
  assert.match(loose.said, /runs outside the sandbox/);
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["shellcheck", ".git/hooks/pre-commit"], decision: "allow" } });
  assert.deepEqual(await go("shellcheck .git/hooks/pre-commit"), { questions: 0, said: "", inside: true }, "allowed by a rule");
  // Allowed because the sandbox stops the write: when it ends before the command starts, the command does not run.
  assert.equal(await pi.call("bash", { command: "shellcheck .git/hooks/pre-commit" }, "late"), undefined);
  await pi.permissions.sandbox.stop();
  await assert.rejects(pi.registered[0].execute("late", { command: "shellcheck .git/hooks/pre-commit" }, undefined, undefined, pi.context));
  // Without the sandbox nothing stops it: asked about as a change.
  const asked = pi.ui.selects.length;
  await pi.call("bash", { command: "git add .pi/settings.json" }, "off");
  assert.equal(pi.ui.selects.length, asked + 1);
  assert.match(pi.ui.selects.at(-1).title, /controls what runs later|reads this file/);
});

test("a guess counts as a change, as without the sandbox, where the sandbox does not decide: a protection it cannot hold, Strict, the model's ask to run outside", async () => {
  const guess = "git add .pi/settings.json";
  const outside = await trial();
  assert.equal(await outside.pi.call("bash", { command: guess, outsideSandbox: true, outsideReason: "needed" }, "o"), undefined);
  assert.match(outside.pi.ui.selects.at(-1).title, /runs outside the sandbox[\s\S]*It possibly changes a file or folder that tells Pi, git or your shell what to run\./);
  const { pi } = await trial();
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "secret", pattern: "credentials.json" } });
  assert.equal(await pi.call("bash", { command: guess }, "h"), undefined);
  assert.match(pi.ui.selects.at(-1).title, /runs outside the sandbox[\s\S]*It possibly changes a file or folder that tells Pi, git or your shell what to run\./);
  const strict = await trial({ level: "strict" });
  assert.match((await strict.pi.call("bash", { command: guess }, "s")).reason, /controls what runs later/);
});

test("a guess is closed for its own call, also where the call opens the folder around it or nothing else closes it", async () => {
  const { pi, backend, box } = await trial();
  const run = async (command, id) => {
    assert.equal(await pi.call("bash", { command }, id), undefined, command);
    await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context);
    return backend.wrapped.at(-1).custom.filesystem;
  };
  // The write that is allowed opens the folder that also holds the protected file.
  const info = join(box.outside, ".git", "info");
  await mkdir(info, { recursive: true });
  const sums = await run(`shasum ${info}/attributes > ${info}/attributes.sha256`, "sums");
  assert.ok(shown(sums.allowWrite).includes(`=${info}`));
  assert.ok(shown(sums.denyWrite).includes(`=${info}/attributes`));
  // Allowed for a guess alone, nothing around the protected file is opened.
  assert.ok(!shown((await run(`shellcheck ${info}/attributes`, "alone")).allowWrite).includes(`=${info}`));
  // A repository deep in a temporary folder, whose hooks no rule closes; and a place only the package closes.
  const hook = join(box.temporary, "a", "b", ".git", "hooks", "pre-commit");
  assert.ok(shown((await run(`shellcheck ${hook}`, "deep")).denyWrite).includes(`=${hook}`));
  assert.doesNotMatch(pi.ui.selects.at(-1).title, /runs outside the sandbox|reads this file to decide|possibly changes a file/);
  assert.ok(shown((await run("prettier --check .vscode/settings.json", "code")).denyWrite).includes(`=${box.project}/.vscode/settings.json`));
});

test("a write the command shows beside a guess at the same file is a change: it runs outside, and the question says so", async () => {
  const { pi, backend } = await trial();
  for (const [id, command] of [["one", "prettier --check .vscode/settings.json && cp a.json .vscode/settings.json"], ["two", "cp a.json .vscode/settings.json && prettier --check .vscode/settings.json"], ["three", "prettier --check .vscode/s.json > .vscode/s.json"], ["four", "prettier --check .git/hooks/a && cp a .git/hooks/a"]]) {
    const asked = pi.ui.selects.length, before = backend.wrapped.length;
    assert.equal(await pi.call("bash", { command }, id), undefined);
    assert.equal(pi.ui.selects.length, asked + 1, command);
    assert.match(pi.ui.selects.at(-1).title, /runs outside the sandbox/, command);
    await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context).catch(() => undefined);
    assert.equal(backend.wrapped.length, before, command);
  }
});

test("where a call runs follows from what was asked: a change that was allowed, a folder the question was about, or nothing", async () => {
  const { pi } = await trial();
  const agree = (label) => { pi.ui.answer = (_title, options) => options.find((option) => option.startsWith(label)) ?? options[0]; };
  agree("Allow changes to this file for this session");
  assert.equal(await pi.call("bash", { command: "echo x > .git/hooks/pre-commit" }, "yes"), undefined);
  agree("Allow once");
  const judge = (command) => {
    const snapshot = pi.permissions.rules.current();
    const box = pi.permissions.sandbox.snapshot(true, command, snapshot.rules.level);
    return { box, verdict: judgeCall({ call: { tool: "bash", input: { command } }, snapshot, env: { ...fakeEnvironment(pi.context.cwd), realpath: (path) => path }, box, occasion: "call", look: () => false, count: () => 0 }) };
  };
  const goes = (command) => { const { box, verdict } = judge(command); return verdict.binding(box, undefined).kind === "outside"; };
  assert.equal(goes("cp a .git/hooks/pre-commit"), true, "a change, allowed for this session");
  assert.equal(goes("prettier --write .git/hooks/pre-commit"), false, "not known to be the change that was allowed");
  assert.equal(goes("prettier --write .vscode/settings.json"), false, "only guessed");
  assert.equal(goes("prettier --write /elsewhere/.vscode/settings.json"), true, "the question is about changing that folder");
  // Only a guess at a file named by a protection is held; one at a folder on the way to it is asked about as a change.
  const holds = (...paths) => judge(`mytool ${paths.join(" ")}`).verdict.decision.facts.held === true;
  assert.deepEqual([holds(".pi/a"), holds(".git"), holds(".pi/a", ".git")], [true, false, false]);
});

test("a call that stays in the sandbox for a guess never runs outside it, also when a rule of the user's allows it", async () => {
  const { pi, box } = await trial();
  await writeFile(join(box.project, "check.sh"), "touch ran.txt\n");
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["bash", "check.sh"], decision: "allow" } });
  for (const [id, file] of [["code", ".vscode/settings.json"], ["hook", ".git/hooks/a"]]) assert.equal(await pi.call("bash", { command: `bash check.sh ${file}` }, id), undefined);
  await pi.permissions.sandbox.stop();
  for (const [id, file] of [["code", ".vscode/settings.json"], ["hook", ".git/hooks/a"]]) await assert.rejects(pi.registered[0].execute(id, { command: `bash check.sh ${file}` }, undefined, undefined, pi.context));
  assert.equal(existsSync(join(box.project, "ran.txt")), false);
});

/** A session in which Approve for me refuses every call, and the user allows what is asked about. */
async function refusedTrial() {
  const modelRegistry = {
    findOfType: (type, provider, model) => (type === "classifier" ? { provider, id: model } : undefined),
    async classify(_model, context) { return { stopReason: "stop", usage: { cost: { total: 0 } }, answers: Object.fromEntries(Object.keys(context.questions).map((key) => [key, { type: "bool", probability: key === "no_system" ? 0.9 : 0.01 }])) }; },
  };
  const trialled = await trial({ modelRegistry, mode: "tui" });
  const { pi } = trialled;
  await pi.permissions.rules.apply({ kind: "delegate", settings: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  pi.say("tidy the skill");
  pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Allow once")) ?? options[0];
  const approve = (call) => pi.tools.find((item) => item.name === "request_approval").execute("t", { call, reason: "It is the task." }, undefined, undefined, pi.context);
  return { ...trialled, approve };
}

test("a call the user allowed at the model's request, to run in the sandbox, is asked about anew when the sandbox ended before it came again", async () => {
  for (const ends of [false, true]) {
    const { pi, box, backend, approve } = await refusedTrial();
    const command = `mytool ${box.outside}/a.txt`;
    assert.equal((await pi.call("bash", { command }, "first"))?.block, true);
    await approve("first");
    const asked = pi.ui.selects.length;
    assert.doesNotMatch(pi.ui.selects.at(-1).title, /runs outside the sandbox/);
    if (ends) await pi.permissions.sandbox.stop();
    assert.equal(await pi.call("bash", { command }, "again"), undefined);
    assert.equal(pi.ui.selects.length, asked + (ends ? 1 : 0), ends ? "asked anew" : "runs as allowed");
    if (ends) continue;
    const before = backend.wrapped.length;
    await pi.registered[0].execute("again", { command }, undefined, undefined, pi.context).catch(() => undefined);
    assert.equal(backend.wrapped.length, before + 1, "in the sandbox");
  }
});

test("a yes given before the model makes the call again is for that call in that folder, and a rule that refuses it since wins", async () => {
  for (const [what, blocked] of [["nothing", undefined], ["another folder", /request_approval/], ["a refusal", /rule/]]) {
    const { pi, box, approve } = await refusedTrial();
    const call = { command: `make build > ${box.home}/built.txt` };
    assert.equal((await pi.call("bash", call, "first"))?.block, true);
    await approve("first");
    const asked = pi.ui.selects.length;
    if (what === "another folder") pi.context.cwd = box.outside;
    if (what === "a refusal") await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["make"], decision: "deny" } });
    const result = await pi.call("bash", call, "again");
    if (blocked) assert.match(result?.reason ?? "", blocked, what); else assert.equal(result, undefined);
    assert.equal(pi.ui.selects.length, asked, what);
  }
});

test("a file the user allowed changes to for this session can be changed, and only it", async () => {
  for (const file of [".agents/skills/demo/SKILL.md", ".pi/settings.json", ".git/hooks/a"]) {
    const { pi, box, backend } = await trial();
    pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Allow changes to this file for this session")) ?? options[0];
    const goes = async (command, id) => {
      assert.equal(await pi.call("bash", { command }, id), undefined, command);
      const before = backend.wrapped.length;
      await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context).catch(() => undefined);
      return backend.wrapped.length > before ? "in the sandbox" : "outside";
    };
    assert.equal(await goes(`touch ${file}`, "first"), "outside");
    const asked = pi.ui.selects.length;
    assert.equal(await goes(`touch ${file}`, "second"), "outside");
    assert.equal(pi.ui.selects.length, asked);
    assert.equal(await goes(`git add ${file}.other`, "other"), "in the sandbox");
    assert.ok(shown(backend.wrapped.at(-1).custom.filesystem.denyWrite).includes(`=${box.project}/${file}.other`));
  }
  // In a folder that is not open: asked about the folder, and then it runs where the change works.
  const { pi, box, backend } = await trial();
  pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Allow changes to this file for this session")) ?? options[0];
  const command = `touch ${box.outside}/.git/info/attributes`;
  for (const id of ["first", "second"]) {
    assert.equal(await pi.call("bash", { command }, id), undefined);
    assert.match(pi.ui.selects.at(-1).title, /runs outside the sandbox/);
    await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context).catch(() => undefined);
  }
  assert.equal(backend.wrapped.length, 0);
});

test("a file whose changes were allowed for this session: a use that shows no change is not asked about and stays in the sandbox", async () => {
  for (const level of ["balanced", "relaxed"]) for (const file of [".agents/skills/x/SKILL.md", ".git/hooks/pre-commit", ".pi/settings.json"]) {
    const { pi, backend } = await trial({ level });
    pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Allow changes to this file for this session")) ?? options.find((option) => option.startsWith("Allow once"));
    assert.equal(await pi.bash(`echo y > ${file}`), undefined);
    for (const [command, balanced, relaxed, outside = false] of [
      [`git add ${file}`, 0, 0], [`foo ${file}`, 0, 0], [`prettier --write ${file}`, 0, 0], [`foo ${file} && curl https://example.com`, 0, 0],
      // What shows a change of it makes it: outside, where that works.
      [`echo x > ${file}`, 0, 0, true], [`cp a.txt ${file} && git add ${file}`, 1, 0, true], [`chmod +x ${file}`, 1, 0, true],
      // Changing a file is not running it.
      [`bash ${file}`, 1, 1],
    ]) {
      const asked = pi.ui.selects.length, wrapped = backend.wrapped.length;
      assert.equal(await pi.call("bash", { command }, command), undefined, command);
      assert.equal(pi.ui.selects.length - asked, level === "balanced" ? balanced : relaxed, `${level}: ${command}`);
      await pi.registered[0].execute(command, { command }, undefined, undefined, pi.context).catch(() => undefined);
      assert.equal(backend.wrapped.length === wrapped, outside, `${level}: ${command}`);
    }
  }
});

test("a folder opened inside a repository's own folder keeps what is protected there closed, named in the command or not", async () => {
  // As a folder open for good; one opened for a call is below. Only what lies in the folder and is not of a repository further down.
  const within = (folder) => { const denied = shown(sandboxConfig(rulesFor("balanced", "read-and-change", { directories: [{ path: folder, access: "read-and-change" }] }), { home: HOME, scratch: "/tmp" }).filesystem.denyWrite); return denied.filter((entry) => /^=?\/x\/\.(git|agents)\//.test(entry) && !entry.startsWith(`${folder}/**`) && !entry.startsWith(`=${folder}/.`) && !entry.startsWith(`${folder}/.`)); };
  assert.deepEqual(within("/x/.git/info"), ["=/x/.git/info/attributes"]);
  assert.deepEqual(within("/x/.git").sort(), ["/x/.git/modules/**/config", "/x/.git/modules/**/hooks/**", "=/x/.git/config", "=/x/.git/hooks", "=/x/.git/info/attributes"]);
  assert.deepEqual(within("/x/.git/modules/sub"), ["/x/.git/modules/**/hooks/**", "/x/.git/modules/**/config"]);
  assert.deepEqual(within("/x/.agents"), ["=/x/.agents/skills"]);
  assert.deepEqual(within("/x/.git/objects"), []);
  const { pi, box, backend } = await trial();
  const info = join(box.outside, ".git", "info");
  await mkdir(info, { recursive: true });
  const command = `touch ${info}/notes`;
  assert.equal(await pi.call("bash", { command }, "notes"), undefined);
  await pi.registered[0].execute("notes", { command }, undefined, undefined, pi.context);
  const { allowWrite, denyWrite } = backend.wrapped.at(-1).custom.filesystem;
  assert.ok(shown(allowWrite).includes(`=${info}`));
  assert.ok(shown(denyWrite).includes(`=${info}/attributes`));
});

test("while the sandbox is paused, a guess is asked about as without it", async () => {
  const { pi } = await trial({ level: "relaxed" });
  assert.equal(await pi.call("bash", { command: "git add .pi/settings.json" }, "before"), undefined);
  assert.equal(pi.ui.selects.length, 1);
  assert.doesNotMatch(pi.ui.selects.at(-1).title, /reads this file to decide|possibly changes a file|runs outside the sandbox/);
  pi.permissions.sandbox.pause();
  assert.equal(await pi.call("bash", { command: "git add .pi/settings.json" }, "paused"), undefined);
  assert.equal(pi.ui.selects.length, 2);
  assert.match(pi.ui.selects.at(-1).title, /^Pi wants to run a command outside the sandbox\n[^]*It possibly changes a file or folder that tells Pi, git or your shell what to run\./);
});

test("in a read-only set, a script that is protected configuration still asks where its folder was only saved as open to be read", () => {
  const folder = `${HOME}/.agents/skills/x/scripts`;
  const directories = [{ path: PROJECT, access: "read-and-change" }, { path: folder, access: "read-only" }, { path: "/work/Outside", access: "read-only" }];
  const holds = (command, sandboxHolds) => readOnlyHolds(evaluate({ tool: "bash", input: { command } }, rulesFor("balanced", "read-and-change", { directories }), { ...fakeEnvironment(), ...(sandboxHolds ? { sandboxHolds } : {}) }, { builtin: true }));
  for (const command of [`python3 ${folder}/other.py`, `${folder}/other.py`, `python3 -u ${folder}/other.py`]) for (const held of [false, true]) assert.equal(holds(command, held), false, command);
  // Only given to a program, which may run it: the same.
  for (const held of [false, true]) assert.equal(holds(`shellcheck ${folder}/other.py`, held), false);
  for (const command of ["python3 /work/Outside/x.py", "python3 scripts/x.py"]) assert.equal(holds(command), true, `${command}: as before`);
  // One file by two names, one of them a skill's: in either order it is the skill's.
  const linked = { ...fakeEnvironment(), realpath: (path) => (path === `${folder}/x.py` ? "/work/Outside/x.py" : path) };
  for (const names of [["/work/Outside/x.py", `${folder}/x.py`], [`${folder}/x.py`, "/work/Outside/x.py"]]) {
    const command = names.map((name) => `python3 ${name}`).join("; ");
    assert.equal(readOnlyHolds(evaluate({ tool: "bash", input: { command } }, rulesFor("balanced", "read-and-change", { directories }), linked, { builtin: true })), false, command);
  }
});

test("macOS, the real package: a guess that was a change after all fails in the sandbox, names the file, and the rest of the command stays", { skip: realSkip }, async () => {
  const { box, pi, run } = await realSandbox();
  try {
    await mkdir(join(box.project, ".git", "hooks"), { recursive: true });
    await writeFile(join(box.project, ".git", "hooks", "pre-commit"), "old\n");
    await writeFile(join(box.project, "fix.sh"), `for f in "$@"; do echo new > "$f"; done\n`);
    const asked = pi.ui.selects.length;
    pi.ui.answer = (_title, options) => options.find((option) => option.startsWith("Allow once")) ?? options[0];
    const result = await run("bash fix.sh a.txt .git/hooks/pre-commit");
    assert.equal(pi.ui.selects.length, asked + 1);
    assert.doesNotMatch(pi.ui.selects.at(-1).title, /runs outside the sandbox/);
    assert.equal(await readFile(join(box.project, "a.txt"), "utf8"), "new\n");
    assert.equal(await readFile(join(box.project, ".git", "hooks", "pre-commit"), "utf8"), "old\n", "the protected file is as it was");
    assert.match(result, /pre-commit: Operation not permitted|<sandbox_violations>[\s\S]*pre-commit/);
    // The folder around it, opened for a write the user allowed, does not open the protected file.
    const info = join(box.outside, ".git", "info");
    await mkdir(info, { recursive: true });
    await writeFile(join(info, "attributes"), "old\n");
    await run(`bash fix.sh ${info}/attributes > ${info}/out.txt`);
    assert.equal(existsSync(join(info, "out.txt")), true, "the write that was allowed lands");
    assert.equal(await readFile(join(info, "attributes"), "utf8"), "old\n");
    // Nor when the command does not name it.
    await writeFile(join(box.project, "hidden.sh"), `echo x > '${info}/attributes'\n`);
    await run(`bash hidden.sh > ${info}/more.txt`);
    assert.equal(existsSync(join(info, "more.txt")), true);
    assert.equal(await readFile(join(info, "attributes"), "utf8"), "old\n");
  } finally { await pi.permissions.sandbox.stop(); }
});

// Review of part B.
test("a site allowed for a session is not allowed in the next one", async () => {
  const { pi, backend } = await trial();
  pi.ui.answer = pick("Allow for this session");
  assert.equal(await backend.initialized.at(-1).ask({ host: "example.org", port: 443 }), true);
  pi.context.sessionManager.getSessionId = () => "s2";
  pi.fire("session_start", { reason: "new" });
  await pi.permissions.sandbox.whenStarted();
  assert.doesNotMatch(pi.permissions.sandbox.boundary().domains.join(" "), /example\.org/, "nor told to the model");
  pi.ui.answer = pick("Deny");
  const asked = pi.ui.selects.length;
  assert.notEqual(await backend.initialized.at(-1).ask({ host: "example.org", port: 443 }), true);
  assert.equal(pi.ui.selects.length, asked + 1, "asked again");
});

test("a call that runs outside the sandbox does not share an answer given for one that runs inside it", async () => {
  const { pi, backend, box } = await trial();
  let release;
  pi.ui.answer = (_title, options) => new Promise((done) => { release = () => done(options[0]); });
  const command = `cat ${box.outside}/a.txt`;
  const first = pi.call("bash", { command }, "inside");
  await until(() => release, "the first call asked about");
  const second = pi.call("bash", { command, outsideSandbox: true }, "outside");
  await tick();
  const firstRelease = release;
  release = undefined;
  firstRelease();
  await until(() => release, "the second call asked about on its own");
  assert.equal(pi.ui.selects.length, 2, "asked on its own");
  assert.match(pi.ui.selects[1].title, /runs outside the sandbox/);
  release();
  await Promise.all([first, second]);
  assert.equal(backend.wrapped.length, 0);
});

test("a cache folder is judged as the folder it really is: .. and a link to the home folder are refused, on the page and in the file", async () => {
  const { symlink } = await import("node:fs/promises");
  const { pi, backend, box, saved } = await onPage();
  await mkdir(join(box.home, "cache"), { recursive: true });
  await symlink(box.home, join(box.home, "cache-link"));
  for (const typed of ["~/cache/..", "~/cache-link", "cache/../.."]) {
    pi.ui.typed.push(typed);
    await pi.page("", "Sandbox", "Cache folders", "Add a folder");
    assert.match(pi.ui.notices.at(-1).message, /too broad or holds passwords and keys/, typed);
    assert.ok(!(await saved()).writable.includes(typed), typed);
  }
  // Written in the file by hand: left out of what the sandbox may write.
  const file = box.runtimeDir;
  putSandbox(file, { ...(await saved()), writable: ["~/.npm", "~/cache/..", "~/cache-link"] });
  pi.fire("session_start", { reason: "new" });
  await pi.permissions.sandbox.whenStarted();
  assert.equal(await pi.call("bash", { command: "npm test" }, "b3"), undefined);
  await pi.registered[0].execute("b3", { command: "npm test" }, undefined, undefined, pi.context);
  const allowWrite = shown(backend.wrapped.at(-1).custom.filesystem.allowWrite);
  assert.ok(!allowWrite.includes(`=${box.home}`), allowWrite.join(" "));
  assert.ok(allowWrite.includes(`=${join(box.home, ".npm")}`), "the others stay");
});

test("sessions in one process share the one sandbox: set up by the first, kept while any uses it, taken down by the last; sites are asked where someone can answer", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "" }) };
  const parent = await startPi(box, { sessionId: "b5-parent", sandbox });
  await parent.permissions.sandbox.whenStarted();
  const child = await startPi(box, { sessionId: "b5-child", hasUI: false, mode: "print", sandbox });
  await child.permissions.sandbox.whenStarted();
  assert.equal(backend.initialized.length, 1, "set up once");
  assert.equal(child.permissions.sandbox.state().ready, true);
  // A site asked about while both are there: the session that can ask does.
  parent.ui.answer = pick("Allow until no sandbox commands are running");
  assert.equal(await backend.initialized[0].ask({ host: "example.org", port: 443 }), true);
  assert.equal(parent.ui.selects.length, 1);
  await child.permissions.sandbox.stop();
  assert.equal(backend.resets, 0, "the parent still uses it");
  assert.equal(await parent.call("bash", { command: "npm test" }, "b5"), undefined);
  await parent.registered[0].execute("b5", { command: "npm test" }, undefined, undefined, parent.context);
  assert.equal(backend.wrapped.length, 1);
  await parent.permissions.sandbox.stop();
  assert.equal(backend.resets, 1, "taken down by the last");
});

test("macOS, the real package, a child session ending does not cut the parent's network", { skip: realSkip }, async () => {
  const { createServer } = await import("node:http");
  const server = createServer((_request, response) => response.end("local-ok"));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const box = await machine();
  await switchedOn(box);
  const sandbox = { temporary: box.temporary, domains: ["127.0.0.1"] };
  const parent = await startPi(box, { sessionId: "b5-real-parent", sandbox });
  await parent.permissions.sandbox.whenStarted();
  const command = `curl --noproxy '' --max-time 3 -sS http://127.0.0.1:${server.address().port}/read`;
  const run = async (id) => { assert.equal(await parent.call("bash", { command }, id), undefined); return output(await parent.registered[0].execute(id, { command }, undefined, undefined, parent.context)); };
  try {
    assert.match(await run("before"), /local-ok/);
    const child = await startPi(box, { sessionId: "b5-real-child", hasUI: false, mode: "print", sandbox });
    await child.permissions.sandbox.whenStarted();
    await child.fire("session_shutdown");
    assert.match(await run("after"), /local-ok/);
  } finally { await parent.permissions.sandbox.stop(); server.close(); }
});

// The sessions of one process: one owner, the others guests.

test("a cache folder is checked as the sandbox will take it: a link followed by .. cannot open the home folder", async () => {
  const { symlink } = await import("node:fs/promises");
  const { pi, backend, box, saved } = await onPage();
  await mkdir(join(box.home, "cache"), { recursive: true });
  await mkdir(join(box.home, "sub"), { recursive: true });
  await symlink(join(box.home, "sub"), join(box.home, "cache", "link"));
  pi.ui.typed.push("~/cache/link/..");
  await pi.page("", "Sandbox", "Cache folders", "Add a folder");
  assert.match(pi.ui.notices.at(-1).message, /too broad or holds passwords and keys/);
  assert.ok(!(await saved()).writable.includes("~/cache/link/.."));
  // Written by hand: left out.
  const file = box.runtimeDir;
  putSandbox(file, { ...(await saved()), writable: ["~/cache/link/.."] });
  pi.fire("session_start", { reason: "new" });
  await pi.permissions.sandbox.whenStarted();
  assert.equal(await pi.call("bash", { command: "npm test" }, "bf1"), undefined);
  await pi.registered[0].execute("bf1", { command: "npm test" }, undefined, undefined, pi.context);
  assert.ok(!shown(backend.wrapped.at(-1).custom.filesystem.allowWrite).includes(`=${box.home}`));
});

const twoSandboxes = async (backend, box) => {
  const { createSandbox } = await import("../../extensions/permissions/sandbox.ts");
  const options = { closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), register: () => {}, message: () => 0, platform: "darwin", load: async () => backend, temporary: box.temporary };
  return [createSandbox(options), createSandbox(options)];
};

test("a session that starts while the sandbox is being set up waits for it, and does not take over when it fails", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let entered, fail, calls = 0;
  const begun = new Promise((done) => { entered = done; });
  // The first set-up waits until it is made to fail; any later one would fail at once.
  backend.initialize = () => { calls++; if (calls > 1) return Promise.reject(new Error("again")); entered(); return new Promise((_resolve, reject) => { fail = reject; }); };
  const [a, b] = await twoSandboxes(backend, box);
  const first = a.start({ cwd: box.project, sessionId: "bf4-a" });
  await begun;
  const second = b.start({ cwd: box.project, sessionId: "bf4-b" });
  // b reaches the set-up in progress (it reads its file and makes its folder first).
  await settled();
  fail(new Error("synthetic failure"));
  await first;
  await second;
  assert.equal(calls, 1, "the guest waited for the set-up in progress instead of making its own");
  assert.equal(a.state().ready, false);
  assert.equal(b.state().ready, false, "the guest does not take over a sandbox that failed");
  assert.equal(b.state().failure, "synthetic failure");
  await a.stop(); await b.stop();
});

test("a sandbox that cannot start shows no system text; what its package says stays", async () => {
  const { text } = await import("../../extensions/permissions/copy.ts");
  for (const [error, said] of [
    [Object.assign(new Error("EISDIR: illegal operation on a directory, read"), { code: "EISDIR" }), text.sandbox.notStarted],
    [new Error("ripgrep (rg) not found"), "ripgrep (rg) not found"],
  ]) {
    const box = await machine();
    await switchedOn(box);
    const backend = fakeBackend();
    backend.initialize = () => Promise.reject(error);
    const [one, other] = await twoSandboxes(backend, box);
    await one.start({ cwd: box.project, sessionId: "plain" });
    assert.equal(one.state().ready, false);
    assert.equal(one.state().failure, said);
    await one.stop(); await other.stop();
  }
});

test("a session that starts while the last one takes the sandbox down sets it up again after that", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let active = false, release, entered;
  const events = [];
  const resetting = new Promise((done) => { entered = done; });
  backend.initialize = async () => { events.push("initialize"); active = true; };
  backend.reset = async () => { events.push("reset:start"); entered(); await new Promise((done) => { release = done; }); active = false; events.push("reset:end"); };
  const [a, b] = await twoSandboxes(backend, box);
  await a.start({ cwd: box.project, sessionId: "bf4-c" });
  const stopping = a.stop();
  await resetting;
  const starting = b.start({ cwd: box.project, sessionId: "bf4-d" });
  release();
  await stopping;
  await starting;
  assert.deepEqual(events, ["initialize", "reset:start", "reset:end", "initialize"]);
  assert.equal(active, true);
  assert.equal(b.state().ready, true);
  backend.reset = async () => {};
  await b.stop();
});

test("allowed while the command runs ends when the process's commands are done, whoever ran them", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, environment: () => ({ PATH: "" }), run: async () => new Promise((done) => { release = () => done(0); }) };
  const parent = await startPi(box, { sessionId: "bf2-parent", answer: pick("Allow until no sandbox commands are running"), sandbox });
  await parent.permissions.sandbox.whenStarted();
  const child = await startPi(box, { sessionId: "bf2-child", hasUI: false, mode: "print", sandbox });
  await child.permissions.sandbox.whenStarted();
  for (const id of ["one", "two"]) {
    release = undefined;
    assert.equal(await child.call("bash", { command: "npm test" }, id), undefined);
    const running = child.registered[0].execute(id, { command: "npm test" }, undefined, undefined, child.context);
    await until(() => release);
    assert.equal(await backend.initialized[0].ask({ host: "example.org", port: 443 }), true);
    release();
    await running;
  }
  assert.equal(parent.ui.selects.length, 2, "asked for each command");
  await child.permissions.sandbox.stop(); await parent.permissions.sandbox.stop();
});

test("a session that did not set the sandbox up changes no setting of it; a site taken back stays taken back", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 };
  const a = await startPi(box, { sessionId: "bf3-a", sandbox });
  await a.permissions.sandbox.whenStarted();
  await a.permissions.sandbox.update({ add: { domains: ["example.org"] } });
  const b = await startPi(box, { sessionId: "bf3-b", sandbox });
  await b.permissions.sandbox.whenStarted();
  await a.permissions.sandbox.update({ remove: { domains: ["example.org"] } });
  await b.permissions.sandbox.update({ remove: { keep: [] } });
  assert.ok(!backend.updated.at(-1).network.allowedDomains.includes("example.org"));
  assert.deepEqual(readSandbox(box.runtimeDir).domains, []);
  // What the owner gives the sandbox next is what the file holds now, whoever changed it.
  await a.permissions.sandbox.update({ allSites: false });
  assert.ok(!backend.updated.at(-1).network.allowedDomains.includes("example.org"));
  await b.permissions.sandbox.stop(); await a.permissions.sandbox.stop();
});

test("macOS, the real package, a link followed by .. does not open the home folder", { skip: realSkip }, async () => {
  const { symlink } = await import("node:fs/promises");
  const { pi, box } = await realSandbox();
  try {
    await mkdir(join(box.home, "cache"), { recursive: true });
    await mkdir(join(box.home, "sub"), { recursive: true });
    await symlink(join(box.home, "sub"), join(box.home, "cache", "link"));
    const sentinel = join(box.home, "unrelated.txt");
    await writeFile(sentinel, "before\n");
    await writeFile(join(box.project, "touch-home.sh"), `printf 'after\\n' > '${sentinel}'\n`);
    putSandbox(box.runtimeDir, { enabled: true, guided: true, writable: ["~/cache/link/.."] });
    pi.fire("session_start", { reason: "new" });
    await pi.permissions.sandbox.whenStarted();
    const command = "bash touch-home.sh";
    assert.equal(await pi.call("bash", { command }, "bf1-real"), undefined);
    await pi.registered[0].execute("bf1-real", { command }, undefined, undefined, pi.context);
    assert.equal(await readFile(sentinel, "utf8"), "before\n");
  } finally { await pi.permissions.sandbox.stop(); }
});

test("when the owner sets the sandbox up again or leaves, a guest no longer counts on the one it joined", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "" }) };
  const owner = await startPi(box, { sessionId: "bf4-owner", sandbox });
  await owner.permissions.sandbox.whenStarted();
  const guest = await startPi(box, { sessionId: "bf4-guest", hasUI: false, mode: "print", sandbox });
  await guest.permissions.sandbox.whenStarted();
  assert.equal(guest.permissions.sandbox.state().ready, true);
  owner.context.sessionManager.getSessionId = () => "bf4-owner-2";
  owner.fire("session_start", { reason: "new" });
  await owner.permissions.sandbox.whenStarted();
  assert.equal(owner.permissions.sandbox.state().ready, true);
  assert.equal(guest.permissions.sandbox.state().ready, false, "the set-up it joined is gone");
  // Not taken over any more: asked as without the sandbox, and here nobody can be asked.
  assert.equal((await guest.call("bash", { command: "npm test" }, "g1"))?.block, true);
  await owner.permissions.sandbox.stop();
  assert.equal(backend.resets, 2, "the owner took down each of its set-ups; the guest never took anything down");
});

test("once the owner turns the sandbox off, guests take no new call over, while the one running finishes in it", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, environment: () => ({ PATH: "" }), run: async () => new Promise((done) => { release = () => done(0); }) };
  const owner = await startPi(box, { sessionId: "bg1-owner", sandbox });
  await owner.permissions.sandbox.whenStarted();
  const guest = await startPi(box, { sessionId: "bg1-guest", hasUI: false, mode: "print", sandbox });
  await guest.permissions.sandbox.whenStarted();
  assert.equal(await guest.call("bash", { command: "npm test" }, "old"), undefined);
  const running = guest.registered[0].execute("old", { command: "npm test" }, undefined, undefined, guest.context);
  await until(() => release);
  const off = owner.permissions.sandbox.save(false);
  await until(() => !owner.permissions.sandbox.state().ready);
  assert.equal(guest.permissions.sandbox.state().ready, false);
  assert.equal((await guest.call("bash", { command: "npm test" }, "new"))?.block, true, "judged as without the sandbox; nobody to ask here");
  assert.equal(backend.resets, 0, "the running command keeps its sandbox");
  release();
  await running;
  await off;
  assert.equal(backend.resets, 1);
  await guest.permissions.sandbox.stop();
});

test("a site taken back in the file is asked about again, though this session had allowed it always", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 };
  const a = await startPi(box, { sessionId: "bg2-a", answer: pick("Always allow example.org"), sandbox });
  await a.permissions.sandbox.whenStarted();
  const ask = backend.initialized[0].ask;
  assert.equal(await ask({ host: "example.org", port: 443 }), true);
  const b = await startPi(box, { sessionId: "bg2-b", sandbox });
  await b.permissions.sandbox.whenStarted();
  await b.permissions.sandbox.update({ remove: { domains: ["example.org"] } });
  await a.permissions.sandbox.update({ remove: { keep: [] } });
  a.ui.answer = pick("Deny");
  const before = a.ui.selects.length;
  assert.notEqual(await ask({ host: "example.org", port: 443 }), true);
  assert.equal(a.ui.selects.length, before + 1);
  await b.permissions.sandbox.stop(); await a.permissions.sandbox.stop();
});

test("allowing another site always adds it to the file as it is now: a site taken back is not saved again", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 };
  const a = await startPi(box, { sessionId: "bg2-c", answer: pick("Always allow"), sandbox });
  await a.permissions.sandbox.whenStarted();
  await a.permissions.sandbox.update({ add: { domains: ["example.org"] } });
  const b = await startPi(box, { sessionId: "bg2-d", sandbox });
  await b.permissions.sandbox.whenStarted();
  await b.permissions.sandbox.update({ remove: { domains: ["example.org"] } });
  assert.equal(await backend.initialized[0].ask({ host: "example.net", port: 443 }), true);
  assert.deepEqual(readSandbox(box.runtimeDir).domains, ["example.net"]);
  await b.permissions.sandbox.stop(); await a.permissions.sandbox.stop();
});

test("review BG (kept): guests starting together wait for one set-up, sites are asked by the owner, and a call taken over is not run once the owner has gone", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 };
  const owner = await startPi(box, { sessionId: "bgk-owner", answer: pick("Allow for this session"), sandbox });
  await owner.permissions.sandbox.whenStarted();
  const guests = await Promise.all([0, 1, 2, 3].map((index) => startPi(box, { sessionId: `bgk-guest-${index}`, answer: pick("Deny"), sandbox })));
  await Promise.all(guests.map((guest) => guest.permissions.sandbox.whenStarted()));
  assert.equal(backend.initialized.length, 1);
  assert.ok(guests.every((guest) => guest.permissions.sandbox.state().ready));
  assert.equal(await backend.initialized[0].ask({ host: "example.org", port: 443 }), true);
  assert.equal(owner.ui.selects.length, 1);
  assert.ok(guests.every((guest) => guest.ui.selects.length === 0));
  assert.equal(await guests[0].call("bash", { command: "npm test" }, "pending"), undefined);
  await owner.permissions.sandbox.stop();
  assert.ok(guests.every((guest) => !guest.permissions.sandbox.state().ready));
  await assert.rejects(() => guests[0].registered[0].execute("pending", { command: "npm test" }, undefined, undefined, guests[0].context));
  await Promise.all(guests.map((guest) => guest.permissions.sandbox.stop()));
  assert.equal(backend.resets, 1);
});

test("what another session changed in the file holds for this one's next call: a variable let in, a cache, a command run outside", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const runs = [];
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async (_wrapped, _cwd, env) => { runs.push(env); return 0; }, environment: () => ({ PATH: "", GH_TOKEN: TOKEN }) };
  const a = await startPi(box, { sessionId: "bgc-a", sandbox });
  await a.permissions.sandbox.whenStarted();
  await a.permissions.sandbox.update({ add: { keep: ["GH_TOKEN"], writable: ["~/.npm"], outside: ["echo"] } });
  const b = await startPi(box, { sessionId: "bgc-b", hasUI: false, mode: "print", sandbox });
  await b.permissions.sandbox.whenStarted();
  // a takes them back.
  await settled();
  await a.permissions.sandbox.update({ remove: { keep: ["GH_TOKEN"], writable: ["~/.npm"], outside: ["echo"] } });
  assert.deepEqual([b.permissions.sandbox.settings().keep, b.permissions.sandbox.settings().outside], [[], []], "b's page shows the file as it is");
  assert.equal(await b.call("bash", { command: "npm test" }, "c1"), undefined);
  await b.registered[0].execute("c1", { command: "npm test" }, undefined, undefined, b.context);
  assert.equal(runs.at(-1).GH_TOKEN, undefined, "the variable is kept out again");
  assert.ok(!shown(backend.wrapped.at(-1).custom.filesystem.allowWrite).some((entry) => entry.endsWith("/.npm")), "the cache is not writable any more");
  const wrapped = backend.wrapped.length;
  assert.equal(await b.call("bash", { command: "echo hi" }, "c2"), undefined);
  await b.registered[0].execute("c2", { command: "echo hi" }, undefined, undefined, b.context);
  assert.equal(backend.wrapped.length, wrapped + 1, "echo runs in the sandbox again");
  await b.permissions.sandbox.stop(); await a.permissions.sandbox.stop();
});

// Review BH: the user's file is the only source of the sandbox's settings. A file gone or unreadable gives
// nothing beyond what the sandbox allows without settings; the running sandbox follows the file before each command.
const settingsFile = (box) => layoutOf(box.runtimeDir).snapshot;
/** The saved settings as text, with the sandbox's part in place of what is there. */
const withSandbox = (box, sandbox) => { const { format: _format, ...saved } = readSettings(box.runtimeDir); return settingsText({ format: 1, ...saved, sandbox }); };
const replaceFile = async (box, content, time) => {
  const { rename, utimes } = await import("node:fs/promises");
  const next = `${settingsFile(box)}.next`;
  await writeFile(next, content);
  if (time) await utimes(next, time, time);
  await rename(next, settingsFile(box));
};

test("a settings file removed or broken gives no cache, no command outside: what it granted is not kept", async () => {
  for (const damage of ["removed", "broken"]) {
    const box = await machine();
    await switchedOn(box);
    putSandbox(box.runtimeDir, { enabled: true, writable: ["~/.npm"], outside: ["echo"] });
    const backend = fakeBackend();
    const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "" }) };
    const pi = await startPi(box, { sessionId: `bh1-${damage}`, sandbox });
    await pi.permissions.sandbox.whenStarted();
    assert.deepEqual(pi.permissions.sandbox.settings().outside, ["echo"]);
    if (damage === "removed") { const { rm } = await import("node:fs/promises"); await rm(settingsFile(box)); }
    else await writeFile(settingsFile(box), "{bad");
    assert.deepEqual([pi.permissions.sandbox.settings().outside ?? [], pi.permissions.sandbox.settings().writable ?? []], [[], []], damage);
    // Saved settings that cannot be used pause every call that needs a decision; the sandbox keeps running.
    assert.match((await pi.call("bash", { command: "echo hi" }, "c1"))?.reason ?? "", /saved permission settings/, damage);
    await pi.registered[0].execute("c1", { command: "echo hi" }, undefined, undefined, pi.context);
    assert.equal(backend.wrapped.length, 1, `${damage}: echo runs in the sandbox`);
    assert.ok(!shown(backend.wrapped[0].custom.filesystem.allowWrite).some((entry) => entry.endsWith("/.npm")), `${damage}: the cache is not writable`);
    // The switch stays as this session started it: the sandbox goes on running, without the extras.
    assert.equal(pi.permissions.sandbox.state().ready, true);
    assert.equal(pi.ui.notices.filter((notice) => /saved permission settings/.test(notice.message)).length, 1, `${damage}: the user is told once`);
    await pi.permissions.sandbox.stop();
  }
});

test("a broken settings file is not written over: a change is refused with the reason, an allowed site holds for the session", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 };
  const pi = await startPi(box, { sessionId: "bh1-save", answer: pick("Always allow example.org"), sandbox });
  await pi.permissions.sandbox.whenStarted();
  await writeFile(settingsFile(box), "{bad");
  const told = () => pi.ui.notices.filter((notice) => /saved permission settings/.test(notice.message)).length;
  pi.permissions.rules.checkStale(true);
  assert.equal(pi.permissions.sandbox.state().broken, true);
  assert.equal(told(), 1, "told when found");
  assert.equal(await pi.permissions.sandbox.update({ add: { outside: ["docker"] } }), "not-saved");
  assert.equal(await pi.permissions.sandbox.update({ add: { outside: ["podman"] } }), "not-saved");
  assert.equal(await readFile(settingsFile(box), "utf8"), "{bad");
  assert.equal(told(), 1, "once: the page offers the way back");
  const ask = backend.initialized[0].ask;
  assert.equal(await ask({ host: "example.org", port: 443 }), true);
  assert.equal(await readFile(settingsFile(box), "utf8"), "{bad", "the file is left as the user wrote it");
  const asked = pi.ui.selects.length;
  assert.equal(await ask({ host: "example.org", port: 443 }), true, "it holds for this session");
  assert.equal(pi.ui.selects.length, asked);
  await pi.permissions.sandbox.stop();
});

test("a site and the SSH agent taken back in the file are taken from the running sandbox before the next command, a guest's too", async () => {
  const box = await machine();
  await switchedOn(box);
  putSandbox(box.runtimeDir, { enabled: true, domains: ["example.org"], sshAgent: true });
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "", SSH_AUTH_SOCK: "/tmp/bh2-agent.sock" }) };
  const a = await startPi(box, { sessionId: "bh2-a", sandbox });
  await a.permissions.sandbox.whenStarted();
  const network = (config) => ({ sites: config.network.allowedDomains.includes("example.org"), socket: (config.network.allowUnixSockets ?? []).includes("/tmp/bh2-agent.sock") });
  assert.deepEqual(network(backend.initialized[0].config), { sites: true, socket: true });
  const b = await startPi(box, { sessionId: "bh2-b", hasUI: false, mode: "print", sandbox });
  await b.permissions.sandbox.whenStarted();
  // Changed by hand, not through a page.
  await replaceFile(box, withSandbox(box, { enabled: true, domains: [], sshAgent: false }));
  assert.equal(await b.call("bash", { command: "npm test" }, "c1"), undefined);
  await b.registered[0].execute("c1", { command: "npm test" }, undefined, undefined, b.context);
  assert.ok(backend.updated.length >= 1, "the running sandbox was given the file's settings");
  assert.deepEqual(network(backend.updated.at(-1)), { sites: false, socket: false });
  // Unchanged, the sandbox is left as it is.
  const updates = backend.updated.length;
  assert.equal(await a.call("bash", { command: "npm test" }, "c2"), undefined);
  await a.registered[0].execute("c2", { command: "npm test" }, undefined, undefined, a.context);
  assert.equal(backend.updated.length, updates);
  await b.permissions.sandbox.stop(); await a.permissions.sandbox.stop();
});

test("a file replaced by one of the same size and time is still read as it is", async () => {
  const box = await machine();
  await switchedOn(box);
  const time = new Date("2026-10-20T00:00:00Z");
  await replaceFile(box, withSandbox(box, { enabled: true, writable: ["~/.npm"], outside: ["echo"] }), time);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 };
  const pi = await startPi(box, { sessionId: "bh3", sandbox });
  await pi.permissions.sandbox.whenStarted();
  assert.deepEqual(pi.permissions.sandbox.settings().outside, ["echo"]);
  await replaceFile(box, withSandbox(box, { enabled: true, writable: ["~/.xyz"], outside: ["true"] }), time);
  assert.deepEqual([pi.permissions.sandbox.settings().outside, pi.permissions.sandbox.settings().writable], [["true"], ["~/.xyz"]]);
  await pi.permissions.sandbox.stop();
});

test("review BH, the class: two sessions saving at once both keep their change, and the file stays readable", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 };
  const a = await startPi(box, { sessionId: "bhc-a", sandbox });
  await a.permissions.sandbox.whenStarted();
  const b = await startPi(box, { sessionId: "bhc-b", sandbox });
  await b.permissions.sandbox.whenStarted();
  assert.deepEqual(await Promise.all([a.permissions.sandbox.update({ add: { outside: ["docker"] } }), b.permissions.sandbox.update({ add: { keep: ["GH_TOKEN"] } })]), ["saved", "saved"]);
  const saved = readSandbox(box.runtimeDir);
  assert.deepEqual([saved.outside, saved.keep], [["docker"], ["GH_TOKEN"]]);
  await b.permissions.sandbox.stop(); await a.permissions.sandbox.stop();
});

test("saving another setting keeps this session's switch, as the sandbox runs; only saving the switch changes it", async () => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 };
  const pi = await startPi(box, { sessionId: "bi1", sandbox });
  await pi.permissions.sandbox.whenStarted();
  await replaceFile(box, withSandbox(box, { enabled: false }));
  assert.equal(await pi.permissions.sandbox.update({ remove: { keep: [] } }), "saved");
  const { enabled, ready } = pi.permissions.sandbox.state();
  assert.deepEqual({ enabled, ready }, { enabled: true, ready: true });
  assert.equal(readSandbox(box.runtimeDir).enabled, false, "the file keeps what was saved in it");
  assert.equal(await pi.permissions.sandbox.save(false), true);
  assert.deepEqual([pi.permissions.sandbox.state().enabled, pi.permissions.sandbox.state().ready], [false, false]);
  await pi.permissions.sandbox.stop();
});

// Seventh A/B run, 2c: a subagent's curl reached a site not on the list, with no question. Pi copies its tools when it
// prepares a request, and a session prompted at once (a subagent, `pi -p`) prepared its first one before this extension
// registered its bash: the gate saw this bash, Pi ran its own, outside the sandbox.
test("this bash is the one the turn runs from the start, so switched on mid-turn the sandbox takes the turn's calls over at once", async () => {
  const box = await machine();
  await trusting(box);
  const backend = fakeBackend();
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 };
  const pi = await startPi(box, { sessionId: "r7-turn", sandbox, answer: (_title, options) => options.find((option) => option.startsWith("Allow once")) });
  assert.equal(pi.registered.length, 1, "switched off: this bash all the same, running commands as Pi's own does");
  await pi.fire("turn_start", { turnIndex: 0 });
  // Switched on while the model's reply is under way: the reply already runs this bash.
  assert.equal(await pi.permissions.sandbox.save(true), true);
  assert.equal(pi.permissions.sandbox.state().ready, true);
  assert.equal(await pi.bash("npm test"), undefined);
  assert.equal(pi.ui.selects.length, 0, "taken over by the sandbox");
  assert.equal(lastLog(pi).by, "sandbox");
  await pi.permissions.sandbox.stop();
});

test("the bash is registered in session_start before anything waits, not as the extension loads, switch on or off", async () => {
  const backend = fakeBackend();
  const on = await machine();
  await switchedOn(on);
  const pi = await startPi(on, { sessionId: "r7-load", sandbox: { load: async () => backend, platform: "darwin", temporary: on.temporary, run: async () => 0 } });
  // Pi awaits session_start before its first request; the factory reads no file.
  assert.equal(pi.bashAtStart, "builtin", "nothing at load");
  assert.equal(pi.bashAfterStart, "local", "registered when session_start returns");
  await pi.permissions.sandbox.whenStarted();
  assert.equal(pi.registered.length, 1, "registered once");
  assert.equal(await pi.bash("npm test"), undefined);
  await pi.permissions.sandbox.stop();
  const off = await machine();
  await trusting(off);
  const plain = await startPi(off, { sessionId: "r7-load-off", sandbox: { load: async () => backend, platform: "darwin", temporary: off.temporary, run: async () => 0 } });
  assert.equal(plain.bashAtStart, "builtin");
  assert.equal(plain.bashAfterStart, "local");
  assert.equal(plain.registered.length, 1);
});

test("macOS, real Pi and the real package: a session prompted at once runs its first reply's bash in the sandbox", { skip: realSkip }, async () => {
  const { createServer } = await import("node:http");
  const { realpath } = await import("node:fs/promises");
  const pi = await import("@earendil-works/pi-coding-agent");
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-ai");
  const seen = [];
  const server = createServer((request, response) => { seen.push(request.method); response.end("reached"); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const root = await realpath(await temporary("plp-run7-"));
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  await mkdir(project, { recursive: true });
  writeSettings(join(agentDir, "pi-lot-pack"), { level: "balanced", rules: { directories: [{ path: project, access: "read-and-change" }] }, sandbox: { enabled: true } });
  const command = `curl --noproxy '' --max-time 5 -sS http://127.0.0.1:${server.address().port}/x`;
  const model = fauxProvider({ provider: "faux-run7", models: [{ id: "m" }] });
  model.setResponses([fauxAssistantMessage([fauxToolCall("bash", { command })], { stopReason: "toolUse" }), fauxAssistantMessage("done")]);
  // The extension finds its folder through Pi's agent folder, as Pi loads it.
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  let session;
  try {
    const modelRuntime = await pi.ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: null, refreshOnCreate: false });
    modelRuntime.registerNativeProvider(model.provider);
    const settingsManager = pi.SettingsManager.create(project, agentDir);
    const loader = new pi.DefaultResourceLoader({ cwd: project, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: [OWN_ENTRY] });
    await loader.reload();
    ({ session } = await pi.createAgentSession({ cwd: project, agentDir, modelRuntime, model: model.getModel(), resourceLoader: loader, settingsManager, sessionManager: pi.SessionManager.inMemory(project), sessionStartEvent: { type: "session_start", reason: "startup" } }));
    await session.bindExtensions({ mode: "print" });
    const results = [];
    session.subscribe((event) => { if (event.type === "tool_execution_end") results.push(output(event.result)); });
    // At once, as pi-subagents prompts a child.
    await session.prompt("go");
    assert.deepEqual(seen, [], "the site was not reached");
    assert.match(results.join(""), /not on the sandbox's list of sites/);
  } finally {
    if (session) { await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }); session.dispose(); }
    if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before;
    server.close();
  }
});

// A no to the model's request to run outside the sandbox means "stay in it": the sandbox goes on.
test("a no to running a command outside the sandbox does not pause it; a no to anything else still does", async () => {
  const { pi } = await trial();
  pi.ui.answer = (_title, options) => options.find((option) => option === "Deny");
  const denied = await pi.call("bash", { command: "git ls-remote --heads origin", outsideSandbox: true });
  assert.equal(denied?.block, true);
  assert.equal(pi.permissions.sandbox.state().paused, false);
  const asked = pi.ui.selects.length;
  assert.equal(await pi.bash("npm test"), undefined, "taken over as before");
  assert.equal(pi.ui.selects.length, asked);
  assert.equal(lastLog(pi).by, "sandbox");
  assert.equal((await pi.bash("git push"))?.block, true);
  assert.equal(pi.permissions.sandbox.state().paused, true, "a no to a push pauses it, as before");
});

// Pi stopped the call while its question, or the box for a note, was open: nobody said no.
test("a question that ends because Pi stopped the call does not pause the sandbox; one the user leaves does", async () => {
  for (const [how, ended] of [["the question", "Allow once"], ["the box for a note", "Allow once, and add a note…"]]) {
    const { pi } = await trial();
    const stop = new AbortController();
    pi.context.signal = stop.signal;
    pi.ui.answer = (_title, options) => { if (ended === "Allow once") { stop.abort(); return undefined; } return options.find((option) => option === ended); };
    pi.ui.input = async () => { stop.abort(); return undefined; };
    assert.equal((await pi.bash("git push"))?.block, true, how);
    assert.equal(lastLog(pi).answer, "cancel", how);
    assert.equal(pi.permissions.sandbox.state().paused, false, how);
  }
  const { pi } = await trial();
  pi.ui.answer = () => undefined;
  assert.equal((await pi.bash("git push"))?.block, true);
  assert.equal(pi.permissions.sandbox.state().paused, true);
});

// Review of 2c (Astra): Pi runs a call another tool made (codemode) with the tools as they are when it is made, not as
// they were copied for the turn's request; such a call is judged on the bash Pi has now.
test("a call made by another tool runs the bash Pi has now: switched on mid-turn, it goes into the sandbox, and an allowed request to run outside runs outside", async () => {
  const box = await machine();
  await trusting(box);
  const backend = fakeBackend();
  const runs = [];
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async (wrapped) => { runs.push(wrapped); return 0; } };
  const pi = await startPi(box, { sessionId: "r7-nested", sandbox, answer: (_title, options) => options.find((option) => option.startsWith("Allow once")) });
  await pi.fire("turn_start", { turnIndex: 0 });
  assert.equal(await pi.permissions.sandbox.save(true), true);
  const nested = { parentToolCallId: "codemode-1" };
  assert.equal(await pi.call("bash", { command: "npm test" }, "codemode-1/1", nested), undefined);
  assert.equal(pi.ui.selects.length, 0, "taken over by the sandbox, not asked");
  assert.equal(lastLog(pi).by, "sandbox");
  assert.equal(await pi.call("bash", { command: "make build", outsideSandbox: true }, "codemode-1/2", nested), undefined);
  assert.equal(pi.ui.selects.length, 1);
  assert.match(pi.ui.selects[0].title, /outside the sandbox/);
  // Run as allowed; the mark goes with the call, so a harmless command stands in for it here.
  await pi.registered[0].execute("codemode-1/2", { command: "true", outsideSandbox: true }, undefined, undefined, pi.context);
  assert.equal(backend.wrapped.length, 0, "allowed to run outside: not wrapped");
  // The model's own call in this turn runs this bash too, registered before the turn: into the sandbox.
  assert.equal(await pi.bash("npm run lint"), undefined);
  assert.equal(pi.ui.selects.length, 1, "taken over by the sandbox");
  await pi.permissions.sandbox.stop();
});

test("in the terminal a site is asked about as every other question: a title, the commands running, and Esc as no", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  const running = new Promise((done) => { release = done; });
  const pi = await startPi(box, { mode: "tui", answer: (_title, options) => options[0], sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => { await running; return 0; } } });
  await pi.permissions.sandbox.whenStarted();
  let screen;
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {}, terminal: { rows: 24 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    screen = component.render(80).map((line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, ""));
    component.handleInput("\x1b");
  });
  assert.equal(await pi.bash("curl -sI https://example.org"), undefined);
  const call = pi.registered[0].execute("call-1", { command: "curl -sI https://example.org" }, undefined, undefined, pi.context);
  await settled();
  const answer = await backend.initialized[0].ask({ host: "example.org", port: 443 });
  release();
  await call;
  assert.equal(answer.allow, false, "Esc is no");
  const text = screen.join("\n");
  assert.match(text, /Pi wants to reach example\.org from the sandbox/);
  assert.match(text, /curl -sI https:\/\/example\.org/, "the command that wants it");
  assert.match(text.replace(/\s+/g, " "), /With the first option, any command in this sandbox can reach this site until no commands are running\./);
  assert.match(text, /deny/, "Esc says what it does");
  assert.match(text, /tab allow, add a note/, "Tab adds a note to the yes for the commands running");
});

/** A site question in the terminal answered by `keys`, while two commands run: what the model is sent, and when. */
async function siteNoted(...keys) {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const releases = [];
  const run = () => new Promise((done) => { releases.push(() => done(0)); });
  const pi = await startPi(box, { mode: "tui", answer: (_title, options) => options[0], sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run } });
  await pi.permissions.sandbox.whenStarted();
  const screens = [];
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const view = factory({ requestRender() {}, terminal: { rows: 30 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    for (const key of keys) { view.handleInput(key); screens.push(view.render(80).map((line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "")).join("\n")); }
  });
  assert.equal(await pi.bash("curl -sI https://example.org"), undefined);
  assert.equal(await pi.bash("npm test"), undefined);
  const calls = [pi.registered[0].execute("call-1", { command: "curl -sI https://example.org" }, undefined, undefined, pi.context), pi.registered[0].execute("call-2", { command: "npm test" }, undefined, undefined, pi.context)];
  await until(() => releases.length === 2);
  const answer = await backend.initialized[0].ask({ host: "example.org", port: 443 });
  return { pi, answer, screens, finish: async () => { for (const release of releases) release(); await Promise.all(calls); } };
}

test("a note with a yes to a site goes to the model once, after the first of the commands it was for has run", async () => {
  const { pi, answer, screens, finish } = await siteNoted("\t", "\x1b[200~use the mirror next time\x1b[201~", "\r");
  assert.equal(answer, true);
  assert.match(screens[0], /The command continues as it is\. Pi reads your note afterward\./);
  assert.match(screens[0], /enter allow/);
  await finish();
  assert.deepEqual(pi.sent, [], "not while the commands run");
  pi.fire("tool_result", { toolName: "bash", toolCallId: "call-1", isError: false, content: [] });
  pi.fire("tool_result", { toolName: "bash", toolCallId: "call-2", isError: false, content: [] });
  assert.equal(pi.sent.length, 1, "one note for both commands");
  assert.equal(pi.sent[0].content, "The user allowed example.org for these commands in the sandbox and added a note:\ncurl -sI https://example.org\nnpm test\n\nuse the mirror next time");
  assert.deepEqual(pi.sent[0].details, { about: ["example.org", "curl -sI https://example.org", "npm test"], note: "use the mirror next time" }, "the chat shows the site, the commands and the note");
  assert.equal(pi.permissions.sandbox.state().paused, false);
  await pi.permissions.sandbox.stop();
});

test("a reason with a no to a site goes to the model, and the sandbox pauses as with a plain no", async () => {
  const down = "\x1b[B";
  const { pi, answer, screens, finish } = await siteNoted(down, down, down, "\t", "\x1b[200~use the local copy\x1b[201~", "\r");
  assert.equal(answer.allow, false);
  assert.match(screens[2], /tab deny, tell Pi why/);
  assert.match(screens[3], /The command cannot reach the site\. Pi reads your reason afterward\./);
  assert.match(screens[3], /enter deny/);
  assert.equal(pi.permissions.sandbox.state().paused, true);
  await finish();
  pi.fire("tool_result", { toolName: "bash", toolCallId: "call-2", isError: false, content: [] });
  assert.equal(pi.sent.length, 1);
  assert.match(pi.sent[0].content, /^The user did not allow example\.org for these commands in the sandbox and gave a reason:\ncurl -sI https:\/\/example\.org\nnpm test\n\nuse the local copy$/);
  assert.equal(pi.permissions.log.recent().at(-1).answer, "no");
  await pi.permissions.sandbox.stop();
});

/** Keys for a site question in the terminal; each open question takes the next set. */
function keysFor(pi, ...answers) {
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const view = factory({ requestRender() {}, terminal: { rows: 30 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    for (const key of answers.shift() ?? ["\x1b"]) view.handleInput(key);
  });
}
const NOTE_KEYS = (note) => ["\t", `\x1b[200~${note}\x1b[201~`, "\r"];

test("a note about a site for a command of another session of this process goes to that session", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  const running = new Promise((done) => { release = done; });
  const sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => { await running; return 0; }, environment: () => ({ PATH: "" }) };
  const parent = await startPi(box, { sessionId: "note-parent", mode: "tui", sandbox });
  await parent.permissions.sandbox.whenStarted();
  const child = await startPi(box, { sessionId: "note-child", hasUI: false, mode: "print", sandbox });
  await child.permissions.sandbox.whenStarted();
  keysFor(parent, NOTE_KEYS("from the parent"));
  assert.equal(await child.call("bash", { command: "curl -sI https://example.org" }, "child-1"), undefined);
  const call = child.registered[0].execute("child-1", { command: "curl -sI https://example.org" }, undefined, undefined, child.context);
  await settled();
  assert.equal(await backend.initialized[0].ask({ host: "example.org", port: 443 }), true);
  release();
  await call;
  child.fire("tool_result", { toolName: "bash", toolCallId: "child-1", isError: false, content: [] });
  assert.equal(child.sent.length, 1, "the session whose command it was is told");
  assert.match(child.sent[0].content, /^The user allowed example\.org for this command in the sandbox and added a note: curl -sI https:\/\/example\.org\n\nfrom the parent$/);
  assert.deepEqual(parent.sent, []);
  await child.permissions.sandbox.stop();
  await parent.permissions.sandbox.stop();
});

test("a call keeps every note it was given: its own question's and each site's", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  const running = new Promise((done) => { release = done; });
  const pi = await startPi(box, { mode: "tui", sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => { await running; return 0; } } });
  await pi.permissions.sandbox.whenStarted();
  keysFor(pi, NOTE_KEYS("first site"), ["\x1b[B", "\x1b[B", "\x1b[B", ...NOTE_KEYS("not the second")]);
  assert.equal(await pi.bash("curl -sI https://a.example && curl -sI https://b.example"), undefined);
  const call = pi.registered[0].execute("call-1", { command: "curl -sI https://a.example && curl -sI https://b.example" }, undefined, undefined, pi.context);
  await settled();
  assert.equal(await backend.initialized[0].ask({ host: "a.example", port: 443 }), true);
  assert.equal((await backend.initialized[0].ask({ host: "b.example", port: 443 })).allow, false);
  release();
  await call;
  pi.fire("tool_result", { toolName: "bash", toolCallId: "call-1", isError: false, content: [] });
  assert.deepEqual(pi.sent.map((message) => message.details.note), ["first site", "not the second"]);
  await pi.permissions.sandbox.stop();
});

test("a note about a site goes with the commands running when it is answered; with none, at once", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const releases = new Map();
  const run = (wrapped) => new Promise((done) => { releases.set(wrapped.includes("first") ? "first" : "second", () => done(0)); });
  const pi = await startPi(box, { mode: "tui", sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run } });
  await pi.permissions.sandbox.whenStarted();
  // The question waits for keys until the first command has ended and a second runs.
  let answer;
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const view = factory({ requestRender() {}, terminal: { rows: 30 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    answer = (keys) => { for (const key of keys) view.handleInput(key); };
  });
  for (const [id, command] of [["c1", "echo first"], ["c2", "echo second"]]) assert.equal(await pi.bash(command), undefined);
  const first = pi.registered[0].execute("c1", { command: "echo first" }, undefined, undefined, pi.context);
  await until(() => releases.has("first"));
  const asked = backend.initialized[0].ask({ host: "example.org", port: 443 });
  await until(() => answer !== undefined);
  const second = pi.registered[0].execute("c2", { command: "echo second" }, undefined, undefined, pi.context);
  await until(() => releases.has("second"));
  releases.get("first")();
  await first;
  pi.fire("tool_result", { toolName: "bash", toolCallId: "c1", isError: false, content: [] });
  answer(NOTE_KEYS("for what runs now"));
  assert.equal(await asked, true);
  assert.deepEqual(pi.sent, [], "kept for the command still running");
  releases.get("second")();
  await second;
  pi.fire("tool_result", { toolName: "bash", toolCallId: "c2", isError: false, content: [] });
  assert.equal(pi.sent.length, 1);
  assert.match(pi.sent[0].content, /for this command in the sandbox and added a note: echo second\n\nfor what runs now$/);
  // Asked with no command running: sent at once.
  keysFor(pi, NOTE_KEYS("nothing runs"));
  assert.equal(await backend.initialized[0].ask({ host: "other.example", port: 443 }), true);
  assert.equal(pi.sent.length, 2);
  assert.equal(pi.sent[1].content, "The user allowed other.example in the sandbox and added a note.\n\nnothing runs");
  await pi.permissions.sandbox.stop();
});

test("a command that another copy of this extension started: shown, the answer holds, and its note is sent at once", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { coordinatorOf } = await import("../../src/permissions/sandbox/coordinator.ts");
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  const pi = await startPi(box, { mode: "tui", sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0 } });
  await pi.permissions.sandbox.whenStarted();
  let screen = "";
  pi.ui.custom = (factory) => new Promise((resolve) => {
    const view = factory({ requestRender() {}, terminal: { rows: 30 } }, { fg: (_color, text) => text, bold: (text) => text }, {}, resolve);
    screen = view.render(80).join("\n");
    for (const key of NOTE_KEYS("from another copy")) view.handleInput(key);
  });
  // As an older copy records a command: the same coordinator, no keeper.
  const coordinator = coordinatorOf(backend);
  coordinator.commandStarted("older-copy", "make deploy", { sites: new Set(), blockedSites: new Set() });
  try {
    assert.equal(await backend.initialized[0].ask({ host: "example.org", port: 443 }), true, "the yes holds");
  } finally { coordinator.commandEnded("older-copy"); }
  assert.match(screen, /make deploy/);
  assert.equal(pi.sent.length, 1, "sent at once, in the session that was asked");
  assert.match(pi.sent[0].content, /for this command in the sandbox and added a note: make deploy\n\nfrom another copy$/);
  await pi.permissions.sandbox.stop();
});

test("a site's options that last take no note, and Tab with nothing typed is the plain answer", async () => {
  const { pi, answer, screens, finish } = await siteNoted("\x1b[B", "\t", "\x1b[A", "\t", "\r");
  assert.equal(answer, true);
  assert.doesNotMatch(screens[1], /tab |Pi reads your/, "for the session: no Tab");
  await finish();
  pi.fire("tool_result", { toolName: "bash", toolCallId: "call-1", isError: false, content: [] });
  assert.deepEqual(pi.sent, []);
  await pi.permissions.sandbox.stop();
});

test("the first no that pauses the sandbox says what that means, once", async () => {
  const { pi, backend } = await trial();
  pi.ui.answer = pick("Deny");
  await backend.initialized[0].ask({ host: "example.org", port: 443 });
  const said = () => pi.ui.notices.filter((notice) => /The sandbox is paused until your next message/.test(notice.message)).length;
  assert.equal(said(), 1);
  pi.ui.answer = (_title, options) => options.find((option) => option === "Deny");
  await pi.bash("rm -rf src");
  assert.equal(said(), 1, "not again while it is paused");
});

test("a variable kept out only for its random-looking value is not asked about; the last question says why turn the sandbox on", async () => {
  // A tool's own state, whatever its name: kept out of the sandbox all the same, by the value alone.
  const state = "eAFrXpyfk7NgYlJxfkpqbo5eQWZeXrGukb6hgaGxuZm5iampcWpRZnJGYlZeSl5ycqmVlZGBYUMDQwMDAyMDJiZmhqZG5mZmZsbmpkYGhgaGJoaGRqbGxkYm";
  const { filterEnvironment } = await import("../../src/permissions/sandbox/environment.ts");
  assert.deepEqual(filterEnvironment({ BUILD_STATE: state }, { cwd: "" }).removed, ["BUILD_STATE"]);
  const { pi } = await guideTrial({ environment: () => ({ PATH: "/usr/bin", GH_TOKEN: TOKEN, BUILD_STATE: state, __MISE_DIFF: "eAFrXpyfk7NgYlJxfkpqbo5eQWZeXrGukb6hgaGxuZm5iampcWpRZnJGYlZeSl5ycqmVlZGBYUMDQwMDAyMDJiZmhqZG5mZmZsbmpkYGhgaGJoaGRqbGxkYmlibGlpZGJkZGJgbGBoYGRgaGJoaGRgZGBkYGhgYGBoYGRgZG" }) });
  await pi.page("", "Sandbox", "Yes", "Hide it", "Turn it on");
  const variables = pi.ui.selects.find((shown) => /Should commands in the sandbox see it\?/.test(shown.title));
  assert.match(variables.title, /GH_TOKEN/);
  assert.doesNotMatch(variables.title, /__MISE_DIFF|BUILD_STATE/);
  const confirm = pi.ui.selects.find((shown) => /^Turn the sandbox on\?/.test(shown.title));
  assert.equal(confirm.title.split("\n")[1], "Most commands then run in the sandbox without asking, so Pi asks you much less.");
});

test("the model's reason for running outside the sandbox is shown as its own words, on one line", async () => {
  const { pi } = await outsideTrial();
  const tool = pi.registered[0];
  assert.equal(tool.parameters.properties.outsideReason.type, "string");
  assert.equal(await pi.call("bash", { command: "make build", outsideSandbox: true, outsideReason: "The build writes\nto ~/Library/Caches." }, "call-r"), undefined);
  const title = pi.ui.selects[0].title;
  assert.match(title, /^Pi wants to run a command outside the sandbox/);
  assert.ok(title.split("\n").includes("Pi says: The build writes to ~/Library/Caches."), title);
  const event = { prompt: "x", systemPrompt: "", systemPromptOptions: { cwd: pi.context.cwd, sections: {} } };
  await pi.fire("before_agent_start", event);
  assert.match(event.systemPromptOptions.sections.sandbox, /outsideReason/);
  // Without it, no line; a call that asked nothing gets none either.
  assert.equal(await pi.call("bash", { command: "make test", outsideSandbox: true }), undefined);
  assert.doesNotMatch(pi.ui.selects[1].title, /Pi says/);
});

// The timers are the test's: the question stays open for 300 ms by them, longer than the command's limit.
test("a command's time limit does not run while the user is asked about a site it waits on; without a question it ends the command as Pi does", async (t) => {
  const box = await machine();
  await switchedOn(box);
  const backend = fakeBackend();
  let release;
  // As Pi's own shell does: a limit it is given ends the command, counted from its start.
  const run = (_wrapped, _cwd, _env, options) => new Promise((done, fail) => {
    release = () => done(0);
    options.signal?.addEventListener("abort", () => fail(new Error("aborted")), { once: true });
  });
  let answer;
  const slow = (_title, options) => new Promise((done) => { answer = () => done(options[0]); });
  const pi = await startPi(box, { answer: slow, sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run } });
  await pi.permissions.sandbox.whenStarted();
  assert.equal(await pi.bash("curl -sI https://example.org"), undefined);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  /** Lets the test's timers run until `promise` settles: what the extension waits for after a command ends, too. */
  const passing = async (promise) => {
    let over = false;
    promise.then(() => { over = true; }, () => { over = true; });
    while (!over) { await settled(); t.mock.timers.tick(50); }
    return promise;
  };
  const call = pi.registered[0].execute("call-1", { command: "curl -sI https://example.org", timeout: 0.1 }, undefined, undefined, pi.context);
  await settled();
  const asked = backend.initialized[0].ask({ host: "example.org", port: 443 });
  await until(() => answer, "the question is open");
  t.mock.timers.tick(300);
  answer();
  assert.equal(await asked, true, "answered after 300 ms, longer than the limit");
  await settled();
  release();
  assert.match(output(await passing(call)), /^(?!.*timed out)/s);
  // No question: the limit ends it, and Pi says it timed out.
  pi.ui.answer = (_title, options) => options[0];
  const limited = pi.registered[0].execute("call-2", { command: "sleep 1", timeout: 0.05 }, undefined, undefined, pi.context);
  await assert.rejects(passing(limited), /timed out after 0\.05 seconds/);
});

// Saved settings whose sandbox part holds something this version cannot read are
// not used at all. Nothing of them is granted, a save does not write over them, and the file is left as it is.
test("a sandbox part that cannot be read, a blank entry too, is not used in part and is not written over", async () => {
  const { createSandbox } = await import("../../extensions/permissions/sandbox.ts");
  for (const part of [{ enabled: false, domains: [5, "a.example"], allSites: "yes", color: "blue" }, { enabled: false, writable: ["", "~/.npm"], domains: ["  "] }]) {
    const box = await machine();
    putSandbox(box.runtimeDir, part);
    const text = readFileSync(settingsFile(box), "utf8");
    const sandbox = createSandbox({ closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), register: () => undefined, message: () => 0, platform: "darwin", load: async () => fakeBackend(), temporary: box.temporary });
    assert.deepEqual([sandbox.settings().domains ?? [], sandbox.settings().writable ?? [], sandbox.settings().allSites ?? false], [[], [], false], JSON.stringify(part));
    assert.equal(sandbox.state().broken, true);
    assert.equal(await sandbox.update({ add: { domains: ["b.example"] } }), "not-saved");
    assert.equal(readFileSync(settingsFile(box), "utf8"), text);
  }
});

// A save kept the file's text from before it, so another window that put the file back as it was
// (a folder taken back) was taken for no change, and the folder stayed open for writing here.
test("a sandbox setting saved here and taken back in another window, the file as it was before: taken back here too", async () => {
  const box = await machine();
  const file = box.runtimeDir;
  const before = { enabled: false, writable: [] };
  putSandbox(file, before);
  const { createSandbox } = await import("../../extensions/permissions/sandbox.ts");
  const sandbox = createSandbox({ closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), register: () => undefined, message: () => 0, platform: "darwin", load: async () => fakeBackend(), temporary: box.temporary });
  assert.deepEqual(sandbox.settings().writable, []);
  assert.equal(await sandbox.update({ add: { writable: ["/work/cache"] } }), "saved");
  assert.deepEqual(readSandbox(file).writable, ["/work/cache"]);
  // Before this window reads the file again.
  putSandbox(file, before);
  assert.deepEqual(sandbox.settings().writable, [], "taken back in the other window");
});

// A save read the file, changed it and wrote it with no lock between processes, so
// what another Pi window saved meanwhile was lost, and a site it took back could come back.
test("a save of the sandbox's file waits for another Pi's save and keeps what that one wrote", async () => {
  const box = await machine();
  const file = box.runtimeDir;
  putSandbox(file, { enabled: false, domains: ["a.example"] });
  const { createSandbox } = await import("../../extensions/permissions/sandbox.ts");
  const sandbox = createSandbox({ closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), register: () => undefined, message: () => 0, platform: "darwin", load: async () => fakeBackend(), temporary: box.temporary });
  const { anotherSaves, meanwhile } = await import("../support/another-window.mjs");
  // Another Pi holds the file while it saves: the site taken back, the SSH agent opened.
  const other = await anotherSaves(settingsFile(box), withSandbox(box, { enabled: false, domains: [], sshAgent: true }));
  assert.equal((await meanwhile([other], () => sandbox.update({ add: { groups: ["npm"] } }))).result, "saved");
  assert.deepEqual(readSandbox(file), { enabled: false, domains: [], sshAgent: true, groups: ["npm"] });
});

// A page made the whole new list before the lock, from what it showed, so another
// window's change was undone: a site taken back came back. A save now says what it adds and takes away.
test("two Pi windows taking back different sites both stay taken back; a variable taken back elsewhere does not return", async () => {
  const box = await machine();
  const file = box.runtimeDir;
  putSandbox(file, { enabled: false, domains: ["a.example", "b.example"], keep: ["A_TOKEN", "B_TOKEN"] });
  const { createSandbox } = await import("../../extensions/permissions/sandbox.ts");
  const make = () => createSandbox({ closedGuesses: async () => [], runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor("balanced"), register: () => undefined, message: () => 0, platform: "darwin", load: async () => fakeBackend(), temporary: box.temporary });
  const first = make();
  const second = make();
  // Both pages show both sites; each takes back one.
  assert.deepEqual([first.settings().domains, second.settings().domains], [["a.example", "b.example"], ["a.example", "b.example"]]);
  assert.equal(await first.update({ remove: { domains: ["a.example"] } }), "saved");
  assert.equal(await second.update({ remove: { domains: ["b.example"] } }), "saved");
  assert.deepEqual(readSandbox(file).domains, []);
  // The second window's chooser opened on both variables; meanwhile the first takes A_TOKEN back; the second ticks C_TOKEN.
  const shown = second.settings().keep;
  await first.update({ remove: { keep: ["A_TOKEN"] } });
  const chosen = [...shown, "C_TOKEN"];
  await second.update({ add: { keep: chosen.filter((name) => !shown.includes(name)) }, remove: { keep: shown.filter((name) => !chosen.includes(name)) } });
  assert.deepEqual(readSandbox(file).keep, ["B_TOKEN", "C_TOKEN"]);
});

test("an unknown program running a network command goes into the sandbox, a push does not", () => {
  assert.equal(allows("caffeinate curl https://example.com"), true);
  assert.equal(allows("caffeinate git push"), false);
});

test("/tmp is writable in the sandbox with its top level closed only, a folder of the user's inside it with its depth", () => {
  const rules = rulesFor("balanced", "read-and-change", { directories: [{ path: PROJECT, access: "read-and-change" }, { path: "/tmp", access: "read-and-change", shared: true }, { path: "/tmp/proj", access: "read-and-change" }] });
  const { filesystem } = sandboxConfig(rules, { home: HOME, scratch: "/tmp", temporary: ["/tmp"] });
  const denied = shown(filesystem.denyWrite);
  assert.ok(shown(filesystem.allowWrite).includes("=/tmp"));
  assert.ok(denied.includes("=/tmp/.git/hooks") && !denied.some((entry) => entry.startsWith("/tmp/**") || entry === "=/tmp/.pi"));
  assert.ok(denied.includes("/tmp/proj/**/.git/hooks/**") && denied.includes("=/tmp/proj/.pi"));
});

test("a script in a folder open only to be read keeps its question: that the folder may be read says nothing about running what is in it", () => {
  const extra = { directories: [{ path: PROJECT, access: "read-and-change" }, { path: "/work/Outside", access: "read-only" }] };
  for (const level of ["relaxed", "balanced"]) {
    for (const command of ["python3 /work/Outside/x.py", "/work/Outside/x.sh", "cd /work/Outside && python3 x.py", "python3 /work/Outside/x.py < /work/Outside/x.py", "cat /work/Outside/x.py; bash /work/Outside/x.py"]) assert.equal(allows(command, level, extra), false, `${level} ${command}`);
    assert.equal(allows("cd /work/Outside && make", level, extra), true, "a program that names no script there is taken, as before");
  }
  assert.equal(allows("python3 scripts/x.py"), true, "a script of the project is taken");
  // One script of a skill was allowed always: its folder is saved as open to be read, and the script beside it still asks.
  const folder = `${HOME}/.agents/skills/x/scripts`;
  const saved = { directories: [{ path: PROJECT, access: "read-and-change" }, { path: folder, access: "read-only" }], commands: [{ id: "one", prefix: ["python3", `${folder}/run.py`], decision: "allow" }] };
  for (const level of ["relaxed", "balanced"]) {
    const judge = (command) => evaluate({ tool: "bash", input: { command } }, rulesFor(level, "read-and-change", saved), fakeEnvironment(), { builtin: true });
    assert.equal(judge(`python3 ${folder}/run.py`).kind, "allow");
    const beside = judge(`python3 ${folder}/other.py`);
    assert.equal(beside.kind, "ask");
    for (const held of [true, false]) assert.equal(sandboxAllows(beside, level, `python3 ${folder}/other.py`, held), false);
  }
});

test("a line that also removes in /tmp is not taken by the sandbox; a read-only folder inside /tmp stays closed there", () => {
  const rules = rulesFor("balanced", "read-and-change", { directories: [{ path: PROJECT, access: "read-and-change" }, { path: "/tmp", access: "read-and-change", shared: true }] });
  for (const command of ["make build; rm /tmp/a.txt", "curl https://example.com; rm /tmp/a.txt", "echo $X; rm /tmp/a.txt"]) {
    assert.equal(sandboxAllows(evaluate({ tool: "bash", input: { command } }, rules, fakeEnvironment(), { builtin: true }), "balanced", command), false, command);
  }
  const closed = rulesFor("balanced", "read-and-change", { directories: [{ path: PROJECT, access: "read-and-change" }, { path: "/tmp", access: "read-and-change", shared: true }, { path: "/tmp/ro", access: "read-only" }] });
  assert.ok(shown(sandboxConfig(closed, { home: HOME, scratch: "/tmp", temporary: ["/tmp"] }).filesystem.denyWrite).includes("=/tmp/ro"));
});

test("what lies in a read-only folder inside /tmp is closed, not what lies in a folder whose name only starts the same", async () => {
  const { pi, box } = await trial();
  await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path: join(box.shared, "ro"), access: "read-only" } });
  const { belowClosed } = pi.permissions.sandbox.snapshot(true, "foo", "balanced");
  assert.deepEqual(["ro/sub/a", "ro-too/sub/a", "a"].map((path) => belowClosed(join(realpathSync(box.shared), path))), [true, false, false]);
});

test("a folder that commands may change has its protections closed at any depth, unless it is or holds a temporary one", () => {
  const closed = (...how) => shown(protectionsUnder(rulesFor("balanced"), "/x/p", ...how));
  assert.ok(closed(false).includes("/x/p/**/.git/hooks/**") && closed(false).includes("=/x/p/.git/hooks"));
  for (const how of [[false, true], [true]]) assert.ok(!closed(...how).includes("/x/p/**/.git/hooks/**") && closed(...how).includes("=/x/p/.git/hooks"));
});

test("in a read-only tool set the sandbox takes a line that is not followed only where it has a command", () => {
  const holds = (command) => readOnlyHolds(evaluate({ tool: "bash", input: { command } }, rulesFor("balanced"), { ...fakeEnvironment(), sandboxHolds: true }, { builtin: true }));
  assert.deepEqual([holds("foo $X"), holds("> $X")], [true, false]);
});

test("what was said about where a call runs holds over an earlier word that said nothing, and of a run that is over nothing is left for the log", async () => {
  const { pi, backend } = await trial();
  const run = async (id, ...bindings) => { for (const binding of bindings) pi.permissions.sandbox.record(id, binding); await pi.registered[0].execute(id, { command: "pwd" }, undefined, undefined, pi.context); return shown(backend.wrapped.at(-1).custom.filesystem.allowWrite); };
  const limited = { kind: "inside", writes: [], limit: { network: true } };
  const usual = await run("call-a", { kind: "unbound" });
  const alone = await run("call-b", limited);
  assert.notDeepEqual(alone, usual);
  assert.deepEqual(await run("call-c", { kind: "unbound" }, limited), alone);
  assert.notEqual(pi.permissions.sandbox.ran("call-a"), undefined);
  await pi.fire("agent_end", { messages: [] });
  assert.equal(pi.permissions.sandbox.ran("call-c"), undefined);
});
