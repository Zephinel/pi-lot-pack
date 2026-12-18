/**
 * The color of the blocks' fill: each block in its own color, or all in one they share, and how far two sliders move the
 * shared one. Pure: it starts from the color as the footer draws it at rest, which `view.ts` gives.
 */
import { distance, fromOklch, type Rgb, toOklch } from "./contrast.ts";
import { COLORS, type ColorName } from "./palettes.ts";

/** The blocks' color: each its own, or one they share. */
export const FILL_COLORS = ["own", ...COLORS] as const;
export const SLIDERS = ["saturation", "lightness"] as const;
export type Slider = (typeof SLIDERS)[number];
/** A slider goes from -100 to 100; 0 is the color as the set draws it. */
export const SLIDER_MOST = 100;

export interface FillColor extends Readonly<Record<Slider, number>> {
  readonly color: "own" | ColorName;
}
export const DEFAULT_FILL_COLOR: FillColor = { color: "own", saturation: 0, lightness: 0 };
/** All of it, what is not set being the default. */
export const fillColorOf = (set: Partial<FillColor> | undefined): FillColor => ({ ...DEFAULT_FILL_COLOR, ...set });
/** Only what is not the default, as the file holds it; undefined when nothing is left: the sliders move only a shared color. */
export function fillColorSet(set: Partial<FillColor>): Partial<FillColor> | undefined {
  if (fillColorOf(set).color === "own") return undefined;
  return Object.fromEntries(Object.entries(set).filter(([key, value]) => value !== DEFAULT_FILL_COLOR[key as keyof FillColor])) as Partial<FillColor>;
}

export const isSliderValue = (value: unknown): value is number => Number.isInteger(value) && Math.abs(value as number) <= SLIDER_MOST;

/** The lightness slider goes this far of the way to black or white: at its ends the color is still one. */
const LIGHT_REACH = 0.6;
/** Two colors nearer than this look the same: a slider's side that ends there does nothing. */
const SEEN = 0.01;

function moved(base: Rgb, saturation: number, lightness: number): Rgb {
  if (!saturation && !lightness) return base;
  const { l, c, h } = toOklch(base);
  const by = (lightness / SLIDER_MOST) * LIGHT_REACH;
  const light = by < 0 ? l * (1 + by) : l + (1 - l) * by;
  // The most color this lightness and hue can have: on the way there the slider never stops short of its end.
  const most = toOklch(fromOklch(light, 0.4, h)).c;
  const own = Math.min(c, most);
  const share = saturation / SLIDER_MOST;
  return fromOklch(light, share < 0 ? own * (1 + share) : own + (most - own) * share, h);
}

/** Where a slider can stand, and where it does. */
export interface Range { readonly least: number; readonly most: number; readonly value: number }

/**
 * The sliders for a color as drawn at rest. A side of the saturation that changes nothing that can be seen is closed, as
 * where the color is as strong as its lightness allows; a value on it counts as 0, here and in the drawing. Gray has no
 * saturation: its hue is nobody's choice. Lightness always has both its sides. Where each block has its own color there is
 * nothing to move.
 */
export function slidersFor(base: Rgb, one: FillColor): Readonly<Record<Slider, Range>> {
  if (one.color === "own") return { saturation: { least: 0, most: 0, value: 0 }, lightness: { least: 0, most: 0, value: 0 } };
  const { lightness } = one;
  const at = (saturation: number) => moved(base, saturation, lightness);
  const open = (end: number) => (one.color !== "gray" && distance(at(end), at(0)) >= SEEN ? end : 0);
  const least = open(-SLIDER_MOST);
  const most = open(SLIDER_MOST);
  return {
    saturation: { least, most, value: Math.max(least, Math.min(most, one.saturation)) || 0 },
    lightness: { least: -SLIDER_MOST, most: SLIDER_MOST, value: lightness },
  };
}

/** The color the blocks are drawn in: the one at rest, moved as the sliders stand. */
export function tuned(base: Rgb, one: FillColor): Rgb {
  const { saturation, lightness } = slidersFor(base, one);
  return moved(base, saturation.value, lightness.value);
}
