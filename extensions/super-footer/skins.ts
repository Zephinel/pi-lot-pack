/**
 * The looks: how each item is wrapped, and how items meet. Pure: it adds parts and backgrounds, the view colors them.
 * Round ends, arrows and the other shapes are Nerd Font characters; without `glyphs: "nerd"` those joins draw flat
 * blocks of color, which every font can draw.
 */
import type { BlockForm, Forms, Part, Tone } from "./modules/types.ts";
import { part } from "./modules/types.ts";
import { roleOf } from "./palettes.ts";

export type Skin = "plain" | "bracket";
export type Glyphs = "unicode" | "nerd";
/** What stands behind an item's text: nothing, a tint, or its color in full. Not set: as the join draws it. */
export type Fill = "text" | "soft" | "solid";
export const FILLS: readonly Fill[] = ["text", "soft", "solid"];

/** The looks; each has its own ways for items to meet. */
export const JOIN_SKINS: readonly Skin[] = ["plain", "bracket"];
/** Plain's joins that put each item on a block of its own, and how the blocks meet. */
export const BLOCK_JOINS = ["pill", "merged", "round", "slant-up", "slant-down", "flame", "pixel", "wave", "honeycomb", "arrow", "one-color", "fade"] as const;
/**
 * How the items of a look meet, the look's own choices. Plain: spaces or a sign between texts, or blocks: round pills
 * apart (`pill`), or two blocks that meet join, at a straight edge (`merged`), a shape (`round` to `honeycomb`, `arrow`)
 * or a line on one gray (`one-color`); `fade` joins them into one strip that fades at both its ends. Bracket: spaces or a sign.
 */
export const JOINS = {
  plain: ["space-1", "space-2", "space-3", "line", "dashed", "dot", "bullet", "slash", "angle", "bar", ...BLOCK_JOINS],
  bracket: ["space", "touch", "line", "dot", "slash", "angle"],
} as const satisfies Record<Skin, readonly string[]>;
export type JoinOf<S extends Skin> = (typeof JOINS)[S][number];
export type Join = JoinOf<Skin>;
/** A look's join, for each look; one not set is the look's default. */
export type Joins = { readonly [S in Skin]?: JoinOf<S> };
export const DEFAULT_JOINS: { readonly [S in Skin]: JoinOf<S> } = { plain: "space-2", bracket: "space" };
export const joinOf = (skin: Skin, joins: Joins | undefined): Join => joins?.[skin] ?? DEFAULT_JOINS[skin];
/** Whether a join puts each item on a block. */
export const isBlockJoin = (join: Join | undefined): boolean => (BLOCK_JOINS as readonly string[]).includes(join ?? "");
/** The block joins whose items have round ends, and an outline of them where an item has no block. */
const rounded = (join: Join | undefined) => isBlockJoin(join) && join !== "arrow" && join !== "fade";

/** The sign between two items, by side: one that points turns to point away from the edge its side starts at. */
const SIGNS: Partial<Record<Join, { readonly left: string; readonly right: string }>> = {
  line: { left: "│", right: "│" }, dashed: { left: "┊", right: "┊" }, dot: { left: "·", right: "·" }, bullet: { left: "•", right: "•" },
  slash: { left: "/", right: "/" }, angle: { left: "›", right: "‹" }, bar: { left: "|", right: "|" },
};
/**
 * The Nerd Font shapes two pills meet at: on the left side the first pill's shape on the next one's color, on the right
 * side the mirror, the next pill's shape on the first one's. `merged` has none: the two colors meet at a straight edge.
 */
const SHAPES: Partial<Record<Join, { readonly left: string; readonly right: string }>> = {
  merged: { left: "", right: "" },
  round: { left: "\ue0b4", right: "\ue0b6" },
  "slant-up": { left: "\ue0bc", right: "\ue0be" },
  "slant-down": { left: "\ue0b8", right: "\ue0ba" },
  flame: { left: "\ue0c0", right: "\ue0c2" },
  pixel: { left: "\ue0c4", right: "\ue0c5" },
  wave: { left: "\ue0c8", right: "\ue0ca" },
  honeycomb: { left: "\ue0cc", right: "\ue0cc" },
  arrow: { left: "\ue0b0", right: "\ue0b2" },
};
/** The shapes that need no Nerd Font: two colors meeting at a straight edge. */
const ANY_FONT: readonly Join[] = ["merged", "fade"];
/** The line between two pills of one color. */
const ONE_COLOR_LINE = "│";
/** The ends of a row that fades: shades from the background into its color and back. */
const FADE_LEFT = "░▒▓";
const FADE_RIGHT = "▓▒░";

/**
 * What stands between two items of a side, worked out once for the look (`layoutRow` reads it). `bare`: between two
 * texts with nothing around them; `sign`: between any other two, a text drawn dim; `joint`: two pills that meet lose
 * the ends that face each other, and a shape or a line stands where they were, or nothing.
 */
export interface Link {
  readonly bare: { readonly left: string; readonly right: string };
  readonly sign: { readonly left: string; readonly right: string };
  readonly joint?: { readonly kind: "shape" | "line"; readonly left: string; readonly right: string };
}

/** A block, or none: a value of its own, so that "none" cannot be taken for "not said". */
export type Block = BlockForm | "none";

/**
 * The block an item has, or none. The one place that says so: the module's own, else the footer's fill, else the
 * join's: a block join gives each item one, a tint on a dark terminal and full on a light one.
 */
export function blockOf(join: Join | undefined, fill: Fill | undefined, own?: Fill): Block {
  const asked = own ?? fill;
  if (asked === "soft") return "soft";
  if (asked === "solid") return "powerline";
  return isBlockJoin(join) && asked === undefined ? "capsule" : "none";
}

const ROUND_LEFT = "";
const ROUND_RIGHT = "";
/** A pill's ends with no block: its outline. */
const THIN_LEFT = "\ue0b7";
const THIN_RIGHT = "\ue0b5";
const ARROW = "\ue0b0";
const ARROW_LEFT = "\ue0b2";

/** The characters an item can end in, for the page, which draws them itself. */
export const EDGES: readonly string[] = [...new Set([ROUND_LEFT, ROUND_RIGHT, THIN_LEFT, THIN_RIGHT, ARROW, ARROW_LEFT, ...Object.values(SHAPES).flatMap((one) => [one.left, one.right]).filter(Boolean)])];

/**
 * What stands between two items of a side: two columns between two bare texts, one between two blocks or brackets,
 * unless the join says otherwise: spaces or a sign, or a joint where two blocks meet. A shape needs a Nerd Font, and
 * without one the blocks stay apart; `merged`, `fade` and `one-color` draw in any font.
 */
export function linkOf(glyphs: Glyphs, join?: Join): Link {
  const both = (text: string) => ({ left: text, right: text });
  const sign = join && SIGNS[join];
  if (sign) return { bare: { left: ` ${sign.left} `, right: ` ${sign.right} ` }, sign: { left: ` ${sign.left} `, right: ` ${sign.right} ` } };
  const spaces = join === "space-1" ? 1 : join === "space-3" ? 3 : 2;
  if (join === "touch") return { bare: both("  "), sign: both("") };
  if (join === "one-color") return { bare: both("  "), sign: both(" "), joint: { kind: "line", ...both(ONE_COLOR_LINE) } };
  const shape = join === "fade" ? SHAPES.merged : join && SHAPES[join];
  const joint = shape && join && (ANY_FONT.includes(join) || glyphs === "nerd") ? { joint: { kind: "shape" as const, ...shape } } : {};
  return { bare: both(" ".repeat(spaces)), sign: both(" "), ...joint };
}

/** The color an item's background is tinted from: its first part that is not dim. */
const fillOf = (parts: readonly Part[]): Tone => parts.find((piece) => piece.tone !== "dim")?.tone ?? "muted";

/** Which side of a row an item is on: an arrow points away from the edge it starts at. */
export type Side = "left" | "right";

function dress(parts: readonly Part[], skin: Skin, glyphs: Glyphs, side: Side, padding: number, own: boolean, form: Block, join?: Join): readonly Part[] {
  if (!parts.length) return parts;
  const bracket = (tone: Tone) => (text: string): Part => ({ ...part(text, tone), frame: true });
  if (form === "none") {
    if (skin === "bracket") return [bracket("dim")("["), ...parts, bracket("dim")("]")];
    if (!rounded(join) || glyphs !== "nerd") return parts;
    // The outline of a pill, in the color of its text.
    const end = (text: string): Part => ({ ...part(text, fillOf(parts)), frame: true, ...(parts[0]?.role ? { role: parts[0].role } : {}), ...(parts[0]?.letters ? { letters: parts[0].letters } : {}) });
    return across([end(THIN_LEFT), ...parts, end(THIN_RIGHT)]);
  }
  // A color the user chose fills the pill whatever states its text says: the role is that color.
  const ownFill = own ? "text" : fillOf(parts);
  // One color: every pill but one in a color the user chose is gray, and its letters keep the color its own pill gives them.
  const gray = join === "one-color" && !own;
  const fill: Tone = gray ? "muted" : ownFill;
  const role = gray ? "neutral" : parts[0]?.role;
  const letterRole = gray ? { letterRole: roleOf(ownFill, parts[0]?.role) } : {};
  const of = (text: string): Part => ({ ...part(text, fill), fill, form, frame: true, ...(role ? { role } : {}), ...letterRole });
  const filled = parts.map((piece) => ({ ...piece, fill, form, ...(gray ? { role } : {}), ...letterRole }));
  const inside = skin === "bracket" ? [of("["), ...filled, of("]")] : filled;
  const pad = " ".repeat(padding);
  const padded = pad ? [of(pad), ...inside, of(pad)] : inside;
  const edge = (text: string, cap: "start" | "end"): Part => ({ ...part(text, fill), edge: true, form, ...(role ? { role } : {}), ...letterRole, cap });
  // Each end says which end of the block it is: where two blocks join, the ends that face each other go. So the blocks
  // of a side that fades are one strip, flat inside and fading at both its ends; an arrow points away from the
  // screen's edge, and that edge is flat.
  const ends = (start: string | undefined, end: string | undefined) => [...(start ? [edge(start, "start")] : []), ...padded, ...(end ? [edge(end, "end")] : [])];
  const pill = join === "fade" ? ends(FADE_LEFT, FADE_RIGHT)
    : glyphs !== "nerd" || !isBlockJoin(join) ? padded
    : join === "arrow" ? (side === "left" ? ends(undefined, ARROW) : ends(ARROW_LEFT, undefined))
    : ends(ROUND_LEFT, ROUND_RIGHT);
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
export function dressForms(forms: Forms, skin: Skin, glyphs: Glyphs, side: Side = "left", padding = 1, own = false, form: Block = "none", join?: Join): Forms {
  return {
    full: dress(forms.full, skin, glyphs, side, padding, own, form, join),
    ...(forms.short ? { short: dress(forms.short, skin, glyphs, side, padding, own, form, join) } : {}),
    ...(forms.min ? { min: dress(forms.min, skin, glyphs, side, padding, own, form, join) } : {}),
  };
}

/** A lone part in the look, such as `+n`. */
export const dressPart = (piece: Part, skin: Skin, glyphs: Glyphs, side: Side = "left", padding = 1, form: Block = "none", join?: Join): readonly Part[] => dress([piece], skin, glyphs, side, padding, false, form, join);
