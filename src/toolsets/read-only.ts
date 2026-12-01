/**
 * Whether a command only reads, as far as the built-in tables can tell. Where there is no sandbox this is all there is
 *: a list of programs and options, which is not the same as a command that cannot write. What it cannot tell
 * counts as not read-only.
 */
import { evaluate } from "../permissions/evaluate/index.ts";
import type { Environment, Rules } from "../permissions/evaluate/types.ts";

/** Every folder may be worked in, with no rule of the user's: only what the command itself does is left to judge. */
const OPEN = { level: "balanced", directories: [{ path: "/", access: "read-and-change" }], commands: [], tools: [], secrets: [], secretExceptions: [], configPaths: [], assignable: [] } as unknown as Rules;

export function onlyReads(command: string, cwd: string, home: string): boolean {
  const environment: Environment = { cwd, home, realpath: (path: string) => path, isDirectory: () => undefined, temporary: [] } as unknown as Environment;
  const { reason, facts } = evaluate({ tool: "bash", input: { command } }, OPEN, environment);
  return reason === "readonly-command" && !facts.complex && !facts.paths.some((path) => path.access === "write");
}
