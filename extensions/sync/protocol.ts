/**
 * Public protocol v1 for notifying other extensions when Sync changes files on this computer, over Pi's event bus
 * without depending on this package. Another extension can copy these names and types.
 *
 * ```ts
 * pi.events.on("sync:changed", (data) => { if (data?.v === 1 && Array.isArray(data.paths) && data.paths.includes("my-ext/settings.json")) readAgain(); });
 * const handles = () => pi.events.emit("sync:handles", { v: 1, source: "my-ext", paths: ["my-ext/settings.json"] });
 * pi.events.on("sync:hello", handles);   // also call handles() once at load so load order does not matter
 * ```
 *
 * Paths are relative to Pi's agent folder with `/` separators. Files outside it start with `~/` (the home folder).
 * `sync:changed` fires after each sync that wrote or deleted files here. An extension that reloads its files on that
 * event declares them with `sync:handles`, so Sync does not ask the user to run `/reload` for those files.
 *
 * This is a guardrail, not a security boundary. The bus does not identify the sender.
 */
import { cleanPath } from "./paths.ts";

export const CHANGED = "sync:changed";
export const HELLO = "sync:hello";
export const HANDLES = "sync:handles";
export const VERSION = 1;

export interface ChangedMessage {
  readonly v: 1;
  /** The files this sync wrote or deleted on this computer, each once. */
  readonly paths: readonly string[];
}

export interface HandlesMessage {
  readonly v: 1;
  /** The extension's name: lowercase letters, digits and `-`, starting with a letter or digit, at most 32 characters. */
  readonly source: string;
  /** The files it reads again when it hears `sync:changed`. A new message from the same source takes the place of the last. */
  readonly paths: readonly string[];
}

const SOURCE = /^[a-z0-9][a-z0-9-]{0,31}$/;
/** The most files one extension can say it handles, and the most extensions. */
export const MAX_PATHS = 32;
export const MAX_SOURCES = 32;

/** Reads a `sync:handles` message strictly. Returns `undefined` for invalid messages and drops unclean paths. */
export function readHandles(data: unknown): { source: string; paths: string[] } | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const message = data as Record<string, unknown>;
  if (message.v !== VERSION || typeof message.source !== "string" || !SOURCE.test(message.source) || !Array.isArray(message.paths)) return undefined;
  const paths = message.paths.map(cleanPath).filter((path): path is string => path !== undefined).slice(0, MAX_PATHS);
  return { source: message.source, paths };
}

/** The files other extensions said they read again, for one load of the extension. */
export function createHandled() {
  const bySource = new Map<string, readonly string[]>();
  return {
    /** Handles a message from the bus. Never throws because an unhandled bus error reaches the screen. */
    receive(data: unknown): void {
      try {
        const read = readHandles(data);
        if (!read || (!bySource.has(read.source) && bySource.size >= MAX_SOURCES)) return;
        bySource.set(read.source, read.paths);
      } catch {
        // Nothing from another extension stops a sync.
      }
    },
    has(path: string): boolean {
      for (const paths of bySource.values()) if (paths.includes(path)) return true;
      return false;
    },
  };
}

export type Handled = ReturnType<typeof createHandled>;
