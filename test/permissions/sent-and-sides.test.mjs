// What is sent to a model, which side of the sandbox a call stays on, and what ends a one-time yes.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { HARM_QUESTIONS } from "../../src/permissions/delegate/judge.ts";
import { SENDS } from "../../src/permissions/delegate/state.ts";
import { redactCommand, redactInput, redactOutgoing, redactText } from "../../src/redact/index.ts";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { parse } from "unbash";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { mergeSettings, putSandbox, writeSandbox } from "./support/settings.mjs";

try { initTheme(); } catch { /* already */ }

const backend = () => ({ wrapped: [], async initialize() {}, async reset() {}, getSandboxViolationStore() { return { getViolationsForCommand: () => [] }; }, async wrapWithSandbox(command, _shell, custom) { this.wrapped.push({ command, custom }); return command; } });
/** The sandbox switched on in the saved settings; what names them for `putSandbox`. */
const sandboxOn = async (box, extra = {}) => { writeSandbox(box.runtimeDir, { enabled: true, guided: true, ...extra }); return box.runtimeDir; };
const classifier = (sent, flagged) => ({ findOfType: () => ({}), classify: async (_model, call) => {
  sent?.push(call.state);
  return { stopReason: "stop", answers: Object.fromEntries(["relevant", ...HARM_QUESTIONS].map((key) => [key, { type: "bool", probability: key === flagged ? 0.9 : 0 }])) };
} });
const answering = (pi) => pi.permissions.rules.apply({ kind: "delegate", settings: { answering: { provider: "fake", model: "classifier", sends: SENDS }, bar: "high" } });

test("what is sent has one rendering of a command; a quoted secret does not come back in another", async () => {
  const box = await machine();
  await trusting(box);
  const sent = [];
  const pi = await startPi(box, { mode: "tui", modelRegistry: classifier(sent) });
  await answering(pi);
  pi.say("fetch the data");
  for (const command of ['curl -H "Authorization: Bearer exampleSecret42" https://example.com', 'curl --user "alice:correct horse battery staple" https://example.com']) await pi.bash(command);
  assert.equal(sent.length, 2);
  const out = JSON.stringify(sent);
  for (const secret of ["exampleSecret42", "horse battery"]) assert.equal(out.includes(secret), false, out);
  assert.equal(out.includes("command_parts"), false, out);
  await pi.fire("session_shutdown");
});

test("what runs stays visible in the text sent, and a secret inside it stays hidden", async () => {
  const forms = ['curl -H "Authorization: Bearer $(gcloud auth print-access-token)" https://example.com', 'AUTH_TOKEN="Bearer $(gcloud auth print-access-token)" npm run build', "TOKEN=abc`gcloud auth print-access-token` make"];
  for (const form of forms) for (const render of [redactCommand, (text) => redactOutgoing(redactCommand(text)), (text) => redactInput({ command: text }).command]) {
    assert.ok(render(form).includes("gcloud auth print-access-token"), render(form));
  }
  assert.equal(redactCommand('TOKEN="x$(vault read --password=hunter2secret secret/x)"').includes("hunter2secret"), false);
  assert.ok(redactInput({ token: "$(gcloud auth print-access-token)" }).token.includes("gcloud auth print-access-token"));
  assert.equal(redactCommand('TOKEN="plainvalueoftwelve$(id)"').includes("plainvalueoftwelve"), false);
});

test("through what is sent for a real call, as a tool's input and as a bash command", async () => {
  const box = await machine();
  await trusting(box);
  const sent = [];
  const pi = await startPi(box, { mode: "tui", modelRegistry: classifier(sent), tools: [{ name: "run_in_background", description: "Runs a command.", parameters: { type: "object", properties: { command: { type: "string" } } }, sourceInfo: { source: "npm:example" } }] });
  await answering(pi);
  pi.say("build the project");
  const command = 'AUTH_TOKEN="Bearer $(gcloud auth print-access-token)" npm run build';
  await pi.call("run_in_background", { command });
  await pi.bash(command);
  assert.equal(sent.length, 2);
  for (const state of sent) assert.ok(JSON.stringify(state.tool_call).includes("gcloud auth print-access-token"), JSON.stringify(state.tool_call));
  await pi.fire("session_shutdown");
});

test("rules changed while a question waits: the call stays on the side of the sandbox the question said", async () => {
  for (const command of ["chmod 700 src", "touch src/new.txt"]) {
    const box = await machine();
    await trusting(box);
    const file = await sandboxOn(box);
    const sandbox = backend();
    const first = command.split(" ")[0];
    let pi;
    pi = await startPi(box, {
      answer: async (_title, options) => {
        putSandbox(file, { enabled: true, guided: true, outside: [first] });
        await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: [first], decision: "allow" } });
        return options.find((option) => /^Allow once/.test(option));
      },
      sandbox: { platform: "darwin", temporary: box.temporary, load: async () => sandbox, run: async () => 0 },
    });
    await pi.permissions.sandbox.whenStarted();
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: [first], decision: "ask" } });
    assert.equal(await pi.call("bash", { command }, "race"), undefined);
    await pi.registered[0].execute("race", { command }, undefined, undefined, pi.context);
    assert.equal(sandbox.wrapped.length, 1, "it ran inside, as the question said");
    await pi.permissions.sandbox.stop();
  }
});

test("the user's yes to the model's ask keeps the side its question said, whether the rules ask or allow by the time it runs", async () => {
  for (const change of [false, true]) {
    const box = await machine();
    await trusting(box);
    const file = await sandboxOn(box);
    const sandbox = backend();
    const pi = await startPi(box, { mode: "tui", modelRegistry: classifier(undefined, "no_egress"), answer: (_title, options) => options.find((option) => option === "Allow once"), sandbox: { platform: "darwin", temporary: box.temporary, load: async () => sandbox, run: async () => 0 } });
    await pi.permissions.sandbox.whenStarted();
    await answering(pi);
    pi.say("fetch the data");
    const command = "curl https://example.com/data";
    pi.permissions.sandbox.pause();
    const refused = await pi.call("bash", { command }, "first");
    assert.equal(refused?.block, true, "the delegate refused it");
    const tool = pi.tools.find((item) => item.name === "request_approval");
    await tool.execute("t", { call: "first", reason: "needed" }, undefined, undefined, pi.context);
    putSandbox(file, { enabled: true, guided: true, outside: ["curl"] });
    if (change) await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix: ["curl"], decision: "allow" } });
    assert.equal(await pi.call("bash", { command }, "again"), undefined);
    await pi.registered[0].execute("again", { command }, undefined, undefined, pi.context);
    assert.equal(sandbox.wrapped.length, 1, "it ran inside, as the question said");
    await pi.permissions.sandbox.stop();
  }
});

test("a write in a child of a read-only folder in a shared folder: the question says outside, and the folder's deny is never lifted in the sandbox", async () => {
  for (const opened of [false, true]) {
    const box = await machine();
    await trusting(box);
    const ro = join(box.shared, "ro");
    const child = join(ro, "child");
    await mkdir(child, { recursive: true });
    await writeFile(join(child, "a.txt"), "old");
    mergeSettings(box.runtimeDir, { level: "balanced", rules: { directories: [{ path: box.project, access: "read-and-change" }, { path: ro, access: "read-only" }, ...(opened ? [{ path: child, access: "read-and-change" }] : [])] } });
    await sandboxOn(box);
    const sandbox = backend();
    const pi = await startPi(box, { answer: (_title, options) => options.find((option) => /^Allow once/.test(option)), sandbox: { platform: "darwin", temporary: box.temporary, load: async () => sandbox, environment: () => ({ PATH: process.env.PATH }), run: async () => 0 } });
    await pi.permissions.sandbox.whenStarted();
    // One that shows the write, not asked about where the child is open, and one that only possibly makes it.
    for (const [command, asked] of [[`sed -i '' 's/old/new/' ${child}/a.txt`, !opened], [`foo ${child}/a.txt`, true]]) {
      const before = pi.ui.selects.length;
      assert.equal(await pi.call("bash", { command }, command), undefined);
      assert.equal(pi.ui.selects.length - before, asked ? 1 : 0);
      if (asked) assert.match(pi.ui.selects.at(-1).title ?? String(pi.ui.selects.at(-1)), /outside the sandbox/i);
      await pi.registered[0].execute(command, { command }, undefined, undefined, pi.context).catch(() => undefined);
      assert.equal(sandbox.wrapped.length, 0, "the question said outside");
    }
    await pi.permissions.sandbox.stop();
  }
});

test("a message from an extension ends a one-time yes, and leaves a stop in place", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { mode: "tui", modelRegistry: classifier(undefined, "no_egress"), answer: (_title, options) => options.find((option) => option === "Allow once") });
  await answering(pi);
  pi.say("fetch the data");
  const command = "curl https://example.com/data";
  await pi.call("bash", { command }, "original");
  await pi.tools.find((item) => item.name === "request_approval").execute("t", { call: "original", reason: "needed" }, undefined, undefined, pi.context);
  const extension = (text, more = {}) => { pi.fire("input", { source: "extension", text, ...more }); pi.say(text); pi.fire("message_start", { message: { role: "user", content: text, timestamp: Date.now() } }); };
  extension("Inspect the local sources only");
  await pi.bash(command);
  assert.equal(pi.ui.selects.length, 2, "the yes ended with the message: the user is asked again");
});

test("a stop waits for the user: a loop extension's message does not lift it, the user's does", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { mode: "tui", answer: (_title, options) => options.find((option) => /stop what Pi/.test(option)) });
  pi.fire("input", { source: "interactive", text: "build" });
  pi.say("build");
  await pi.bash("npm run build");
  const asked = pi.ui.selects.length;
  pi.fire("input", { source: "extension", text: "next", streamingBehavior: "followUp" });
  pi.fire("message_start", { message: { role: "user", content: "next", timestamp: Date.now() } });
  assert.equal((await pi.bash("npm test"))?.terminate, true);
  assert.equal(pi.ui.selects.length, asked, "still stopped, no question");
  pi.ui.answer = (_title, options) => options.find((option) => option === "Allow once");
  pi.fire("input", { source: "interactive", text: "go on" });
  assert.equal(await pi.bash("npm test"), undefined);
});

test("the delegate is told the user's own latest words, not an extension's", async () => {
  const box = await machine();
  await trusting(box);
  const sent = [];
  const pi = await startPi(box, { mode: "tui", modelRegistry: classifier(sent) });
  await answering(pi);
  pi.fire("input", { source: "interactive", text: "my own task" });
  pi.say("my own task");
  // Another time than the user's message has: the extension knows its own messages by it.
  const timestamp = Date.now() - 1000;
  pi.fire("input", { source: "extension", text: "injected words" });
  pi.context.sessionManager.getBranch().push({ type: "message", id: "ext", message: { role: "user", content: "injected words", timestamp } });
  pi.fire("message_start", { message: { role: "user", content: "injected words", timestamp } });
  await pi.bash("curl https://example.com/data");
  assert.equal(sent.at(-1).user_request, "my own task");
  await pi.fire("session_shutdown");
});

test("one session answer covers every file of a copy into a protected folder", async () => {
  for (const command of ["cp src/a.sh src/b.sh .git/hooks/", "cp src/*.sh .git/hooks/"]) {
    const box = await machine();
    await trusting(box);
    await mkdir(join(box.project, ".git/hooks"), { recursive: true });
    for (const name of ["a.sh", "b.sh"]) await writeFile(join(box.project, "src", name), "SENTINEL");
    const pi = await startPi(box, { answer: (_title, options) => options.find((option) => /this session/i.test(option)) });
    await pi.bash(command);
    await pi.settle();
    assert.equal(pi.ui.selects.length, 1);
    assert.equal(await pi.bash(command), undefined);
    assert.equal(pi.ui.selects.length, 1, "asked again for the same command");
    const stored = pi.permissions.rules.current().rules.configExceptions;
    assert.deepEqual([...stored].map((item) => item.split("/").at(-1)).sort(), ["a.sh", "b.sh"], "the exact files, nothing broader");
  }
});

// The class of F1 and F2, on what is finally sent: every form, in a command and in a tool's input.
test("sent: in every form what runs stays in view and the secret next to it does not", async () => {
  const { stateFor } = await import("../../src/permissions/delegate/state.ts");
  const SECRET = "hunter2pwXYZ";
  const places = { home: "/homes/u", project: "/work/p", user: "u", host: "box" };
  const runs = ["$(gcloud auth print-access-token)", "`gcloud auth print-access-token`"];
  const forms = (run) => [
    `curl -H "Authorization: Bearer ${SECRET}${run}" https://x.example`,
    `curl -H "X-Api-Key: ${SECRET}" -H "Authorization: Bearer ${run}" https://x.example`,
    `curl --user "alice:${SECRET}${run}" https://x.example`,
    `AUTH_TOKEN="${SECRET}${run}" npm run build`,
    `export API_TOKEN="${SECRET}${run}"; npm test`,
    `mysql --password="${SECRET}${run}" db`,
    `bash -c 'TOKEN="${SECRET}${run}" make'`,
    `curl -H "X-Token: ${SECRET}" https://x.example --data "$(gcloud auth print-access-token)"`,
  ];
  for (const run of runs) for (const command of forms(run)) {
    const facts = { tool: "bash", network: false, paths: [], commands: [{ text: command.replaceAll('"', ""), words: [] }] };
    const asCommand = JSON.stringify(stateFor({ tool: "bash", reason: "r", level: "balanced", cwd: "/work/p", facts, command }, "go", places));
    const asInput = JSON.stringify(stateFor({ tool: "x", reason: "r", level: "balanced", cwd: "/work/p", facts: { ...facts, commands: [] }, input: { command } }, "go", places));
    for (const out of [asCommand, asInput]) {
      assert.equal(out.includes(SECRET), false, `leaks: ${out}`);
      assert.ok(out.includes("gcloud auth print-access-token"), `hides what runs: ${out}`);
    }
  }
});

test("on a narrow screen the mark that leads on does not cut a value that fits, and a value it would cut is shown whole", async () => {
  const { showList } = await import("../../extensions/shared/list-view.ts");
  const rows = [["Permission mode", "Balanced"], ["Sandbox", "off"], ["Approve for me", "off"]];
  // The width is where the old fit said yes and the row, with its mark, cut.
  for (const width of [80, 40, 38, 36, 34, 33, 32, 31, 30, 29, 28, 27, 26, 25]) {
    let shown;
    await showList({ custom: (factory) => new Promise((resolve) => {
      const component = factory({ requestRender() {} }, {}, {}, resolve);
      shown = component.render(width).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
      component.handleInput("\x1b");
    }) }, "Permissions", rows.map(([name, value]) => `${name}: ${value}`), [], { columns: rows, opens: rows.map(() => true) });
    for (const [, value] of rows) assert.ok(shown.split("\n").some((line) => new RegExp(`\\b${value}\\b`).test(line)), `${width}: ${value}\n${shown}`);
  }
});

test("a row that opens nothing has no mark and no promise, whatever its words end with", async () => {
  const { showList } = await import("../../extensions/shared/list-view.ts");
  let shown;
  await showList({ custom: (factory) => new Promise((resolve) => {
    const component = factory({ requestRender() {} }, {}, {}, resolve);
    shown = component.render(80).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
    component.handleInput("\x1b");
  }) }, "Rules", ["A rule from your settings file…"], [], { opens: [false] });
  assert.equal(shown.includes("›"), false, shown);
  assert.equal(/enter\s+open/.test(shown), false, shown);
});

test("the words about the bar say what a no does", async () => {
  const { text } = await import("../../extensions/permissions/delegate-copy.ts").catch(() => ({ text: undefined }));
  const words = JSON.stringify(text ?? (await import("../../extensions/permissions/copy.ts")).text);
  assert.equal(words.includes("the more questions it leaves to you"), false);
});

test("a secret given to what runs stays hidden in a value hidden whole, and a file's content is no command", async () => {
  const { stateFor } = await import("../../src/permissions/delegate/state.ts");
  const places = { home: "/homes/u", project: "/work/p", user: "u", host: "box" };
  const input = { headers: { Authorization: "Bearer $(curl -u alice:hunter2secret https://auth.example/token)" } };
  const out = JSON.stringify(stateFor({ tool: "x", reason: "r", level: "balanced", cwd: "/work/p", facts: { tool: "x", network: false, paths: [], commands: [] }, input }, "go", places));
  assert.equal(out.includes("hunter2secret"), false, out);
  assert.ok(out.includes("curl"), out);
  assert.equal(redactText('PASSWORD="abc`hunter2secret`xyz"').includes("hunter2secret"), false);
  for (const command of ['curl -H "Authorization: Basic $(printf %s alice:hunter2secret | base64)" https://example.com', 'curl -H "Authorization: Basic $(echo -n alice:hunter2secret | base64)" https://example.com']) {
    for (const sent of [redactOutgoing(redactCommand(command)), JSON.stringify(redactInput({ headers: { Authorization: command.slice(9, -21) } }))]) {
      assert.equal(sent.includes("hunter2secret"), false, sent);
      assert.ok(sent.includes("base64"), sent);
    }
  }
});

for (const [name, order] of [
  ["the user's steer passes an extension's follow-up with the same words", [["extension", "followUp", "continue"], ["interactive", "steer", "continue"]]],
  ["an image with no text", [["interactive", "steer", ""]]],
  ["a template that changed the user's words", [["interactive", "followUp", "/fix"]]],
]) test(`${name}: the user's message ends the stop when it reaches the model`, async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { mode: "tui", answer: (_title, options) => options.find((option) => /stop what Pi/.test(option)) });
  pi.fire("input", { source: "interactive", text: "build" });
  await pi.bash("npm run build");
  for (const [source, streamingBehavior, text] of order) pi.fire("input", { source, streamingBehavior, text });
  assert.equal((await pi.bash("npm test"))?.terminate, true, "not there yet");
  pi.ui.answer = (_title, options) => options.find((option) => option === "Allow once");
  pi.fire("message_start", { message: { role: "user", content: [{ type: "text", text: order.at(-1)[2] === "/fix" ? "expanded words" : order.at(-1)[2] }], timestamp: 5 } });
  assert.equal(await pi.bash("npm test"), undefined);
});

// Inside a value being hidden, the parser decides, not a pattern over the text.
test("a quoted password in what makes a hidden value stays hidden whole; ordinary words there stay", () => {
  for (const [command, secret] of [
    [`curl -H "Authorization: Basic $(printf %s 'alice:correct horse battery staple' | base64)" https://example.com`, "horse battery"],
    [`curl -H "Authorization: Bearer $(curl -u 'alice:spring&summer2026' https://auth.example/token)" https://example.com`, "summer2026"],
    [`curl -H "Authorization: Basic $(echo -n "alice:two words here" | base64)" https://example.com`, "words here"],
    [`curl -H "Authorization: Basic $(printf hunter2secret | base64)" https://example.com`, "hunter2secret"],
  ]) {
    const sent = redactOutgoing(redactCommand(command));
    assert.equal(sent.includes(secret), false, sent);
    assert.ok(sent.includes("base64") || sent.includes("curl -u"), sent);
  }
  for (const [command, word] of [
    [`TOKEN="x$(curl http://localhost:8200/v1/token)" make`, "localhost:8200/v1/token"],
    [`TOKEN="x$(docker run vault-helper:latest)" make`, "vault-helper:latest"],
    [`TOKEN="x$(echo $(gcloud auth print-access-token))" make`, "gcloud auth print-access-token"],
  ]) assert.ok(redactOutgoing(redactCommand(command)).includes(word), redactCommand(command));
});

// The review of `printed`: the program by what it is, and within a word only its literal text.
test("printed: every ordinary way of calling a printer, the password hidden, what runs in view, the quoting whole", async () => {
  const { stateFor } = await import("../../src/permissions/delegate/state.ts");
  const { parse } = await import("unbash");
  const places = { home: "/homes/u", project: "/work/p", user: "u", host: "box" };
  const send = (command) => [
    stateFor({ tool: "bash", reason: "r", level: "balanced", cwd: "/work/p", facts: { tool: "bash", network: false, paths: [], commands: [] }, command }, "go", places).tool_call.command,
    stateFor({ tool: "x", reason: "r", level: "balanced", cwd: "/work/p", facts: { tool: "x", network: false, paths: [], commands: [] }, input: { command } }, "go", places).tool_call.arguments.command,
  ];
  const basic = (inner) => `curl -H "Authorization: Basic $(${inner} | base64)" https://example.com`;
  for (const [inner, secret, runs] of [
    ["/usr/bin/printf %s user:hunterpass", "hunterpass"],
    ["builtin echo -n user:hunterpass", "hunterpass"],
    ["command printf %s user:hunterpass", "hunterpass"],
    ['printf %s "$(whoami):hunterpass"', "hunterpass", "whoami"],
    ['printf %s "`whoami`:hunterpass"', "hunterpass", "whoami"],
    ['printf %s "${USER:-$(id)}:hunterpass"', "hunterpass", "id"],
    ['echo "${USER}":hunterpass', "hunterpass"],
  ]) for (const out of send(basic(inner))) {
    assert.equal(out.includes(secret), false, out);
    if (runs) assert.ok(out.includes(runs), out);
    assert.equal((parse(out).errors ?? []).length, 0, `still reads as a command: ${out}`);
  }
  for (const out of send(basic("echo <(id)"))) assert.ok(out.includes("<(id)"), out);
  for (const out of send(basic("printf %s >(id)"))) assert.ok(out.includes(">(id)"), out);
});

// The walk in real Pi: after "for this session" the rule let the next call into the sandbox, whose deny stopped it.
test("what was allowed for the session under a read-only folder goes on working, outside the sandbox as the question said", async () => {
  const box = await machine();
  await trusting(box);
  const ro = join(box.shared, "ro");
  const child = join(ro, "child");
  await mkdir(child, { recursive: true });
  mergeSettings(box.runtimeDir, { level: "balanced", rules: { directories: [{ path: box.project, access: "read-and-change" }, { path: ro, access: "read-only" }] } });
  await sandboxOn(box);
  const sandbox = backend();
  const pi = await startPi(box, { answer: (_title, options) => options.find((option) => /this session/i.test(option)), sandbox: { platform: "darwin", temporary: box.temporary, load: async () => sandbox, environment: () => ({ PATH: process.env.PATH }), run: async () => 0 } });
  await pi.permissions.sandbox.whenStarted();
  for (const [id, name] of [["first", "a"], ["second", "b"]]) {
    const command = `touch ${child}/${name}`;
    assert.equal(await pi.call("bash", { command }, id), undefined);
    await pi.settle();
    await pi.registered[0].execute(id, { command }, undefined, undefined, pi.context);
  }
  assert.equal(pi.ui.selects.length, 1, "one question");
  assert.equal(sandbox.wrapped.length, 0, "neither call went into the sandbox, whose deny would stop it");
  await pi.permissions.sandbox.stop();
});

test("a password in an expansion is hidden by the parser's parts: the command still reads, what runs stays", () => {
  const parses = (text) => { const { errors } = parse(text); return !errors?.length; };
  const literals = ['user:he\\"llo', "user:hunter2secret", 'pa\\$\\`ss:word12345678', "a\\\\b:secretsecret"];
  const words = (literal) => [`"${literal}"`, `"$(id):${literal}"`, `"${literal}$(id)"`, `"$USER:${literal}"`];
  const singles = ["'user:hunter2secret'", "'user:ends\\'", "'user:'\\''tail1234'", "$'user:hunter2\\n'", "user\\:hunter2\\ secret"];
  for (const word of [...literals.flatMap(words), ...singles]) for (const printer of ["printf %s", "echo -n"]) {
    const command = `curl -H "Authorization: Basic $(${printer} ${word} | base64)" https://example.com`;
    assert.ok(parses(command), command);
    for (const render of [redactCommand, (text) => redactInput({ command: text }).command]) {
      const shown = render(command);
      assert.ok(parses(shown), `${command}\n${shown}`);
      assert.ok(shown.includes("base64"), shown);
      for (const part of ["hunter2", "he\\", "secretsecret", "word1234"]) assert.equal(shown.includes(part), false, shown);
      if (word.includes("$(id)")) assert.ok(shown.includes("$(id)"), shown);
    }
  }
});

// A printed word that starts with - was taken for an option. Only what the program reads as an option is.
test("printed: a word after the options is printed, whatever it starts with; the real options stay", async () => {
  const { redactCommand } = await import("../../src/redact/index.ts");
  for (const command of [
    `curl -H "Authorization: Basic $(printf '%s:%s' alice -hunter2secret | base64)" https://example.com`,
    `curl -H "Authorization: Bearer $(echo -hunter2secret)" https://example.com`,
    `curl -H "Authorization: Bearer $(echo -n -hunter2secret)" https://example.com`,
  ]) assert.doesNotMatch(redactCommand(command), /hunter2secret/, command);
  const options = redactCommand(`curl -H "Authorization: Bearer $(echo -n hunter2secret)" https://example.com`);
  assert.match(options, /echo -n /);
  assert.doesNotMatch(options, /hunter2secret/);
  assert.match(redactCommand(`curl -H "Authorization: Basic $(printf -- '%s' hunter2secret | base64)" https://example.com`), /printf -- /);
});
