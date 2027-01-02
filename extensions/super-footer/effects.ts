/**
 * Effects as colors per character. Pure: what color each character gets is decided here; how it is
 * written for the terminal is `view.ts`'s. Moving effects need a terminal with true color and Pi at work; without them
 * flow stands still as a rainbow, and shimmer and breath are plain.
 */
import type { Effect, Part, Shade, Tone } from "./modules/types.ts";

/**
 * The effects, each on or off by itself: the rainbow of a high thinking level, its flowing while the
 * model thinks, the light over a running tool or writing, the breath of a wait, and the border under the input box that
 * flows while Pi works (`editor-line.ts`).
 */
export const EFFECT_NAMES = ["rainbow", "flow", "shimmer", "breath", "border"] as const;
export type EffectName = (typeof EFFECT_NAMES)[number];
export type Effects = Readonly<Record<EffectName, boolean>>;
export const NO_EFFECTS: Effects = { rainbow: false, flow: false, shimmer: false, breath: false, border: false };

/** One character or run of text with its color. `hue` is an OKLCH hue; `lift` mixes toward white. */
export interface Ink {
  readonly text: string;
  readonly tone: Tone;
  readonly fill?: Tone;
  readonly state?: Tone;
  readonly role?: import("./palettes.ts").Role;
  readonly letterRole?: Part["letterRole"];
  readonly under?: Part["under"];
  readonly shade?: Shade;
  readonly edge?: boolean;
  readonly form?: Part["form"];
  readonly hue?: number;
  readonly lift?: number;
  /** Breath, 0 to 1: how far toward its other level the color is now. */
  readonly breath?: number;
  /** The same for the pill an end or arrow stands on, when that pill breathes. */
  readonly underBreath?: number;
  readonly letters?: Part["letters"];
  readonly bold?: true;
  readonly track?: true;
  readonly offTrack?: string;
}

export interface Moment {
  /** Which effects are on. */
  readonly on: Effects;
  /** True color, color allowed (no `NO_COLOR`), and Pi at work: moving effects may move. */
  readonly motion: boolean;
  /** Counts up every 80 ms. */
  readonly frame: number;
}

export const MOVING = new Set<Effect>(["flow", "shimmer", "breath"]);
/** What a user can choose for one module: no effect, or one that it always has. */
export const EFFECT_CHOICES = ["none", "rainbow", "flow", "shimmer", "breath"] as const;
export type EffectChoice = (typeof EFFECT_CHOICES)[number];
/** Characters as the eye sees them: a flag or an emoji with a skin tone stays whole under one color. */
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const SPAN = 300;
/**
 * A flowing rainbow is the design's blue, violet, pink and orange as OKLCH hues, run there and back
 * so it has no seam, across the text and once round in 6 seconds (75 frames of 80 ms) at its own pace.
 */
const FLOW_HUES = [229, 287, 325, 432];
const FLOW_ROUND = 75;
function flowHue(at: number): number {
  const place = (((at % 1) + 1) % 1) * 2;
  const there = place <= 1 ? place : 2 - place;
  const scaled = there * (FLOW_HUES.length - 1);
  const from = Math.min(FLOW_HUES.length - 2, Math.floor(scaled));
  return (FLOW_HUES[from]! + (FLOW_HUES[from + 1]! - FLOW_HUES[from]!) * (scaled - from)) % 360;
}

/**
 * The effect a part shows now, after the switches and the moment have had their say: flow is the rainbow moving, so it
 * needs the rainbow on, and stands still as the rainbow when it cannot move.
 */
export function effectNow(effect: Effect | undefined, moment: Moment, chosen?: boolean): Effect | undefined {
  if (!effect) return undefined;
  const { motion } = moment;
  // An effect the user chose for a module: on whatever the switches say.
  const on: Effects = chosen ? { rainbow: true, flow: true, shimmer: true, breath: true, border: moment.on.border } : moment.on;
  if (effect === "rainbow") return on.rainbow ? "rainbow" : undefined;
  if (effect === "flow") return !on.rainbow ? undefined : on.flow && motion ? "flow" : "rainbow";
  return on[effect] && motion ? effect : undefined;
}

/** A part as inks: one ink for plain text, one per character for an effect. */
/** How far a breath is at this moment, 0 to 1: about 2.4 seconds a cycle at 80 ms a frame. */
const breathAt = (moment: Moment) => (1 - Math.cos((moment.frame / 30) * 2 * Math.PI)) / 2;

export function inks(part: Part, moment: Moment): Ink[] {
  const ground = part.under?.effect && effectNow(part.under.effect, moment, part.under.chosen) === "breath" ? { underBreath: breathAt(moment) } : {};
  const base = { ...ground, tone: part.tone, ...(part.fill ? { fill: part.fill } : {}), ...(part.state ? { state: part.state } : {}), ...(part.edge ? { edge: true } : {}), ...(part.form ? { form: part.form } : {}), ...(part.role ? { role: part.role } : {}), ...(part.letterRole ? { letterRole: part.letterRole } : {}), ...(part.under ? { under: part.under } : {}), ...(part.shade ? { shade: part.shade } : {}), ...(part.letters ? { letters: part.letters } : {}), ...(part.bold ? { bold: part.bold } : {}), ...(part.track ? { track: part.track } : {}), ...(part.offTrack ? { offTrack: part.offTrack } : {}) };
  const effect = effectNow(part.effect, moment, part.chosen);
  if (!effect) return [{ text: part.text, ...base }];
  const characters = [...graphemes.segment(part.text)].map((piece) => piece.segment);
  const count = Math.max(1, characters.length - 1);
  switch (effect) {
    case "rainbow":
      return characters.map((text, index) => ({ text, ...base, hue: (index / count) * SPAN }));
    case "flow":
      return characters.map((text, index) => ({ text, ...base, hue: flowHue(index / count / 2 - (moment.frame / FLOW_ROUND) * (part.pace ?? 1)) }));
    case "shimmer": {
      // A light passes from left to right, then a pause as long as the text: over the whole pill when it is one.
      const from = part.sweep?.at ?? 0;
      const span = part.sweep?.of ?? characters.length;
      const head = moment.frame % (span * 2 + 6);
      return characters.map((text, index) => ({ text, ...base, lift: Math.max(0, 0.7 - Math.abs(from + index - head) * 0.25) }));
    }
    case "breath":
      // While Pi waits on something: about 2.4 seconds a cycle at 80 ms a frame, between two levels,
      // never off, so it does not blink.
      return [{ text: part.text, ...base, breath: breathAt(moment) }];
  }
}

/**
 * One light or breath at a time: a tool running or Pi writing goes first, then a wait; the other is
 * plain. The rainbow flows beside either, all the while Pi works (stilled for them, it was hardly
 * ever seen to flow).
 */
export function oneMoving(effects: readonly (Effect | undefined)[]): Effect | undefined {
  for (const first of ["shimmer", "breath"] as const) if (effects.includes(first)) return first;
  return undefined;
}

export const still = (effect: Effect | undefined, keep: Effect | undefined): Effect | undefined =>
  !effect || effect === "flow" || !MOVING.has(effect) || effect === keep ? effect : undefined;
