/**
 * How each item is dressed, how items meet, and how a block ends. Pure: it adds parts and backgrounds, the
 * view colors them. Round ends, arrows and the other shapes are Nerd Font characters; without `glyphs: "nerd"` they
 * are flat, which every font can draw.
 */
import type { BlockForm, Forms, Part, Tone } from "./modules/types.ts";
import { part } from "./modules/types.ts";
import { roleOf } from "./palettes.ts";

export type Glyphs = "unicode" | "nerd";
/** What stands behind an item's text: nothing, a tint, or its color in full. Not set: as the join draws it. */
export type Fill = "text" | "soft" | "solid";
export const FILLS: readonly Fill[] = ["text", "soft", "solid"];
/** The fills that are a block: these have a color to set (`fill-color.ts`). */
export const BLOCK_FILLS: readonly Fill[] = ["soft", "solid"];
/** In the settings file, no fill set where the preset has one. */
export const DEFAULT_FILL = "default";

/** The joins that keep two items separate, by what stands between them: a space, or a sign. */
export const SEPARATE_JOINS = ["space", "line", "dashed", "dot", "bullet", "slash", "angle", "bar"] as const;
/** The joins that connect the blocks of two items, by the edge they meet at. Each item needs a block for it, so these give it one. */
export const CONNECTED_JOINS = ["flat", "round", "slant", "arrow", "flame", "pixel", "wave", "honeycomb"] as const;
/**
 * How two items next to each other meet, never how a block ends at its outer side (`ENDS`): separate, whether they have
 * blocks or not, or connected.
 */
export const JOINS = [...SEPARATE_JOINS, ...CONNECTED_JOINS] as const;
export type Join = (typeof JOINS)[number];
export const DEFAULT_JOIN: Join = "space";
/** Whether a join connects blocks. */
export const isConnected = (join: Join | undefined): boolean => (CONNECTED_JOINS as readonly string[]).includes(join ?? "");

/**
 * How a block ends, wherever it does not join the block next to it: so a strip of joined blocks has its ends at its two
 * outer sides only, and a block apart has them at both of its own. `flat`: none; `fade`: shades from the background into
 * its color; the others are the shape pointing away from the block, at one end the mirror of the other.
 */
export const ENDS = ["flat", "round", "arrow", "slant-up", "slant-down", "fade"] as const;
export type End = (typeof ENDS)[number];
/** A block's two ends by where they point: `outer` to the screen's edge its side starts at, `inner` to the middle. */
export const END_SIDES = ["outer", "inner"] as const;
export type EndSide = (typeof END_SIDES)[number];
export type Ends = { readonly [S in EndSide]: End };
export const DEFAULT_END: End = "round";
/** Both ends, one not set being the default. */
export const endsWith = (ends: Partial<Ends> | undefined): Ends => ({ outer: ends?.outer ?? DEFAULT_END, inner: ends?.inner ?? DEFAULT_END });

/** The sign between two items, by side: one that points turns to point away from the edge its side starts at. */
const SIGNS: Partial<Record<Join, { readonly left: string; readonly right: string }>> = {
  line: { left: "│", right: "│" }, dashed: { left: "┊", right: "┊" }, dot: { left: "·", right: "·" }, bullet: { left: "•", right: "•" },
  slash: { left: "/", right: "/" }, angle: { left: "›", right: "‹" }, bar: { left: "|", right: "|" },
};
/** The two slants, each by its longer side: a block can end in either; two blocks meet at the first, `/` on the left side. */
const SLANTS = {
  "slant-up": { left: "\ue0bc", right: "\ue0be" },
  "slant-down": { left: "\ue0b8", right: "\ue0ba" },
} as const;
/**
 * The Nerd Font shapes two pills meet at, each and its mirror: on the left side the first pill's shape on the next one's
 * color, on the right side the mirror, the next pill's shape on the first one's. `flame` to `honeycomb` are two columns
 * wide and reach into the next one: the mirror's flat side would lie a column past its own, in the next pill, whose
 * color would hide most of it, so the right side has the left side's shape too. `flat` has none: the two colors meet
 * at a straight edge.
 */
const SHAPES: Partial<Record<Join, { readonly left: string; readonly right: string }>> = {
  flat: { left: "", right: "" },
  round: { left: "\ue0b4", right: "\ue0b6" },
  slant: SLANTS["slant-up"],
  arrow: { left: "\ue0b0", right: "\ue0b2" },
  flame: { left: "\ue0c0", right: "\ue0c0" },
  pixel: { left: "\ue0c4", right: "\ue0c4" },
  wave: { left: "\ue0c8", right: "\ue0c8" },
  honeycomb: { left: "\ue0cc", right: "\ue0cc" },
};
/** The shapes that need no Nerd Font: two colors meeting at a straight edge. */
const ANY_FONT: readonly Join[] = ["flat"];
/** The ends of a block that fades: shades from the background into its color and back. */
const FADE_LEFT = "░▒▓";
const FADE_RIGHT = "▓▒░";

/**
 * What stands between two items of a side, worked out once for the footer (`layoutRow` reads it). `bare`: between two
 * texts with nothing around them; `sign`: between any other two, a text drawn dim; `joint`: two pills that meet lose
 * the ends that face each other, and a shape stands where they were, or nothing.
 */
export interface Link {
  readonly bare: { readonly left: string; readonly right: string };
  readonly sign: { readonly left: string; readonly right: string };
  readonly joint?: { readonly left: string; readonly right: string };
}

/** A block, or none: a value of its own, so that "none" cannot be taken for "not said". */
export type Block = BlockForm | "none";

/**
 * The block an item has, or none. The one place that says so: the module's own, else the footer's fill, else the
 * join's: a connected one gives each item one, a tint on a dark terminal and full on a light one.
 */
export function blockOf(join: Join | undefined, fill: Fill | undefined, own?: Fill): Block {
  const asked = own ?? fill;
  if (asked === "soft") return "soft";
  if (asked === "solid") return "powerline";
  return isConnected(join) && asked === undefined ? "capsule" : "none";
}

/** A pill's ends with no block: its outline. */
const THIN_LEFT = "\ue0b7";
const THIN_RIGHT = "\ue0b5";

/**
 * A block's end in a Nerd Font, by `ENDS`: at its start the shape's mirror, at its end the shape itself, on both sides of a
 * row.
 */
const SHAPED_ENDS: Partial<Record<End, { readonly start: string; readonly end: string }>> = Object.fromEntries(
  Object.entries({ round: SHAPES.round!, arrow: SHAPES.arrow!, ...SLANTS }).map(([name, shape]) => [name, { start: shape.right, end: shape.left }]),
);

/** The characters an item can end in, for the page, which draws them itself. */
export const EDGES: readonly string[] = [...new Set([THIN_LEFT, THIN_RIGHT, ...[...Object.values(SHAPES), ...Object.values(SLANTS)].flatMap((one) => [one.left, one.right]).filter(Boolean)])];

/**
 * What stands between two items of a side: two columns between two bare texts, one between two blocks, unless the
 * join says otherwise: a sign, or a joint where two blocks meet. A shape needs a Nerd Font, and without one the blocks
 * stay separate; `flat` draws in any font.
 */
export function linkOf(glyphs: Glyphs, join: Join = DEFAULT_JOIN): Link {
  const both = (text: string) => ({ left: text, right: text });
  const sign = SIGNS[join];
  if (sign) return { bare: { left: ` ${sign.left} `, right: ` ${sign.right} ` }, sign: { left: ` ${sign.left} `, right: ` ${sign.right} ` } };
  const joint = ANY_FONT.includes(join) || glyphs === "nerd" ? SHAPES[join] : undefined;
  return { bare: both("  "), sign: both(" "), ...(joint ? { joint } : {}) };
}

/** The color an item's background is tinted from: its first part that is not dim. */
const fillOf = (parts: readonly Part[]): Tone => parts.find((piece) => piece.tone !== "dim")?.tone ?? "muted";

/** Which side of a row an item is on: its outer end is at the edge that side starts at. */
export type Side = "left" | "right";

/** A block's ends, at its start and its end, on its side of the row; none where it is flat. */
function endsOf(ends: Ends, glyphs: Glyphs, side: Side): { readonly start?: string; readonly end?: string } {
  const at = (end: End, cap: "start" | "end") => (end === "fade" ? (cap === "start" ? FADE_LEFT : FADE_RIGHT) : glyphs === "nerd" ? SHAPED_ENDS[end]?.[cap] : undefined);
  const start = at(side === "left" ? ends.outer : ends.inner, "start");
  const end = at(side === "left" ? ends.inner : ends.outer, "end");
  return { ...(start ? { start } : {}), ...(end ? { end } : {}) };
}

/** How items are dressed: the join, whether its blocks share one color, the two ends, the spaces around a block's text, and the side they are on. */
export interface Dress { readonly glyphs: Glyphs; readonly side?: Side; readonly padding?: number; readonly join?: Join; readonly shared?: boolean; readonly ends?: Ends }

function dress(parts: readonly Part[], { glyphs, side = "left", padding = 1, join, shared: sharing = false, ends = endsWith(undefined) }: Dress, own: boolean, form: Block): readonly Part[] {
  if (!parts.length) return parts;
  if (form === "none") {
    // An item without a block among blocks: round ends are drawn as their outline, a whole one or none.
    if (!isConnected(join) || ends.outer !== "round" || ends.inner !== "round" || glyphs !== "nerd") return parts;
    // The outline of a pill, in the color of its text.
    const end = (text: string): Part => ({ ...part(text, fillOf(parts)), frame: true, ...(parts[0]?.role ? { role: parts[0].role } : {}), ...(parts[0]?.letters ? { letters: parts[0].letters } : {}) });
    return across([end(THIN_LEFT), ...parts, end(THIN_RIGHT)]);
  }
  // A color the user chose fills the pill whatever states its text says: the role is that color.
  const ownFill = own ? "text" : fillOf(parts);
  // One color shared: every pill but one in a color the user chose is in it, and its letters keep the color its own pill gives them.
  const shared = sharing && !own;
  const fill: Tone = shared ? "muted" : ownFill;
  const role = shared ? "shared" : parts[0]?.role;
  const letterRole = shared ? { letterRole: roleOf(ownFill, parts[0]?.role) } : {};
  // In a block of its own color, a state that the color of its cells says is the whole block's where it is full.
  const said = own || shared ? undefined : parts.find((piece) => piece.state)?.state;
  const state = said ? { state: said } : {};
  const of = (text: string): Part => ({ ...part(text, fill), fill, ...state, form, frame: true, ...(role ? { role } : {}), ...letterRole });
  const filled = parts.map(({ state: _state, ...piece }) => ({ ...piece, fill, ...state, form, ...(shared ? { role } : {}), ...letterRole }));
  const pad = " ".repeat(padding);
  const padded = pad ? [of(pad), ...filled, of(pad)] : filled;
  const edge = (text: string, cap: "start" | "end"): Part => ({ ...part(text, fill), ...state, edge: true, form, ...(role ? { role } : {}), ...letterRole, cap });
  // Each end says which end of the block it is: where two blocks join, the ends that face each other go, so joined
  // blocks are one strip with the ends at its outer sides only.
  const { start, end } = endsOf(ends, glyphs, side);
  return across([...(start ? [edge(start, "start")] : []), ...padded, ...(end ? [edge(end, "end")] : [])]);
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

/**
 * Every form of an item as it is drawn; `own`: the item has a color the user chose, which fills its pill; `form`: its
 * block.
 */
export function dressForms(forms: Forms, how: Dress, own = false, form: Block = "none"): Forms {
  return {
    full: dress(forms.full, how, own, form),
    ...(forms.short ? { short: dress(forms.short, how, own, form) } : {}),
    ...(forms.min ? { min: dress(forms.min, how, own, form) } : {}),
  };
}

/** A lone part, such as `+n`. */
export const dressPart = (piece: Part, how: Dress, form: Block = "none"): readonly Part[] => dress([piece], how, false, form);
