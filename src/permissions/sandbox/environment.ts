/**
 * Which environment variables a sandboxed command gets (scope table 8.6). A variable is left out
 * when it looks like a secret by the rules of envops (github.com/reorx/envops, `display_value` and
 * `looks_like_secret`), in the same order, kept in `src/redact`: a URL is judged as a URL only. envops masks
 * part of a value for display; here a variable it would mask any part of is left out whole.
 */

import { secretKind } from "../../redact/classify.ts";

/** Why a variable looks secret, if it does; the rules are those of `src/redact`, shared with what is sent to a model. */
export { secretKind };

export interface FilterOptions {
  /** The command's working directory: `PWD` is kept when it says that. */
  cwd: string;
  /** Names the user put back (user-level settings only). */
  keep?: readonly string[];
  /** Leave out a value only for its name or its form, not because it looks random (ordinary work, nobody chose a sandbox). */
  sureOnly?: boolean;
}

/** The environment for a sandboxed command, and the names left out of it. */
export function filterEnvironment(env: Readonly<Record<string, string | undefined>>, options: FilterOptions): { env: Record<string, string>; removed: string[] } {
  const keep = new Set(options.keep ?? []);
  const out: Record<string, string> = {};
  const removed: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    // The shell's own record of where it is: kept when it is that, whatever its name looks like.
    const own = name === "PWD" && value === options.cwd;
    const kind = secretKind(name, value, true);
    if (!own && !keep.has(name) && kind !== undefined && !(options.sureOnly && kind === "random")) removed.push(name);
    else out[name] = value;
  }
  return { env: out, removed };
}
