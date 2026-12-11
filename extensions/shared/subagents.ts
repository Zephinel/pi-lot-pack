/**
 * pi-subagents runs a foreground child session in this process without the parent's extensions, so a child's calls would
 * run without this package's checks. Its documented "required host extensions" make every child load what is asked for
 * here, foreground, background, nested or resumed. The documented call is `registerRequiredChildExtensions` from
 * `pi-subagents/required-child-extensions`; that package is not ours to import, so the request goes into the registry the
 * call writes to, shared by every copy of the package through `Symbol.for`, with the same checks. Without pi-subagents
 * nothing reads it.
 *
 * The registry holds one request per session, so the extensions of this package that ask for themselves share one.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

interface Entry { readonly id: string; readonly path: string }

const KEY = Symbol.for("pi-subagents.required-child-extensions.v1");
/** The requests made here, by any copy of this file: these may be added to; another's are left as they are. */
const OURS = Symbol.for("pi-lot-pack.child-requests.v1");
const ours = (): WeakSet<object> => ((globalThis as { [OURS]?: WeakSet<object> })[OURS] ??= new WeakSet());

/**
 * Asks that the children of `sessionId` load the extension whose entry is at `entry`, known as `id`; returns how to take
 * the request back.
 */
export function requireInSubagents(sessionId: string | undefined, id: string, entry: URL): () => void {
  const none = () => undefined;
  if (!sessionId || sessionId.trim() !== sessionId || sessionId.length > 256 || sessionId.includes("\0")) return none;
  const root = globalThis as unknown as Record<symbol, { version?: unknown; bySession?: unknown } | undefined>;
  const store = (root[KEY] ??= { version: 1, bySession: new Map() });
  // A registry of another shape is not ours to change.
  if (store.version !== 1 || !(store.bySession instanceof Map)) return none;
  const bySession = store.bySession as Map<string, readonly Entry[]>;
  const asked = bySession.get(sessionId);
  // Another extension's request is left as it is.
  if (asked && !ours().has(asked)) return none;
  // As Pi loads it (`package.json#pi.extensions`), canonical as the registry keeps paths.
  let path = fileURLToPath(entry);
  try { path = realpathSync(path); } catch { /* as it is written */ }
  const mine: Entry = Object.freeze({ id, path });
  const put = (entries: readonly Entry[]) => {
    if (!entries.length) { bySession.delete(sessionId); return; }
    const request = Object.freeze([...entries]);
    ours().add(request);
    bySession.set(sessionId, request);
  };
  // After /reload the old instance's may still be there: one entry per extension.
  put([...(asked ?? []).filter((one) => one.id !== id), mine]);
  return () => {
    const now = bySession.get(sessionId);
    if (now && ours().has(now) && now.includes(mine)) put(now.filter((one) => one !== mine));
  };
}
