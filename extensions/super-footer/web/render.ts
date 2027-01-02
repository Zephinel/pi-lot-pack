/**
 * The footer drawn for the browser page: the same view the terminal draws (`view.ts`), in true color, read back
 * from its escape codes into runs of text with their colors and the module each belongs to. The page places the runs
 * and draws nothing itself, so what it shows is what the terminal shows.
 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { colorToRgb, indexedColor, parseColor, visibleWidth } from "@earendil-works/pi-tui";

import { compose } from "../compose.ts";
import { contrast, READABLE } from "../contrast.ts";
import type { Words } from "../copy.ts";
import { statusId } from "../modules/index.ts";
import type { Snapshot } from "../modules/types.ts";
import type { JointOwners } from "../layout.ts";
import { isRule, SCHEMES } from "../palettes.ts";
import type { Segment } from "../protocol.ts";
import type { Row, Settings } from "../settings.ts";
import { borderColors } from "../editor-line.ts";
import { createFooterView, FRAME, RULE_GROUND } from "../view.ts";
import { FILL_COLORS, type FillColor, fillColorOf, type Slider, SLIDERS, slidersFor, tuned } from "../fill-color.ts";
import { BLOCK_FILLS, blockOf, DEFAULT_FILL, type End, ENDS, type EndSide, type Fill, FILLS, type Join, JOINS } from "../skins.ts";

/** A piece of a line in one style; `id` is the module it belongs to, none between modules. */
export interface Run {
  readonly text: string;
  readonly fg?: string;
  readonly bg?: string;
  readonly bold?: true;
  readonly id?: string;
  /** The columns it takes: the page makes it exactly that many cells wide, so colors meet on a cell's edge. */
  readonly w: number;
  /** Its characters as the terminal counts them, each with its columns: the page draws each in its own cells. */
  readonly clusters: readonly Cluster[];
  /** Not text: a pill's end, an arrow, the context bar's cells (`markEdge`). */
  readonly edge?: true;
  /** Where two modules meet (`markJoint`): the modules whose colors its letters (`ink`) and its fill (`ground`) are. */
  readonly joint?: JointOwners;
}

/** One character as a reader sees it (a letter with its accents, an emoji of several code points) and its columns. */
export interface Cluster {
  readonly text: string;
  readonly cells: number;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/**
 * A text's characters, each with the columns Pi counts for it: together as many as the whole text's. The page never
 * splits a text itself, so where it draws a character is where the terminal does.
 */
export const clustersOf = (text: string): Cluster[] => [...graphemes.segment(text)].map(({ segment }) => ({ text: segment, cells: visibleWidth(segment) }));

/** A mark that takes no columns: an OSC sequence Pi's width counts as nothing, never sent to a terminal. */
const MARK = "\x1b]7777;sf;";
const BEL = "\x07";
export const markItem = (id: string, text: string): string => `${MARK}${id}${BEL}${text}${MARK}${BEL}`;
const EDGE = "\x1b]7777;sfe;";
export const markEdge = (text: string): string => `${EDGE}1${BEL}${text}${EDGE}${BEL}`;
const JOINT = "\x1b]7777;sfj;";
/** The two ids apart by a character no id has. */
const BETWEEN = "\x1f";
export const markJoint = ({ ink, ground }: JointOwners, text: string): string => `${JOINT}${ink}${BETWEEN}${ground}${BEL}${text}${JOINT}${BEL}`;

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((one) => Math.max(0, Math.min(255, Math.round(one))).toString(16).padStart(2, "0")).join("")}`;

/** A drawn line as runs: colors and bold are read, other codes are left out. */
export function runsOf(line: string): Run[] {
  const runs: Run[] = [];
  let fg: string | undefined;
  let bg: string | undefined;
  let bold = false;
  let id: string | undefined;
  let edge = false;
  let joint: Run["joint"];
  let text = "";
  const flush = () => {
    if (text) runs.push({ text, ...(fg ? { fg } : {}), ...(bg ? { bg } : {}), ...(bold ? { bold: true as const } : {}), ...(id ? { id } : {}), w: visibleWidth(text), clusters: clustersOf(text), ...(edge ? { edge: true as const } : {}), ...(joint ? { joint } : {}) });
    text = "";
  };
  for (let at = 0; at < line.length;) {
    if (line[at] === "\x1b" && line[at + 1] === "[") {
      const end = line.slice(at + 2).search(/[@-~]/);
      if (end < 0) break;
      const body = line.slice(at + 2, at + 2 + end);
      const final = line[at + 2 + end];
      at += 3 + end;
      if (final !== "m") continue;
      flush();
      const codes = body === "" ? [0] : body.split(/[;:]/).map(Number);
      for (let one = 0; one < codes.length; one += 1) {
        const code = codes[one];
        if (code === 0) { fg = bg = undefined; bold = false; }
        else if (code === 1) bold = true;
        else if (code === 22) bold = false;
        else if (code === 39) fg = undefined;
        else if (code === 49) bg = undefined;
        else if ((code === 38 || code === 48) && codes[one + 1] === 2) {
          const color = hex(codes[one + 2] ?? 0, codes[one + 3] ?? 0, codes[one + 4] ?? 0);
          if (code === 38) fg = color; else bg = color;
          one += 4;
        } else if ((code === 38 || code === 48) && codes[one + 1] === 5) {
          // A Pi theme can give a color as one of the 256: drawn so in true color too.
          const { r, g, b } = colorToRgb(indexedColor(codes[one + 2] ?? 0));
          if (code === 38) fg = hex(r, g, b); else bg = hex(r, g, b);
          one += 2;
        }
      }
      continue;
    }
    if (line[at] === "\x1b" && line[at + 1] === "]") {
      const bell = line.indexOf(BEL, at);
      const st = line.indexOf("\x1b\\", at);
      const end = bell >= 0 && (st < 0 || bell < st) ? bell : st;
      if (end < 0) break;
      const body = line.slice(at, end);
      at = end + (end === bell ? 1 : 2);
      if (body.startsWith(MARK)) { flush(); id = body.slice(MARK.length) || undefined; }
      else if (body.startsWith(EDGE)) { flush(); edge = body.slice(EDGE.length) === "1"; }
      else if (body.startsWith(JOINT)) { flush(); const [ink, ground] = body.slice(JOINT.length).split(BETWEEN); joint = ink && ground ? { ink, ground } : undefined; }
      continue;
    }
    if (line[at] === "\x1b") { at += 1; continue; }
    text += line[at];
    at += 1;
  }
  flush();
  return runs;
}

/** The theme as Pi has it, drawing in true color whatever the terminal: the page shows colors exactly. */
const inTrueColor = (theme: Theme): Theme => Object.create(theme, { getColorMode: { value: () => "truecolor" } }) as Theme;

export interface Drawing {
  readonly theme: Theme;
  readonly settings: Settings;
  readonly words: Words;
  readonly snapshot: Snapshot;
  /** What a module with nothing to show in `snapshot` is drawn from; none, and it is not drawn. */
  readonly sample: Snapshot | undefined;
  readonly segments: readonly Segment[];
  readonly width: number;
  /** The moment drawn: moving effects are where they are at this time. */
  readonly at: number;
}

/** Pi at work, as the terminal counts it: on a turn, or compacting, which a /compact does with Pi otherwise idle. */
const working = (snapshot: Snapshot): boolean => snapshot.busy || snapshot.activity?.phase === "compacting";

/** One view of `rows` at `width`, as runs; the ids hidden for room as well. */
function draw(drawing: Drawing, settings: Settings, width: number): { lines: Run[][]; hidden: readonly string[] } {
  const rows = compose(drawing.snapshot, settings, drawing.words, drawing.segments, drawing.sample);
  if (!rows.length) return { lines: [], hidden: [] };
  const view = createFooterView(inTrueColor(drawing.theme), {
    rows: () => rows,
    fallback: () => "",
    // Moving effects move while Pi works, as in the terminal: the demo and the sample are drawn working.
    look: () => ({ palette: settings.palette, effects: settings.effects, fillColor: settings.fillColor, busy: working(drawing.snapshot), plain: false, rowGap: false }),
    mark: markItem,
    markEdge,
    markJoint,
  }, undefined, () => drawing.at);
  // A new view knows only after its first frame whether something moves; then it draws the frame of this moment.
  let drawn = view.render(width);
  if (view.drawn().animated) drawn = view.render(width);
  return { lines: drawn.map(runsOf), hidden: view.drawn().hidden };
}

export interface Frame {
  /** One line for each row, in the order of the settings. */
  readonly rows: readonly (readonly Run[])[];
  /** The colors of the moving line under the input box, one a column, when that effect is on (`editor-line.ts`). */
  readonly border?: readonly string[];
  /** Modules placed but not drawn: no room at this width, or nothing to show now. */
  readonly hidden: readonly string[];
  /** What the footer stands on: its color set's own background. */
  readonly surround: ReturnType<typeof surroundOf>;
  /** Which rows stand above the input box, and whether a blank line stands between rows, in the settings drawn. */
  readonly above: readonly boolean[];
  readonly rowGap: boolean;
}

/** Whether the footer would look different with these values of a setting: one that changes nothing in it is not shown. */
export const changes = (drawing: Drawing, values: readonly Partial<Settings>[]): boolean =>
  new Set(values.map((value) => JSON.stringify(draw(drawing, { ...drawing.settings, ...value }, drawing.width)))).size > 1;

/** The footer as the terminal draws it now: each row on its own line, without the blank lines between rows. */
export function frameOf(drawing: Drawing): Frame {
  const { lines, hidden } = draw(drawing, drawing.settings, drawing.width);
  // The line under the input box is drawn only while Pi works, as in the terminal; else Pi's own line stands there.
  const border = drawing.settings.effects.border && working(drawing.snapshot)
    ? borderColors(drawing.width, Math.floor(drawing.at / FRAME), true).map((color) => { const { r, g, b } = colorToRgb(color); return hex(r, g, b); })
    : undefined;
  return {
    rows: drawing.settings.rows.map((_, at) => lines[at] ?? []), hidden, ...(border ? { border } : {}), surround: surroundOf(drawing.theme, drawing.settings),
    above: drawing.settings.rows.map((row) => Boolean(row.above)), rowGap: drawing.settings.rowGap,
  };
}

/**
 * The modules whose text, in the color the user picked for it, does not read (`READABLE`) on its block as drawn in the
 * footer, which can be a shade of its own beside one like it. Text with no block is not judged: it stands on the
 * terminal's background, which is only guessed. At rest: an effect dims a text for a moment. Ends, joints and the
 * context bar's cells are not text.
 */
export function unreadableIn(drawing: Drawing): string[] {
  const picked = Object.keys(drawing.settings.styles).filter((id) => drawing.settings.styles[id]?.text);
  if (!picked.length) return [];
  const runs = draw({ ...drawing, snapshot: { ...drawing.snapshot, busy: false } }, drawing.settings, drawing.width).lines.flat();
  const rgb = (color: string) => colorToRgb(parseColor(color));
  return picked.filter((id) => runs.some((run) => run.id === id && !run.edge && !run.joint && run.fg && run.bg && run.text.trim() && contrast(rgb(run.fg), rgb(run.bg)) < READABLE));
}

/** Each module alone, in the look, as a chip to drag: those not placed too, and those hidden. */
export function chipsOf(drawing: Drawing, ids: readonly string[]): Record<string, readonly Run[]> {
  if (!ids.length) return {};
  const rows: Row[] = ids.map((id) => ({ left: [id], right: [] }));
  const { lines } = draw(drawing, { ...drawing.settings, rows, hide: [] }, 200);
  return Object.fromEntries(ids.map((id, at) => [id, trimmed(lines[at] ?? [])]));
}

/** One module in each of `styles`, for the color and effect choices: each drawn as it would be. */
export function variantsOf(drawing: Drawing, id: string, styles: readonly Settings["styles"][string][]): (readonly Run[])[] {
  // Alone: the other statuses, which no row here names, would come at the end of its row.
  const alone = { ...drawing, snapshot: { ...drawing.snapshot, statuses: drawing.snapshot.statuses.filter((one) => statusId(one.key) === id) } };
  return styles.map((style) => {
    const settings = { ...drawing.settings, rows: [{ left: [id], right: [] }], hide: [], styles: { ...drawing.settings.styles, [id]: style } };
    return trimmed(draw(alone, settings, 200).lines[0] ?? []);
  });
}

/** The runs without the spaces the line was filled to its width with. */
function trimmed(runs: readonly Run[]): Run[] {
  const out = [...runs];
  while (out.length && !out.at(-1)!.id && !out.at(-1)!.bg && !out.at(-1)!.text.trim()) out.pop();
  return out;
}

/** Each palette's colors, as a few pills of the footer in it: drawn once for each theme kind, they do not change. */
const swatchesSeen = new Map<string, Record<string, readonly string[]>>();
export function paletteSwatches(drawing: Drawing, palettes: readonly string[]): Record<string, readonly string[]> {
  const key = `${drawing.theme.appearance}|${palettes.join()}`;
  const known = swatchesSeen.get(key);
  if (known) return known;
  const ids = ["cwd", "git.branch", "model", "context", "cost"];
  const out = Object.fromEntries(palettes.map((palette) => {
    const { fill: _fill, fillColor: _fillColor, join: _join, ...own } = drawing.settings;
    const settings = { ...own, palette: palette as Settings["palette"], fill: "soft" as const, glyphs: "unicode" as const, styles: {}, hide: [], rows: [{ left: ids, right: [] }] };
    const runs = draw({ ...drawing, at: 0 }, settings, 200).lines[0] ?? [];
    const fills = ids.map((id) => runs.find((run) => run.id === id && run.bg)?.bg).filter((fill): fill is string => Boolean(fill));
    return [palette, fills];
  }));
  swatchesSeen.set(key, out);
  return out;
}

/** The modules of a sample row: one of each kind of color. */
export const SAMPLE_IDS = ["cwd", "git.branch", "model", "context", "cost"] as const;
/** The modules of a join's sample: two short ones, to show how they meet and how the row ends, in a tile's width. */
const JOIN_SAMPLE_IDS = ["git.branch", "cost"] as const;

export interface Samples {
  readonly palettes: Readonly<Record<string, readonly Run[]>>;
  readonly joins: Readonly<Record<Join, readonly Run[]>>;
  /** Each fill, `default` being none set. */
  readonly fills: Readonly<Record<Fill | typeof DEFAULT_FILL, readonly Run[]>>;
  /** What the page draws the settings of the blocks' color with, for each fill that is a block. */
  readonly fillColors: Readonly<Record<string, FillColorSamples>>;
  /** Each way a block ends at one side, the other side and the join as they are: joined blocks show them at the strip's outer sides only. */
  readonly ends: Readonly<Record<EndSide, Readonly<Record<End, readonly Run[]>>>>;
}

/** A block's color, and its letters' in it. */
export interface Swatch { readonly fill: string; readonly ink: string }
/** The letters of module `id` on its block: not the block's ends nor a bar's cells. */
export const lettersOf = (runs: readonly Run[], id: string) => runs.find((one) => one.id === id && !one.edge && one.bg && one.text.trim());
/** The block of module `id` in `runs`, as its letters say. */
export function swatchOf(runs: readonly Run[], id: string): Swatch {
  const run = lettersOf(runs, id);
  return { fill: run?.bg ?? "#000000", ink: run?.fg ?? "#000000" };
}

/** The colors of the blocks' color settings, under one fill. */
export interface FillColorSamples {
  /** Each color as a block and its letters would be in it: the one in use as its sliders have it, another at rest, as a pick sets it; `own`: the colors of two blocks, `half` being the second one's. */
  readonly colors: Readonly<Record<string, Swatch & { readonly half?: string }>>;
  /** Where each slider can stand and stands, and its colors from one end to the other. */
  readonly sliders: Readonly<Record<Slider, { readonly least: number; readonly most: number; readonly value: number; readonly colors: readonly string[] }>>;
}
/** The colors along a slider: enough for the browser to mix the ones between. */
const SLIDER_COLORS = 9;

/**
 * The settings an end's sample is drawn in: as they are when the footer gives blocks; when only a module's own block
 * does, the sample's modules take that block, as ends on no block would all look the same.
 */
function endsShown(settings: Settings): Settings {
  if (blockOf(settings.join, settings.fill) !== "none") return settings;
  const own = Object.values(settings.styles).map((style) => style.block).find((block) => block && block !== "text");
  if (!own) return settings;
  return { ...settings, styles: { ...settings.styles, ...Object.fromEntries(JOIN_SAMPLE_IDS.map((id) => [id, { ...settings.styles[id], block: own }])) } };
}

function fillColorSamples(row: (settings: Settings, ids: readonly string[]) => readonly Run[], given: Settings, fill: Fill): FillColorSamples {
  // No style: a module in a color of its own would not show the shared one, and an effect would move it.
  const drawn = (fillColor: Partial<FillColor>, id: string = JOIN_SAMPLE_IDS[0]) => swatchOf(row({ ...given, fill, styles: {}, fillColor }, JOIN_SAMPLE_IDS), id);
  const now = fillColorOf(given.fillColor);
  const colors = Object.fromEntries(FILL_COLORS.map((color) => [color, drawn({ color })]));
  const rest = colorToRgb(parseColor(colors[now.color]!.fill));
  const hexOf = (one: FillColor) => { const { r, g, b } = tuned(rest, one); return hex(r, g, b); };
  const ranges = slidersFor(rest, now);
  const sliders = Object.fromEntries(SLIDERS.map((name) => {
    const { least, most, value } = ranges[name];
    return [name, { least, most, value, colors: Array.from({ length: SLIDER_COLORS }, (_, at) => hexOf({ ...now, [name]: Math.round(least + ((most - least) * at) / (SLIDER_COLORS - 1)) })) }];
  })) as unknown as FillColorSamples["sliders"];
  return { colors: { ...colors, [now.color]: drawn(now), own: { ...colors.own!, half: drawn({ color: "own" }, JOIN_SAMPLE_IDS[1]).fill } }, sliders };
}

/** The last samples drawn, and what they were drawn from: the state is made again every few frames. */
let samplesSeen: { readonly theme: Theme; readonly snapshot: Snapshot; readonly key: string; readonly samples: Samples } | undefined;

/**
 * One sample row in each color set, everything else as the settings are, for the cards that choose
 * them: what the footer would draw, not colors picked for the page. Drawn again only when what they show
 * changed: the settings, the theme or the snapshot, which the caller keeps one for this (`state.ts`).
 */
export function samplesOf(drawing: Drawing, palettes: readonly string[]): Samples {
  const { rows: _rows, hide: _hide, ...shown } = drawing.settings;
  const key = JSON.stringify([shown, palettes]);
  if (samplesSeen?.theme === drawing.theme && samplesSeen.snapshot === drawing.snapshot && samplesSeen.key === key) return samplesSeen.samples;
  const row = (settings: Settings, ids: readonly string[] = SAMPLE_IDS) => trimmed(draw(drawing, { ...settings, rows: [{ left: [...ids], right: [] }], hide: [] }, 200).lines[0] ?? []);
  const each = <T extends string>(names: readonly T[], change: (name: T) => Partial<Settings>, ids?: readonly string[], from = drawing.settings): Record<T, readonly Run[]> => {
    const out = {} as Record<T, readonly Run[]>;
    for (const name of names) out[name] = row({ ...from, ...change(name) }, ids);
    return out;
  };
  const endsAt = (side: EndSide) => each(ENDS, (end) => ({ ends: { ...drawing.settings.ends, [side]: end } }), JOIN_SAMPLE_IDS, endsShown(drawing.settings));
  const samples = {
    palettes: each(palettes, (palette) => ({ palette: palette as Settings["palette"] })),
    joins: each(JOINS, (join) => ({ join }), JOIN_SAMPLE_IDS),
    // The sample's modules have the fill shown, not a block of their own.
    fills: each([DEFAULT_FILL, ...FILLS], (name) => ({ fill: name === DEFAULT_FILL ? undefined : name }), JOIN_SAMPLE_IDS, {
      ...drawing.settings, styles: Object.fromEntries(JOIN_SAMPLE_IDS.map((id) => { const { block: _block, ...style } = drawing.settings.styles[id] ?? {}; return [id, style]; })),
    }),
    fillColors: Object.fromEntries(BLOCK_FILLS.map((fill) => [fill, fillColorSamples(row, drawing.settings, fill)])),
    ends: { outer: endsAt("outer"), inner: endsAt("inner") },
  };
  samplesSeen = { theme: drawing.theme, snapshot: drawing.snapshot, key, samples };
  return samples;
}

/** The colors of the page around the footer: the background the palette's colors are made for, and Pi's text colors. */
export function surroundOf(theme: Theme, settings: Settings): { readonly dark: boolean; readonly ground: string; readonly text: string; readonly muted: string; readonly border: string } {
  const dark = theme.appearance === "dark";
  const ground = isRule(settings.palette) ? RULE_GROUND[dark ? "dark" : "light"] : SCHEMES[settings.palette][dark ? "dark" : "light"].background;
  const color = (token: "text" | "muted" | "border") => {
    const { r, g, b } = colorToRgb((theme.colors as Record<string, Parameters<typeof colorToRgb>[0]>)[token]!);
    return hex(r, g, b);
  };
  return { dark, ground, text: color("text"), muted: color("muted"), border: color("border") };
}
