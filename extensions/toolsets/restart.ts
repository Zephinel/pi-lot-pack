/**
 * Pi only: Pi as it is after installing cannot be reached from inside a session, because no interface unloads
 * an extension. So the process is replaced as it exits, with the switches that keep everything else from loading.
 * Measured on Pi 1.5.0.
 */
import { spawnSync } from "node:child_process";

/** `--session-dir`: its sessions are kept apart, so that `pi -c` afterwards finds the session it left. */
export function pureArguments(model: string | undefined, thinking: string | undefined, sessions: string): string[] {
  return [
    "-ne", "-ns", "-np", "--no-mcp", "-nc", "-na", "--append-system-prompt", "",
    ...(model ? ["--model", model] : []), ...(thinking ? ["--thinking", thinking] : []),
    "--session-dir", sessions,
  ];
}

export interface Restart {
  execve?: (file: string, args: readonly string[], env: NodeJS.ProcessEnv) => void;
  spawn?: (file: string, args: readonly string[]) => { status: number | null; error?: Error };
  said?: (line: string) => void;
}

/**
 * What runs as the process exits, once Pi has given the terminal back. `process.execve` leaves nothing behind. Where
 * there is none (Node before 23.11, Windows), the old process waits for the new one.
 */
export function replaceProcess(args: readonly string[], failed: string, how: Restart = {}): void {
  const execve = how.execve ?? (process as unknown as { execve?: Restart["execve"] }).execve?.bind(process);
  const first = [...process.execArgv, process.argv[1]!, ...args];
  try { if (execve) { execve(process.execPath, [process.execPath, ...first], { ...process.env, PI_OFFLINE: "1" }); return; } } catch { /* the slower way below */ }
  const spawn = how.spawn ?? ((file: string, given: readonly string[]) => spawnSync(file, given, { stdio: "inherit", env: { ...process.env, PI_OFFLINE: "1" } }));
  const ran = spawn(process.execPath, first);
  if (ran.error) (how.said ?? ((line) => process.stderr.write(`${line}\n`)))(failed);
  else process.exitCode = ran.status ?? 1;
}
