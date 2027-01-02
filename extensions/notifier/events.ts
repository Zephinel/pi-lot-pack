/**
 * The events the notifier knows. Three come from Pi itself; two are standard events with a fixed meaning that any
 * extension may send through the protocol (`protocol.ts`); the rest are custom events that an extension declares, named
 * `<extension>.<name>`. What was declared in this session is kept in a registry, made anew for each session.
 */

/** What the notifier sees in Pi's own events. */
export const PI_EVENTS = ["complete", "error", "question"] as const;
/** Sent by other extensions; their name, meaning and default sound are the notifier's. */
export const STANDARD_EVENTS = ["permission", "subagent_complete"] as const;
export const BUILTIN_EVENTS = [...PI_EVENTS, ...STANDARD_EVENTS] as const;

export type PiEvent = (typeof PI_EVENTS)[number];
export type StandardEvent = (typeof STANDARD_EVENTS)[number];
export type BuiltinEvent = (typeof BUILTIN_EVENTS)[number];
/** A built-in event, or a custom event's `<extension>.<name>`. */
export type EventId = string;

const PART = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The longest extension name, and the longest name of an event after its dot. */
export const PART_MAX = 32;
/** The most custom events one extension may declare. */
export const CUSTOM_MAX = 16;

export const isPart = (value: unknown): value is string => typeof value === "string" && value.length <= PART_MAX && PART.test(value);
export const isBuiltinEvent = (value: unknown): value is BuiltinEvent => (BUILTIN_EVENTS as readonly unknown[]).includes(value);
export const isStandardEvent = (value: unknown): value is StandardEvent => (STANDARD_EVENTS as readonly unknown[]).includes(value);

/** Whether `value` has the shape of a custom event's id: `<extension>.<name>`. */
export function isCustomEvent(value: unknown): value is EventId {
  if (typeof value !== "string") return false;
  const dot = value.indexOf(".");
  return dot > 0 && isPart(value.slice(0, dot)) && isPart(value.slice(dot + 1));
}

export const sourceOf = (id: EventId): string => id.slice(0, id.indexOf("."));

/** A custom event as an extension declared it. */
export interface Declared {
  readonly id: EventId;
  readonly source: string;
  /** Its name on the settings page. */
  readonly name: string;
  /** A clause that ends "Which sound should play when …?". */
  readonly when: string;
}

/** A way to tell the user that did not work: a desktop notification, a sound, or the command of the settings. */
export type Delivery = "notification" | "sound" | "command";

/** What this session's extensions said they send, what was heard, and what did not work. */
export interface Registry {
  /** The standard events some extension said it sends, with the extensions that said so. */
  readonly senders: Map<StandardEvent, Set<string>>;
  /** The custom events declared, by id. */
  readonly custom: Map<EventId, Declared>;
  /**
   * The adapters loaded (`adapters.ts`), and the files that are not adapters: for the settings page. `replaces`: a file
   * of the user's used in place of the adapter its extension brings: the events that one sends.
   */
  readonly adapters: { name: string; origin: "shipped" | "yours"; file: string; problem?: string; dropped: readonly string[]; replaces?: readonly string[] }[];
  /** When an event of each adapter's extension last matched one of its entries, by source. */
  readonly heard: Map<string, number>;
  /** When an event of each adapter's extension last came that none of its entries matched, by source. */
  readonly unmatched: Map<string, number>;
  /** The sources that declared through the protocol in this session, not through an adapter: they ran. */
  readonly spoke: Set<string>;
  /** The last time each way to tell the user did not start, and the program; gone once it works again. */
  readonly failed: Map<Delivery, { program: string; at: number }>;
  /** How many messages of the notifier's protocol were not used in this session (another version, or not declared). */
  ignored: number;
}

export const createRegistry = (): Registry => ({ senders: new Map(), custom: new Map(), adapters: [], heard: new Map(), unmatched: new Map(), spoke: new Set(), failed: new Map(), ignored: 0 });
