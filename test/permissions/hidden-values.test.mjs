/**
 * Passwords and keys kept from the model that does the work, in a real Pi session with Pi's scripted provider and
 * nothing over the network. The values are made up. What is asserted is where a value goes: not into a request, a
 * summary, the session file or the log; and into the tool, where the work needs it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";

import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";

import { hideValues } from "../../extensions/permissions/hidden.ts";
import { hideText, hideValue, learnEnvironment, refusalFor, restoreInput } from "../../src/redact/hidden.ts";
import { toModel } from "../../extensions/permissions/model-copy.ts";
import { writeSettings } from "./support/settings.mjs";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { temporarySync } from "../support/temporary.mjs";

const ENTRY = new URL("../../extensions/permissions/index.ts", import.meta.url).pathname;
// Joined here so that no scanner reads this file as holding a key.
const KEY = "ghp_" + "a1B2c3D4e5".repeat(3) + "f6G7h8";
const ENV_VALUE = "plainWordsQ7" + "Zk2mXv9Rt";
const WORD = /pi_hidden_[0-9a-f]{16}/;
const WORD_ALL = /pi_hidden_[0-9a-f]{16}/g;

test("a key in its own form and a learned value become a stable word", () => {
  learnEnvironment({ HIDDEN_TEST_API_TOKEN: ENV_VALUE });
  const key = hideText(`token=${KEY}`);
  assert.doesNotMatch(key, /ghp_/);
  assert.match(key, WORD);
  assert.equal(hideText(`again ${KEY}`).match(WORD)[0], key.match(WORD)[0]);
  assert.doesNotMatch(hideText(`x ${ENV_VALUE} y`), new RegExp(ENV_VALUE));
});

test("what is no secret by these rules stays, and an unchanged value comes back as the same object", () => {
  learnEnvironment({ GIT_ASKPASS: "/usr/local/bin/askpass-helper", SOME_TOKEN_SWITCH: "true", SHORT_PASSWORD: "abc", RANDOM_LOOKING: "x9Kq2mVb7Tz4Lp8Rn3Wd6Ys1" });
  for (const text of ["/usr/local/bin/askpass-helper", "true", "abc", "x9Kq2mVb7Tz4Lp8Rn3Wd6Ys1", "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678", "password: hunter22"]) assert.equal(hideText(text), text);
  const value = { content: [{ type: "text", text: "nothing here" }] };
  assert.equal(hideValue(value), value);
});

test("a provider's signature and an image's bytes are left as they are", () => {
  const hidden = hideValue({ signature: KEY, thinkingSignature: KEY, textSignature: KEY, thoughtSignature: KEY, text: KEY });
  for (const key of ["signature", "thinkingSignature", "textSignature", "thoughtSignature"]) assert.equal(hidden[key], KEY);
  assert.doesNotMatch(hidden.text, /ghp_/);
  assert.equal(hideValue({ type: "image", data: KEY }).data, KEY);
});

test("a call's input gets the value back; a word this process did not hand out stops the call and changes nothing", () => {
  const word = hideText(KEY);
  const input = { edits: [{ oldText: `a=${word}`, newText: `b=${word}` }] };
  assert.equal(refusalFor(input, false), undefined);
  restoreInput(input);
  assert.deepEqual(input, { edits: [{ oldText: `a=${KEY}`, newText: `b=${KEY}` }] });
  const stale = { path: "a", content: `${word} pi_hidden_0000000000000000` };
  assert.equal(refusalFor(stale, false), "gone");
  assert.equal(stale.content, `${word} pi_hidden_0000000000000000`);
});

test("a command never gets a value with characters a shell reads, in any place", () => {
  const value = "pass word$(id)'x\"y";
  learnEnvironment({ HIDDEN_TEST_SHELL_PASSWORD: value });
  const word = hideText(value);
  assert.notEqual(word, value);
  const input = { command: `curl -u x:"${word}" example.test` };
  assert.equal(refusalFor(input, true), "unsafe");
  assert.ok(input.command.includes(word));
  const file = { content: word };
  assert.equal(refusalFor(file, false), undefined);
  restoreInput(file);
  assert.equal(file.content, value);
});

test("a tool that hands its text to a model or runs calls of its own keeps the word; each call it runs gets the value", () => {
  const word = hideText(KEY);
  const hidden = hideValues({ on() {} }, {});
  for (const toolName of ["codemode", "subagent"]) {
    const input = { script: `run(${word})` };
    assert.equal(hidden.check({ toolName, input }), undefined);
    hidden.restore({ toolName, input });
    assert.equal(input.script, `run(${word})`);
  }
  const nested = { command: `echo ${word}` };
  assert.equal(hidden.check({ toolName: "bash", input: nested }), undefined);
  hidden.restore({ toolName: "bash", input: nested });
  assert.equal(nested.command, `echo ${KEY}`);
});

async function session(settings = {}, provider) {
  const root = realpathSync(temporarySync("plp-hidden-"));
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  const sessions = join(root, "sessions");
  mkdirSync(project, { recursive: true });
  mkdirSync(sessions);
  writeFileSync(join(project, "config.txt"), `token=${KEY}\n`);
  writeFileSync(join(project, "AGENTS.md"), `The token is ${KEY}\n`);
  // A folder the user refused, the test's own: a write there is refused wherever the temporary folder is.
  const refused = join(root, "refused");
  mkdirSync(refused);
  writeSettings(join(agentDir, "pi-lot-pack"), { level: "balanced", rules: { directories: [{ path: project, access: "read-and-change" }, { path: refused, access: "blocked" }] } });
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 1 }, ...settings }));
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const faux = fauxProvider({ provider: "plp-hidden", models: [{ id: "scripted", contextWindow: 200000 }], tokensPerSecond: 1000000 });
  const credentials = { read: async () => undefined, list: async () => [], modify: async (_id, change) => change(undefined), delete: async () => {} };
  const models = join(agentDir, "models.json");
  if (provider) writeFileSync(models, JSON.stringify({ providers: { local: { baseUrl: provider.baseUrl, api: "anthropic-messages", apiKey: "made-up", models: [{ id: "claude-sonnet-4-5" }] } } }));
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: provider ? models : null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.create(project, agentDir);
  const resourceLoader = new DefaultResourceLoader({ cwd: project, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, additionalExtensionPaths: [ENTRY] });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  const { session: pi } = await createAgentSession({ cwd: project, agentDir, modelRuntime, model: provider ? modelRuntime.getModel("local", "claude-sonnet-4-5") : faux.getModel(), resourceLoader, settingsManager, sessionManager: SessionManager.create(project, sessions) });
  await pi.bindExtensions({ mode: "print", onError: () => undefined });
  return {
    pi, faux, project, agentDir, refused,
    saved: () => readFileSync(join(sessions, readdirSync(sessions)[0]), "utf8"),
    logs: () => { const dir = join(agentDir, "pi-lot-pack", "permissions", "logs"); return existsSync(dir) ? readdirSync(dir).map((name) => readFileSync(join(dir, name), "utf8")).join("") : ""; },
    async end() {
      await pi.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      pi.dispose();
      if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before;
      // The folder goes when the process ends (`temporarySync`): a session just closed may still be writing a line of its log.
    },
  };
}

const said = (context) => JSON.stringify(context.messages);
const clean = (context) => { assert.ok(!said(context).includes(KEY), "a request held the value"); return context; };

test("the journey: the model reads a key, uses its word in each tool, and neither a request nor the session file holds it", async () => {
  const s = await session();
  try {
    const word = hideText(KEY);
    let told = false;
    const heard = [];
    s.faux.setResponses([
      (context) => { clean(context); heard.push(said(context)); return fauxAssistantMessage(fauxToolCall("read", { path: "config.txt" })); },
      (context) => { clean(context); heard.push(said(context)); return fauxAssistantMessage(fauxToolCall("bash", { command: "cat config.txt" })); },
      (context) => { clean(context); heard.push(said(context)); return fauxAssistantMessage(fauxToolCall("bash", { command: `echo ${word} > out.txt` })); },
      (context) => { clean(context); return fauxAssistantMessage(fauxToolCall("edit", { path: "config.txt", edits: [{ oldText: `token=${word}`, newText: `token=${word}\nnext=1` }] })); },
      (context) => { clean(context); return fauxAssistantMessage(fauxToolCall("write", { path: "copy.txt", content: `k=${word}\n` })); },
      (context) => { clean(context); told = said(context).includes("kept from you"); return fauxAssistantMessage("done"); },
    ]);
    await s.pi.prompt(`my key is ${KEY}`);
    assert.ok(heard[0].includes(word), "the user's message reached the model as the word");
    assert.ok(heard[1].includes(word) && heard[2].includes(word), "the file and the command's output reached it as the word");
    assert.ok(told, "the model is told what the word is");
    // The work is done with the real value, and no file holds the word.
    assert.equal(readFileSync(join(s.project, "out.txt"), "utf8").trim(), KEY);
    assert.equal(readFileSync(join(s.project, "copy.txt"), "utf8"), `k=${KEY}\n`);
    assert.equal(readFileSync(join(s.project, "config.txt"), "utf8"), `token=${KEY}\nnext=1\n`);
    assert.ok(!s.saved().includes(KEY), "the session file held the value");
    assert.ok(!s.logs().includes(KEY), "the log held the value");
  } finally { await s.end(); }
});

test("what reaches a request by another way: the system prompt, a message while idle, the user's own command", async () => {
  const s = await session();
  try {
    await s.pi.sendCustomMessage({ customType: "other", content: `sent ${KEY}`, display: true }, {});
    await s.pi.executeBash(`printf '%s' '${KEY}'`);
    let words = 0;
    s.faux.setResponses([(context) => { clean(context); words = (said(context).match(WORD_ALL) ?? []).length; return fauxAssistantMessage("ok"); }]);
    await s.pi.prompt("next");
    assert.ok(words >= 2, "the message and the command's output reached the request as the word");
  } finally { await s.end(); }
});

test("a request's body, as a provider gets it: the context file's value is hidden in the system prompt, and the last message is the user's", async () => {
  const bodies = [];
  const server = createServer((request, response) => {
    let body = ""; request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      bodies.push(JSON.parse(body));
      response.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send("message_start", { message: { id: "m", type: "message", role: "assistant", content: [], model: "m", stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "ok" } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } });
      send("message_stop", {});
      response.end();
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const s = await session({}, { baseUrl: `http://127.0.0.1:${server.address().port}` });
  try {
    await s.pi.prompt(`first ${KEY}`);
    await s.pi.prompt("second");
    assert.equal(bodies.length, 2);
    for (const body of bodies) {
      const text = JSON.stringify(body);
      assert.ok(!text.includes(KEY), "the body held the value");
      assert.match(JSON.stringify(body.system), /The token is pi_hidden_[0-9a-f]{16}/, "the context file reached the system prompt as the word");
      assert.match(JSON.stringify(body.system), /kept from you/);
      assert.equal(JSON.stringify(body.messages.at(-1)).includes("kept from you"), false, "the note moves the end of a request");
    }
  } finally { await s.end(); server.close(); }
});

test("a summary does not hold a value, also one that reached the session another way", async () => {
  const s = await session();
  try {
    s.faux.setResponses([fauxAssistantMessage("first"), fauxAssistantMessage("second")]);
    await s.pi.prompt(`my key is ${KEY} ` + "pad ".repeat(3000));
    await s.pi.executeBash(`printf '%s' '${KEY}'`);
    await s.pi.prompt("pad ".repeat(3000));
    let summaries = 0;
    const summary = (context) => { clean(context); summaries += 1; return fauxAssistantMessage("summary"); };
    s.faux.setResponses([summary, summary]);
    await s.pi.compact();
    assert.ok(summaries >= 1, "a summary was asked for");
  } finally { await s.end(); }
});

test("a summary of a branch left behind does not hold a value that reached the session another way", async () => {
  const s = await session();
  try {
    s.faux.setResponses([fauxAssistantMessage("first")]);
    await s.pi.prompt("start");
    const start = s.pi.sessionManager.getEntries().find((entry) => entry.message?.role === "user").id;
    await s.pi.executeBash(`printf '%s' '${KEY}'`);
    let summaries = 0;
    s.faux.setResponses([(context) => { clean(context); summaries += 1; return fauxAssistantMessage("summary"); }]);
    await s.pi.navigateTree(start, { summarize: true });
    assert.equal(summaries, 1);
  } finally { await s.end(); }
});

test("a call with a word from before a restart runs nothing, and the model reads why", async () => {
  const s = await session();
  try {
    const stale = "pi_hidden_0000000000000000";
    let result = "";
    s.faux.setResponses([
      fauxAssistantMessage(fauxToolCall("write", { path: "new.txt", content: stale })),
      (context) => { result = said(context); return fauxAssistantMessage("done"); },
    ]);
    await s.pi.prompt("go");
    assert.ok(!existsSync(join(s.project, "new.txt")), "the word was written into a file");
    assert.match(result, /is not known/);
  } finally { await s.end(); }
});

test("the permission gate decides on the word: a call it refuses gets no value, and the log holds none", async () => {
  const s = await session();
  try {
    const word = hideText(ENV_VALUE);
    // In a folder the user refused. Not "above the temporary folder": that is a folder Pi may use where the temporary
    // folder is inside /tmp.
    const outside = join(s.refused, "plp-hidden-outside.txt");
    let result = "";
    s.faux.setResponses([
      fauxAssistantMessage(fauxToolCall("write", { path: outside, content: word })),
      (context) => { result = said(context); return fauxAssistantMessage("done"); },
    ]);
    await s.pi.prompt("go");
    assert.match(result, /This call was blocked\./);
    assert.ok(!existsSync(outside));
    assert.ok(!result.includes(ENV_VALUE));
    assert.ok(!s.logs().includes(ENV_VALUE), "the log held the value");
  } finally { await s.end(); }
});

// Review of the first version: each of these failed on it.

test("the gate holds its own copy of the input: a log line written after the call went on does not get the value", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { hasUI: false });
  const word = hideText(ENV_VALUE);
  const seen = [];
  const { gate } = pi.permissions;
  const check = gate.check;
  gate.check = (event, ...rest) => { seen.push(event.input); return check(event, ...rest); };
  // Not a path of Pi's file tools: one holding a word is refused, as it would be judged with the word and opened with the value.
  const event = { type: "tool_call", toolName: "bash", toolCallId: "c1", input: { command: `echo a-${word}` } };
  await pi.fire("tool_call", event);
  assert.equal(event.input.command, `echo a-${ENV_VALUE}`, "the tool gets the value");
  assert.equal(seen[0].command, `echo a-${word}`, "what the gate holds keeps the word");
});

// Each is a real form of a secret that holds a slash or a dot: a rule that went by shape let them through.
const LOOK_LIKE_PATHS = [
  ["AWS_SECRET_ACCESS_KEY", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYzz1Qw2Er3T"],
  ["SECRET_KEY_BASE", "kT9/xQ2+mVb7/Lp8Rn3Wd6Ys1=="],
  ["DB_PASSWORD", "Summer.2024"],
  ["SMTP_PASSWORD", "Passw0rd.123"],
];

function learnedIn(folder, env) {
  const was = process.cwd();
  process.chdir(folder);
  try { hideValues({ on() {} }, env).learn(folder); } finally { process.chdir(was); }
}

test("a value that looks like a path but is none is still a secret", () => {
  const folder = realpathSync(temporarySync("plp-hidden-"));
  try {
    learnedIn(folder, Object.fromEntries(LOOK_LIKE_PATHS));
    for (const [, value] of LOOK_LIKE_PATHS) assert.doesNotMatch(hideText(`x ${value} y`), new RegExp(value.replace(/[.+/=]/g, "\\$&")), value);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("a value that is a file there is a place: a word must not take a call past what the real path would meet", () => {
  const folder = realpathSync(temporarySync("plp-hidden-"));
  try {
    mkdirSync(join(folder, "config"));
    writeFileSync(join(folder, "config", ".env.prod"), "x");
    writeFileSync(join(folder, "secrets-prod.env"), "x");
    learnedIn(folder, { AUTH_CONFIG: "config/.env.prod", AUTH_FILE: "secrets-prod.env" });
    for (const value of ["config/.env.prod", "secrets-prod.env"]) assert.equal(hideText(value), value);
    const url = "postgres://demo:s3cretPw7Q@db.example.test/app";
    learnedIn(folder, { DATABASE_PASSWORD_URL: url });
    assert.notEqual(hideText(url), url, "a web address with a password is still a value");
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("a value in the user's name or the project's path is not learned: paths the model reads back stay paths", () => {
  const place = realpathSync(temporarySync("plp-hidden-"));
  const folder = join(place, "kimlee5678x");
  mkdirSync(folder);
  try {
    learnedIn(folder, { AUTH_USER: "kimlee5678x" });
    assert.equal(hideText(`${folder}/a.txt`), `${folder}/a.txt`);
  } finally { rmSync(place, { recursive: true, force: true }); }
});

test("a session's start learns the values of its environment", async () => {
  const box = await machine();
  await trusting(box);
  const value = "startupValueQ7Zk2mXv9Rt";
  process.env.HIDDEN_TEST_START_TOKEN = value;
  try {
    const pi = await startPi(box);
    await pi.settle();
    assert.notEqual(hideText(value), value);
  } finally { delete process.env.HIDDEN_TEST_START_TOKEN; }
});

test("a call that cannot use its word stops before anyone is asked", async () => {
  const value = "pa$$word(1)x";
  learnEnvironment({ HIDDEN_TEST_PASSWORD_TWO: value });
  const word = hideText(value);
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  for (const [command, why] of [[`./deploy.sh ${word}`, /characters that a shell reads/], ["./deploy.sh pi_hidden_0000000000000000", /is not known/]]) {
    const result = await pi.fire("tool_call", { type: "tool_call", toolName: "bash", toolCallId: `c${command.length}`, input: { command } });
    assert.match(result?.block ? result.reason : "", why);
  }
  assert.equal(pi.ui.selects.length, 0, "nobody was asked");
  assert.equal(pi.ui.confirms.length, 0, "nobody was asked");
});

test("an input with no word is not written to: a frozen one goes through", () => {
  assert.equal(refusalFor(Object.freeze({ command: "ls" }), true), undefined);
  assert.doesNotThrow(() => restoreInput(Object.freeze({ command: "ls", list: Object.freeze(["a"]) })));
});

test("a tool's other data is hidden too; only an image's bytes stay", () => {
  assert.doesNotMatch(JSON.stringify(hideValue({ details: { data: KEY } })), /ghp_/);
  assert.equal(hideValue({ type: "image", data: KEY }).data, KEY);
});

test("an old session: what the assistant said and called is hidden in a request, what it thought stays", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  const thinking = { type: "thinking", thinking: KEY, thinkingSignature: "s" };
  const messages = [{ role: "assistant", content: [thinking, { type: "text", text: KEY }, { type: "toolCall", id: "1", name: "bash", arguments: { command: KEY } }] }];
  const out = (await pi.fire("context_with_system", { messages }))?.messages[0].content;
  assert.deepEqual(out?.[0], thinking);
  assert.doesNotMatch(JSON.stringify(out?.slice(1)), /ghp_/);
});

test("the note about words is in the system prompt from the start, so no request's end moves", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  const sections = {};
  await pi.fire("before_agent_start", { systemPromptOptions: { sections, skills: [] } });
  assert.match(Object.values(sections).join(" "), /kept from you/);
  hideText(KEY);
  const unchanged = [{ role: "user", content: "hello" }];
  assert.equal(await pi.fire("context_with_system", { messages: unchanged }), undefined, "a request with nothing to hide is left as it is");
});

test("the note's own wording is not a word a call would stop on", () => {
  assert.doesNotMatch(toModel.hidden.note, /pi_hidden_[0-9a-f]{16}/);
});

test("a word beside a letter or `_` is found and gets its value back: text read and written again works", () => {
  learnEnvironment({ HIDDEN_TEST_UNDERSCORE_TOKEN: "uScoreQ7Zk2mXv9Rt" });
  const hidden = hideText("prefix_uScoreQ7Zk2mXv9Rt_suffix and uScoreQ7Zk2mXv9RtX");
  assert.doesNotMatch(hidden, /uScoreQ7/);
  const input = { command: `printf '%s' '${hidden}'`, oldText: hidden };
  assert.equal(refusalFor(input, true), undefined);
  restoreInput(input);
  assert.equal(input.oldText, "prefix_uScoreQ7Zk2mXv9Rt_suffix and uScoreQ7Zk2mXv9RtX");
  assert.doesNotMatch(input.command, WORD);
});

test("a password that starts with `$`, `.`, `/` or `~` is its own text: learned unless it is a place on the disk", () => {
  const folder = realpathSync(temporarySync("plp-hidden-"));
  try {
    const values = { HIDDEN_DOLLAR_PASSWORD: "$SentinelDollarQ7", HIDDEN_DOT_PASSWORD: ".SentinelDotQ7x", HIDDEN_SLASH_PASSWORD: "/SentinelSlashQ7", HIDDEN_TILDE_PASSWORD: "~SentinelTildeQ7" };
    learnedIn(folder, values);
    for (const value of Object.values(values)) assert.equal(hideText(`x ${value} y`).includes(value), false, value);
    writeFileSync(join(folder, ".placeQ7x"), "x");
    learnedIn(folder, { HIDDEN_PLACE_PASSWORD: ".placeQ7x" });
    assert.equal(hideText(".placeQ7x"), ".placeQ7x", "a file there is a place");
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
