/**
 * Public protocol v1 for showing an item in Super Footer over Pi's event bus without depending on this package.
 * Another extension can copy these names and types.
 *
 * ```ts
 * pi.events.on("super-footer:hello", () => send());   // at load: after a hello, stop calling setStatus for it
 * pi.events.emit("super-footer:segment", { v: 1, id: "todo.progress", text: "todo 3/7", short: "3/7", tone: "muted" });
 * pi.events.emit("super-footer:segment", { v: 1, id: "todo.progress" });   // omit text to remove the item
 *
 * // An extension that keeps to setStatus, whose text shows only now and then, says so in advance:
 * pi.events.on("super-footer:hello", () => pi.events.emit("super-footer:status", { v: 1, key: "todo", sample: "todo 3/7" }));
 * ```
 *
 * This is a guardrail, not a security boundary. The bus does not identify the sender, and an id prefix proves nothing.
 */
import { isSegmentId } from "./modules/index.ts";
import type { Effect, Status, Tone } from "./modules/types.ts";
import { clean } from "./text.ts";

export const SEGMENT = "super-footer:segment";
export const HELLO = "super-footer:hello";
export const STATUS = "super-footer:status";
export const VERSION = 1;

export interface SegmentMessage {
  readonly v: 1;
  /** `<extension>.<name>`, at most 64 characters. */
  readonly id: string;
  /** One line. None: the item is taken away. */
  readonly text?: string;
  /** Used when the row is narrow. */
  readonly short?: string;
  readonly tone?: Tone;
  /** 0 to 100. The lowest priority gives way first, and values are capped below key built-in modules. */
  readonly priority?: number;
  /** `rainbow` only: an item of another extension never moves. */
  readonly effect?: "rainbow";
}

export interface Segment {
  readonly id: string;
  readonly text: string;
  readonly short: string | undefined;
  readonly tone: Tone;
  readonly priority: number;
  readonly effect?: Effect;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*\.[A-Za-z0-9][A-Za-z0-9._-]*$/;
const TONES = new Set<string>(["text", "muted", "dim", "accent", "success", "warning", "error"]);
export const MAX_ID = 64;
export const MAX_SEGMENTS = 32;
/** The widest an item from another extension is drawn. */
export const MAX_COLUMNS = 32;
/** The highest priority another extension gets, below the directory (60) and above the session name (10). */
export const TOP_PRIORITY = 55;
export const DEFAULT_PRIORITY = 30;
/** Updates of one id closer than this are applied once, the last one counting. */
export const RATE = 250;

type Read = { readonly id: string; readonly segment?: Segment };

/** Reads a message from the bus strictly. Drops invalid messages without guessing. */
export function readMessage(data: unknown): Read | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const message = data as Record<string, unknown>;
  // A built-in module's id is refused: another extension cannot take the place of the branch or the git status.
  if (message.v !== VERSION || typeof message.id !== "string" || message.id.length > MAX_ID || !ID.test(message.id) || !isSegmentId(message.id)) return undefined;
  if (message.text === undefined) return { id: message.id };
  if (typeof message.text !== "string") return undefined;
  const text = clean(message.text);
  if (!text) return { id: message.id };
  const short = typeof message.short === "string" ? clean(message.short) || undefined : undefined;
  const tone = typeof message.tone === "string" && TONES.has(message.tone) ? (message.tone as Tone) : "text";
  const asked = typeof message.priority === "number" && Number.isFinite(message.priority) ? message.priority : DEFAULT_PRIORITY;
  const effect = message.effect === "rainbow" ? { effect: "rainbow" as const } : {};
  return { id: message.id, segment: { id: message.id, text, short, tone, priority: Math.max(0, Math.min(TOP_PRIORITY, asked)), ...effect } };
}

export interface SegmentOptions {
  /** Told when what is shown changed. */
  changed(): void;
  /** Told the first time an id is shown. */
  added?(id: string): void;
  later?: (work: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
  now?: () => number;
}

/** The items other extensions sent, for one load of the extension. */
export function createSegments(options: SegmentOptions) {
  const later = options.later ?? ((work, ms) => setTimeout(work, ms));
  const cancel = options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const now = options.now ?? Date.now;
  const shown = new Map<string, Segment>();
  const waiting = new Map<string, { read: Read; timer: unknown }>();
  const applied = new Map<string, number>();
  let stopped = false;

  const apply = (read: Read) => {
    applied.set(read.id, now());
    const before = shown.get(read.id);
    if (!read.segment) {
      if (shown.delete(read.id)) options.changed();
      return;
    }
    if (!before && shown.size >= MAX_SEGMENTS) return;
    if (before && JSON.stringify(before) === JSON.stringify(read.segment)) return;
    shown.set(read.id, read.segment);
    if (!before) options.added?.(read.id);
    options.changed();
  };

  return {
    /** Handles a message from the bus. Never throws because an unhandled bus error reaches the screen. */
    receive(data: unknown): void {
      try {
        if (stopped) return;
        const read = readMessage(data);
        if (!read) return;
        const pending = waiting.get(read.id);
        if (pending) { pending.read = read; return; }
        const wait = (applied.get(read.id) ?? -Infinity) + RATE - now();
        if (wait <= 0) { apply(read); return; }
        const entry = { read, timer: undefined as unknown };
        entry.timer = later(() => {
          waiting.delete(read.id);
          if (!stopped) apply(entry.read);
        }, wait);
        waiting.set(read.id, entry);
      } catch {
        // Nothing from another extension stops the footer.
      }
    },
    list(): readonly Segment[] {
      return [...shown.values()];
    },
    dispose(): void {
      stopped = true;
      for (const { timer } of waiting.values()) cancel(timer);
      waiting.clear();
    },
  };
}

export type Segments = ReturnType<typeof createSegments>;

/**
 * A status text that an extension sets with `setStatus` only now and then, said in advance in answer to the hello: the
 * settings page in the browser lists it and draws its sample while it has no text. The footer never draws the sample.
 */
export interface StatusMessage {
  readonly v: 1;
  /** The key given to `setStatus`, at most 64 characters. */
  readonly key: string;
  /** An example of its text, one line. */
  readonly sample: string;
}

export const MAX_STATUSES = 32;
export const MAX_SAMPLE = 200;

/** Reads a status said in advance, strictly: its key as `setStatus` has it, and its sample as the status's text. */
export function readStatus(data: unknown): Status | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { v, key, sample } = data as Record<string, unknown>;
  if (v !== VERSION || typeof key !== "string" || !key || key.length > MAX_ID || clean(key) !== key) return undefined;
  if (typeof sample !== "string" || sample.length > MAX_SAMPLE) return undefined;
  const text = clean(sample);
  return text ? { key, text } : undefined;
}

/** The statuses said in advance, for one load of the extension: the last sample of a key counts. */
export function createStatusSamples() {
  const samples = new Map<string, Status>();
  return {
    /** Handles a message from the bus. Never throws because an unhandled bus error reaches the screen. */
    receive(data: unknown): void {
      try {
        const status = readStatus(data);
        if (status && (samples.has(status.key) || samples.size < MAX_STATUSES)) samples.set(status.key, status);
      } catch {
        // Nothing from another extension stops the footer.
      }
    },
    list(): readonly Status[] {
      return [...samples.values()];
    },
  };
}

/**
 * The sync extension's protocol, version 1, which the footer listens to without depending on it: after a sync changed
 * files on this computer it sends `sync:changed` with their paths, relative to Pi's agent folder. The footer says which
 * file it reads again (`sync:handles`), at load and on each `sync:hello`, so that sync does not ask for /reload for it.
 */
export const SYNC_CHANGED = "sync:changed";
export const SYNC_HELLO = "sync:hello";
export const SYNC_HANDLES = "sync:handles";
export const SYNC_SOURCE = "super-footer";
export const SYNC_VERSION = 1;

/** Returns true when a `sync:changed` message names `path`, and false otherwise. */
export function syncChanged(data: unknown, path: string): boolean {
  if (typeof data !== "object" || data === null) return false;
  const message = data as Record<string, unknown>;
  return message.v === SYNC_VERSION && Array.isArray(message.paths) && message.paths.includes(path);
}
