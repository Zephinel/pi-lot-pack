/**
 * The step before Pi starts, which the shell's `pi` runs (`shell.ts`) through the script `launcher.ts` writes:
 *
 * - `fetch -- <Pi's arguments>` fetches the sessions of the project Pi starts in from each location this computer syncs
 *   sessions with, as one batch, and prints its id; nothing when no location syncs sessions.
 * - `apply [<batch id>] -- <Pi's arguments>` puts that batch and Pi's staging into Pi's sessions folder.
 *
 * Both do nothing when this Pi does not keep its sessions in its own sessions folder: it is told another (`--session-dir`,
 * `PI_CODING_AGENT_SESSION_DIR`, `sessionDir` in the global or the project settings), or none (`--no-session`, and the
 * arguments with which Pi starts no session). Pi's own code decides, as Pi decides when it starts (its `main.js`): the
 * arguments as Pi reads them, `--agent-dir` included, and the settings as Pi reads them.
 */
import { words } from "./copy.ts";
import { fetchSessions } from "./service.ts";
import { folderOf } from "./sessions.ts";
import { installSessions } from "./staging.ts";

/** What of Pi's own code the step uses: the script loads it from the Pi that wrote it. */
export interface PiParts {
  getAgentDir(): string;
  /** The name of the variable that gives Pi another sessions folder. */
  readonly ENV_SESSION_DIR: string;
  /** Takes `--agent-dir <dir>` out of the arguments, and makes `getAgentDir` give it. */
  applyAgentDirArg(args: string[]): { kind: "ok"; args: string[] } | { kind: "error" };
  parseArgs(args: string[]): { sessionDir?: string; noSession?: boolean; help?: boolean; listModels?: unknown };
  SettingsManager: { create(cwd: string, agentDir: string): { getSessionDir(): string | undefined } };
}

/** Whether Pi, started with `args` in `cwd`, keeps its session in its own sessions folder; the agent folder if so. */
function ownSessions(args: string[], pi: PiParts, cwd: string, env: NodeJS.ProcessEnv): string | undefined {
  const taken = pi.applyAgentDirArg(args);
  if (taken.kind !== "ok") return undefined;
  const parsed = pi.parseArgs(taken.args);
  if (parsed.noSession || parsed.help || parsed.listModels !== undefined || parsed.sessionDir || env[pi.ENV_SESSION_DIR]) return undefined;
  const agentDir = pi.getAgentDir();
  return pi.SettingsManager.create(cwd, agentDir).getSessionDir() ? undefined : agentDir;
}

/**
 * Runs the step `argv` asks for; resolves to the exit code: 0 when done or when there is nothing to do, 1 when the
 * fetch found another sync running, 2 when `argv` is not a step.
 */
export async function prelaunch(argv: readonly string[], pi: PiParts, print: (line: string) => void, cwd = process.cwd(), env = process.env): Promise<number> {
  const split = argv.indexOf("--");
  if (split < 0) return 2;
  const [step, ...rest] = argv.slice(0, split);
  if (!(step === "fetch" && rest.length === 0) && !(step === "apply" && rest.length <= 1)) return 2;
  const agentDir = ownSessions(argv.slice(split + 1), pi, cwd, env);
  if (agentDir === undefined) return 0;
  if (step === "apply") {
    await installSessions(agentDir, rest[0]);
    return 0;
  }
  const id = await fetchSessions(agentDir, [folderOf(cwd)], { message: words.commitMessage });
  if (id === "busy") return 1;
  if (id) print(id);
  return 0;
}
