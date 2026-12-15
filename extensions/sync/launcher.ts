/**
 * The script the shell's `pi` runs before Pi starts (`shell.ts`, `prelaunch.ts`), at a place that does not change:
 * `pi-lot-pack/sync/bin/pi-sessions` in the agent folder. Written again each time Pi starts, for the Pi that starts it:
 *
 * - The Node that runs this Pi, by its path: the shell that runs the script may not have it on its PATH (Pi's own
 *   installer puts its Node there only for Pi).
 * - This Pi's jiti, with `@earendil-works/pi-coding-agent` led to this Pi's `dist/config.js`: loading all of Pi takes
 *   about a second, too long before each start.
 * - This Pi's code that reads the arguments and the settings, so that the step decides as Pi does.
 * - This extension, where it is installed.
 *
 * When one of them is gone (Pi was updated and its old folder removed), the script fails, and the shell starts Pi as
 * it is; that Pi writes the script again.
 */
import { createRequire } from "node:module";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { chmod, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ownFolder } from "./paths.ts";
import { replace } from "./state.ts";

const PACKAGE = "@earendil-works/pi-coding-agent";

/** The script the shell runs, in the agent folder `agentDir`. */
export const launcherPath = (agentDir: string): string => join(ownFolder(agentDir), "bin", "pi-sessions");

/** The folder of Pi's package that holds `script`, the file Pi was started from; none when it is not in one. */
export function piPackageOf(script: string | undefined): string | undefined {
  if (!script) return undefined;
  let at: string;
  try { at = realpathSync(script); } catch { return undefined; }
  for (let up = dirname(at); up !== dirname(up); up = dirname(up)) {
    try {
      if ((JSON.parse(readFileSync(join(up, "package.json"), "utf8")) as { name?: unknown }).name === PACKAGE) return up;
    } catch { /* not a package's folder */ }
  }
  return undefined;
}

export interface LauncherParts {
  /** The Node that runs Pi. */
  readonly node: string;
  /** The folder of Pi's package. */
  readonly pi: string;
  /** The folder of this extension. */
  readonly extension: string;
}

/** `text` as one word of a POSIX shell, whatever it holds. */
export const shellWord = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * Writes the script for `parts`; a file that already says the same is left as it is. Resolves to whether it is
 * there: not when this Pi has no jiti of its own (a single-file build).
 */
export async function writeLauncher(agentDir: string, parts: LauncherParts): Promise<boolean> {
  let jiti: string;
  try { jiti = createRequire(join(parts.pi, "package.json")).resolve("jiti"); } catch { return false; }
  const config = join(parts.pi, "dist", "config.js");
  if (!existsSync(config)) return false;
  const file = launcherPath(agentDir);
  const module = `${file}.mjs`;
  const at = (path: string) => JSON.stringify(join(parts.pi, "dist", path));
  const code = [
    "// Written by Pi-lot Pack's sync each time Pi starts: the step before Pi starts, with this Pi's own code.",
    'import { createRequire } from "node:module";',
    'import { pathToFileURL } from "node:url";',
    "const load = (path) => import(pathToFileURL(path).href);",
    `const config = await load(${at("config.js")});`,
    `const [{ applyAgentDirArg }, { parseArgs }, { SettingsManager }] = await Promise.all([load(${at("cli/agent-dir-arg.js")}), load(${at("cli/args.js")}), load(${at("core/settings-manager.js")})]);`,
    `const { createJiti } = createRequire(import.meta.url)(${JSON.stringify(jiti)});`,
    `const jiti = createJiti(import.meta.url, { alias: { ${JSON.stringify(PACKAGE)}: ${at("config.js")} } });`,
    `const { prelaunch } = await jiti.import(${JSON.stringify(join(parts.extension, "prelaunch.ts"))});`,
    "process.exitCode = await prelaunch(process.argv.slice(2), { getAgentDir: config.getAgentDir, ENV_SESSION_DIR: config.ENV_SESSION_DIR, applyAgentDirArg, parseArgs, SettingsManager }, (line) => console.log(line));",
    "",
  ].join("\n");
  const script = `#!/bin/sh\nexec ${shellWord(parts.node)} ${shellWord(module)} "$@"\n`;
  await mkdir(dirname(file), { recursive: true });
  for (const [path, text] of [[module, code], [file, script]] as const) {
    if (await readFile(path, "utf8").catch(() => undefined) !== text) await replace(path, text);
  }
  await chmod(file, 0o755);
  return true;
}

/**
 * Writes the script for the Pi that runs now, started from `script`; nothing when Pi was not started from its package.
 * One that cannot be written is left: the shell starts Pi without it.
 */
export async function refreshLauncher(agentDir: string, script = process.argv[1]): Promise<void> {
  const pi = piPackageOf(script);
  if (pi) await writeLauncher(agentDir, { node: process.execPath, pi, extension: dirname(fileURLToPath(import.meta.url)) }).catch(() => undefined);
}
