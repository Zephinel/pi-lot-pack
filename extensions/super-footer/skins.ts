/**
 * The looks: how each item is wrapped. Pure: it adds parts and backgrounds, the view colors them.
 * The capsule's round ends and the powerline's arrows are Nerd Font characters; without `glyphs: "nerd"` those looks
 * are flat blocks of color, which every font can draw.
 */
import type { BlockForm, Forms, Part, Tone } from "./modules/types.ts";
import { part } from "./modules/types.ts";

export type Skin = "plain" | "bracket" | "capsule" | "powerline";
export type Glyphs = "unicode" | "nerd";
/** What stands behind an item's text: nothing, a tint, or its color in full. Not set: as the look draws it. */
export type Fill = "text" | "soft" | "solid";
export const FILLS: readonly Fill[] = ["text", "soft", "solid"];

/** A block, or none: a value of its own, so that "none" cannot be taken for "not said". */
export type Block = BlockForm | "none";

/**
 * The block an item has, or none. The one place that says so: the footer's fill, or the module's own over it. Powerline
 * always has one, its arrows join blocks.
 */
export function blockOf(skin: Skin, fill: Fill | undefined, own?: Fill): Block {
  // Said of a module too, `text` is as not said there: the footer's fill stays.
  const said = (one: Fill | undefined) => (skin === "powerline" && one === "text" ? undefined : one);
  const asked = said(own) ?? said(fill);
  if (asked === "soft") return "soft";
  if (asked === "solid" || skin === "powerline") return "powerline";
  return skin === "capsule" && asked === undefined ? "capsule" : "none";
}

const ROUND_LEFT = "";
const ROUND_RIGHT = "";
/** The capsule's ends with no block: its outline. */
const THIN_LEFT = "\ue0b7";
const THIN_RIGHT = "\ue0b5";
const ARROW = "\ue0b0";
const ARROW_LEFT = "\ue0b2";

/** The characters an item can end in, for the page, which draws them itself. */
export const EDGES: readonly string[] = [ROUND_LEFT, ROUND_RIGHT, THIN_LEFT, THIN_RIGHT, ARROW, ARROW_LEFT];

/**
 * What stands between two items of a side: nothing between powerline arrows, which join; one column
 * between pills, round or flat, and between brackets (closer than spacing D's two). Two bare texts
 * stand two apart, which the layout sees in their parts.
 */
export const separatorOf = (skin: Skin, glyphs: Glyphs): string => (skin === "powerline" && glyphs === "nerd" ? "" : " ");

/** The color an item's background is tinted from: its first part that is not dim. */
const fillOf = (parts: readonly Part[]): Tone => parts.find((piece) => piece.tone !== "dim")?.tone ?? "muted";

/** Which side of a row an item is on: a powerline arrow points away from the edge it starts at. */
export type Side = "left" | "right";

function dress(parts: readonly Part[], skin: Skin, glyphs: Glyphs, side: Side, padding: number, own: boolean, form: Block): readonly Part[] {
  if (!parts.length) return parts;
  const bracket = (tone: Tone) => (text: string): Part => ({ ...part(text, tone), frame: true });
  if (form === "none") {
    if (skin === "bracket") return [bracket("dim")("["), ...parts, bracket("dim")("]")];
    if (skin !== "capsule" || glyphs !== "nerd") return parts;
    // The outline of a capsule, in the color of its text.
    const end = (text: string): Part => ({ ...part(text, fillOf(parts)), frame: true, ...(parts[0]?.role ? { role: parts[0].role } : {}), ...(parts[0]?.letters ? { letters: parts[0].letters } : {}) });
    return across([end(THIN_LEFT), ...parts, end(THIN_RIGHT)]);
  }
  // A color the user chose fills the pill whatever states its text says: the role is that color.
  const fill = own ? "text" : fillOf(parts);
  const role = parts[0]?.role;
  const of = (text: string): Part => ({ ...part(text, fill), fill, form, frame: true, ...(role ? { role } : {}) });
  const filled = parts.map((piece) => ({ ...piece, fill, form }));
  const inside = skin === "bracket" ? [of("["), ...filled, of("]")] : filled;
  const pad = " ".repeat(padding);
  const padded = pad ? [of(pad), ...inside, of(pad)] : inside;
  const edge = (text: string, join?: "next" | "previous"): Part => ({ ...part(text, fill), edge: true, form, ...(role ? { role } : {}), ...(join ? { join } : {}) });
  // Powerline: each arrow stands on the pill it points into, so the two touch (a terminal cell has two
  // colors, so a gap is a cell wide or none; the user chose none).
  const pill = glyphs !== "nerd" || skin === "plain" || skin === "bracket" ? padded : skin === "capsule" ? [edge(ROUND_LEFT), ...padded, edge(ROUND_RIGHT)]
    : side === "left" ? [...padded, edge(ARROW, "next")] : [edge(ARROW_LEFT, "previous"), ...padded];
  return across(pill);
}

/**
 * A light or a breath on a pill covers all of it, its padding and its ends too (the round ends stood
 * still): each part takes the effect and its place among the pill's cells.
 */
function across(pill: readonly Part[]): readonly Part[] {
  const lead = pill.find((piece) => piece.effect === "shimmer" || piece.effect === "breath");
  const effect = lead?.effect;
  if (!effect) return pill;
  const chosen = lead.chosen ? { chosen: true as const } : {};
  const cells = (text: string) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length;
  const of = pill.reduce((sum, piece) => sum + cells(piece.text), 0);
  let at = 0;
  return pill.map((piece) => { const placed = { ...piece, effect, ...chosen, sweep: { at, of } }; at += cells(piece.text); return placed; });
}

/** Every form of an item in the look; `own`: the item has a color the user chose, which fills its pill; `form`: its block. */
export function dressForms(forms: Forms, skin: Skin, glyphs: Glyphs, side: Side = "left", padding = 1, own = false, form: Block = blockOf(skin, undefined)): Forms {
  return {
    full: dress(forms.full, skin, glyphs, side, padding, own, form),
    ...(forms.short ? { short: dress(forms.short, skin, glyphs, side, padding, own, form) } : {}),
    ...(forms.min ? { min: dress(forms.min, skin, glyphs, side, padding, own, form) } : {}),
  };
}

/** A lone part in the look, such as `+n`. */
export const dressPart = (piece: Part, skin: Skin, glyphs: Glyphs, side: Side = "left", padding = 1, form: Block = blockOf(skin, undefined)): readonly Part[] => dress([piece], skin, glyphs, side, padding, false, form);
