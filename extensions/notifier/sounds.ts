/**
 * The sounds that come with the notifier, in `sounds/<name>.wav`, listed by the event each was made for
 * (`scripts/notifier-sounds.mjs` makes them from these names), and the sounds a user imported (`imported.ts`), named
 * `imported:<name>` in the settings so that a sound that comes with a later version never takes an imported one's name.
 * Any event can play any of them.
 */
import { words } from "./copy.ts";
import type { BuiltinEvent } from "./events.ts";

export const SOUNDS = {
  complete: ["kalimba", "bloom", "coin", "drops", "steel", "swoosh"],
  subagent_complete: ["tick", "bubble", "pluck", "sparkle", "echo"],
  error: ["thud", "nope", "trombone", "deflate", "glitch", "minor"],
  permission: ["knock", "bell", "trill", "pulse", "harp"],
  question: ["hum", "piano", "sonar", "whistle", "marimba", "vibes"],
} as const satisfies Record<BuiltinEvent, readonly string[]>;

/** The groups of sounds in the order they are listed and taken for a new event. */
export const SOUND_GROUPS = ["complete", "subagent_complete", "error", "permission", "question"] as const satisfies readonly BuiltinEvent[];

export type SoundName = (typeof SOUNDS)[BuiltinEvent][number];
export type ImportedTone = `imported:${string}`;
/** A sound in the settings: one that comes with the notifier, or an imported one. */
export type Tone = SoundName | ImportedTone;

export const DEFAULT_SOUND: Record<BuiltinEvent, SoundName> = {
  complete: "kalimba",
  subagent_complete: "bubble",
  error: "trombone",
  permission: "trill",
  question: "hum",
};

/** Every sound that comes with the notifier, in the order of `SOUND_GROUPS`. */
export const ALL_SOUNDS: readonly SoundName[] = SOUND_GROUPS.flatMap((group) => SOUNDS[group]);

export const isSoundName = (value: unknown): value is SoundName => typeof value === "string" && (ALL_SOUNDS as readonly string[]).includes(value);

/** An imported sound's name: lowercase letters and digits, words joined by `-`, at most 24 characters. */
export const IMPORTED_NAME_MAX = 24;
export const isImportedName = (value: unknown): value is string => typeof value === "string" && value.length <= IMPORTED_NAME_MAX && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

export const importedTone = (name: string): ImportedTone => `imported:${name}`;
/** The name of an imported sound in the settings, or `undefined` when `tone` is not one. */
export const importedName = (tone: unknown): string | undefined => {
  if (typeof tone !== "string" || !tone.startsWith("imported:")) return undefined;
  const name = tone.slice("imported:".length);
  return isImportedName(name) ? name : undefined;
};

export const isTone = (value: unknown): value is Tone => isSoundName(value) || importedName(value) !== undefined;

/** A sound's name as the user reads it: one that comes with the notifier, or the name an imported one was given. */
export const soundLabel = (tone: Tone): string => (isSoundName(tone) ? words.sounds[tone].name : importedName(tone) ?? tone);
