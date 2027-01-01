// One real Pi session in a process of its own, for tests of what is left once Pi has ended: Pi's scripted provider, nothing
// over the network, and only made-up messages. `begin` turns permission diagnostics on in a new session; `resume` opens it again.
//
//   node pi-process.mjs <root> <begin|resume> <message>...
//
// A message is its words, or JSON: { text, images, instead, back }. `instead`: the pictures that another extension puts in the
// place of these, after permissions saw them; `back`: it puts these back into the message itself, once permissions were told
// that it came.
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";

import { createDiagnosticsState } from "../../../src/permissions/storage/diagnostics.ts";
import { layoutOf, writeSettings } from "./settings.mjs";

const [root, turn, ...given] = process.argv.slice(2);
const messages = given.map((one) => (one.startsWith("{") ? JSON.parse(one) : { text: one }));
const [agentDir, project, sessions] = ["agent", "project", "sessions"].map((name) => join(root, name));
if (process.env.PI_CODING_AGENT_DIR !== agentDir) throw new Error("only with an agent folder of its own");
const runtimeDir = join(agentDir, "pi-lot-pack");
if (turn === "begin") {
  mkdirSync(project, { recursive: true });
  writeSettings(runtimeDir, { level: "balanced", rules: { directories: [{ path: project, access: "read-and-change" }] } });
  createDiagnosticsState(layoutOf(runtimeDir)).enable();
}
const faux = fauxProvider({ provider: "plp-process", models: [{ id: "scripted" }], tokensPerSecond: 100000 });
const credentials = { read: async () => undefined, list: async () => [], modify: async (_id, change) => change(undefined), delete: async () => {} };
const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
modelRuntime.registerNativeProvider(faux.provider);
const settingsManager = SettingsManager.create(project, agentDir);
const resourceLoader = new DefaultResourceLoader({ cwd: project, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, extensionFactories: [(pi) => { pi.on("input", ({ text }) => { const { instead } = messages.find((one) => one.text === text) ?? {}; return instead && { action: "transform", text, images: instead }; }); pi.on("message_start", ({ message }) => { const { images, back } = messages.find((one) => one.text === message.content?.[0]?.text) ?? {}; if (back) message.content.splice(1, Infinity, ...images); }); }], additionalExtensionPaths: [fileURLToPath(new URL("../../../extensions/permissions/index.ts", import.meta.url))] });
await resourceLoader.reload();
const sessionManager = turn === "begin" ? SessionManager.create(project, sessions) : SessionManager.open(join(sessions, readdirSync(sessions)[0]));
const { session } = await createAgentSession({ cwd: project, agentDir, modelRuntime, model: faux.getModel(), resourceLoader, settingsManager, sessionManager });
// A terminal in which nobody answers.
const uiContext = new Proxy({ theme: { fg: (_color, text) => text, bold: (text) => text } }, { get: (own, name) => own[name] ?? (["custom", "then"].includes(name) ? undefined : ["select", "confirm", "input"].includes(name) ? async () => undefined : () => undefined) });
await session.bindExtensions({ mode: "tui", uiContext, onError: ({ error }) => { console.error(error); process.exitCode = 1; } });
// At once, as Pi does with what it is started with (`pi "…"`): permission diagnostics are still loading.
for (const message of messages) {
  faux.setResponses([() => fauxAssistantMessage([fauxToolCall("bash", { command: "git status" })], { stopReason: "toolUse" }), () => fauxAssistantMessage("done")]);
  await session.prompt(message.text, { source: "interactive", ...(message.images ? { images: message.images } : {}) });
}
await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
session.dispose();
console.log(sessionManager.getSessionId());
