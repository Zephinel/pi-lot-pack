// A computer on which Approve for me may answer, with a model of the test's own, and the copy that an export makes of what
// permission diagnostics saved there. No command is run and nothing is sent.
import assert from "node:assert/strict";

import { HARM_QUESTIONS } from "../../../src/permissions/delegate/judge.ts";
import { SENDS } from "../../../src/permissions/delegate/state.ts";
import { collecting, exported, read, writes, written } from "./diagnostics.mjs";
import { readExport } from "./exports.mjs";
import { BUILTINS, builtin } from "./fake-pi.mjs";
import { mergeSettings, readSettings } from "./settings.mjs";

const MODEL = {
  findOfType: (_type, provider, id) => ({ provider, id }), getAvailableOfType: async () => [{ provider: "typesafe", id: "jev-latest" }],
  classify: async () => ({ provider: "typesafe", model: "jev-latest", stopReason: "stop", usage: { input: 1, output: 1, totalTokens: 2, cost: { total: 0 } }, answers: Object.fromEntries(["relevant", ...HARM_QUESTIONS].map((name) => [name, { type: "bool", probability: 0.05 }])) }),
};
/** A machine with these rules for commands, on which Approve for me may answer. */
export async function answering({ commands = [], message = "Build it.", ...options } = {}) {
  const { box, pi } = await collecting({ modelRegistry: MODEL, tools: [...BUILTINS, builtin("send_mail", { to: { type: "string" } })], ...options });
  mergeSettings(box.runtimeDir, { rules: { ...readSettings(box.runtimeDir).rules, commands }, delegate: { answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
  pi.permissions.rules.checkStale(true);
  pi.ui.answer = (_title, labels) => labels.find((label) => label.startsWith("Allow once"));
  await writes(pi, message);
  return { box, pi, runs: async (...lines) => { for (const [index, command] of lines.entries()) await pi.call("bash", { command }, `c${index}`); await written(pi); return read(box); } };
}
export const copyOf = async (box) => { const { folder } = await exported(box); const { problems, ...rest } = readExport(folder); assert.deepEqual(problems, []); return { folder, ...rest }; };
