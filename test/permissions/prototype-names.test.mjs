// A word that names a property every object has (toString, constructor, __proto__...) is a word like any
// other wherever it comes from: a command, a tool's name, a user's file. Before, a lookup found the property and
// judging threw, or ran out of memory and took Pi down. Each case runs in a child process with a time limit.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

const NAMES = ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf", "isPrototypeOf", "toLocaleString", "__defineGetter__"];
const SHAPES = (name) => [name, `${name} x`, `${name} --version`, `git ${name}`, `npm ${name}`, `docker ${name} push`, `env ${name}=1 ls`, `${name}=1 ls`, `sudo ${name}`,
  `bash -c '${name}'`, `node -e '${name}'`, `npx ${name}`, `uv run ${name}`, `rtk ${name}`, `cd ${name}`, `export ${name}=1`, `git -c ${name} status`, `${name} -c x`];

const script = `
const [evaluateModule, fixture, policy, tools] = await Promise.all([
  import(${JSON.stringify(new URL("../../src/permissions/evaluate/index.ts", import.meta.url).href)}),
  import(${JSON.stringify(new URL("./support/corpus-fixture.mjs", import.meta.url).href)}),
  import(${JSON.stringify(new URL("../../src/permissions/sandbox/policy.ts", import.meta.url).href)}),
  import(${JSON.stringify(new URL("../../src/permissions/evaluate/tools.ts", import.meta.url).href)}),
]);
const failures = [];
const names = JSON.parse(process.argv[1]);
const commands = JSON.parse(process.argv[2]);
for (const command of commands) {
  try {
    const decision = evaluateModule.evaluate({ tool: "bash", input: { command } }, fixture.rulesFor("balanced", "read-and-change"), fixture.fakeEnvironment(), { builtin: true });
    policy.sandboxAllows(decision, "balanced", command); policy.writesRemote(command); policy.alwaysOutside(command, [command]);
  } catch (error) { failures.push(command + ": " + error.message); }
}
for (const name of names) {
  try {
    // Another extension's tool of that name: a tool without a rule, not one of Pi's file tools.
    const decision = evaluateModule.evaluate({ tool: name, input: { query: "x" } }, fixture.rulesFor("balanced", "read-and-change"), fixture.fakeEnvironment(), { builtin: false });
    if (decision.reason !== "no-tool-rule") failures.push("tool " + name + ": " + decision.reason);
    const rules = { ...fixture.rulesFor("balanced", "read-and-change"), secrets: [name], configPaths: [name] };
    const config = policy.sandboxConfig(rules, { home: "/h", scratch: "/s" });
    if (!config.untranslatable.includes(name)) failures.push("pattern " + name + " translated");
  } catch (error) { failures.push("tool/pattern " + name + ": " + error.message); }
}
console.log(JSON.stringify(failures));
`;

test("names every object has are words like any other: judging neither throws nor runs out of memory", () => {
  for (const name of NAMES) {
    let out;
    try {
      out = execFileSync(process.execPath, ["--no-warnings", "--max-old-space-size=256", "--input-type=module", "-e", script, JSON.stringify([name]), JSON.stringify(SHAPES(name))], { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      assert.fail(`${name}: the judge died (${error.signal ?? error.status}): ${String(error.stderr ?? "").split("\n").find((line) => /Error|FATAL/.test(line)) ?? ""}`);
    }
    assert.deepEqual(JSON.parse(out.trim().split("\n").at(-1)), [], name);
  }
});

test("/permissions followed by such a name is an unknown command, and a tool of such a name is asked about", async () => {
  const { machine, startPi, builtin, BUILTINS } = await import("./support/fake-pi.mjs");
  const box = await machine();
  const pi = await startPi(box, { tools: [...BUILTINS, { ...builtin("toString", { q: { type: "string" } }), sourceInfo: { source: "local", path: "/x/other.ts" } }] });
  for (const name of ["toString", "constructor", "__proto__"]) {
    await pi.command(name);
    assert.match(pi.ui.notices.at(-2)?.message ?? pi.ui.notices.at(-1).message, /There is no command/, name);
  }
  pi.ui.answer = () => undefined;
  const asked = pi.ui.selects.length;
  assert.equal((await pi.call("toString", { q: "x" }))?.block, true);
  assert.equal(pi.ui.selects.length, asked + 1, "asked, as any tool without a rule");
});
