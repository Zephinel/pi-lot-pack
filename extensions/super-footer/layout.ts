/**
 * How a row fits its width. It is pure: the columns a text takes, how it is cut and how a part is
 * colored come from the caller, so this file draws nothing itself (`test/tui-one-look.test.mjs`). The caller still cuts
 * every line it gets to the width: Pi stops on a line that is too long.
 */
import { type Forms, part, type Part, type Shade } from "./modules/types.ts";
import { APART } from "./contrast.ts";
import { roleOf } from "./palettes.ts";
import type { Link } from "./skins.ts";

export interface Item {
  readonly id: string;
  readonly priority: number;
  readonly forms: Forms;
  /**
   * The texts other extensions set with `setStatus`: never hidden to make room for modules, only cut, and given at least
   * `KEEP` columns; one left with too little room to show any text is not drawn.
   */
  readonly keep?: boolean;
  /** Drawn at most this wide (the items of other extensions). */
  readonly maxColumns?: number;
  /** An item of another extension: hidden ones are counted as `+n` instead of going away unseen. */
  readonly counted?: boolean;
}

export interface RowItems {
  readonly left: readonly Item[];
  readonly right: readonly Item[];
  /**
   * How the count of hidden items of other extensions reads, already in the look, on either side: `left[n - 1]` is `+n`.
   * Data, not a function, so that the footer's drawing, kept until its rows change, sees a change of how it reads
   * (`+n` kept its old fill).
   */
  readonly more?: { readonly left: readonly (readonly Part[])[]; readonly right: readonly (readonly Part[])[] };
  /** What stands between two items of a side (`linkOf` in `skins.ts`); two spaces when not given. */
  readonly link?: Link;
}

export interface Tools {
  /** The columns a text takes on the screen. */
  width(text: string): number;
  /** The text cut to at most `columns` columns, with a mark where it was cut. */
  cut(text: string, columns: number): string;
  paint(part: Part): string;
  /**
   * How far apart the fills of two pills look, each in a shade (`APART` is far enough); drawing decides colors, so it
   * answers. Without it, two pills of one role count as alike and the rest as apart.
   */
  apart?(a: Part, aShade: Shade, b: Part, bShade: Shade): number;
  /**
   * What a pill's fill in a shade leaves its letters: how many of them keep a color at all, and whether each
   * keeps what it needs; without it, every shade leaves them all.
   */
  letters?(part: Part, shade: Shade): { colored: number; kept: boolean };
  /** Each item's drawn text, wrapped so its place on the line can be found again (the browser page); none in the terminal. */
  mark?(id: string, text: string): string;
  /**
   * A part that is not text (`edge` or `frame`: a pill's ends, an arrow; `track`: the context bar's cells),
   * wrapped likewise, so that what reads the text does not take it for text (the page's contrast was measured on a pill's end).
   */
  markEdge?(text: string): string;
  /**
   * What stands where two items meet, wrapped likewise with the items whose colors it is in: `ink` its letters' (a
   * joint's shape), `ground` its fill's. It is neither item's, so what fades an item (the page's sample) fades each color with the item it
   * comes from.
   */
  markJoint?(owners: JointOwners, text: string): string;
}

/** The items whose colors a joint is in (`markJoint`). */
export interface JointOwners { readonly ink: string; readonly ground: string }

/** Columns between the left and the right side. */
export const GAP = 2;
const DEFAULT_LINK: Link = { bare: { left: "  ", right: "  " }, sign: { left: "  ", right: "  " } };
export const KEEP = 24;

const FULL = 0;
const SHORT = 1;
const MIN = 2;
const HIDDEN = 3;

const formAt = (forms: Forms, level: number): readonly Part[] =>
  level === FULL ? forms.full : level === SHORT ? forms.short ?? forms.full : forms.min ?? forms.short ?? forms.full;

/** What stands between two items as drawn: a text or a joint's shape; the facing ends taken off; its columns, net. */
interface Meet {
  readonly kind: "text" | "shape";
  readonly text: string;
  readonly dropLast: boolean;
  readonly dropFirst: boolean;
  readonly columns: number;
}

/** Text with nothing around it: no block, no ends. */
const bare = (parts: readonly Part[]): boolean => !parts.some((piece) => piece.fill || piece.edge || piece.frame);

/**
 * A part with a background of its own: at the screen's edge many terminals stretch that color over their margin, so
 * the row keeps one column clear there.
 */
const grounded = (piece: Part | undefined): boolean => Boolean(piece && (piece.fill || piece.track));

/** One line: the full forms first; then, from the lowest priority up, the short forms, the shortest, and last hiding. */
export function layoutRow(row: RowItems, width: number, tools: Tools, hiddenIds?: Set<string>): string {
  const items = [...row.left, ...row.right];
  const level = new Map<Item, number>(items.map((item) => [item, FULL]));
  const columns = (parts: readonly Part[]) => parts.reduce((sum, piece) => sum + tools.width(piece.text), 0);
  const widthOf = (item: Item) => (level.get(item) === HIDDEN ? 0 : Math.min(item.maxColumns ?? Infinity, columns(formAt(item.forms, level.get(item)!))));
  const shown = (side: readonly Item[]) => side.filter((item) => widthOf(item) > 0);
  // Where `+n` goes: after the items of other extensions, on their side.
  const countedSide = row.left.some((item) => item.counted) ? row.left : row.right;
  const hiddenCount = () => items.filter((item) => item.counted && level.get(item) === HIDDEN).length;
  const link = row.link ?? DEFAULT_LINK;
  /**
   * Between two items that meet, by what is drawn of each: the one place, for counting the columns and for drawing. Two
   * pills that join lose the ends that face each other, and the joint stands where they were.
   */
  const meet = (a: readonly Part[], b: readonly Part[], side: "left" | "right"): Meet => {
    if (bare(a) && bare(b)) return { kind: "text", text: link.bare[side], dropLast: false, dropFirst: false, columns: tools.width(link.bare[side]) };
    const last = a.at(-1)!;
    const first = b[0]!;
    const joins = link.joint && (last.fill || last.cap === "end") && (first.fill || first.cap === "start");
    if (link.joint && joins) {
      const dropLast = last.cap === "end";
      const dropFirst = first.cap === "start";
      const text = link.joint[side];
      const dropped = (dropLast ? tools.width(last.text) : 0) + (dropFirst ? tools.width(first.text) : 0);
      return { kind: "shape", text, dropLast, dropFirst, columns: tools.width(text) - dropped };
    }
    const text = link.sign[side];
    return { kind: "text", text, dropLast: false, dropFirst: false, columns: tools.width(text) };
  };
  const gaps = (drawn: readonly (readonly Part[])[], side: "left" | "right") => drawn.slice(1).reduce((sum, parts, at) => sum + meet(drawn[at]!, parts, side).columns, 0);
  const morePart = () => (hiddenCount() ? row.more?.[countedSide === row.left ? "left" : "right"][hiddenCount() - 1] : undefined);
  // `side` is always one of the row's two lists, never a copy: `+n` is counted by which side it is.
  const sideWidth = (side: readonly Item[], measure: (item: Item) => number, without?: Item) => {
    const visible = shown(side).filter((item) => item !== without);
    const more = side === countedSide ? morePart() : undefined;
    const drawn = [...visible.map((item) => formAt(item.forms, level.get(item)!)), ...(more ? [more] : [])];
    const edge = side === row.left ? grounded(drawn[0]?.[0]) : grounded(drawn.at(-1)?.at(-1));
    return visible.reduce((sum, item) => sum + measure(item), 0) + (more ? columns(more) : 0) + gaps(drawn, side === row.left ? "left" : "right") + (edge ? 1 : 0);
  };
  // The texts that are never hidden keep `KEEP` columns together, however many there are (24 each
  // hid the footer's own modules as more extensions set a status); below, they share what the row leaves.
  const kept = items.filter((item) => item.keep);
  const hasAny = (side: readonly Item[]) => shown(side).length > 0 || (side === countedSide && morePart() !== undefined);
  // `KEEP` columns of text: a pill's ends, and padding come on top (in a capsule at 100
  // columns, `permissions: sandbo…` read the same whatever the sandbox did).
  const dressing = (item: Item) => (level.get(item) === HIDDEN ? 0 : columns(formAt(item.forms, level.get(item)!).filter((piece) => piece.edge || piece.frame)));
  const needed = () => {
    const cost = (item: Item) => (item.keep ? 0 : widthOf(item));
    const keep = Math.min(kept.reduce((sum, item) => sum + widthOf(item), 0), KEEP + kept.reduce((sum, item) => sum + dressing(item), 0));
    return sideWidth(row.left, cost) + sideWidth(row.right, cost) + keep + (hasAny(row.left) && hasAny(row.right) ? GAP : 0);
  };

  // Short forms lose little, so every module takes one first; then, from the lowest priority up, a module goes to its
  // shortest form and away before the next one gives up more.
  const order = items.filter((item) => !item.keep).sort((a, b) => a.priority - b.priority);
  const steps: [Item, number][] = [...order.map((item): [Item, number] => [item, SHORT]), ...order.flatMap((item): [Item, number][] => [[item, MIN], [item, HIDDEN]])];
  for (const [item, step] of steps) {
    if (needed() <= width) break;
    level.set(item, step);
  }

  // `+n` is an item like the others from here on, so it is shaded and joined as they are (as a
  // part painted apart, it ran into the pill before it).
  const moreParts = morePart();
  const moreItem: Item | undefined = moreParts && { id: "+n", priority: 0, forms: { full: moreParts } };
  if (moreItem) level.set(moreItem, FULL);
  const withRoom = (sideItems: readonly Item[]) => [...shown(sideItems), ...(moreItem && sideItems === countedSide ? [moreItem] : [])];
  /**
   * The parts within `most` columns, cut in their text from the end, so a cut pill keeps its padding and its ends in its
   * color and an arrow next to it still has a pill to join. Undefined when even the ends do not fit:
   * then the item is not drawn, as a sliver of a pill, a bare cut mark or an empty pill says nothing.
   */
  const within = (parts: readonly Part[], most: number): Part[] | undefined => {
    let over = columns(parts) - most;
    const out = [...parts];
    for (let at = out.length - 1; at >= 0 && over > 0; at -= 1) {
      const piece = out[at]!;
      if (piece.edge || piece.frame) continue;
      const wide = tools.width(piece.text);
      // The cut mark comes with a reset of the colors; inside a pill the part's own colors must go on.
      // One column is the cut mark alone: no text.
      const text = wide - over > 1 ? tools.cut(piece.text, wide - over).replace(/\x1b\[[0-9;]*m/g, "") : "";
      over -= wide - tools.width(text);
      out[at] = { ...piece, text };
    }
    // A pill whose text is all cut away is a sliver too.
    return over > 0 || !out.some((piece) => !piece.edge && !piece.frame && piece.text.trim()) ? undefined : out;
  };
  // Every item that is cut but never hidden shares what the others leave, one after another: the highest priority first
  // (the user's `priority`), then in row order, each up to its whole width (equal parts left none of
  // two texts readable at 80 columns; as one item at `*` they were cut from the end, the first one read whole).
  /**
   * What is drawn of each item, decided once, before anything is colored: its parts, cut to the columns it has, or
   * nothing. The pills that touch are counted from this, so an arrow never joins a pill that had no room (user,
   * The arrow of a status text stood on the background, joined to a text that was not drawn).
   */
  const fitted = new Map<Item, readonly Part[]>();
  for (;;) {
    const keptShown = kept.filter((item) => widthOf(item) > 0);
    const share = new Map<Item, number>(keptShown.map((item) => [item, 0]));
    if (keptShown.length) {
      const rest = (item: Item) => (keptShown.includes(item) ? 0 : widthOf(item));
      const leftWidth = sideWidth(row.left, rest);
      const rightWidth = sideWidth(row.right, rest);
      let room = Math.max(0, width - leftWidth - rightWidth - (withRoom(row.left).length && withRoom(row.right).length ? GAP : 0));
      for (const item of [...keptShown].sort((a, b) => b.priority - a.priority)) {
        const given = Math.min(widthOf(item), room);
        share.set(item, given);
        room -= given;
      }
    }
    fitted.clear();
    for (const item of [...withRoom(row.left), ...withRoom(row.right)]) {
      const parts = formAt(item.forms, level.get(item)!);
      const most = share.has(item) ? Math.min(share.get(item)!, item.maxColumns ?? Infinity) : item.maxColumns;
      const parted = most === undefined || columns(parts) <= most ? parts : within(parts, most);
      if (parted?.length) fitted.set(item, parted);
    }
    // A text with no room is not drawn, and what stands beside it changes with it (a joint, or the spaces between two
    // texts): it is taken out and the room shared again, counted as it will be drawn (a row was too wide).
    // One at a time, the lowest priority first: the room it leaves may let the next one in.
    const none = keptShown.filter((item) => !fitted.has(item)).sort((a, b) => a.priority - b.priority);
    if (!none.length) break;
    level.set(none[0]!, HIDDEN);
  }
  const inView = (sideItems: readonly Item[]) => withRoom(sideItems).filter((item) => fitted.has(item));
  if (hiddenIds) for (const item of items) if (!fitted.has(item)) hiddenIds.add(item.id);
  // One place decides which pills touch, for both the shades and the joints: the pills of a side in order, one an
  // item. Known only now that the row has given way.
  interface Pill { readonly item: Item; readonly first: Part; readonly last: Part }
  const pillsOf = (item: Item): Pill[] => {
    const pieces = fitted.get(item)!.filter((piece) => piece.fill && !piece.edge);
    return pieces.length ? [{ item, first: pieces[0]!, last: pieces.at(-1)! }] : [];
  };
  const sides = [row.left, row.right].map(inView);
  // Two pills that touch and look alike: the second takes a shade that tells it apart, measured on the colors drawing
  // will use, so two roles whose colors happen to be close are told apart too.
  const apart = tools.apart ?? ((a: Part, aShade: Shade, b: Part, bShade: Shade) => (roleOf(a.fill!, a.role) === roleOf(b.fill!, b.role) && aShade === bShade ? 0 : 1));
  const shades = new Map<Item, Shade>();
  const shadeOf = (item: Item): Shade => shades.get(item) ?? 0;
  for (const shownItems of sides) {
    const pills = shownItems.flatMap(pillsOf);
    pills.forEach((one, at) => {
      let shade: Shade = 0;
      const before = pills[at - 1];
      // The color that blocks share changes only where two touch: with a space, a sign or a text between them, each is as chosen.
      const touching = link.joint !== undefined && before !== undefined && shownItems.indexOf(one.item) - shownItems.indexOf(before.item) === 1;
      const parted = !touching && (one.first.letterRole ?? before?.last.letterRole) !== undefined;
      if (before && !parted && apart(before.last, shadeOf(before.item), one.first, 0) < APART) {
        const far = (choice: Shade) => apart(before.last, shadeOf(before.item), one.first, choice);
        // Of the shades far enough, those that leave the most letters a color; of them the first that keeps them,
        // else the first in the order more chroma, a small step in light, the opposite hue; failing all, the farthest.
        const tries: Shade[] = [1, 2, 3, 4];
        const apartOnes = tries.filter((choice) => far(choice) >= APART).map((choice) => ({ choice, ...(tools.letters?.(one.first, choice) ?? { colored: 0, kept: true }) }));
        const most = Math.max(...apartOnes.map((one) => one.colored));
        const best = apartOnes.filter((one) => one.colored === most);
        shade = (best.find((one) => one.kept) ?? best[0])?.choice ?? tries.reduce((best, choice) => (far(choice) > far(best) ? choice : best));
      }
      shades.set(one.item, shade);
    });
  }
  // With the pill's effect: a joint's ground is that pill, and breathes with it (a block stayed bright).
  const colorOf = (piece: Part, shade: Shade) => ({ tone: piece.fill!, ...(piece.state ? { state: piece.state } : {}), ...(piece.form ? { form: piece.form } : {}), ...(piece.role ? { role: piece.role } : {}), ...(shade ? { shade } : {}), ...(piece.effect ? { effect: piece.effect } : {}), ...(piece.chosen ? { chosen: true } : {}) });
  const paintPiece = (item: Item, piece: Part) => {
    const shade = piece.fill || piece.edge ? shadeOf(item) : 0;
    const painted = tools.paint(shade ? { ...piece, shade } : piece);
    // The context bar's cells are a shape, not letters, as ends are.
    return tools.markEdge && (piece.edge || piece.frame || piece.track) ? tools.markEdge(painted) : painted;
  };
  /**
   * What stands between two items: spaces as they are; a sign, dim; a joint's shape in one pill's color on the other's,
   * the first pill's on the left side and the next one's on the right, as an arrow points. A shape that is the same
   * character on both sides (honeycomb, which has no mirror, and the shapes two columns wide) is the first pill's on the
   * right side too: else its part in the next pill's cells would be lost in their color.
   */
  const paintMeet = (one: Meet, a: Item, b: Item, side: "left" | "right"): string => {
    if (!one.text) return "";
    if (one.kind === "text") return one.text.trim() ? paintPiece(a, { ...part(one.text, "dim"), frame: true }) : one.text;
    const aParts = fitted.get(a)!;
    const bParts = fitted.get(b)!;
    const mirrored = link.joint !== undefined && link.joint.left !== link.joint.right;
    const [owner, end, onto, under] = side === "left" || !mirrored ? [a, aParts.at(-1)!, b, pillsOf(b)[0]!.first] : [b, bParts[0]!, a, pillsOf(a)[0]!.last];
    // The shape in its block's color: the block's own end, or, where the block ends flat, its last or first cell taken
    // as one, in the block's color and not its letters'.
    const { cap: _cap, track: _track, offTrack: _offTrack, frame: _frame, ...shape } = end;
    const asEdge: Part = end.edge ? shape : { ...shape, tone: end.fill!, edge: true };
    const joint = paintPiece(owner, { ...asEdge, text: one.text, under: colorOf(under, shadeOf(onto)) });
    return tools.markJoint ? tools.markJoint({ ink: owner.id, ground: onto.id }, joint) : joint;
  };
  const side = (items: readonly Item[]) => {
    const mark = tools.mark;
    const name = items === row.left ? "left" : "right";
    const shownItems = inView(items);
    const meets = shownItems.slice(1).map((item, at) => meet(fitted.get(shownItems[at]!)!, fitted.get(item)!, name));
    const edge = name === "left" ? grounded(fitted.get(shownItems[0]!)?.[0]) : grounded(fitted.get(shownItems.at(-1)!)?.at(-1));
    const drawn = shownItems.map((item, at) => {
      const before = at ? meets[at - 1] : undefined;
      const after = meets[at];
      const parts = fitted.get(item)!.slice(before?.dropFirst ? 1 : 0, after?.dropLast ? -1 : undefined);
      const text = parts.map((piece) => paintPiece(item, piece)).join("");
      return (before ? paintMeet(before, shownItems[at - 1]!, item, name) : "") + (text && mark ? mark(item.id, text) : text);
    }).join("");
    return !edge ? drawn : name === "left" ? ` ${drawn}` : `${drawn} `;
  };
  const left = side(row.left);
  const right = side(row.right);
  if (!right) return left;
  const used = tools.width(left) + tools.width(right);
  return left + " ".repeat(Math.max(left ? GAP : 0, width - used)) + right;
}
