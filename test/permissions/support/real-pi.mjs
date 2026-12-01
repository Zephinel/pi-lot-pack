// A real Pi session with Pi's scripted provider, its real tools and this extension, in print mode: nothing over the network.
import assert from "node:assert/strict";
import { join } from "node:path";

import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";

import { writeSettings } from "./settings.mjs";

const ENTRY = new URL("../../../extensions/permissions/index.ts", import.meta.url).pathname;

/**
 * `root`: a folder of the test's own, for Pi's files; `home`: `~` for Pi and the extension; `cwd`: where Pi works.
 * `settings`: the saved permission settings. `tools`: extra tools to register, as `pi.registerTool` takes them.
 */
export async function realPi({ root, home, cwd, settings, tools = [] }) {
  const agentDir = join(root, "agent");
  writeSettings(join(agentDir, "pi-lot-pack"), settings);
  const before = { dir: process.env.PI_CODING_AGENT_DIR, home: process.env.HOME };
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.HOME = home;
  const faux = fauxProvider({ provider: "plp-real", models: [{ id: "scripted" }], tokensPerSecond: 100000 });
  const credentials = { read: async () => undefined, list: async () => [], modify: async (_id, change) => change(undefined), delete: async () => {} };
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.create(cwd, agentDir);
  const extensionFactories = tools.length ? [(pi) => { for (const tool of tools) pi.registerTool(tool); }] : [];
  const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: [ENTRY], extensionFactories });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  const sessionManager = SessionManager.create(cwd, join(root, "sessions"));
  const { session: pi } = await createAgentSession({ cwd, agentDir, modelRuntime, model: faux.getModel(), resourceLoader, settingsManager, sessionManager, tools: ["read", "bash", "edit", "write", "grep", "find", "ls", ...tools.map((tool) => tool.name)] });
  await pi.bindExtensions({ mode: "print", onError: () => undefined });
  return {
    /** One call of the model's: what the tool returned, and the call as the session keeps it. */
    async run(tool, input) {
      let result;
      faux.setResponses([
        () => fauxAssistantMessage([fauxToolCall(tool, input)], { stopReason: "toolUse" }),
        (context) => { result = context.messages.at(-1); return fauxAssistantMessage("done"); },
      ]);
      await pi.prompt("go");
      const call = sessionManager.getBranch().flatMap((entry) => (entry.message?.role === "assistant" ? entry.message.content : [])).filter((part) => part.type === "toolCall").at(-1);
      return { text: result.content.map((part) => part.text ?? "").join("\n"), error: result.isError === true, call };
    },
    async end() {
      await pi.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      pi.dispose();
      for (const [key, name] of [["dir", "PI_CODING_AGENT_DIR"], ["home", "HOME"]]) { if (before[key] === undefined) delete process.env[name]; else process.env[name] = before[key]; }
    },
  };
}
