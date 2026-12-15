/**
 * What one extension of this package lends another in the same Pi session, without either importing the other: a slot
 * per session, filled by the extension that has the thing and read by the one that wants it. Each extension may be
 * installed alone; then the slot is empty and the reader does without.
 *
 * Kept on `globalThis` under a `Symbol.for` key, as each package installed alone loads its own copy of this file. Keyed
 * by the session's `sessionManager` object: every extension of one session gets the same one from Pi, a subagent's session
 * in the same process has its own, and a session that is gone is dropped with it. Only the slots are a session's own: what
 * is one per process, such as the sandbox package's network, is for its owner to keep apart. Around /reload the old
 * instance of an extension may let go before or after the new one fills the slot, so letting go takes back only what
 * that one put there.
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
  /** What was found, also what was decided about. */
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
  /** Whether a tool call may go on, by what limits the session's tools. Never asks the user; a block says why to the model. */
  toolFilter: (event: ToolCallEvent, context: { cwd: string }) => ToolCallBlock | undefined | Promise<ToolCallBlock | undefined>;
  /** What commands are limited to now when only reading is allowed; undefined when they are not. */
  readOnly: () => { network: boolean } | undefined;
  /** Whether a command would run now in a sandbox that keeps it from writing. */
  sandboxed: () => boolean;
  /** Tools a limit does not speak about: another extension's own way to ask the user. */
  internalTools: () => readonly string[];
  /** Shows the status line of what limits the tools again, as whether commands run in the sandbox may have changed. */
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
/** Used while what is under the key has another shape, as another version of this file may leave it: each extension then works as if alone. */
const own = empty();
const store = (): Store => { const shared = (root[KEY] ??= empty()); return shared.version === 1 ? shared : own; };

/** Puts `value` in the session's slot; what it gives back takes it out again, unless another has been put there since. */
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
 * What an extension lends, put in the slots of the session it is given: a context's `sessionManager`, from whichever event
 * or command comes first. Given another session, it takes back what it put in the first.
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
 * Removes `folder` when the process ends, also when Pi only replaces it (`removeFolders`). For the whole process, not a
 * session, and kept by path, so that loading the extensions again adds nothing.
 */
export function removeAtEnd(folder: string): void {
  const shared = store();
  shared.folders.add(folder);
  if (shared.listening) return;
  shared.listening = true;
  process.once("exit", removeFolders);
}

/** Now rather than at the exit: before the process is replaced, after which what waits for the exit may not run. */
export function removeFolders(): void {
  const { folders } = store();
  for (const folder of folders) { try { rmSync(folder, { recursive: true, force: true }); } catch { /* the system clears it */ } }
  folders.clear();
}
