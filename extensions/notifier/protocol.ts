/**
 * Public protocol v1 for sending notifications from another extension over Pi's event bus without depending on this
 * package. Another extension can copy these names and types. See the skill's `references/protocol.md` for usage.
 *
 * ```ts
 * pi.events.on("notifier:hello", declare);   // also call declare() once at load so load order does not matter
 * pi.events.emit("notifier:declare", { v: 1, source: "todo", events: [{ id: "todo.all-done", name: "All tasks done", when: "every task is done" }] });
 * pi.events.emit("notifier:dialog", { v: 1, open: true });    // before a dialog the extension notifies about itself
 * pi.events.emit("notifier:notify", { v: 1, event: "todo.all-done", message: "7 tasks" });
 * pi.events.emit("notifier:dialog", { v: 1, open: false });   // when that dialog ends
 * ```
 *
 * This is a guardrail, not a security boundary. The bus does not identify the sender, and an id prefix proves nothing.
 */
import { CUSTOM_MAX, isCustomEvent, isPart, isStandardEvent, sourceOf, type Declared, type EventId, type Registry, type StandardEvent } from "./events.ts";
import { isRecord } from "./notifier-utils.ts";

export const HELLO = "notifier:hello";
export const DECLARE = "notifier:declare";
export const NOTIFY = "notifier:notify";
export const DIALOG = "notifier:dialog";
export const VERSION = 1;

/** The longest name of a custom event, and the longest clause after "when". */
export const NAME_MAX = 40;
export const WHEN_MAX = 80;
/** The longest title or message an extension can send. */
export const TEXT_MAX = 200;

export interface DeclareMessage {
  readonly v: 1;
  /** The extension's name: lowercase letters, digits and `-`, at most 32 characters. */
  readonly source: string;
  readonly events: readonly ({ readonly id: StandardEvent } | { readonly id: string; readonly name: string; readonly when: string })[];
}

export interface NotifyMessage {
  readonly v: 1;
  /** A standard event, or a custom event declared in this session. */
  readonly event: string;
  readonly title?: string;
  readonly message?: string;
}

export interface DialogMessage {
  readonly v: 1;
  /**
   * `true` before the extension opens its own dialog (when it sends its own notification or needs none), and `false`
   * when that dialog ends. Each `true` needs a matching `false`. The end of the model's run closes any left open.
   */
  readonly open: boolean;
}

/** One line of plain text: no control characters, no line breaks, spaces collapsed, cut to `max` characters. */
export function plain(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const line = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
  return [...line].slice(0, max).join("");
}

/** Why a declared event entry was dropped. */
export type DeclareDropKind = "wrong-event" | "missing-fields" | "too-many";

export interface DeclareDrop {
  readonly at: number;
  readonly kind: DeclareDropKind;
  readonly limit?: number;
}

/** What a declaration adds: its standard events, its custom events, and any dropped entries with reasons. */
export interface Declaration {
  /** The extension that declared. */
  readonly source: string;
  readonly standard: readonly StandardEvent[];
  readonly custom: readonly Declared[];
  /** Dropped entries recorded by their index (`at`) in `events` with a fixed reason, rather than logging arbitrary raw input. */
  readonly dropped: readonly DeclareDrop[];
}

/**
 * Reads a declaration against what this session already holds. Drops any custom event over the extension's limit,
 * with another extension's prefix, or missing a name or `when` clause, and keeps the rest. Returns `undefined` for
 * non-declarations.
 */
export function readDeclare(payload: unknown, registry: Registry): Declaration | undefined {
  if (!isRecord(payload) || payload.v !== VERSION || !isPart(payload.source) || !Array.isArray(payload.events)) return undefined;
  const source = payload.source;
  const standard: StandardEvent[] = [];
  const custom: Declared[] = [];
  const dropped: DeclareDrop[] = [];
  const held = new Set([...registry.custom.values()].filter((one) => one.source === source).map((one) => one.id));
  for (const [at, entry] of payload.events.entries()) {
    const id: unknown = isRecord(entry) ? entry.id : undefined;
    if (isStandardEvent(id)) { standard.push(id); continue; }
    // An entry left out is named by its place, with a fixed reason: what it holds may be anything, and the log is a file.
    if (!isRecord(entry) || !isCustomEvent(id) || sourceOf(id) !== source) { dropped.push({ at, kind: "wrong-event" }); continue; }
    const name = plain(entry.name, NAME_MAX);
    const when = plain(entry.when, WHEN_MAX);
    if (!name || !when) { dropped.push({ at, kind: "missing-fields" }); continue; }
    if (!held.has(id) && held.size >= CUSTOM_MAX) { dropped.push({ at, kind: "too-many", limit: CUSTOM_MAX }); continue; }
    held.add(id);
    custom.push({ id, source, name, when });
  }
  return { source, standard, custom, dropped };
}

/** A notification to send: `undefined` when it is not one, or names a custom event not declared in this session. */
export function readNotify(payload: unknown, registry: Registry): { event: EventId; title: string; message: string } | undefined {
  if (!isRecord(payload) || payload.v !== VERSION) return undefined;
  const event = payload.event;
  if (!isStandardEvent(event) && !(typeof event === "string" && registry.custom.has(event))) return undefined;
  return { event, title: plain(payload.title, TEXT_MAX), message: plain(payload.message, TEXT_MAX) };
}

/** Returns `true` when a dialog message opens an extension's dialog, `false` when it closes it, or `undefined` otherwise. */
export function readDialog(payload: unknown): boolean | undefined {
  return isRecord(payload) && payload.v === VERSION && typeof payload.open === "boolean" ? payload.open : undefined;
}
