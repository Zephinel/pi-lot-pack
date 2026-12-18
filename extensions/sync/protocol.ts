/**
 * The public protocol, version 1: how another extension hears that a sync changed files on this computer, through Pi's
 * event bus, without depending on this package. Another extension may copy these names and types.
 *
 *   pi.events.on("sync:changed", (data) => { if (data?.v === 1 && Array.isArray(data.paths) && data.paths.includes("my-ext/settings.json")) readAgain(); });
 *   const handles = () => pi.events.emit("sync:handles", { v: 1, source: "my-ext", paths: ["my-ext/settings.json"] });
 *   pi.events.on("sync:hello", handles);   // and handles() once at load: whichever loads first, the other hears
 *
 * A path is relative to Pi's agent folder, with `/` between its parts; a file outside it starts with `~/` (the home
 * folder). `sync:changed` is sent after each sync that wrote or deleted files here. An extension that reads its files
 * again when it hears it says so with `sync:handles`: sync then does not ask the user to run /reload for those files.
 *
 * It is a guardrail, not a security boundary: the bus does not say who sent a message.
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

/** A `sync:handles` message read strictly: `undefined` when it is not one; paths that are not clean are dropped. */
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
    /** A message from the bus. Never throws: an error on the bus would reach the screen. */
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
