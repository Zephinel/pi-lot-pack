// What the tests of permission diagnostics share: a machine that has them on, and the records as they are on disk.
// Judging a call again from its record alone is in replay.mjs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import fsPromises, { realpath } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";

import { createDiagnostics } from "../../../extensions/permissions/diagnostics.ts";
import { exportSaved } from "../../../src/permissions/diagnostics/export.ts";
import { layoutOf } from "../../../src/permissions/storage/layout.ts";
import { createDiagnosticsState } from "../../../src/permissions/storage/diagnostics.ts";
import { temporary } from "../../support/temporary.mjs";
import { HOME, PROJECT } from "./corpus-fixture.mjs";
import { machine, startPi, trusting } from "./fake-pi.mjs";

/** `at`: the time it says it is, when it turns something on or clears it. */
export const stateOf = (box, at) => createDiagnosticsState(layoutOf(box.runtimeDir), ...(at === undefined ? [] : [() => at]));
export const folderOf = (box) => layoutOf(box.runtimeDir).diagnostics;
/** Every file under the folder, by its path in it. */
export const filesOf = (box) => (existsSync(folderOf(box)) ? readdirSync(folderOf(box), { recursive: true }).filter((name) => name.endsWith(".jsonl")).sort() : []);
export const textOf = (box) => filesOf(box).map((name) => readFileSync(join(folderOf(box), name), "utf8")).join("");
export const read = (box) => textOf(box).split("\n").filter(Boolean).map((line) => JSON.parse(line));

/** A machine that trusts its project, with diagnostics on, and a Pi on it. `random`: 1 leaves out all that chance may. `since`: when they were
 * turned on; before every message, where a test does not say. */
export async function collecting({ on = true, since = 0, random = 0, level, writer, ...options } = {}) {
  const box = await machine();
  await trusting(box, level);
  if (on) stateOf(box, since).enable();
  const pi = await startPi(box, { mode: "tui", diagnostics: { random: () => random, ...(writer ? { writer } : {}) }, ...options });
  return { box, pi, records: async () => { await written(pi); return read(box); } };
}
/** Waits until what was told is on the disk. */
export async function written(pi) { await (await pi.permissions.diagnostics())?.flush(); }
/** Pi's word on how a call went. */
export async function ran(pi, toolCallId, { isError = false, durationMs = 5, toolName = "bash" } = {}) {
  await pi.fire("tool_result", { toolCallId, toolName, isError, content: [], input: {} });
  await pi.fire("tool_execution_end", { toolCallId, toolName, isError, ...(durationMs === null ? {} : { durationMs }) });
}
/** The user writes: through the editor and into the session, as Pi does both. */
export async function writes(pi, text, { source = "interactive", at } = {}) {
  await pi.fire("input", { source, text });
  pi.say(text);
  const { message } = pi.context.sessionManager.getBranch().at(-1);
  if (at !== undefined) message.timestamp = at;
  await pi.fire("message_start", { message });
}

/** An export of a machine's diagnostics into a folder of the test's own. */
export async function exported(box, options = {}) {
  const into = options.into ?? await realpath(await temporary("plp-export-"));
  const found = stateOf(box).look(true);
  const made = await exportSaved({ root: folderOf(box), into, key: found.own?.key, by: { extension: "0.0.0-test", commit: null }, readme: "readme", ...options });
  return { into, ...made, ...(made.because ? { complete: !made.because.length } : {}) };
}
export const treeOf = (folder) => readdirSync(folder, { recursive: true }).map(String).sort();
/** A function of node:fs/promises in the place of its own, while `work` runs. */
export async function instead(name, make, work) {
  const own = fsPromises[name];
  fsPromises[name] = make(own);
  syncBuiltinESMExports();
  try { return await work(); } finally { fsPromises[name] = own; syncBuiltinESMExports(); }
}

export * from "./replay.mjs";

/** Diagnostics that write into this test. */
export function inMemory({ random = () => 0, names = { home: HOME, user: "u", host: "computer" }, ...options } = {}) {
  let text = "";
  const at = { source: "s_1", batch: "b_1", key: "0".repeat(64), since: new Date(0).toISOString(), folder: "/nowhere" };
  const diagnostics = createDiagnostics({
    state: { look: () => ({ is: "on", collection: at }), current: () => at, size: () => 0, root: "/nowhere/diagnostics", file: "/nowhere/diagnostics.json" }, names, random,
    session: () => ({ cwd: PROJECT, project: PROJECT, run: { kind: "main", because: "screen", screen: true } }),
    tools: () => [], ownBash: () => false, fromExtension: () => false, about: () => ({}),
    writer: { append: async (_file, more) => { text += more; } }, ...options,
  });
  return { diagnostics, records: async () => { await diagnostics.flush(); return text.split("\n").filter(Boolean).map((line) => JSON.parse(line)); } };
}
