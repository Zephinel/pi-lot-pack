/**
 * Where this extension keeps its files on the user's computer: one folder, `<agent dir>/pi-lot-pack/permissions/`.
 *
 * - `settings.json`: a copy of the saved settings, made again after every save, for the user to read. Nothing decides by it.
 * - `state/`: what only this extension writes. `settings.json` there is the saved settings, the one source of every
 *   setting, with `settings.backup.json` beside it; the grants of projects and sessions, the counts of
 *   variables and the looks at tools' code; and the lock files.
 * - `logs/`: the log, one file a day.
 * - `diagnostics/`: what the user chose to collect about permission decisions, with its switch in `state/diagnostics.json`.
 *   Both are closed to Pi's tools as passwords and keys are (`diagnosticsSecrets`).
 *
 * The only place that knows these paths; every other part asks here.
 */
import { join } from "node:path";

export interface Layout {
  /** The folder: `<runtime dir>/permissions`. */
  root: string;
  /** The copy the user can read. */
  copy: string;
  state: string;
  /** The saved settings. */
  snapshot: string;
  backup: string;
  grants: string;
  variables: string;
  investigations: string;
  logs: string;
  /** What is collected, one folder for each collection. */
  diagnostics: string;
  /** Whether it is collected, and the key that makes its names for hidden values. */
  diagnosticsState: string;
}

/** `runtimeDir` is `<agent dir>/pi-lot-pack`. */
export function layoutOf(runtimeDir: string): Layout {
  const root = join(runtimeDir, "permissions");
  const state = join(root, "state");
  return {
    root, copy: join(root, "settings.json"), state,
    snapshot: join(state, "settings.json"), backup: join(state, "settings.backup.json"),
    grants: join(state, "grants.json"), variables: join(state, "variables.json"), investigations: join(state, "investigations.json"),
    logs: join(root, "logs"),
    diagnostics: join(root, "diagnostics"), diagnosticsState: join(state, "diagnostics.json"),
  };
}

/** The built-in secrets that keep Pi's tools and Approve for me away from what is collected, its switch and its key. */
export function diagnosticsSecrets(runtimeDir: string): string[] {
  const { diagnostics, diagnosticsState } = layoutOf(runtimeDir);
  return [diagnostics, `${diagnostics}/**`, diagnosticsState];
}
