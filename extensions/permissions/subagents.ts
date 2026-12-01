/**
 * pi-subagents runs a foreground child session in this process without the parent's extensions, so a child's
 * bash would run with neither these checks nor the sandbox (fifth A/B run). Its documented "required host
 * extensions" make every child load this one, foreground, background, nested or resumed. The documented
 * call is `registerRequiredChildExtensions` from `pi-subagents/required-child-extensions`; that package is not
 * ours to import, so the request goes into the registry the call writes to, shared by every copy of the package
 * through `Symbol.for`, with the same checks. Without pi-subagents nothing reads it.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const KEY = Symbol.for("pi-subagents.required-child-extensions.v1");
/** This extension's entry, as Pi loads it (`package.json#pi.extensions`), canonical as the registry keeps paths. */
const ENTRY = (() => { const path = fileURLToPath(new URL("./index.ts", import.meta.url)); try { return realpathSync(path); } catch { return path; } })();

/** Asks for this extension in the children of `sessionId`; returns how to take the request back. */
export function requireInSubagents(sessionId: string | undefined): () => void {
  const none = () => undefined;
  if (!sessionId || sessionId.trim() !== sessionId || sessionId.length > 256 || sessionId.includes("\0")) return none;
  const root = globalThis as unknown as Record<symbol, { version?: unknown; bySession?: unknown } | undefined>;
  const store = (root[KEY] ??= { version: 1, bySession: new Map() });
  // A registry of another shape is not ours to change.
  if (store.version !== 1 || !(store.bySession instanceof Map)) return none;
  const bySession = store.bySession as Map<string, readonly unknown[]>;
  // One request per session: another extension's is left as it is.
  if (bySession.has(sessionId)) return none;
  const request = Object.freeze([Object.freeze({ id: "pi-permissions", path: ENTRY })]);
  bySession.set(sessionId, request);
  return () => { if (bySession.get(sessionId) === request) bySession.delete(sessionId); };
}
