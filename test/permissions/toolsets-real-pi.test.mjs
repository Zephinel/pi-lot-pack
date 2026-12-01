/**
 * Tool sets in a real Pi session, with Pi's scripted provider and nothing over the network: what a request really
 * declares, across a run, a switch inside a run and /reload.
 */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentTools } from "@earendil-works/pi-ai";

import { writeSettings } from "./support/settings.mjs";
import { temporarySync } from "../support/temporary.mjs";

const ENTRY = new URL("../../extensions/permissions/index.ts", import.meta.url).pathname;

async function session() {
  const root = realpathSync(temporarySync("plp-toolset-pi-"));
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
  const resourceLoader = new DefaultResourceLoader({ cwd: project, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: [ENTRY] });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  const { session: pi } = await createAgentSession({ cwd: project, agentDir, modelRuntime, model: faux.getModel(), resourceLoader, settingsManager, sessionManager: SessionManager.create(project, join(root, "sessions")) });
  // As Pi's modes bind it: with a listener, /reload starts the session anew.
  await pi.bindExtensions({ mode: "print", onError: () => undefined });
  return {
    pi, faux,
    tools: () => pi.getActiveToolNames().sort(),
    async end() {
      await pi.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      pi.dispose();
      if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before;
      rmSync(root, { recursive: true, force: true });
    },
  };
}

const declared = (context) => getCurrentTools(context.messages).map((tool) => tool.name).sort();
/** The last thing a request tells the model about tool sets. */
const heard = (context) => { const said = JSON.stringify(context.messages); return said.lastIndexOf("usual tools") > said.lastIndexOf("read-only") ? "usual tools" : said.includes("read-only") ? "read-only" : undefined; };

test("a request in read-only declares only its tools, and the model is told; back in normal, all are back", async () => {
  const { pi, faux, tools, end } = await session();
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
    assert.deepEqual(tools(), initial);
  } finally { await end(); }
});

test("a switch inside a run: the next request has the tools and hears of it, and the last word is the set in force", async () => {
  const { pi, faux, tools, end } = await session();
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
    assert.deepEqual(tools(), initial);
  } finally { await end(); }
});

test("/reload in read-only, then normal: the tools from before are back", async () => {
  const { pi, tools, end } = await session();
  try {
    const initial = tools();
    await pi.prompt("/toolset read-only");
    await pi.reload();
    assert.equal(tools().includes("edit"), false, "the set holds after /reload");
    await pi.prompt("/toolset normal");
    assert.deepEqual(tools(), initial);
  } finally { await end(); }
});

test("chat-only: a request declares no tools", async () => {
  const { pi, faux, end } = await session();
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

test("page: repeated switches inside a run and a retry: the next request has the last set's tools and words, and one note only", async () => {
  const { pi, faux, tools, end } = await session();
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
    assert.deepEqual(tools(), initial);
    assert.equal(JSON.stringify(pi.sessionManager.getEntries()).includes("usual tools"), false, "the note is not in the session");
  } finally { await end(); }
});
