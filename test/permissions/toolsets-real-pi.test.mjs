/**
 * Tool sets in a real Pi session, with Pi's scripted provider and nothing over the network: what a request really
 * declares, across a run, a switch inside a run and /reload.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentSystemMessage, getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai";

import { writeSettings } from "./support/settings.mjs";
import { temporarySync } from "../support/temporary.mjs";

import { capability } from "../../extensions/shared/capabilities.ts";

/** Whether commands run in the sandbox is lent only where there can be one. */
const SANDBOX = process.platform === "darwin" ? ["sandboxed"] : [];
const PERMISSIONS = new URL("../../extensions/permissions/index.ts", import.meta.url).pathname;
const TOOLSETS = new URL("../../extensions/toolsets/index.ts", import.meta.url).pathname;
/** The orders two packages installed apart may load in; the package itself lists the tool sets first. */
const ORDERS = { "tool sets first": [TOOLSETS, PERMISSIONS], "permissions first": [PERMISSIONS, TOOLSETS] };

/** `flag`: what `--toolset` names. `from`: the `root` and session file of an earlier one, to resume it. */
async function session(entries = ORDERS["tool sets first"], { flag, from } = {}) {
  const root = from?.root ?? realpathSync(temporarySync("plp-toolset-pi-"));
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "README.md"), "sentinel");
  writeSettings(join(agentDir, "pi-lot-pack"), { level: "balanced", rules: { directories: [{ path: project, access: "read-and-change" }] } });
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const faux = fauxProvider({ provider: "plp-toolsets", models: [{ id: "scripted" }], tokensPerSecond: 100000 });
  const credentials = { read: async () => undefined, list: async () => [], modify: async (_id, change) => change(undefined), delete: async () => {} };
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.create(project, agentDir);
  const resourceLoader = new DefaultResourceLoader({ cwd: project, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: entries });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  // As Pi gives the command line's flags to its extensions.
  if (flag) resourceLoader.getExtensions().runtime.flagValues.set("toolset", flag);
  const sessionManager = from ? SessionManager.open(from.file) : SessionManager.create(project, join(root, "sessions"));
  const { session: pi } = await createAgentSession({ cwd: project, agentDir, modelRuntime, model: faux.getModel(), resourceLoader, settingsManager, sessionManager });
  // As Pi's modes bind it: with a listener, /reload starts the session anew.
  await pi.bindExtensions({ mode: "print", onError: () => undefined });
  async function stop() {
    await pi.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    pi.dispose();
    if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before;
  }
  return {
    pi, faux,
    tools: () => pi.getActiveToolNames().sort(),
    /** Whether every tool active at first is active, also after a set that turned others on. */
    all: (first) => first.every((tool) => pi.getActiveToolNames().includes(tool)),
    set: () => capability(sessionManager, "readOnly")?.() ? "read-only" : "other",
    /** Quits and starts Pi on the same session again. */
    async resume(options = {}) {
      await stop();
      delete globalThis[Symbol.for("pi-lot-pack:toolsets-process")];
      return session(entries, { ...options, from: { root, file: sessionManager.getSessionFile() } });
    },
    async end() {
      await stop();
      // The folder goes when the process ends (`temporarySync`): a session just closed may still be writing a line of its log.
    },
  };
}

const declared = (context) => getCurrentTools(context.messages).map((tool) => tool.name).sort();
/** What a request tells the model about tool sets: the whole of it is at the start. */
const heard = (context) => {
  assert.equal(context.messages.filter((message) => JSON.stringify(message).includes("<tool_set>")).length <= 1, true);
  return context.messages[0].sections?.tool_set;
};

for (const [order, entries] of Object.entries(ORDERS)) {
  test(`${order}: a request in read-only declares only its tools, and the model is told; back in normal, all are back`, async () => {
    const { pi, faux, tools, all, end } = await session(entries);
    try {
      const initial = tools();
      await pi.prompt("/toolset read-only");
      let request;
      faux.setResponses([(context) => { request = { tools: declared(context), said: heard(context) }; return fauxAssistantMessage("done"); }]);
      await pi.prompt("look");
      assert.equal(request.tools.includes("edit"), false);
      assert.equal(request.tools.includes("write"), false);
      assert.ok(request.tools.includes("read"));
      assert.match(request.said, /read-only/);
      await pi.prompt("/toolset normal");
      faux.setResponses([(context) => { request = { tools: declared(context), said: heard(context) }; return fauxAssistantMessage("done"); }]);
      await pi.prompt("go");
      assert.ok(request.tools.includes("edit"));
      assert.match(request.said, /usual tools/);
      assert.ok(all(initial));
    } finally { await end(); }
  });

  test(`${order}: a switch inside a run: the next request has the tools and hears of it, and the last word is the set in force`, async () => {
    const { pi, faux, tools, all, end } = await session(entries);
    try {
      const initial = tools();
      await pi.prompt("/toolset read-only");
      let next;
      faux.setResponses([
        async () => { await pi.prompt("/toolset normal"); return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" }); },
        (context) => { next = { tools: declared(context), said: heard(context) }; return fauxAssistantMessage("done"); },
      ]);
      await pi.prompt("read it");
      assert.ok(next.tools.includes("edit"));
      assert.match(next.said, /usual tools/);
      assert.ok(all(initial));
    } finally { await end(); }
  });

  test(`${order}: /reload in read-only, then normal: the tools from before are back`, async () => {
    const { pi, tools, all, set, end } = await session(entries);
    try {
      const initial = tools();
      await pi.prompt("/toolset read-only");
      await pi.reload();
      assert.equal(set(), "read-only", "the set holds after /reload");
      await pi.prompt("/toolset normal");
      assert.ok(all(initial));
    } finally { await end(); }
  });

  test(`${order}: chat-only: a request declares no tools`, async () => {
    const { pi, faux, end } = await session(entries);
    try {
      await pi.prompt("/toolset chat-only");
      const seen = [];
      faux.setResponses([
        (context) => { seen.push(declared(context)); return fauxAssistantMessage("done"); },
      ]);
      await pi.prompt("hello");
      assert.deepEqual(seen[0].filter((tool) => tool !== "request_approval"), []);
    } finally { await end(); }
  });

  test(`${order}: the prompt's list of tools and its rules name only the tools the set allows, as the declarations do`, async () => {
    const { pi, faux, end } = await session(entries);
    try {
      const prompts = [];
      const listed = (context) => {
        const sections = getCurrentSystemMessage(context.messages)?.sections ?? {};
        prompts.push({ tools: sections.tools ?? "", rules: sections.rules ?? "", declared: declared(context) });
        return fauxAssistantMessage("done");
      };
      await pi.prompt("/toolset chat-only");
      faux.setResponses([listed]);
      await pi.prompt("hello");
      await pi.prompt("/toolset read-only");
      faux.setResponses([listed]);
      await pi.prompt("look");
      await pi.prompt("/toolset normal");
      faux.setResponses([listed]);
      await pi.prompt("go");
      const [chat, read, normal] = prompts;
      for (const tool of ["read", "bash", "edit", "write"]) assert.doesNotMatch(chat.tools, new RegExp(`^- ${tool}:`, "m"), `chat-only lists ${tool}`);
      assert.doesNotMatch(chat.rules, /Use edit|Use write|Use read/);
      assert.match(read.tools, /^- read:/m);
      assert.doesNotMatch(read.tools, /^- (edit|write):/m);
      assert.doesNotMatch(read.rules, /Use edit|Use write/);
      assert.match(normal.tools, /^- edit:/m);
      assert.match(normal.rules, /Use edit/);
      // Nothing of the set's own machinery reaches the model.
      for (const seen of prompts) assert.equal([...seen.declared, seen.tools].join(" ").includes("toolset_"), false);
    } finally { await end(); }
  });

  test(`${order}: page: repeated switches inside a run and a retry: the next request has the last set's tools and words, and one note only`, async () => {
    const { pi, faux, tools, all, end } = await session(entries);
    try {
      const initial = tools();
      let next;
      faux.setResponses([
        async () => { await pi.prompt("/toolset read-only"); await pi.prompt("/toolset chat-only"); await pi.prompt("/toolset normal"); return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" }); },
        (context) => { next = { tools: declared(context), said: JSON.stringify(context.messages) }; return fauxAssistantMessage("done"); },
      ]);
      await pi.prompt("go");
      assert.ok(next.tools.includes("edit"));
      assert.equal(next.said.split("usual tools").length - 1, 1, "one note");
      assert.equal(next.said.includes("Do not try to change"), false, "nothing stale");
      assert.ok(all(initial));
      assert.equal(JSON.stringify(pi.sessionManager.getEntries()).includes("usual tools"), false, "the note is not in the session");
    } finally { await end(); }
  });

  test(`${order}: after /reload each extension's new instance holds the session's slots, also once the old one has shut down`, async () => {
    const { pi, end } = await session(entries);
    try {
      await pi.prompt("/toolset read-only");
      const before = pi.sessionManager;
      await pi.reload();
      assert.equal(pi.sessionManager, before, "the session's manager is the same object across /reload");
      for (const key of ["toolFilter", "readOnly", ...SANDBOX, "internalTools", "codeReader"]) assert.ok(capability(pi.sessionManager, key), key);
      assert.deepEqual(capability(pi.sessionManager, "readOnly")(), { network: true });
      assert.equal((await capability(pi.sessionManager, "toolFilter")({ toolName: "write", toolCallId: "w1", input: {} }, { cwd: pi.sessionManager.getCwd() }))?.block, true);
    } finally { await end(); }
  });
}

test("the tool sets alone: a request in read-only declares only its tools, and a command it cannot tell reads is refused", async () => {
  const { pi, faux, end } = await session([TOOLSETS]);
  try {
    await pi.prompt("/toolset read-only");
    const seen = [];
    faux.setResponses([
      (context) => { seen.push(declared(context)); return fauxAssistantMessage([fauxToolCall("bash", { command: "npm test" })], { stopReason: "toolUse" }); },
      (context) => { seen.push(JSON.stringify(context.messages)); return fauxAssistantMessage("done"); },
    ]);
    await pi.prompt("test it");
    assert.deepEqual(seen[0], ["bash", "find", "grep", "ls", "read"]);
    assert.match(seen[1], /allows only read-only commands/);
    for (const key of ["sandboxed", "internalTools", "codeReader"]) assert.equal(capability(pi.sessionManager, key), undefined, key);
  } finally { await end(); }
});

test("the permission extension alone loads with no /toolset, and lends what it has", async () => {
  const { pi, end } = await session([PERMISSIONS]);
  try {
    assert.equal(pi.extensionRunner.getRegisteredCommands().some((command) => command.name === "toolset"), false);
    await pi.prompt("/permissions status");
    assert.equal(capability(pi.sessionManager, "toolFilter"), undefined);
    assert.ok(capability(pi.sessionManager, "codeReader"));
    assert.equal(capability(pi.sessionManager, "sandboxed") !== undefined, SANDBOX.length > 0);
  } finally { await end(); }
});

/** A message and its answer. */
async function run({ pi, faux }) {
  faux.setResponses([() => fauxAssistantMessage("done")]);
  await pi.prompt("look");
}

async function usualTools() {
  const plain = await session();
  try { return plain.tools(); } finally { await plain.end(); }
}

test("--toolset, then /reload: the set holds until the user switches", async () => {
  const it = await session(undefined, { flag: "read-only" });
  try {
    await it.pi.reload();
    assert.equal(it.set(), "read-only");
    await it.pi.prompt("/toolset normal");
    await it.pi.reload();
    assert.equal(it.set(), "other", "normal was chosen since, so the flag no longer applies");
  } finally { await it.end(); }
});

test("--toolset, then resumed without it: the set comes back, as one that was switched to does", async () => {
  const usual = await usualTools();
  let it = await session(undefined, { flag: "read-only" });
  try {
    await run(it);
    it = await it.resume();
    assert.equal(it.set(), "read-only");
    await it.pi.prompt("/toolset normal");
    it = await it.resume();
    assert.equal(it.set(), "other");
    assert.ok(it.all(usual), "back in normal and quit before a message: no tool is missing");
  } finally { await it.end(); }
});

test("resumed with --toolset: the one given now applies, also over a set that was switched to, and opening adds nothing to the session", async () => {
  const usual = await usualTools();
  let it = await session();
  try {
    await it.pi.prompt("/toolset read-only");
    await run(it);
    const file = it.pi.sessionManager.getSessionFile();
    const before = readFileSync(file, "utf8");
    for (const [flag, set] of [["chat-only", "other"], ["normal", "other"], ["nope", "read-only"]]) {
      it = await it.resume({ flag });
      assert.equal(it.set(), set, flag);
      await it.pi.reload();
      assert.equal(readFileSync(file, "utf8"), before, flag);
      assert.ok(it.all(usual));
    }
  } finally { await it.end(); }
});

test("a message, a switch and /tree back to the message: the tools and the set the session had there", async () => {
  const usual = await usualTools();
  const it = await session();
  try {
    await run(it);
    const before = it.pi.sessionManager.getLeafId();
    // A tool turned off after that point is not off at it.
    it.pi.setActiveToolsByName(usual.filter((tool) => tool !== "write"));
    await it.pi.prompt("/toolset read-only");
    await run(it);
    await it.pi.navigateTree(before);
    assert.equal(it.set(), "other");
    assert.deepEqual(it.tools(), usual);
  } finally { await it.end(); }
});

test("a switch to normal while the model answers: the same answer's calls run", async () => {
  const it = await session();
  try {
    await it.pi.prompt("/toolset read-only");
    let results;
    it.faux.setResponses([
      async () => { await it.pi.prompt("/toolset normal"); return fauxAssistantMessage([fauxToolCall("write", { path: "new.txt", content: "x" })], { stopReason: "toolUse" }); },
      (context) => { results = context.messages.filter((message) => message.role === "toolResult"); return fauxAssistantMessage("done"); },
    ]);
    await it.pi.prompt("write it");
    assert.equal(results.at(-1).isError, false, JSON.stringify(results));
  } finally { await it.end(); }
});

test("each request starts with the whole of the one before, so a provider's cache holds, until the set changes; the session keeps nothing of it", async () => {
  const { pi, faux, end } = await session();
  try {
    const sent = [];
    const answer = (message) => (context) => { sent.push(structuredClone(context.messages)); return message; };
    const ask = async () => { faux.setResponses([answer(fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" })), answer(fauxAssistantMessage("done"))]); await pi.prompt("look"); };
    for (const name of ["read-only", "normal"]) {
      await pi.prompt(`/toolset ${name}`);
      await ask();
      const from = sent.length - 2;
      await ask();
      await pi.reload();
      await ask();
      assert.ok(heard({ messages: sent.at(-1) })?.includes(name));
      for (let i = from + 1; i < sent.length; i++) {
        // As providers without system messages in the conversation get it, too.
        const whole = (messages) => [getCurrentSystemMessage(messages), ...messages.filter((message) => message.role !== "system")];
        for (const as of [(messages) => messages, whole]) assert.deepEqual(as(sent[i]).slice(0, as(sent[i - 1]).length), as(sent[i - 1]), `${name}, request ${i}`);
        // The order of the sections, too, which deepEqual does not compare.
        assert.equal(getCurrentSystemPrompt(sent[i]), getCurrentSystemPrompt(sent[i - 1]), `${name}, request ${i}`);
      }
    }
    assert.equal(JSON.stringify(pi.sessionManager.getEntries()).includes("tool_set"), false);
  } finally { await end(); }
});
