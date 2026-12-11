/**
 * The line under the input box: Pi's own input box, whose bottom border stands right above
 * the footer, in colors that flow while Pi works (the effect Moving border), still without true color. At rest it is Pi's own color, which
 * tells the thinking level and bash mode. Pi copies its input box's settings and handlers onto an extension's and keeps
 * its working status in the top border (`embedWorkingStatus`): the top line flows too, with Pi's
 * status kept as Pi draws it.
 */
import { CustomEditor, type KeybindingsManager } from "@earendil-works/pi-coding-agent";
import { type Color, type EditorComponent, type EditorTheme, rgbColor, styleText, type TerminalColorMode, type TUI, visibleWidth } from "@earendil-works/pi-tui";
import { fromOklch } from "./contrast.ts";

/** How the line looks now; undefined: Pi's own. */
export interface LineLook {
  readonly moving: boolean;
  /** Counts up every 80 ms, as the footer's effects do. */
  readonly frame: number;
  readonly mode: TerminalColorMode;
}

/**
 * The moving line: the whole hue wheel across it, at one lightness and chroma (lowered where sRGB has no such color), so
 * no color stands out; it starts at the blue of the design and goes once round in 6 seconds (75 frames of 80 ms).
 */
const WHEEL = Array.from({ length: 360 }, (_, hue) => { const { r, g, b } = fromOklch(0.78, 0.15, hue); return rgbColor(r, g, b); });
const START = 229;
const ROUND = 75;
/** Heavier than Pi's own border, as near as a terminal comes to a 2-pixel line. */
const LINE = "━";
/** Marks the border's own pieces in the top line, never drawn: a code no terminal reads. */
const MARK = "\u0000sf\u0000";

/** The color at `at` (0 to 1) once round the wheel: the wheel closes on itself, so the line has no seam as it flows. */
function along(at: number): Color {
  return WHEEL[(START + Math.round((((at % 1) + 1) % 1) * 360)) % 360]!;
}

/** The line's color at each of `width` columns at `frame`: the terminal's input box and the browser page draw the same. */
export function borderColors(width: number, frame: number, moving: boolean): Color[] {
  const shift = moving ? frame / ROUND : 0;
  return Array.from({ length: width }, (_, at) => along(at / width - shift));
}

/** What Pi's input box draws its border lines with: an extension's own box, built on Pi's, has them too. */
interface Lined {
  borderColor: (text: string) => string;
  renderTopBorder(width: number, hiddenLineCount: number): string;
  renderBottomBorder(width: number, hiddenLineCount: number): string;
  [LINED]?: true;
}
const LINED = Symbol("super-footer line");
type Factory = (tui: TUI, theme: EditorTheme, keybindings: KeybindingsManager) => EditorComponent;

/**
 * The input box with the line (the line stays on top, as the rows above the input box do): the box
 * another extension put in, `under`, is built as it would be, its prompt and keys its own, and only its two border lines
 * are drawn here; with none, Pi's own box. A box with no border lines of Pi's is left as it is. `built` is told each
 * time one is built, and whether it has the line.
 */
export function lineEditor(look: () => LineLook | undefined, under?: Factory, built?: (lined: boolean) => void): Factory {
  return (tui, theme, keybindings) => {
    const editor = under?.(tui, theme, keybindings) ?? new CustomEditor(tui, theme, keybindings, { embedWorkingStatus: true });
    const lined = withLine(editor as unknown as Partial<Lined>, look);
    built?.(lined);
    return editor;
  };
}

/**
 * A border line as the box draws it, with only the line's own characters in the moving colors: each piece the box
 * colors as border is marked; in it `─` and `━` take the color of their column, and anything else the box wrote there
 * (a space, another extension's label) keeps the box's color. What the box does not color as border is left as it is (the bottom line was drawn whole, over another extension's label).
 */
function flowing(box: Lined, draw: () => string, width: number, now: LineLook): string {
  const own = box.borderColor;
  box.borderColor = (text: string) => `${MARK}${text}${MARK}`;
  let line: string;
  try { line = draw(); } finally { box.borderColor = own; }
  if (!line.includes(MARK)) return line;
  const colors = borderColors(width, now.frame, now.moving);
  let column = 0;
  return line.split(MARK).map((piece, at) => {
    // Odd pieces are the border's own; even ones are what the box wrote between, with their own colors.
    if (at % 2 === 0) { column += visibleWidth(piece); return piece; }
    return [...piece].map((char) => {
      const fg = colors[Math.min(column, width - 1)]!;
      column += visibleWidth(char);
      if (char === "─" || char === LINE) return styleText(LINE, { fg }, now.mode);
      // Anything else, a space or a label, as the box drew it (C-02).
      return own.call(box, char);
    }).join("");
  }).join("");
}

/** Once a box: a box built inside another that has the line is not given it twice. Whether it has the line. */
function withLine(editor: Partial<Lined>, look: () => LineLook | undefined): boolean {
  if (editor[LINED]) return true;
  if (typeof editor.renderTopBorder !== "function" || typeof editor.renderBottomBorder !== "function") return false;
  const box = editor as Lined;
  box[LINED] = true;
  const ownTop = box.renderTopBorder;
  const ownBottom = box.renderBottomBorder;
  // Both lines flow. Pi writes its working status into the top one, which keeps its own colors.
  // Lines above or below the view are counted in the border; that stays the box's.
  box.renderTopBorder = function (this: Lined, width: number, hiddenLineCount: number): string {
    const now = look();
    if (!now || hiddenLineCount > 0 || width <= 0) return ownTop.call(this, width, hiddenLineCount);
    return flowing(this, () => ownTop.call(this, width, hiddenLineCount), width, now);
  };
  box.renderBottomBorder = function (this: Lined, width: number, hiddenLineCount: number): string {
    const now = look();
    if (!now || hiddenLineCount > 0 || width <= 0) return ownBottom.call(this, width, hiddenLineCount);
    return flowing(this, () => ownBottom.call(this, width, hiddenLineCount), width, now);
  };
  return true;
}

/** The input box slot as Pi gives it to an extension. */
export interface Slot {
  getEditorComponent(): Factory | undefined;
  setEditorComponent(factory: Factory | undefined): void;
  getEditorText?(): string;
}

export interface LineSlotOptions {
  look: () => LineLook | undefined;
  /** Whether the line is wanted now: the footer is on and the effect is. */
  wanted: () => boolean;
  later: (work: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  now: () => number;
  /** Puts on after another extension's box this many times within `within` ms: then waits that long. */
  moves: number;
  within: number;
}

/**
 * The line on the input box, for one session (what it waited for outlived the session).
 * Pi lets an extension give the slot a factory and builds a new box from it, keeping only the text: the cursor, undo and
 * an open list of completions go. So the line is put on only where that loses nothing of the user's: when the box is empty, once each time it is empty, and never while a draft is in it.
 *
 * Known to be there: the slot holds the factory put in, or the outer factory that was being built when this one was
 * called (Pi sets the slot before it builds), as another extension does that builds the box before it inside. Then it is
 * not put on again, so the chain of factories never grows by this extension. Not known (a factory that calls this one
 * only sometimes, or calls it and shows another box): the line may be missing, and nothing breaks.
 */
export function lineSlot(slot: Slot, options: LineSlotOptions) {
  let own: Factory | undefined;
  let under: Factory | undefined;
  let checkedFor: Factory | undefined;
  let lined = false;
  let trades: number[] = [];
  let waitUntil = 0;
  let triedEmpty = false;
  let queued: unknown;
  let ended = false;
  const there = (current: Factory | undefined) => current !== undefined && (current === own || current === checkedFor);
  /** Whether to put it on now: not there, the box empty and not tried while it stayed empty, and not waiting. */
  const due = (): boolean => {
    // A draft is seen also while the line is there: the next time the box is empty is a new one (else
    // it was not seen, and the line was not put on again after the next message).
    if ((slot.getEditorText?.() ?? "") !== "") { triedEmpty = false; return false; }
    if (there(slot.getEditorComponent())) return false;
    if (triedEmpty) return false;
    const at = options.now();
    if (at < waitUntil) return false;
    if (own === undefined) return true;
    // Put on after another extension's box: one that does the same would trade places without end.
    trades = trades.filter((time) => at - time < options.within);
    if (trades.length < options.moves) return true;
    waitUntil = at + options.within;
    trades = [];
    return false;
  };
  const putOn = () => {
    // Put on again after another extension's box: once while the box stays empty. The first time is not such a try.
    if (own !== undefined) { trades.push(options.now()); triedEmpty = true; }
    under = slot.getEditorComponent();
    const factory = lineEditor(options.look, under, (has) => { checkedFor = slot.getEditorComponent(); lined = has; });
    own = factory;
    slot.setEditorComponent(factory);
  };
  /**
   * Taken off only while the slot still holds its own: another extension's box is not taken away. Turned on again, it
   * starts as at the session's start (a try counted before kept it off).
   */
  const takeOff = () => {
    if (own !== undefined && slot.getEditorComponent() === own) slot.setEditorComponent(under);
    own = under = checkedFor = undefined;
    lined = false;
    triedEmpty = false;
    trades = [];
    waitUntil = 0;
  };
  return {
    /** At the session's start and after a settings change: on or off now. */
    sync(): void {
      if (ended) return;
      if (!options.wanted()) { takeOff(); return; }
      if (due()) putOn();
    },
    /** Each frame: a box put in since by another extension gets the line after the frame, checked again then. */
    frame(): void {
      if (ended || queued !== undefined || !options.wanted() || !due()) return;
      queued = options.later(() => { queued = undefined; if (!ended && options.wanted() && due()) putOn(); }, 0);
    },
    /** Whether the box shown has the line. */
    shown: (): boolean => lined && there(slot.getEditorComponent()),
    end(): void {
      ended = true;
      if (queued !== undefined) options.cancel(queued);
      queued = undefined;
    },
  };
}
