/**
 * Per-session capability slots that one extension in this package lends to another without direct imports. Each
 * extension can be installed alone. When the provider is absent, the slot is empty and the reader works without it.
 *
 * Stored on `globalThis` under a `Symbol.for` key because standalone packages each load their own copy of this file.
 * Slots are keyed by the session's `sessionManager` object: extensions in the same session share one manager, a
 * subagent session in the same process gets its own, and closed sessions are garbage-collected. Process-wide resources
 * (such as the sandbox network) stay owned by their extension. Around `/reload`, the old instance can release before
 * or after the new one fills the slot, so releasing removes only the value that instance registered.
 */

import { rmSync } from "node:fs";

/**
 * The tool sets' own tool, which only tells Pi which tools to leave out of a request, its list of tools and its rules.
 * It is never offered to the model, and no list of tools to decide about names it.
 */
export const LOADOUT_TOOL = "toolset_loadout";

export interface ToolCallBlock {
  readonly block: true;
  readonly reason: string;
}

/** What a model found reading a tool's code, as far as a list of tools says it. */
export interface ToolCodeFinding {
  readonly changes?: "yes" | "no" | "unknown";
  readonly sendsOut?: "yes" | "no" | "unknown";
}

export interface ToolCodeLook {
  readonly tool: string;
  readonly finding?: ToolCodeFinding;
  /** Whether the tool is still the one that was read. */
  readonly current: boolean;
}

export interface ToolCodeReader {
  /** Returns all findings, including those already decided. */
  all(): Promise<readonly ToolCodeLook[]>;
  /** The tools whose code can be read. */
  lookable(): Promise<readonly string[]>;
  /** Starts reading, shown in `context`, which is the page's own when a page asks. */
  start(context: unknown, tools: readonly string[]): Promise<void>;
}

export interface ToolCallEvent {
  readonly toolName: string;
  readonly toolCallId: string;
  readonly input?: unknown;
  readonly parentToolCallId?: string;
}

export interface SessionCapabilities {
  /** Checks whether a tool call can proceed under the active tool limit. Never asks the user. A block explains why to the model. */
  toolFilter: (event: ToolCallEvent, context: { cwd: string }) => ToolCallBlock | undefined | Promise<ToolCallBlock | undefined>;
  /** Returns the active read-only command limit, or undefined when commands are not limited to read-only. */
  readOnly: () => { network: boolean } | undefined;
  /** Returns true when commands currently run in a write-blocking sandbox. */
  sandboxed: () => boolean;
  /** Returns internal helper tools that tool limits ignore, such as another extension's approval tool. */
  internalTools: () => readonly string[];
  /** Refreshes the tool-limit status line after sandbox availability changes. */
  refreshStatus: () => void;
  /** Reads tools' code with a model. */
  codeReader: ToolCodeReader;
}

type Slots = { -readonly [K in keyof SessionCapabilities]?: SessionCapabilities[K] };
interface Store {
  readonly version: 1;
  sessions: WeakMap<object, Slots>;
  /** The folders to remove when the process ends, and whether its exit is waited for. */
  readonly folders: Set<string>;
  listening: boolean;
}

const KEY = Symbol.for("pi-lot-pack.capabilities.v1");
const root = globalThis as { [KEY]?: Store };
const empty = (): Store => ({ version: 1, sessions: new WeakMap(), folders: new Set(), listening: false });
/** Fallback store used when another version wrote an incompatible shape under the shared key. */
const own = empty();
const store = (): Store => { const shared = (root[KEY] ??= empty()); return shared.version === 1 ? shared : own; };

/** Stores `value` in the session's slot and returns a cleanup function that removes it unless overwritten. */
export function provide<K extends keyof SessionCapabilities>(session: object, key: K, value: SessionCapabilities[K]): () => void {
  const { sessions } = store();
  const slots = sessions.get(session) ?? {};
  sessions.set(session, slots);
  slots[key] = value;
  return () => { if (slots[key] === value) delete slots[key]; };
}

/** What the session's slot holds, if an extension put something there. */
export function capability<K extends keyof SessionCapabilities>(session: object | undefined, key: K): SessionCapabilities[K] | undefined {
  return session ? store().sessions.get(session)?.[key] : undefined;
}

/**
 * Returns a handle that binds an extension's capabilities to a session (`sessionManager`) via `bind()`, from whichever
 * event or command arrives first, and releases previous session slots when rebound.
 */
export function lend(values: Partial<SessionCapabilities>): { bind(session: object | undefined): void; release(): void } {
  let bound: object | undefined;
  let releases: (() => void)[] = [];
  const release = () => { for (const one of releases) one(); releases = []; bound = undefined; };
  return {
    bind(session) {
      if (!session || session === bound) return;
      release();
      bound = session;
      releases = (Object.keys(values) as (keyof SessionCapabilities)[]).map((key) => provide(session, key, values[key] as never));
    },
    release,
  };
}

/**
 * Schedules `folder` for removal on process exit, or earlier when `removeFolders` runs before process replacement.
 * Tracked process-wide by path so reloading extensions does not register duplicate listeners.
 */
export function removeAtEnd(folder: string): void {
  const shared = store();
  shared.folders.add(folder);
  if (shared.listening) return;
  shared.listening = true;
  process.once("exit", removeFolders);
}

/** Removes scheduled folders immediately before process replacement, when exit handlers do not run. */
export function removeFolders(): void {
  const { folders } = store();
  for (const folder of folders) { try { rmSync(folder, { recursive: true, force: true }); } catch { /* the system clears it */ } }
  folders.clear();
}
