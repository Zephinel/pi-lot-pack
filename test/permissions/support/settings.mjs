// The saved settings for tests: written as the extension saves them, the copy with them, and read back.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { layoutOf } from "../../../src/permissions/storage/layout.ts";
import { FORMAT, settingsText } from "../../../src/permissions/storage/settings.ts";

export { layoutOf };

/** The saved settings and their copy, as a save leaves them; `document` without `format`, which is added. */
export function writeSettings(runtimeDir, document) {
  const layout = layoutOf(runtimeDir);
  const text = settingsText({ format: FORMAT, ...document });
  for (const file of [layout.snapshot, layout.copy]) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); }
  return layout;
}

/** Raw text in place of the saved settings, as a damaged or foreign file would be. */
export function writeSnapshotText(runtimeDir, text) {
  const layout = layoutOf(runtimeDir);
  mkdirSync(dirname(layout.snapshot), { recursive: true });
  writeFileSync(layout.snapshot, text);
  return layout;
}

/** What is saved, parsed; `{}` when nothing is. */
export function readSettings(runtimeDir) {
  try { return JSON.parse(readFileSync(layoutOf(runtimeDir).snapshot, "utf8")); } catch { return {}; }
}

/** What is saved, with the keys of `patch` put in place; the others stay. */
export const mergeSettings = (runtimeDir, patch) => { const { format: _format, ...saved } = readSettings(runtimeDir); return writeSettings(runtimeDir, { ...saved, ...patch }); };

/** The sandbox's part of the saved settings, as the tests of the sandbox wrote its own file before; the rest stays. */
export const writeSandbox = (runtimeDir, sandbox) => mergeSettings(runtimeDir, { sandbox });
/** The same, with the runtime folder first, as the tests of the sandbox used to write its file. */
export const putSandbox = (runtimeDir, sandbox) => writeSandbox(runtimeDir, sandbox);
export const readSandbox =(runtimeDir) => readSettings(runtimeDir).sandbox ?? {};
