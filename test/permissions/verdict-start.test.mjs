// How a command starts: from where the gate said it runs, and the sandbox as it is when it starts. First the whole table,
// then this extension's bash with a shell and a sandbox that only write down what they were given: nothing here is run.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

import { createSandbox } from "../../extensions/permissions/sandbox.ts";
import { startFor } from "../../src/permissions/verdict-start.ts";
import { rulesFor } from "./support/corpus-fixture.mjs";
import { machine } from "./support/fake-pi.mjs";
import { putSandbox } from "./support/settings.mjs";

const BINDINGS = [{ kind: "unbound" }, { kind: "outside", consented: false }, { kind: "outside", consented: true }, { kind: "inside", writes: ["/shared/a"] }];
const boxOf = (part) => ({ level: "balanced", own: true, mac: true, enabled: true, live: true, paused: false, holdsAll: true, closesSecrets: false, useInPass: false, folders: false, readOnly: false, listed: false, belowClosed: () => false, ...part });

test("the start of a command: every binding, sandbox, mode and list, held to what must be true of it", () => {
  const seen = {};
  for (const binding of BINDINGS) for (const live of [true, false]) for (const ready of [true, false]) for (const level of ["relaxed", "balanced", "strict", "pass"]) for (const useInPass of [true, false])
    for (const readOnly of [false, { network: true }, { network: false }]) for (const listed of [true, false]) for (const explicit of [true, false]) {
      const start = startFor(binding, boxOf({ live, level, useInPass, readOnly, listed }), ready, explicit);
      const said = JSON.stringify({ binding, live, ready, level, useInPass, readOnly, listed, explicit, start });
      const inside = binding.kind === "inside", held = live && ready;
      seen[start.kind] = (seen[start.kind] ?? 0) + 1;
      // Let through for the sandbox, it never runs anywhere else.
      if (inside) assert.equal(start.kind, held ? "inside" : "not-started", said);
      else assert.notEqual(start.kind, "not-started", said);
      // Nothing leaves a read-only tool set while there is a sandbox to hold it, and nothing it may write is opened.
      if (readOnly && held) assert.deepEqual([start.kind, start.limit, start.writes], ["inside", readOnly, []], said);
      // Said to run outside, it does.
      if (binding.kind === "outside" && !(readOnly && live)) assert.equal(start.kind, listed || binding.consented ? "host" : "refused-profile", said);
      // Only what somebody agreed to runs with nothing closed.
      const agreed = listed || (binding.kind === "outside" && binding.consented);
      const route = start.kind === "secrets-profile" ? start.fallback : start.kind;
      if (route === "host" || route === "refused-profile") assert.equal(route, agreed ? "host" : "refused-profile", said);
      // You Shall Pass uses the sandbox only where it is set to.
      if (level === "pass" && !inside && !(readOnly && live)) assert.equal(start.kind === "inside", held && useInPass && binding.kind === "unbound", said);
      // Without a sandbox, nobody having said anything, the secrets are closed.
      if (binding.kind === "unbound" && !held && level !== "pass") assert.equal(start.kind === "secrets-profile", !(explicit || listed), said);
      if (start.kind === "inside") {
        assert.deepEqual(start.writes, inside && !readOnly ? binding.writes : [], said);
        assert.equal(start.closeGuesses, level !== "pass" || inside, said);
        assert.deepEqual(start.limit, readOnly, said);
      }
    }
  assert.deepEqual(Object.keys(seen).sort(), ["host", "inside", "not-started", "refused-profile", "secrets-profile"]);
});

/**
 * This extension's bash. Outside the sandbox, every command goes to a shell that only says what it was given; inside, to a
 * stand-in for the sandbox. `works`: whether a profile of the system can be used (elsewhere than on macOS it cannot).
 */
async function bash({ enabled = true, level = "balanced", works = true, readOnly, rules = {}, guesses = [], ...settings } = {}) {
  const box = await machine();
  putSandbox(box.runtimeDir, { enabled, guided: true, ...settings });
  const shell = join(box.temporary, "says-only.sh");
  await writeFile(shell, "#!/bin/sh\nprintf 'OUTSIDE %s' \"$*\"\n");
  await chmod(shell, 0o755);
  const now = { level, readOnly };
  const inside = [], asked = [], tools = [];
  /** What happens while the command is prepared. */
  const during = {};
  const backend = { async initialize() {}, updateConfig() {}, async reset() {}, wrapWithSandbox: async (command, _shell, custom) => { inside.push({ command, custom }); return command; }, getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }) };
  const sandbox = createSandbox({
    closedGuesses: async (command) => { asked.push(command); during.guesses?.(); return guesses; }, runtimeDir: box.runtimeDir, home: box.home, rules: () => rulesFor(now.level, "read-and-change", rules), register: (tool) => tools.push(tool), message: () => 0,
    platform: works ? "darwin" : "linux", load: async () => backend, temporary: box.temporary, readOnly: () => now.readOnly, shell: () => ({ shellPath: shell }), environment: () => ({ PATH: process.env.PATH ?? "", HOME: box.home }),
    run: async (_wrapped, _cwd, _env, { onData }) => { onData(Buffer.from("INSIDE")); return 0; },
  });
  sandbox.preload(box.project);
  await sandbox.start({ cwd: box.project, sessionId: "s1" });
  const run = async (command, binding, more = {}) => {
    if (binding) sandbox.record("c1", binding);
    const said = await tools[0].execute("c1", { command, ...more }, undefined, undefined, { cwd: box.project, sessionManager: { getSessionId: () => "s1", getSessionFile: () => undefined } }).then((result) => result.content.map((part) => part.text ?? "").join(""), (error) => `FAILED ${error.message}`);
    return { said, where: said.startsWith("INSIDE") ? "inside" : /sandbox-exec -p/.test(said) ? "closed" : said.startsWith("OUTSIDE") ? "outside" : "failed", log: sandbox.ran("c1")?.command };
  };
  return { box, sandbox, run, now, inside, asked, during };
}
const UNBOUND = undefined, ALLOWED = { kind: "outside", consented: false }, AGREED = { kind: "outside", consented: true }, INSIDE = { kind: "inside", writes: [] };
const profiles = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");

test("a command starts where the table says: in the sandbox, as Pi's own, or not at all", async () => {
  const { run, sandbox, inside, asked } = await bash();
  assert.deepEqual([(await run("npm test", UNBOUND)).where, asked], ["inside", ["npm test"]], "nobody said anything, and there is a sandbox");
  assert.equal((await run("npm test", AGREED)).where, "outside");
  assert.equal(inside.length, 1);
  // What was said is used once.
  assert.equal((await run("npm test", UNBOUND)).where, "inside");
  // The first that is said holds; what says nothing leaves no trace.
  sandbox.record("c1", { kind: "unbound" });
  sandbox.record("c1", INSIDE);
  assert.equal((await run("npm test", AGREED)).where, "inside");
  await sandbox.stop();
  const gone = await run("npm test", INSIDE);
  assert.deepEqual([gone.where, gone.log.where, gone.log.end], ["failed", "inside", "not-started"], "let through for the sandbox, it never runs outside it");
});

test("what the call may write is opened for it, and what it is only guessed to change is closed", async () => {
  const { box, run, inside } = await bash({ guesses: ["/shared/hooks"] });
  await mkdir(box.shared, { recursive: true });
  await run("mytool", { kind: "inside", writes: [join(box.shared, "a.txt")] });
  const { filesystem } = inside[0].custom;
  assert.ok(filesystem.allowWrite.some((entry) => entry.path === box.shared), JSON.stringify(filesystem.allowWrite));
  assert.ok(filesystem.denyWrite.some((entry) => entry.path === "/shared/hooks"));
});

test("a read-only tool set holds what was said to run outside, opens nothing, and can close the network", async () => {
  const { box, run, now, inside } = await bash();
  now.readOnly = { network: false };
  for (const binding of [AGREED, ALLOWED, UNBOUND, { kind: "inside", writes: [join(box.shared, "a.txt")] }]) assert.equal((await run("npm test", binding, { outsideSandbox: true })).where, "inside", JSON.stringify(binding));
  assert.equal(inside.length, 4);
  for (const { command, custom } of inside) {
    assert.match(command, /unset [^;]*HTTPS_PROXY/, "no way to the network");
    assert.ok(!custom.filesystem.allowWrite.some((entry) => entry.path === box.shared), "nothing opened");
  }
});

test("the limit of the tool set a command was let through in holds when the set changes before it starts", async () => {
  const { box, run, inside } = await bash();
  await run("npm test", { kind: "inside", writes: [join(box.shared, "a.txt")], limit: { network: false } });
  await run("npm test", { kind: "inside", writes: [] });
  const [limited, usual] = inside, writable = ({ custom }) => custom.filesystem.allowWrite.map((entry) => entry.path ?? entry);
  assert.match(limited.command, /unset [^;]*HTTPS_PROXY/, "no way to the network");
  // A folder of its own and the cache of Apple's tools, nothing that is open to a usual command, and nothing opened for it.
  const own = (path) => /\/(?:pi-read-only-[^/]*|xcrun_db(?:-\*)?)$/.test(path);
  assert.ok(writable(limited).length > 0 && writable(limited).every(own), JSON.stringify(writable(limited)));
  assert.ok(!writable(usual).every(own), JSON.stringify(writable(usual)));
});

test("the narrower limit holds when one read-only tool set takes the place of another before the command starts", () => {
  for (const [then, now, network] of [[false, true, false], [true, false, false], [true, true, true]]) {
    const start = startFor({ kind: "inside", writes: ["/shared"], limit: { network: then } }, boxOf({ readOnly: { network: now } }), true, false);
    assert.deepEqual([start.limit, start.writes], [{ network }, []]);
  }
});

test("a command that has started keeps the limit it started with, when the tool set changes while it is prepared", async () => {
  const { box, run, now, inside, during } = await bash();
  during.guesses = () => { now.readOnly = { network: true }; };
  await run("npm test", { kind: "inside", writes: [join(box.shared, "a.txt")] });
  assert.ok(!inside[0].custom.filesystem.allowWrite.some((entry) => /pi-read-only/.test(entry.path ?? entry)), JSON.stringify(inside[0].custom.filesystem.allowWrite));
});

test("the list of commands that run outside is read when the command starts", async () => {
  const { box, run } = await bash();
  assert.equal((await run("docker ps", UNBOUND)).where, "inside");
  putSandbox(box.runtimeDir, { enabled: true, guided: true, outside: ["docker"] });
  assert.equal((await run("docker ps", ALLOWED)).where, "outside", "listed: nothing is closed for it");
});

test("You Shall Pass runs commands as Pi does, or in the sandbox where it is set to", async () => {
  for (const [inPass, expected] of [[false, "outside"], [true, "inside"]]) {
    const { run, asked } = await bash({ level: "pass", inPass });
    assert.equal((await run("npm test", UNBOUND)).where, expected);
    assert.deepEqual(asked, [], "asked about nothing, so nothing is worked out for it");
    assert.equal((await run("npm test", INSIDE)).where, "inside", "let through for the sandbox before the mode changed");
    assert.deepEqual(asked, ["npm test"]);
  }
});

test("without the sandbox mode the secrets are closed, unless somebody agreed; where the system cannot, it runs as Pi's own", async (t) => {
  await t.test("the system can", { skip: !profiles }, async () => {
    const { box, run } = await bash({ enabled: false, rules: { directories: [{ path: "/work/project", access: "read-and-change" }, { path: "/work/refused", access: "blocked" }] } });
    const closed = await run("npm test", UNBOUND);
    assert.deepEqual([closed.where, closed.log.where], ["closed", "secrets-closed"]);
    const explicit = await run("npm test", UNBOUND, { outsideSandbox: true });
    assert.deepEqual([explicit.where, explicit.log], ["closed", undefined], "only the refused folders, and nothing to say about a sandbox");
    assert.notEqual(explicit.said, closed.said);
    assert.equal((await run("npm test", ALLOWED)).where, "closed");
    assert.equal((await run("npm test", AGREED)).where, "outside");
    putSandbox(box.runtimeDir, { enabled: false, guided: true, outside: ["npm"] });
    assert.equal((await run("npm test", UNBOUND)).where, "outside", "listed");
  });
  await t.test("the system cannot", async () => {
    const { run } = await bash({ enabled: false, works: false });
    for (const binding of [UNBOUND, ALLOWED, AGREED]) assert.equal((await run("npm test", binding)).where, "outside", JSON.stringify(binding));
    assert.equal((await run("npm test", INSIDE)).where, "failed");
  });
});
