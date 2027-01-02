/**
 * The file of Super Footer that draws the footer's rows with Pi: `extensions/shared/` has no component for a
 * footer, a scene no other extension has. Everything else is pure and gets Pi's measuring, cutting and coloring from
 * here. Every line is cut to the width last, and a failure draws one plain line: Pi stops on a line that is too long.
 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Color, colorToRgb, type Component, foregroundAnsi, indexedColor, mixColors, oklchColor, parseColor, rgbColor, styleText, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { APART, CLEAR, contrast, distance, fromOklch, luminance, MOVING_LEAST, onFill, READABLE, readable, type Rgb, toOklch } from "./contrast.ts";

import { type Effects, effectNow, type Ink, inks, MOVING, type Moment } from "./effects.ts";
import { type JointOwners, layoutRow, type RowItems, type Tools } from "./layout.ts";
import type { BlockForm, Part, Shade, Tone } from "./modules/types.ts";
import { type FillColor, fillColorOf, tuned } from "./fill-color.ts";
import { BETWEEN, colorRole, type Hex, isHex, isPiRole, isRule, isSpectrum, type ModuleColor, type PiColor, type PiRole, type MeaningRole, type PaletteName, PAINT_HUES, type Paint, type Role, roleOf, RULES, type Scheme, SCHEMES, SLOTS, type Spectrum, isToned, type Toned, tonedOf, underSpectrum } from "./palettes.ts";

/** How the footer is colored now: the settings, whether Pi works, and whether color is allowed at all. */
export interface Look {
  readonly palette: PaletteName;
  readonly effects: Effects;
  readonly busy: boolean;
  /** `NO_COLOR` is set: text only (Pi itself does not honour it). */
  readonly plain: boolean;
  /** A blank line between two rows (settings `rowGap`). */
  readonly rowGap: boolean;
  /** The color of the blocks' fill (settings `fillColor`): here, the one they share. */
  readonly fillColor?: Partial<FillColor>;
}

export interface FooterSource {
  rows(): readonly RowItems[];
  look(): Look;
  /** One line to show when the rows cannot be made. */
  fallback(): string;
  onError?(error: unknown): void;
  /** Told after each new frame, with what it showed. */
  onDrawn?(drawn: Drawn): void;
  /** Each item's text wrapped in marks that take no columns (the browser page). */
  mark?(id: string, text: string): string;
  /** Each part of an item that is not text (its ends, arrows, the context bar's cells) wrapped likewise, so it is not read as text. */
  markEdge?(text: string): string;
  /** What stands where two items meet wrapped likewise, with the items whose colors are its letters and its fill. */
  markJoint?(owners: JointOwners, text: string): string;
}

const MARK = "…";
/** The frame length of moving effects: Pi's own loader turns at the same pace. */
export const FRAME = 80;
/**
 * The background a rule's pills are kept clear of: a dark terminal like most, and white, as on the color bench the
 * user tuned on. Pi does not give extensions the terminal's own.
 */
export const RULE_GROUND = { dark: "#1a1b26", light: "#ffffff" } as const;
const toColor = ({ r, g, b }: Rgb): Color => rgbColor(Math.round(r), Math.round(g), Math.round(b));
const clamp = (amount: number) => Math.max(0, Math.min(1, amount));
/** Tones that say a state, kept in color on a pill. */
const STATES = new Set<Tone>(["success", "warning", "error"]);
/** The chroma of rainbow letters on a pill. */
const RAINBOW_CHROMA = 0.15;
/** How much of its color a rainbow letter keeps on a shade of its tint, against the tint itself. */
const RAINBOW_KEEP = 0.5;
/** A color as a terminal in `mode` draws it: in 256 colors, the one pi-tui picks for it, read back. */
export function shownIn(mode: string, color: Rgb): Rgb {
  if (mode === "truecolor") return color;
  const index = /;5;(\d+)m/.exec(foregroundAnsi(rgbColor(color.r, color.g, color.b), "256color"))?.[1];
  return index === undefined ? color : colorToRgb(indexedColor(Number(index)));
}
interface LetterStep { readonly y: number; readonly c: number }
const letterTables = new Map<string, LetterStep[][][]>();
/**
 * The rainbow's letters at every whole hue as `readable` moves them, as drawn: toward black and toward white, each of the
 * 21 steps with its luminance and chroma. The same for every footer of a lightness and a color mode, so made once.
 */
const letterSteps = (lightness: number, mode: string): LetterStep[][][] => {
  const key = `${lightness}|${mode}`;
  const known = letterTables.get(key);
  if (known) return known;
  const ends: Rgb[] = [{ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }];
  const table = Array.from({ length: 360 }, (_, hue) => {
    const { r, g, b } = colorToRgb(oklchColor(lightness, RAINBOW_CHROMA, hue));
    const text = { r: Math.round(r), g: Math.round(g), b: Math.round(b) };
    return ends.map((end) => Array.from({ length: 21 }, (_, step) => {
      const t = step / 20;
      const drawn = shownIn(mode, { r: Math.round(text.r + (end.r - text.r) * t), g: Math.round(text.g + (end.g - text.g) * t), b: Math.round(text.b + (end.b - text.b) * t) });
      // A letter drawn as a gray has no color at all: its chroma is none, not the rounding left in it.
      return { y: luminance(drawn), c: drawn.r === drawn.g && drawn.g === drawn.b ? 0 : toOklch(drawn).c };
    }));
  });
  letterTables.set(key, table);
  return table;
};
/**
 * The chroma of each rainbow letter of `lightness` on a fill as drawn, one a whole hue (index 0 to 359), as `readable`
 * moves it there at rest and as a terminal in `mode` draws it. What the layout counts on, so a test holds it to the drawing.
 */
export function rainbowOn(drawn: Rgb, lightness: number, mode: string): number[] {
  const under = luminance(drawn);
  // The side `readable` moves the letters to: black (0) or white (1).
  const side = onFill(drawn).r === 0 ? 0 : 1;
  return letterSteps(lightness, mode).map((hue) => {
    const steps = hue[side]!;
    const reads = steps.find((step) => (Math.max(step.y, under) + 0.05) / (Math.min(step.y, under) + 0.05) >= READABLE);
    return (reads ?? steps.at(-1)!).c;
  });
}
/** Below this chroma a color the user picked is a gray: it has no hue to make stronger. */
const GRAY = 0.02;
/** How much more chroma tells a tint from a neighbour. */
const TINT_STEP = 0.1;
/** How far the context bar's track is from the background toward the text; never closer to it than a pill. */
const TRACK = 0.22;
/** How far an empty cell's mark in a block is from the block toward its letters: seen, and fainter than any letter. */
const MARK_STRENGTH = 0.4;
/** A shape that says something, as the context bar's fill, reads at 3:1 on what it is drawn on. */
const SHAPE_LEAST = 3;
/**
 * A filled cell of the context bar in a block is the block's own color a step darker or lighter, at this contrast on the
 * block: one color with the block. Away from its letters' side, and so from the empty cells' marks, where there is room.
 */
const FILL_STEP = 2;
/** The mark is seen at 1.5:1 at least, whatever the block and its letters. */
const MARK_LEAST = 1.5;
/** How far a breath fades a pill toward the background: as an opacity of 0.55. */
const BREATH = 0.45;

/** What the check and the frame clock read from the last frame. */
export interface Drawn {
  readonly width: number | undefined;
  readonly hidden: readonly string[];
  readonly error: string | undefined;
  /** A moving effect was drawn: the next frames differ. */
  readonly animated: boolean;
}

export function createFooterView(theme: Theme, source: FooterSource, onDispose?: () => void, now: () => number = Date.now): Component & { dispose(): void; drawn(): Drawn } {
  const fit = (line: string, width: number) => (width > 0 ? truncateToWidth(line, width, "") : "");
  let version = 0;
  let key: string | undefined;
  let lines: string[] = [];
  let drawn: Drawn = { width: undefined, hidden: [], error: undefined, animated: false };

  /**
   * The colors of a look: each module has a color role, a palette gives the role its color (by a
   * rule or from a published scheme, `palettes.ts`), for Pi's theme being dark or light. Pills are filled with that
   * color, and their text is black or white, or the scheme's own, whichever reads; every text is checked to read on
   * what is under it (4.5:1). A tint is drawn opaque, so its text reads whatever the terminal's background is;
   * how far it stands out from that depends on a guess, which Pi does not give extensions.
   */
  const colors = (look: Look) => {
    const dark = theme.appearance === "dark";
    const kind = dark ? "dark" : "light";
    const rule = isRule(look.palette) ? RULES[look.palette] : undefined;
    const scheme: Scheme | undefined = isRule(look.palette) ? undefined : SCHEMES[look.palette][kind];
    const hueOf = (color: Color) => toOklch(colorToRgb(color)).h;
    // `pi` is studio with the hues of Pi's theme for version control and the states.
    const hues = rule && look.palette === "pi"
      ? { ...rule.hues, vcs: hueOf(theme.colors.accent), ok: hueOf(theme.colors.success), warn: hueOf(theme.colors.warning), bad: hueOf(theme.colors.error) }
      : rule?.hues;
    const ground: Color = parseColor(scheme ? scheme.background : RULE_GROUND[kind]);
    const groundRgb = colorToRgb(ground);
    const away = toOklch(groundRgb).l > 0.5 ? -1 : 1;
    const mode = theme.getColorMode();
    const lch = (lightness: number, chroma: number, hue: number) => toColor(fromOklch(lightness, chroma, hue));
    /** A color as the terminal draws it: in 256 colors, the one pi-tui picks for it, read back. */
    const shown = (color: Rgb): Rgb => shownIn(mode, color);
    const mix = (from: Color, to: Color, amount: number) => mixColors(from, to, clamp(amount), "srgb");
    const vivid = rule?.vivid ?? 1;
    // The directory has a color of its own in a rule; in a scheme it is gray, as other neutral pills are.
    const NEUTRAL_ROLES = new Set<Role>(scheme ? ["neutral", "path"] : ["neutral"]);
    /** A role's ANSI color; orange and pink, which no slot has, halfway between the slots beside them. */
    const slot = (as: Exclude<Role, Spectrum | "shared" | Hex | PiRole | Toned>, bright: 0 | 1): Color => {
      const pair = BETWEEN[as as Paint];
      if (!pair) return parseColor(scheme![SLOTS[as][bright]]);
      return mixColors(parseColor(scheme![SLOTS[pair[0]][bright]]), parseColor(scheme![SLOTS[pair[1]][bright]]), 0.5, "oklch");
    };
    /** A colored role's hue in a rule: the user's color, or what the module's color says. */
    const hueFor = (as: Role): number => (Object.hasOwn(PAINT_HUES, as) ? PAINT_HUES[as as Paint] : hues?.[as as MeaningRole] ?? 0);
    /** How strong a role is in its set, and how much lighter or darker its full block: the user's own colors are as they are. */
    const strongFor = (as: Role): number => vivid * (rule?.strength?.[as as MeaningRole] ?? 1);
    const liftFor = (as: Role): number => rule?.lift?.[as as MeaningRole] ?? 0;
    const WHITE = parseColor("#ffffff");
    /** The color of a hex role, or of a role of Pi's theme as the theme is now. */
    const ownColor = (as: Role): Color | undefined => (isHex(as) ? parseColor(as) : isPiRole(as) ? theme.colors[as.slice(3) as PiColor] : undefined);
    /**
     * A pill of a role in a look: a dark capsule is a deep tint of its hue with the hue
     * bright in its letters; a powerline is its hue full with near-black bold letters; on a light terminal both are their
     * hue at middle lightness with white letters. Neutral pills are gray in the same way, and not bold.
     */
    const tinted = (form: BlockForm) => form === "soft" || (dark && form === "capsule");
    /** The tone a block is filled with: the state of the whole, where the block is full and its parts say one. */
    const blockTone = (tone: Tone, state: Tone | undefined, form: BlockForm): Tone => (state && !tinted(form) ? state : tone);
    /** What a block is colored by: a state before the item's role, but no state where a rainbow needs a deep block. */
    const blockRole = (tone: Tone, role: Role | undefined, form: BlockForm): Role => (isSpectrum(role) && !tinted(form) ? role : roleOf(tone, role));
    const between = (lightness: number) => Math.min(0.97, Math.max(0.05, lightness));
    /**
     * Whether a block of a role is gray, by what the role is, not by how much chroma its color has after mixing: a
     * scheme's grays lean to a hue, and a pale tint of a color has little chroma left. Gray is the neutral
     * roles and gray's tones, a role a rule gives almost no strength, and a user's color with hardly any chroma. A
     * rainbow's deep block is not gray: it is there for its letters' colors.
     */
    const grayIn = (as: Role, form: BlockForm): boolean =>
      NEUTRAL_ROLES.has(as) || (as === "shared" && grayIn(sharedRole, form)) || (isSpectrum(as) && tinted(form) && grayIn(underSpectrum(as), form)) || (isToned(as) && tonedOf(as)[0] === "gray")
      || (rule !== undefined && Object.hasOwn(rule.hues, as) && strongFor(as) < 0.1)
      || ((isHex(as) || isPiRole(as)) && toOklch(colorToRgb(ownColor(as)!)).c <= GRAY);
    /**
     * A gray block as the terminal gets it: in 256 colors a plain gray. pi-tui picks one of its grays only for a color with
     * almost no hue, and gave a scheme's bluish or warm gray a color of the cube, teal or brown.
     */
    const plain = (color: Color): Color => {
      if (mode === "truecolor") return color;
      return lch(toOklch(colorToRgb(color)).l, 0, 0);
    };
    const pens = new Map<string, { fill: Color; text: Color; bold: boolean }>();
    const pen = (as: Role, form: BlockForm, bright: 0 | 1): { fill: Color; text: Color; bold: boolean } => {
      const key = `${as}|${form}|${bright}`;
      let known = pens.get(key);
      if (known === undefined) {
        const drawn = penOf(as, form, bright);
        known = grayIn(as, form) ? { ...drawn, fill: plain(drawn.fill) } : drawn;
        pens.set(key, known);
      }
      return known;
    };
    const shared = fillColorOf(look.fillColor);
    const sharedRole: Role = shared.color === "own" ? "neutral" : colorRole(shared.color);
    const penOf = (as: Role, form: BlockForm, bright: 0 | 1): { fill: Color; text: Color; bold: boolean } => {
      // The one color the blocks share, never bold for it. On a full block moved, black or white letters by where it is now.
      if (as === "shared") {
        const rest = fillOf("muted", sharedRole, 0, form);
        const moved = tuned(colorToRgb(rest), shared);
        const own = pen(sharedRole, form, 0).text;
        if (distance(moved, colorToRgb(rest)) === 0) return { fill: rest, text: own, bold: false };
        const fill = toColor(moved);
        return { fill, text: tinted(form) ? own : onSolid(fill), bold: false };
      }
      if (isSpectrum(as)) {
        // A rainbow's block: a tint stays the item's own; a full one is deep, so the rainbow letters keep their colors.
        if (tinted(form)) return pen(underSpectrum(as), form, bright);
        const { l, h } = toOklch(groundRgb);
        const deep = !dark ? 0.3 : l <= 0.25 ? l + 0.14 : Math.max(0.04, l - 0.14);
        return { fill: lch(deep + bright * 0.05, 0.02, h), text: lch(0.9, 0.01, h), bold: true };
      }
      // The user's own color, drawn as a scheme's color is: in a dark capsule a tint of it with the color in
      // the letters, elsewhere the pill is the color, with black or white letters.
      if (isHex(as) || isPiRole(as)) {
        const own = ownColor(as)!;
        if (tinted(form)) { const fill = mix(ground, own, 0.24 + bright * 0.06); return { fill, text: onto(own, fill), bold: false }; }
        const fill = bright ? mix(own, parseColor(dark ? "#ffffff" : "#000000"), 0.12) : own;
        return { fill, text: onSolid(fill), bold: form === "powerline" };
      }
      // A tone of a color: the color as the set draws it, darker or lighter.
      if (isToned(as)) {
        const toned = tonedOf(as);
        const own = pen(colorRole(toned[0]), form, bright);
        // From where the color is drawn, clear of the background, so a tone is never on its other side.
        const at = toOklch(colorToRgb(clearOfGround(own.fill, away)));
        const deep = toned[1] === "deep";
        // A tint is as close to the background as it may be: one tone steps away from that, the other changes strength,
        // on a dark terminal a deep tone a little lightness too.
        if (tinted(form)) {
          const fill = deep === dark ? lch(deep && toned[0] !== "gray" ? at.l + 0.02 : at.l, !deep ? at.c * 0.15 : toned[0] === "gray" ? at.c : at.c + 0.04, at.h) : lch(between(at.l + (dark ? 0.08 : -0.08)), at.c, at.h);
          return { ...own, fill };
        }
        const fill = lch(between(at.l + (deep ? -0.14 : 0.11)), at.c * (deep ? 1 : 0.65), at.h);
        return { fill, text: onSolid(fill), bold: own.bold };
      }
      const neutral = NEUTRAL_ROLES.has(as);
      const hue = neutral ? rule?.neutralHue ?? 0 : hueFor(as);
      if (tinted(form)) {
        if (scheme) {
          const base = slot(as, bright);
          return { fill: mix(ground, base, neutral ? 0.3 : 0.24), text: neutral ? parseColor(scheme.foreground) : slot(as, dark ? 1 : 0), bold: false };
        }
        // On a light terminal, a pale block with its hue deep in the letters.
        if (!dark) return { fill: lch(0.9 - bright * 0.04, neutral ? 0.012 : 0.05 * strongFor(as), hue), text: lch(0.36, neutral ? 0.01 : 0.1 * strongFor(as), hue), bold: false };
        return { fill: lch(0.31 + bright * 0.05, neutral ? 0.015 : 0.055 * strongFor(as), hue), text: lch(0.87, neutral ? 0.01 : 0.11 * Math.min(1, strongFor(as)), hue), bold: false };
      }
      const bold = form === "powerline" && !neutral;
      if (scheme) { const fill = slot(as, bright); return { fill, text: onSolid(fill), bold }; }
      if (dark) {
        return neutral
          ? { fill: lch(0.37 + bright * 0.05, 0.015, hue), text: lch(0.88, 0.01, hue), bold }
          : { fill: lch(between(0.8 + liftFor(as) - bright * 0.06), 0.13 * strongFor(as), hue), text: lch(0.2, 0.01, hue), bold };
      }
      // Dark enough for white letters at 4.5:1 (at 0.58 they fell short and turned black).
      return { fill: lch((neutral ? 0.46 : 0.52 + liftFor(as) / 2) - bright * 0.05, neutral ? 0.015 : 0.14 * strongFor(as), hue), text: WHITE, bold };
    };
    /**
     * A pill never sinks into the background (in some light schemes the neutral color is the
     * background itself): a fill too close to it moves in lightness away from it until it stands out.
     */
    const clearOfGround = (color: Color, direction: number): Color => {
      // Measured as the screen gets it, in whole numbers and in 256 colors the nearest of them: a
      // mix just past the line can round back over it.
      const whole = toColor(colorToRgb(color));
      if (distance(shown(colorToRgb(whole)), groundRgb) >= CLEAR) return whole;
      const { l, c, h } = toOklch(colorToRgb(color));
      // From inside the range: white or black itself, picked by the user, starts at its very end.
      for (let moved = Math.min(0.98, Math.max(0.03, l)); moved > 0.02 && moved < 0.99; moved += direction * 0.01) {
        const candidate = lch(moved, c, h);
        if (distance(shown(colorToRgb(candidate)), groundRgb) >= CLEAR) return candidate;
      }
      return color;
    };
    const fills = new Map<string, Color>();
    /**
     * The fill of a role in a look, in its shade (`Shade`): its own color, its bright one, or its own made lighter or
     * darker by twice the distance that tells two pills apart, away from the background first.
     * Kept per palette and theme across frames so animated frames reuse the resolved colors.
     */
    const fillOf = (tone: Tone, role: Role | undefined, shade?: Shade, form: BlockForm = "capsule"): Color => {
      const key = `${tone}|${role ?? ""}|${shade ?? 0}|${form}`;
      let fill = fills.get(key);
      if (fill === undefined) fills.set(key, (fill = fillAnew(tone, role, shade, form)));
      return fill;
    };
    const drawnFills = new Map<string, Rgb>();
    /** A fill as the terminal draws it: what pills are told apart by and their letters are read on. */
    const drawnFill = (tone: Tone, role: Role | undefined, shade: Shade | undefined, form: BlockForm): Rgb => {
      const key = `${tone}|${role ?? ""}|${shade ?? 0}|${form}`;
      let known = drawnFills.get(key);
      if (known === undefined) drawnFills.set(key, (known = shown(colorToRgb(fillOf(tone, role, shade, form)))));
      return known;
    };
    /** A fill worked out (`fillOf`). */
    const fillAnew = (tone: Tone, role: Role | undefined, shade?: Shade, form: BlockForm = "capsule"): Color => {
      const as = blockRole(tone, role, form);
      // The user moved this color where it stands, toward the background too: it is not moved off it again. Its shades are
      // steps in light only, as it is one color: a small one away from the background, or toward it, then a large one.
      if (as === "shared") {
        const { fill } = pen(as, form, 0);
        if (!shade) return fill;
        const own = toOklch(colorToRgb(fill));
        const toward = shade % 2 ? away : -away;
        const size = (shade <= 2 ? 1.1 : 2) * APART;
        return drawnStep(own, size, (more) => lch(between(own.l + toward * (size + more)), own.c, own.h));
      }
      // A tint stays a tint: a full step would be a middle lightness, where its letters lose their hue.
      if (shade && tinted(form)) {
        const own = toOklch(colorToRgb(clearOfGround(pen(as, form, 0).fill, away)));
        const stepped = () => lighter(own, away, 1.1 * APART, between);
        const stronger = () => clearOfGround(lch(own.l, own.c + TINT_STEP, own.h), away);
        const full = (toward: number) => lighter(own, toward, 2 * APART, between);
        // Gray has no color to make stronger: it steps in light only. Under a rainbow a gray takes a little color like any
        // tint, or its letters would lose theirs on a middle gray; in a set without colors it stays gray there too.
        if (isSpectrum(as) ? grayIn("model", form) : grayIn(as, form)) return shade === 1 ? stepped() : full(shade === 2 ? -away : away);
        // Under a rainbow, in this order: more chroma, a small step in light, the opposite hue; the last shade is the step in
        // light again. Which of them leaves the letters their colors the layout asks (`letters`). The step in light is not
        // taken further in 256 colors, where further is a middle lightness and its letters turn white. A fourth shade of its
        // own was tried twice: toward the background there is no room, so it was never
        // taken; the opposite hue far, or with the step in light, turned 60 to 66 more rows to the opposite hue and told at
        // most one more pair apart.
        if (isSpectrum(role)) {
          if (shade === 1) return stronger();
          if (shade === 3) return drawnStep(own, TINT_STEP, (more) => clearOfGround(lch(own.l, TINT_STEP + more, own.h + 180), away));
          return clearOfGround(lch(between(own.l + away * 1.1 * APART), own.c, own.h), away);
        }
        if (shade <= 2) return shade === 1 ? stronger() : stepped();
        return full(shade === 3 ? away : -away);
      }
      if (!shade || shade === 1) return clearOfGround(pen(as, form, shade === 1 ? 1 : 0).fill, away);
      const { l, c, h } = toOklch(colorToRgb(clearOfGround(pen(as, form, 0).fill, away)));
      const step = shade >= 3 ? -away : away;
      const fit = (lightness: number) => Math.min(0.98, Math.max(0.04, lightness));
      if (grayIn(as, form)) return lighter({ l, c, h }, step, 2 * APART, fit);
      return clearOfGround(lch(fit(l + step * 2 * APART), c, h), away);
    };
    /**
     * A step from a block's own color, as the terminal draws it: `at(0)` is the step, `at(more)` the
     * same step taken further. In true color it is `at(0)`. In 256 colors, where grays are about 0.03 apart and a pale
     * color may round to a gray, it goes on until the drawn step is `size` from the drawn own color, as far as it is in
     * true color, or until it can go no further (held back by the background or the edge of the colors). A step that
     * fell short sent a block on to the next, a middle gray or an opposite hue where a rainbow's letters turned white.
     * A large step of twice `APART` is `APART` at least from a neighbour that was too close to its own.
     */
    const drawnStep = (own: { l: number; c: number; h: number }, size: number, at: (more: number) => Color): Color => {
      let step = at(0);
      if (mode === "truecolor") return step;
      const from = shown(colorToRgb(lch(own.l, own.c, own.h)));
      for (let more = 0.01; more < 0.5 && distance(shown(colorToRgb(step)), from) < size; more += 0.01) {
        const next = at(more);
        const [a, b] = [colorToRgb(next), colorToRgb(step)];
        if (a.r === b.r && a.g === b.g && a.b === b.b) break;
        step = next;
      }
      return step;
    };
    const RAINBOW_LETTER = dark ? 0.82 : 0.48;
    const lettersOn = new Map<string, number[]>();
    /**
     * The rainbow's letters on a pill's fill, once a drawing for each fill as drawn: the tint itself is asked for each
     * shade, and two shades may be drawn alike.
     */
    const rainbowIn = (tone: Tone, role: Role | undefined, shade: Shade, form: BlockForm): number[] => {
      const drawn = drawnFill(tone, role, shade, form);
      const key = `${drawn.r},${drawn.g},${drawn.b}`;
      let letters = lettersOn.get(key);
      if (!letters) lettersOn.set(key, (letters = rainbowOn(drawn, RAINBOW_LETTER, mode)));
      return letters;
    };
    const letterMetrics = new Map<string, { colored: number; kept: boolean }>();
    /**
     * What a shade of a rainbow's tint leaves its letters, at every hue a rainbow can take, at rest and flowing, as drawn
     *: how many hues keep a color at all, and whether each keeps half the color it has on the tint itself.
     * A part of two letters has only the rainbow's two ends, so every hue counts, not the mean.
     */
    const letters = (tone: Tone, role: Role | undefined, shade: Shade | undefined, form: BlockForm): { colored: number; kept: boolean } => {
      if (!isSpectrum(role) || !shade || !tinted(form)) return { colored: 360, kept: true };
      const key = `${tone}|${role}|${shade}|${form}`;
      let known = letterMetrics.get(key);
      if (known === undefined) {
        const own = rainbowIn(tone, role, 0, form);
        const got = rainbowIn(tone, role, shade, form);
        known = { colored: got.filter((c) => c > 0).length, kept: got.every((c, at) => c >= own[at]! * RAINBOW_KEEP) };
        letterMetrics.set(key, known);
      }
      return known;
    };
    /** A step in lightness only, as drawn: a gray's, and a tint's when more chroma does not tell it apart. */
    const lighter = (own: { l: number; c: number; h: number }, toward: number, size: number, fit: (lightness: number) => number): Color =>
      drawnStep(own, size, (more) => clearOfGround(lch(fit(own.l + toward * (size + more)), own.c, own.h), away));
    /** Text on a fill: a scheme's own foreground or background, or black or white, whichever stands out more. */
    function onSolid(under: Color): Color {
      const [fore, back] = scheme ? [colorToRgb(parseColor(scheme.foreground)), groundRgb] : [{ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }];
      const at = colorToRgb(under);
      return toColor(contrast(fore, at) >= contrast(back, at) ? fore : back);
    }
    const texts = new Map<string, Color>();
    /** Text with no fill (no block): the role's hue, the neutral ones in the text colors. */
    const textOf = (tone: Tone, role: Role | undefined): Color => {
      const key = `${tone}|${role ?? ""}`;
      let known = texts.get(key);
      if (known !== undefined) return known;
      const as = roleOf(tone, role);
      if (isHex(as) || isPiRole(as)) known = ownColor(as)!;
      else if (isToned(as)) {
        const toned = tonedOf(as);
        const { l, c, h } = toOklch(colorToRgb(textOf("text", colorRole(toned[0]))));
        // Letters near black or white: a tone goes as far as there is room, never past its color.
        known = lch(toned[1] === "deep" ? l - Math.min(0.12, l / 2) : l + Math.min(0.1, (1 - l) / 2), c, h);
      } else if (NEUTRAL_ROLES.has(as) || isSpectrum(as) || as === "shared") {
        known = scheme
          ? parseColor(tone === "dim" || tone === "muted" ? scheme.white : scheme.foreground)
          : lch(dark ? (tone === "text" ? 0.88 : 0.72) : tone === "text" ? 0.3 : 0.45, 0.01, rule!.neutralHue);
      } else if (scheme) {
        known = slot(as, 0);
      } else {
        known = lch(between((dark ? 0.8 : 0.5) + liftFor(as) / 2), (dark ? 0.12 : 0.13) * strongFor(as), hueFor(as));
      }
      texts.set(key, known);
      return known;
    };
    const ontoCache = new Map<string, Color>();
    /** A text color that reads on what it is drawn on: `least` at least (4.5:1 at rest), moved toward black or white only as far as needed. */
    const onto = (text: Color, under: Color, least = READABLE, drawn = true): Color => {
      const tRgb = colorToRgb(text);
      const uRgb = colorToRgb(under);
      const key = `${tRgb.r},${tRgb.g},${tRgb.b}|${uRgb.r},${uRgb.g},${uRgb.b}|${least}|${drawn ? 1 : 0}`;
      let known = ontoCache.get(key);
      if (known === undefined) {
        if (ontoCache.size >= 1024) ontoCache.clear();
        known = toColor(readable(tRgb, drawn ? shown(uRgb) : uRgb, least, shown));
        ontoCache.set(key, known);
      }
      return known;
    };
    /** The user's color for a module's letters, as it is. */
    const lettersOf = (color: ModuleColor): Color => ownColor(colorRole(color)) ?? textOf("text", colorRole(color));
    /** The context bar's track with no pill under it: a gray that stands out from the background as a pill does. */
    const track = clearOfGround(plain(mix(ground, textOf("text", undefined), TRACK)), away);
    const barFills = new Map<string, Color>();
    /**
     * A filled cell of the context bar in a full block, at rest: the block's color at its own hue, a step away from the side
     * of its letters (darker under light letters, lighter under dark ones), the first at `FILL_STEP` on the block and
     * clear of the background; on the side of its letters where the block is too near the other end for that, so that it
     * keeps its hue. In a tint, where the cells keep the green, yellow and red of their places: the letters' color moved off the background as a block
     * is; when that leaves it under 3:1 on the block, of the colors at the letters' hue clear of the background and at 3:1
     * on the block, the one nearest the letters in lightness, else the one that stands out most. Clear of the background
     * comes first: a fill like the background reads as a hole.
     */
    const barFill = (color: Color, under: Color, full: boolean): Color => {
      const cRgb = colorToRgb(color);
      const uRgb = colorToRgb(under);
      const key = `${cRgb.r},${cRgb.g},${cRgb.b}|${uRgb.r},${uRgb.g},${uRgb.b}|${full}`;
      let known = barFills.get(key);
      if (known !== undefined) return known;
      if (barFills.size >= 1024) barFills.clear();
      const shownUnder = shown(uRgb);
      const seen = (one: Color) => contrast(shown(colorToRgb(one)), shownUnder);
      const clear = (one: Color) => distance(shown(colorToRgb(one)), groundRgb) >= CLEAR;
      const block = toOklch(uRgb);
      const darker = toOklch(cRgb).l >= block.l;
      for (const direction of full ? (darker ? [-1, 1] : [1, -1]) : []) {
        for (let step = 1; step <= 100 && known === undefined; step += 1) {
          const lightness = block.l + (direction * step) / 100;
          if (lightness < 0 || lightness > 1) break;
          const candidate = lch(lightness, block.c, block.h);
          if (clear(candidate) && seen(candidate) >= FILL_STEP) known = candidate;
        }
      }
      if (known !== undefined) { barFills.set(key, known); return known; }
      known = clearOfGround(color, away);
      if (!clear(known) || seen(known) < SHAPE_LEAST) {
        const { l, c, h } = toOklch(cRgb);
        let nearest: { color: Color; off: number } | undefined;
        let most: { color: Color; seen: number } | undefined;
        for (let step = 0; step <= 100; step += 1) {
          const candidate = lch(step / 100, c, h);
          if (!clear(candidate)) continue;
          const reads = seen(candidate);
          if (reads >= SHAPE_LEAST && (!nearest || Math.abs(step / 100 - l) < nearest.off)) nearest = { color: candidate, off: Math.abs(step / 100 - l) };
          if (!most || reads > most.seen) most = { color: candidate, seen: reads };
        }
        known = nearest?.color ?? most?.color ?? known;
      }
      barFills.set(key, known);
      return known;
    };
    return { dark, ground, pen, fillOf, drawnFill, letters, textOf, onto, onSolid, lch, mix, lettersOf, shown, tinted, blockTone, blockRole, track, barFill, RAINBOW_LETTER };
  };

  let cachedColors: { key: string; colors: Theme["colors"]; value: ReturnType<typeof colors> } | undefined;
  const colorsFor = (look: Look): ReturnType<typeof colors> => {
    const themeColors = theme.colors;
    const colorKey = `${version}|${theme.appearance}|${theme.getColorMode()}|${look.palette}|${JSON.stringify(look.fillColor)}`;
    if (cachedColors?.key !== colorKey || cachedColors.colors !== themeColors) cachedColors = { key: colorKey, colors: themeColors, value: colors(look) };
    return cachedColors.value;
  };

  const toolsFor = (look: Look, moment: Moment, seen: { animated: boolean }): Tools => {
    const mode = theme.getColorMode();
    const { dark, ground, pen, fillOf, drawnFill, letters, textOf, onto, mix, lettersOf, tinted, blockTone, blockRole, track, barFill, RAINBOW_LETTER } = colorsFor(look);
    // A light passing over text without a fill goes toward the side away from the background.
    const glare = parseColor(dark ? "#ffffff" : "#000000");
    /** A breath fades the whole pill toward the background, as an opacity does. */
    const breathed = (color: Color, ink: Ink): Color => (ink.breath ? mix(color, ground, clamp(ink.breath) * BREATH) : color);
    const write = (ink: Ink): string => {
      const form = ink.form ?? "capsule";
      if (ink.edge) {
        // The round end or arrow of a pill, in the pill's color, breathing with it. A powerline arrow stands on the pill
        // it points into, so the two touch; at a side's end, on the terminal's background.
        const own = breathed(fillOf(blockTone(ink.tone, ink.state, form), ink.role, ink.shade, form), ink);
        const ground = ink.under && breathed(fillOf(blockTone(ink.under.tone, ink.under.state, ink.under.form ?? form), ink.under.role, ink.under.shade, ink.under.form ?? form), { ...ink, breath: ink.underBreath });
        return styleText(ink.text, { fg: own, ...(ground ? { bg: ground } : {}) }, mode);
      }
      if (ink.fill) {
        // The pill's own colors for its look: its fill, its letters, bold or not.
        const filled = blockTone(ink.fill, ink.state, form);
        const own = pen(blockRole(filled, ink.role, form), form, ink.shade === 1 ? 1 : 0);
        let under = fillOf(filled, ink.role, ink.shade, form);
        // A pill in one color with others: its letters are as on its own pill, then moved to read on that color (below).
        let fg = ink.letterRole ? pen(ink.letterRole, form, 0).text : own.text;
        let bold = own.bold;
        // A state (success, warning, error) in a pill of another color: in a dark capsule its letters take its color, as
        // `main +1 ~2` does in a capsule. On a full fill the letters are black or white and no colored letter reads on
        // it, so the pill stays one color and its signs say the state (a block of another color in a
        // pill looked like the background changing; claude-powerline gives a segment one fill and one text color).
        if (STATES.has(ink.tone) && ink.tone !== ink.fill && tinted(form)) fg = pen(roleOf(ink.tone, undefined), form, 0).text;
        if (ink.letters) fg = lettersOf(ink.letters);
        if (ink.bold) bold = true;
        // A rainbow is in the letters, bold: bright on a block deep enough for its colors (`spectrum`), deep on a pale tint.
        if (ink.hue !== undefined) { fg = oklchColor(tinted(form) ? RAINBOW_LETTER : 0.82, RAINBOW_CHROMA, ink.hue); bold = true; }
        if (ink.track) {
          // A cell of the context bar in a block: the block is its track. Worked out at rest, then lit and faded with the
          // pill, as a color worked out again on a moving fill would jump between black and white as it crosses a line.
          // An empty cell is a faint mark of the letters; a filled one the letters' color off the background (`barFill`),
          // or the user's own color as chosen.
          const chosen = ink.letters && ink.hue === undefined;
          const letters = chosen ? fg : onto(fg, under, READABLE);
          let color = ink.offTrack ? onto(mix(under, letters, MARK_STRENGTH), under, MARK_LEAST) : chosen ? letters : barFill(letters, under, !tinted(form));
          // A light makes a cell stand out more: toward white or black on its own side of the block, never toward the block.
          if (ink.lift) color = mix(color, parseColor(luminance(colorToRgb(color)) >= luminance(colorToRgb(under)) ? "#ffffff" : "#000000"), clamp(ink.lift) * 0.6);
          return styleText(ink.offTrack ?? ink.text, { fg: breathed(color, ink), bg: breathed(under, ink), ...(bold && !ink.offTrack ? { bold: true } : {}) }, mode);
        }
        // A light passes over the letters (the shimmer): dimmed toward the fill, bright where it is.
        if (ink.lift !== undefined) {
          const dim = mix(fg, under, 0.45);
          fg = mix(dim, tinted(form) ? mix(fg, glare, 0.6) : fg, clamp(ink.lift / 0.7));
        }
        under = breathed(under, ink);
        fg = breathed(fg, ink);
        const moving = ink.lift !== undefined || ink.breath !== undefined;
        // The user's own letter color is drawn as chosen: reading it on its pill is the user's to judge.
        const shownFg = ink.letters && ink.hue === undefined ? fg : onto(fg, under, moving ? MOVING_LEAST : READABLE);
        return styleText(ink.text, { fg: shownFg, bg: under, ...(bold ? { bold: true } : {}) }, mode);
      }
      const own = ink.letters && ink.hue === undefined;
      let fg = ink.hue !== undefined ? oklchColor(dark ? 0.78 : 0.5, 0.15, ink.hue) : own ? lettersOf(ink.letters!) : textOf(ink.tone, ink.role);
      if (ink.lift) fg = mixColors(fg, glare, clamp(ink.lift) * 0.6);
      if (ink.breath) fg = mixColors(fg, ground, clamp(ink.breath) * 0.5);
      // A cell of the context bar with no pill stands on the bar's gray track, so the part of a cell not filled reads as
      // track; in a pill (above) the pill's own color is the track, as a pill stays one color.
      const under = ink.track ? breathed(track, ink) : undefined;
      const least = ink.lift !== undefined || ink.breath !== undefined ? MOVING_LEAST : READABLE;
      // The terminal's own background: not drawn by the footer, so not one of the 256 colors.
      if (!own) fg = under ? onto(fg, under, least) : onto(fg, ground, least, false);
      return styleText(ink.text, { fg, ...(under ? { bg: under } : {}), ...(ink.hue !== undefined || ink.bold ? { bold: true } : {}) }, mode);
    };
    const toneIn = (piece: Part): Tone => blockTone(piece.fill!, piece.state, piece.form ?? "capsule");
    return {
      ...(source.mark ? { mark: source.mark } : {}),
      ...(source.markEdge ? { markEdge: source.markEdge } : {}),
      ...(source.markJoint ? { markJoint: source.markJoint } : {}),
      // As the terminal draws the two fills: in 256 colors, two fills apart can round to near or to one color.
      apart: (a, aShade, b, bShade) => distance(drawnFill(toneIn(a), a.role, aShade, a.form ?? "capsule"), drawnFill(toneIn(b), b.role, bShade, b.form ?? "capsule")),
      letters: (part, shade) => letters(toneIn(part), part.role, shade, part.form ?? "capsule"),
      width: visibleWidth,
      cut: (text, columns) => truncateToWidth(text, columns, MARK),
      paint: (piece: Part) => {
        if (look.plain) return piece.offTrack ?? piece.text;
        if (piece.effect && MOVING.has(effectNow(piece.effect, moment, piece.chosen) ?? "rainbow")) seen.animated = true;
        return inks(piece, moment).map(write).join("");
      },
    };
  };

  return {
    render(width: number): string[] {
      try {
        const rows = source.rows();
        const look = source.look();
        // Moving effects move only with true color, color allowed, and Pi at work.
        const motion = look.busy && !look.plain && theme.getColorMode() === "truecolor";
        const frame = drawn.animated && motion ? Math.floor(now() / FRAME) : 0;
        const next = `${version}|${width}|${frame}|${JSON.stringify(look)}|${JSON.stringify(rows)}`;
        if (next !== key) {
          const hidden = new Set<string>();
          const seen = { animated: false };
          const tools = toolsFor(look, { on: look.effects, motion, frame }, seen);
          const drawnRows = rows.map((row) => fit(layoutRow(row, width, tools, hidden), width));
          // The height stays the same for the same settings: a blank line after every row but the last.
          lines = look.rowGap ? drawnRows.flatMap((line, at) => (at ? ["", line] : [line])) : drawnRows;
          key = next;
          drawn = { width, hidden: [...hidden], error: undefined, animated: seen.animated };
          source.onDrawn?.(drawn);
        }
        return lines;
      } catch (error) {
        source.onError?.(error);
        key = undefined;
        drawn = { width, hidden: [], error: error instanceof Error ? error.message : String(error), animated: false };
        try {
          return [fit(theme.fg("dim", source.fallback()), width)];
        } catch {
          return [""];
        }
      }
    },
    /** Pi calls this when the theme changes: draw again with the new colors. */
    invalidate(): void {
      version += 1;
    },
    dispose(): void {
      onDispose?.();
    },
    drawn: () => drawn,
  };
}
