/**
 * How every view of the extension fits the screen: the top and the bottom stay, and only the part
 * between them scrolls. So a title, an option or a key can never be cut off, however long the text is. It works on lines
 * and imports no UI module. Pi's `ScrollView` takes its height from Pi's own layout, which a `ui.custom` view is not part of.
 */

/**
 * Rows of the screen Pi keeps for itself around a view, besides the footer: one line of the conversation, which Pi's
 * full-screen layout always keeps (`minSize: 1` in its `chat-viewport.js`; in Pi 1.5.0 one line
 * more and the lines above the input box were pushed out), and the blank line above the input box.
 */
export const PI_ROWS = 2;
/** Pi's own footer at most: its two lines, and one for the statuses extensions set (`footer.js`). */
const PI_FOOTER = 3;
/** The fewest lines of the middle part that stay in view, however short the screen. */
export const LEAST = 3;

/**
 * How many lines the footer takes now, with what its extension draws above the input box, said by the extension that
 * draws it (a fixed guess lost a page's top line under a footer of three lines). Kept on `globalThis`,
 * as each extension may load its own copy of this file. Until one says, Pi's own footer at most. Other extensions'
 * widgets are not counted.
 */
const FOOTER = Symbol.for("pi-lot-pack.footer-lines");
const said = globalThis as { [FOOTER]?: () => number };
export function sayFooterLines(lines: () => number): () => void {
  said[FOOTER] = lines;
  return () => { if (said[FOOTER] === lines) delete said[FOOTER]; };
}
export const footerLines = (): number => said[FOOTER]?.() ?? PI_FOOTER;

export const roomOf = (tui: { terminal?: { rows?: number } }): number => Math.max(LEAST + 2, (tui.terminal?.rows ?? 24) - PI_ROWS - footerLines());

export interface Framed {
  lines: string[];
  /** The first line of the middle part in view, kept inside it. */
  offset: number;
  /** How many of its lines are in view. */
  shown: number;
  /** How many lines it has; more than `shown` when it scrolls. */
  total: number;
}

/**
 * `top`, as much of `middle` as fits from `offset`, and `bottom`, on `room` rows. When the middle scrolls, `position` gives
 * the line that says where it is, drawn under it. Blank lines and borders of the top and bottom go first on a short screen.
 */
export function frame(top: readonly string[], middle: readonly string[], bottom: readonly string[], room: number, offset: number, position: (first: number, last: number, total: number) => string): Framed {
  if (top.length + middle.length + bottom.length <= room || !middle.length) return { lines: [...top, ...middle, ...bottom], offset: 0, shown: middle.length, total: middle.length };
  // Blank lines go before the text scrolls: what a question says stays readable at once on a 24-line screen.
  const filled = (line: string) => line.trim() !== "";
  const tighter = [top.filter(filled), bottom.filter(filled)] as const;
  if (tighter[0].length + middle.length + tighter[1].length <= room) return { lines: [...tighter[0], ...middle, ...tighter[1]], offset: 0, shown: middle.length, total: middle.length };
  const solid = (line: string) => line.trim() !== "" && !/^(\x1b\[[0-9;]*m)*─/.test(line);
  // Then the borders too, before the text scrolls (a list that had given up its own blank lines kept a border
  // and scrolled a text that fitted without it).
  const bare = [top.filter(solid), bottom.filter(solid)] as const;
  if (bare[0].length + middle.length + bare[1].length <= room) return { lines: [...bare[0], ...middle, ...bare[1]], offset: 0, shown: middle.length, total: middle.length };
  const fits = (head: readonly string[], foot: readonly string[]) => room - head.length - foot.length - 1 >= LEAST;
  const head = fits(top, bottom) ? top : top.filter(solid);
  const foot = fits(head, bottom) ? bottom : bottom.filter(solid);
  // On the shortest screens the middle keeps a line, so it can still be read: the position gives way, then the title (the
  // keys still say the text scrolls; when the title went first, a question no longer said what it asked). What
  // is still too long is the caller's to cut, by what can be answered.
  const left = room - foot.length;
  const titled = left - head.length >= 1 ? head : [];
  const placed = left - titled.length >= 2 && middle.length > left - titled.length - 1;
  const size = Math.max(1, Math.min(middle.length, left - titled.length - (placed ? 1 : 0)));
  const first = Math.max(0, Math.min(offset, middle.length - size));
  return { lines: [...titled, ...middle.slice(first, first + size), ...(placed ? [position(first + 1, first + size, middle.length)] : []), ...foot], offset: first, shown: size, total: middle.length };
}
