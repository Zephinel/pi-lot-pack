/**
 * The sounds that come with the notifier, in `sounds/<name>.wav`, listed by the event each was made for
 * (`scripts/notifier-sounds.mjs` makes them from these names). Any event can play any of them; an event plays its
 * default unless the settings file names another.
 */
import type { NotifyEvent } from "./notifier-types.ts";

export const SOUNDS = {
  complete: ["kalimba", "bloom", "coin", "drops", "steel", "swoosh"],
  subagent_complete: ["tick", "bubble", "pluck", "sparkle", "echo"],
  error: ["thud", "nope", "trombone", "deflate", "glitch", "minor"],
  permission: ["knock", "bell", "trill", "pulse", "harp"],
  question: ["hum", "piano", "sonar", "whistle", "marimba", "vibes"],
} as const satisfies Record<NotifyEvent, readonly string[]>;

export type SoundName = (typeof SOUNDS)[NotifyEvent][number];

export const DEFAULT_SOUND: Record<NotifyEvent, SoundName> = {
  complete: "kalimba",
  subagent_complete: "bubble",
  error: "trombone",
  permission: "trill",
  question: "hum",
};

const ALL: readonly string[] = Object.values(SOUNDS).flat();

export const isSoundName = (value: unknown): value is SoundName => typeof value === "string" && ALL.includes(value);
