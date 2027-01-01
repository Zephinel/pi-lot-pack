/**
 * A list in the terminal, drawn like Pi's own selector: what is listed, a blank line, then
 * what can be done. There is no Back row: ← goes back one list and Esc to the first, and the keys say so. → opens the row the cursor is on. A list may let the
 * user tick several items with Space and act on them at once, and may be narrowed by typing. Like the other views,
 * this file may import UI modules; its callers do not.
 *
 * It never draws more lines than the screen has room for (`frame.ts`): the title, the rows and the keys stay, and the text
 * between them scrolls. What is picked is told by its place.
 */
import { DynamicBorder, keyHint, keyText, rawKeyHint } from "@earendil-works/pi-coding-agent";
import { Container, CURSOR_MARKER, decodeKittyPrintable, getKeybindings, Input, Loader, matchesKey, Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { words } from "./copy.ts";
import { onStop } from "./stop.ts";
import { frame, LEAST, roomOf as screenRoom } from "./frame.ts";
import type { CustomUi as Custom, Keys, Theme } from "./terminal.ts";
import { said as saidBefore, unsaid } from "./screen.ts";

/**
 * An action for the ticked items, as they are now: its words, which may count them, and why it cannot be used for them,
 * such as one with nothing among them to act on. One that cannot is dimmed, and Enter on it says why
 * and keeps the list; Pi's own dialog does not offer it.
 */
export interface BatchChoice { label: string; unusable?: string }

/** One of the tabs of a page. */
export interface Tab { id: string; label: string }

/** Whether a row is on; `some`: it stands for several things, and only some of them are. */
export type Toggle = boolean | "some";
export const boxOf = (toggle: Toggle) => (toggle === "some" ? "[-]" : toggle ? "[x]" : "[ ]");

export interface ListOptions {
  /**
   * The tabs of the page, in order, and the one shown: a line under the title names them, and ` picks the next, round the
   * end. With fewer than two there is nothing to choose between, and the line is not drawn.
   */
  tabs?: readonly Tab[];
  tab?: string;
  /**
   * What can be done with the ticked items, given by their place. Given, and with more than one item, items can be
   * ticked with Space; these actions are drawn from the start, dimmed while nothing is ticked, so the page does not move
   * when the first one is. The same actions come whatever is ticked, in the same order: one is known
   * by its place among them, never by its words, which count.
   */
  batch?: (chosen: readonly number[]) => readonly BatchChoice[];
  /**
   * The ticked items, by their key, kept by the page: what was ticked is still ticked when the list is shown again
   * after a page opened from it (going into "Change selected" and back lost them).
   */
  ticked?: Set<string>;
  /**
   * What each item is, the same however it reads, for what is ticked: an item that leaves a live list and comes back
   * is ticked as it was, and no other takes its tick. Without it an item is known by its place.
   */
  keys?: readonly string[];
  /**
   * `/` opens a search: typing then narrows the list to the items that contain what was typed, and Esc closes it.
   * Until then the letters are keys of their own (`j`, `k`, `d`, `f`, `p`).
   */
  search?: boolean;
  /**
   * A list opened from another on its page: ← goes back one list, and Esc back to the first one, as `{ quit: true }`.
   * On a first list (without it) Esc closes it, and ← does nothing.
   */
  inside?: boolean;
  /** A question opened from a list: ← and Esc both go back to that list, with nothing chosen. */
  question?: boolean;
  /**
   * The row the cursor starts on: the one opened last, when the list is shown again; by its place, as
   * what is picked is, since two may read alike. One beyond the list goes to its last item.
   */
  selected?: { item: number } | { key: string } | { action: number } | { batch: number };
  /**
   * For each item that is a setting, its name and value, drawn in two columns with the values lined up as on the main
   * page; the page says which rows these are, nothing is guessed from the words. Only
   * the drawing changes; what is picked is the row, as always.
   */
  columns?: readonly (readonly [string, string] | undefined)[];
  /**
   * For each item, what it is for, shown under the list while the cursor is on it, as Pi's settings list shows its own
   *. Known by the item's key, so a live list keeps each with its item.
   */
  descriptions?: readonly (string | undefined)[];
  /**
   * A list the page keeps up to date (a look that ended still read "reading its code"): `on` is told how
   * to draw it again and returns the way to stop; `items` gives the items as they are now, in the same order.
   */
  live?: {
    items(): readonly string[]; keys?(): readonly string[]; actions?(): readonly string[]; stateOf?(): readonly (string | undefined)[];
    /** Lines about what just happened, drawn above the keys, such as how a look ended. */
    status?(): readonly string[];
    tabs?(): readonly Tab[];
    on(update: () => void): () => void;
  };
  /**
   * Told how to end this showing for the page to be read and shown again, the cursor on the row it is on: for a page
   * whose rows change by themselves in more than their words (sessions read behind it); returns the way to stop.
   */
  again?: (go: () => void) => () => void;
  /** For each item that switches something on or off, whether it is on: drawn as a box; Space or Enter picks it. */
  toggles?: readonly (Toggle | undefined)[];
  /** Rows with a box that also open a page: Space gives `turn`, and Enter opens the page. */
  turns?: readonly (boolean | undefined)[];
  actionTurns?: readonly (boolean | undefined)[];
  /** Rows that are a setting with on and off: no box, and Space turns them as Enter does. */
  switches?: readonly (boolean | undefined)[];
  /** For each item, the heading of the group it starts; a short screen leaves the headings out. */
  groups?: readonly (string | undefined)[];
  /**
   * For each item, and each action by its place in the actions, whether it opens a page of its own: a mark at the end of
   * its row. Words that end in dots lead on too; the mark stands in for the dots, which Pi's own dialog keeps.
   */
  opens?: readonly (boolean | undefined)[];
  actionOpens?: readonly (boolean | undefined)[];
  /** The same as `toggles` and `descriptions`, for the actions: a row is one thing wherever it stands. */
  actionToggles?: readonly (Toggle | undefined)[];
  /** For each action, whether it starts a block of its own, set apart by a blank line; Tab stops at each block. */
  actionApart?: readonly (boolean | undefined)[];
  actionDescriptions?: readonly (string | undefined)[];
  /** On a short screen the rows scroll before the help gives way: a page whose rows mean little without it. */
  helpFirst?: boolean;
  /** What is typed in the search, and where it is kept: the page draws the list again after each choice, and the search stays. */
  filter?: string;
  onFilter?: (filter: string) => void;
  /**
   * The states an item can be in, in the order to offer them, and the state of each item: `f` shows only the items in one
   * of them, then in the next. A line above the list says how many are in each. States that no item is in are left out,
   * and with fewer than two left there is nothing to choose between.
   */
  states?: readonly string[];
  stateOf?: readonly (string | undefined)[];
  /** The state shown, and where it is kept, as for the search. */
  state?: string;
  onState?: (state: string | undefined) => void;
  /** For each item, whether the key for removing it works. Picked, it gives `{ remove }`. */
  removable?: readonly (boolean | undefined)[];
  /** For each item, whether Enter does nothing on it (a row that can only be removed): Enter is not said for it. */
  idle?: readonly (boolean | undefined)[];
  /** For each item, whether the key for hearing it works; `onPlay` is told its key, and the list stays (a sound to try). */
  playable?: readonly (boolean | undefined)[];
  onPlay?: (key: string) => void;
  /** What ← does here, in the keys, where it is not going back one page (one folder, say). */
  back?: string;
  /** How an item is drawn, with the theme's colors (what was blocked stands out). Searching and picking use the label as it is. */
  style?: (item: string, paint: (color: string, text: string) => string) => string;
  /** Lines under the title for the page's width, drawn again on every frame (a live preview). */
  header?: (width: number) => readonly string[];
  /**
   * For each action that takes one short value typed in its own row, the example shown there while nothing is typed:
   * Enter makes the row a text field, Enter again gives what was typed, Esc puts the row back.
   */
  actionTyped?: readonly (string | undefined)[];
  /** The page waits for something: nothing can be chosen, the tabs can be gone through, and Esc stops what it waits for. */
  busy?: true;
  /** What the page is reading meanwhile, drawn under the title with Pi's turning mark until the list closes. */
  waiting?: string;
  /** The row that `waiting` is for, such as the action chosen: it is drawn in place of that row's words, and nothing moves. */
  waitingOn?: Place;
  /** Stops what asked, such as the turn the first-run guide asks in: the list closes as Esc closes it. */
  signal?: AbortSignal;
}
/** A row, by what the item is, or by its place among the actions or the actions for the ticked items. */
export type Place = { key: string } | { action: number } | { batch: number };
/**
 * What was picked, by its place (a row is not known by its words, which two may share): an
 * item of `items`, an action of `actions`, or an action for the ticked items, with which ones by their place in `items`.
 * `turn`: with Space, on a row that Enter opens. `tab`: the tab to show next, and the row (`at`) the cursor was on.
 */
export type Picked = { item: number; key: string; turn?: true } | { remove: string } | { action: number; turn?: true; text?: string } | { tab: string; at?: Place } | { again: true; at?: Place } | { batch: number; chosen: number[]; keys: string[] } | { quit: true } | { stop: true } | undefined;

/**
 * The row to go to from `selected` (-1: on none) for the block after the one it is in, or before it (`step` -1), round
 * the ends. A block is what blank lines set apart on the page; `starts` has the first row of each, in order.
 */
export function nextBlock(starts: readonly number[], selected: number, step: 1 | -1): number {
  const at = selected < 0 && step < 0 ? 0 : starts.filter((start) => start <= selected).length - 1;
  return starts[(at + step + starts.length) % starts.length]!;
}

/** How many items show at once at most. The actions always show. */
const VISIBLE = 10;
/** Pi's wheel, as a view is told of it. */
interface Wheel { type: string; wheelDelta?: number }
type Screen = { requestRender(): void; terminal?: { rows?: number } };
type CustomUi = Custom<Screen>;
type Factory = ((tui: Screen, theme: Theme, keybindings: Keys, done: (result: Picked) => void) => unknown) & { list?: { title: string; options: string[]; items: number; keys: string[]; removable: boolean[] } };

/** Two keys that do the same, as one hint; one that the user gave no key is left out. */
const either = (...keys: readonly string[]) => keys.filter(Boolean).join("/");

/**
 * The keys, as a line of text that, where it does not fit, breaks between two keys, never inside what one does
 * ("escape/ctrl+c first" on one line and "page" on the next). A sentence in their place wraps as text does.
 */
function keyLine() {
  const text = new Text("", 1, 0);
  /** A key given as two forms is said in the first when it fits on a line, else in the second, shorter one. */
  type Key = string | readonly [string, string];
  let shown: string | readonly Key[] = "";
  return {
    set(keys: string | readonly Key[]) { shown = keys; },
    render(width: number): readonly string[] {
      if (typeof shown === "string") { text.setText(shown); return text.render(width); }
      const room = Math.max(1, width - 2);
      const lines: string[] = [];
      for (const given of shown) {
        const key = typeof given === "string" ? given : visibleWidth(given[0]) <= room ? given[0] : given[1];
        const last = lines.at(-1);
        if (last !== undefined && visibleWidth(`${last}  ${key}`) <= room) lines[lines.length - 1] = `${last}  ${key}`;
        else lines.push(key);
      }
      text.setText(lines.join("\n"));
      return text.render(width);
    },
    invalidate() { text.invalidate(); },
  };
}

/** Resolves to what was picked, or `undefined` on Esc. `actions` may hold the Back label: it is not drawn, and Esc does what it does. */
export function showList(ui: unknown, title: string, initial: readonly string[], initialActions: readonly string[], options: ListOptions = {}): Promise<Picked> {

  /** The items as shown: those given, or, for a live list, as they are now. */
  let items = initial;
  /** Each item's key, as `items` changes. */
  let itemKeys = options.keys ?? initial.map((_, index) => String(index));
  /** Each item's state, as `items` changes. */
  let itemStates = options.stateOf ?? [];
  /** The actions drawn, each with its place in `actions`. */
  // A live list may give its actions again too, as many and in the same order, such as one that counts.
  let actions = initialActions;
  const drawn = () => actions.flatMap((label, index) => (label === words.page.back ? [] : [{ label, index }]));
  let doable = drawn();
  /** A page with nothing listed and nothing to do is text to read; that is known when it opens, not from what typing leaves. */
  /** Ticking is for choosing several: a list of one has nothing to choose among. */
  const batching = options.batch && initial.length > 1 ? options.batch : undefined;
  const reading = !items.length && !doable.length && !batching;
  const factory: Factory = (tui, theme, keybindings, finished) => {
    /** What was said with `notify` before this list was drawn, shown above its keys until the next key. */
    let heard = saidBefore(ui);
    /** The most lines what was said has taken: they stay, empty, once it is gone, so that the list does not move. */
    let toldMost = 0;
    // A live list is drawn again when what it shows changes; it stops listening when it closes.
    const stop = options.live?.on(() => {
      // The row the cursor is on, by its key: the items it is known by change place now.
      const was = rows()[selected];
      const key = was && "item" in was ? itemKeys[was.item] : undefined;
      items = options.live!.items();
      itemKeys = options.live!.keys?.() ?? items.map((_, index) => String(index));
      itemStates = options.live!.stateOf?.() ?? itemStates;
      const now = options.live!.actions?.();
      if (now?.length === actions.length) { actions = now; doable = drawn(); }
      narrow(key); draw(); tui.requestRender();
    });
    // Closed as Esc would close it when what asked is stopped.
    let listening = () => undefined as void;
    let leaving = () => undefined as void;
    /** Stops all it set going (listeners, the turning mark), once: when it answers, or when Pi takes it away unanswered. */
    let ended = false;
    const end = () => { if (ended) return; ended = true; stop?.(); listening(); leaving(); };
    const done = (result: Picked) => { end(); finished(result); };
    /** The list ends by itself, not by a key: what it said is left for the next one. */
    const leave = () => { unsaid(ui, heard); heard = []; };
    const stopAgain = options.again?.(() => {
      leave();
      const row = selected >= 0 ? rows()[selected] : undefined;
      done({ again: true, ...(row ? { at: "item" in row ? { key: itemKeys[row.item]! } : row } : {}) });
    });
    if (stopAgain) leaving = stopAgain;
    listening = onStop(options.signal, () => { if (options.busy) leave(); done(undefined); });
    const color = (name: string, value: string) => (typeof theme?.fg === "function" ? theme.fg(name, value) : value);
    const bold = (value: string) => (typeof theme?.bold === "function" ? theme.bold(value) : value);
    const ticked = options.ticked ?? new Set<string>();
    const isTicked = (index: number) => ticked.has(itemKeys[index]!);
    /** The ticked items now in the list, by their place; a key ticked before it left the list is not counted. */
    const chosen = () => items.flatMap((_, index) => (isTicked(index) ? [index] : []));
    /** After `/`, typing narrows the list in Pi's own text field, with its cursor and editing keys. */
    const input = new Input();
    let filter = options.filter ?? "";
    if (filter) input.setValue(filter);
    /** What is typed goes to the search, once `/` opened it; a search kept from before is open. */
    let searching = Boolean(options.search) && filter !== "";
    /** The states to choose between: those that some item is in. */
    const states = () => { const used = (options.states ?? []).filter((one) => itemStates.includes(one)); return used.length > 1 ? used : []; };
    /** Only the items in this state are shown; none, all of them. */
    let state = options.state;
    /** Once no item is left in the state shown, all of them are: the list never looks empty because of it. */
    const matching = () => {
      if (state !== undefined && !states().includes(state)) { state = undefined; options.onState?.(undefined); }
      return items.flatMap((label, index) => (label.toLowerCase().includes(filter.toLowerCase()) && (state === undefined || itemStates[index] === state) ? [index] : []));
    };
    /** The items shown, by their place in `items`. */
    let shown = matching();
    let selected = 0;
    let top = 0;
    /** The item the cursor left for another block, to come back to. */
    let left = 0;
    /** For a page of text: the first line in view. */
    let offset = 0;
    /** How many items show at once on this screen. */
    let visible = VISIBLE;
    /** How many lines of the text are in view, as last drawn. */
    let inView = 1;
    /** Whether the text is longer than its room, as last drawn. */
    let scrolling = false;
    /** The search found nothing: no row has the cursor until Tab puts it on one. */
    const nothingFound = () => filter !== "" && !shown.length && selected < 0;
    const batch = () => (batching ? [...batching(chosen())] : []);
    /** Said in place of the keys after an action for the ticked ones that cannot be used was chosen, until the next key. */
    let nudged: string | undefined;
    /** Why the action for the ticked ones at `place` cannot be used now: nothing is ticked, or the page says why. */
    const why = (place: number) => (!chosen().length ? words.page.batch.noneTicked : batch()[place]?.unusable);
    type Row = { item: number } | { action: number } | { batch: number };
    const rows = (): Row[] => [...shown.map((index) => ({ item: index })), ...batch().map((_, index) => ({ batch: index })), ...doable.map((action) => ({ action: action.index }))];
    const labelOf = (row: Row) => ("item" in row ? items[row.item]! : "batch" in row ? batch()[row.batch]!.label : actions[row.action]!);
    const [heading = "", ...rest] = title.split("\n");
    const body = rest.join("\n").replace(/^\n+/, "");
    const keys = words.page.keys;
    /** What each item is for, by its key. */
    const described = new Map((options.keys ?? initial.map((_, index) => String(index))).flatMap((key, index) => { const said = options.descriptions?.[index]; return said ? [[key, said] as const] : []; }));
    /** What is said under the list for an item: the whole value of its setting when its row cuts it, and what it is for. */
    const aboutOf = (item: number, width: number): readonly string[] => {
      const pair = options.columns?.[item];
      const said = described.get(itemKeys[item]!);
      const lines = [...(pair && valueCut(pair, width) ? [pair[1]] : []), ...(said ? [said] : [])];
      return lines.length ? new Text(lines.map((line) => color("muted", line)).join("\n"), 1, 0).render(width) : [];
    };
    /**
     * Under the list, for the item the cursor is on, in as many lines as the longest of them takes, so
     * the page keeps its height as the cursor moves.
     */
    /** A row with a box that also opens a page: only Space turns it. */
    const turnsApart = (row: Row | undefined) => (row === undefined ? false : "item" in row ? options.turns?.[row.item] === true : "action" in row && options.actionTurns?.[row.action] === true);
    /** Whether a row turns something on or off, wherever it stands: Space does that, and Enter too unless the row opens a page. */
    const isSwitch = (row: Row | undefined) => (row === undefined ? false : "item" in row ? options.toggles?.[row.item] !== undefined || options.switches?.[row.item] === true : "action" in row && options.actionToggles?.[row.action] !== undefined);
    /** At most this many lines of it: a short screen cuts the help before the title. */
    let aboutLines = Infinity;
    /** Which item the cursor is on, of how many, in a list longer than its room. */
    let cursorAt: string | undefined;
    /** The page has given up its blank lines (`dense` while drawing): the one above the help goes too. */
    let tight = false;
    const aboutAction = (action: number, width: number): readonly string[] => {
      const said = options.actionDescriptions?.[action];
      return said ? new Text(color("muted", said), 1, 0).render(width) : [];
    };
    const about = {
      render: (width: number): string[] => {
        const longest = (counts: number[]) => counts.reduce((most, count) => Math.max(most, count), 0);
        const most = Math.min(aboutLines, longest([...items.map((_, index) => aboutOf(index, width).length), ...actions.map((_, index) => aboutAction(index, width).length)]));
        if (!most) return [];
        const row = rows()[selected];
        const whole = row && "item" in row ? aboutOf(row.item, width) : row && "action" in row ? aboutAction(row.action, width) : [];
        // Cut short, its last line says so.
        const own = whole.length > most ? [...whole.slice(0, most - 1), `${truncateToWidth(whole[most - 1]!.trimEnd(), Math.max(1, width - 2))}${color("muted", "…")}`] : whole;
        return [...(tight ? [] : [""]), ...own, ...Array.from({ length: most - own.length }, () => "")];
      },
      invalidate: () => undefined,
    };
    /**
     * How many items are in each state, the one shown standing out, and the key that shows the next. While a search is
     * open `f` is a letter, so the key is not said. Where they do not fit on the line, only the one shown is said.
     */
    const stateLine = (width: number): string[] => {
      const used = states();
      if (!used.length) return [];
      const all = [undefined, ...used].map((one) => {
        const said = keys.inState(one ?? keys.all, one === undefined ? items.length : itemStates.filter((other) => other === one).length);
        return { said: one === state ? color("accent", bold(said)) : color("muted", said), on: one === state };
      });
      const line = (parts: typeof all) => ` ${[...parts.map((part) => part.said), ...(searching ? [] : [`${color("muted", keys.press)} ${rawKeyHint("f", keys.filter)}`])].join("  ")}`;
      return [visibleWidth(line(all)) <= width ? line(all) : truncateToWidth(line(all.filter((part) => part.on)), width)];
    };
    /** The tabs to choose between, as they are now. */
    const tabs = () => { const all = options.live?.tabs?.() ?? options.tabs ?? []; return all.length > 1 ? all : []; };
    /**
     * The tabs, the one shown in brackets; the others keep the brackets' room, so nothing moves from tab to tab. Where
     * they do not fit on the line, only the one shown is said, with its place while there is room for it.
     */
    const tabLine = (width: number): string[] => {
      const all = tabs();
      if (!all.length) return [];
      const at = Math.max(0, all.findIndex((one) => one.id === options.tab));
      const current = color("accent", bold(`[ ${all[at]!.label} ]`));
      const ways = [all.map((one, place) => (place === at ? current : color("muted", `  ${one.label}  `))).join(" "), `${current}  ${color("muted", keys.position(at + 1, all.length))}`, current].map((way) => ` ${way}`);
      return [ways.find((way) => visibleWidth(way) <= width) ?? truncateToWidth(ways.at(-1)!, width)];
    };
    const lists = [new Container(), new Container()];
    const status = new Container();
    const hint = keyLine();
    const titleText = new Text(color("accent", bold(heading)), 1, 0);
    const bodyText = new Text(color("text", body), 1, 0);
    // Pi's own mark, as on its waiting screens; it draws itself again as it turns, and stops when the list closes.
    /** The action whose row is a text field now, and the field: Pi's own, as in its text box. */
    let editing: number | undefined;
    const fieldOf = (placeholder: string) => new Input({ prompt: "", placeholder, placeholderStyle: (line) => color("dim", line) });
    let field = fieldOf("");
    const loader = options.waiting === undefined ? undefined : new Loader(tui as never, (line) => color("accent", line), (line) => color("muted", line), options.waiting);
    /** The row that what is waited for is said on, where it is among those drawn: an item only while the cursor is on it. */
    const waitingRow = () => {
      const on = options.waitingOn;
      if (!loader || !on) return undefined;
      const all = rows();
      const at = "key" in on ? all.findIndex((row, place) => place === selected && "item" in row && itemKeys[row.item] === on.key) : all.findIndex((row) => ("action" in on ? "action" in row && row.action === on.action : "batch" in row && row.batch === on.batch));
      return at === -1 ? undefined : at;
    };
    /** The line that says what is waited for, as drawn last: on its row, or under the text. */
    let waitLine: string | undefined;
    if (loader) { const was = leaving; leaving = () => { loader.stop(); was(); }; }
    const borderOf = (width: number) => new DynamicBorder().render(width);
    /** The widest name of the settings drawn in two columns. */
    const names = (options.columns ?? []).reduce((most, pair) => Math.max(most, pair ? visibleWidth(pair[0]) : 0), 0);
    /**
     * A setting's name and value on the screen's width. The value is what the row is for, so it shows whole whenever it
     * fits on the line. The names share one column, the values lined up; a row whose value
     * does not fit beside that column cuts its own name instead and stands out of line; a value longer than the line
     * itself is cut at its end.
     */
    /** The widest value of those settings. */
    const widest = (options.columns ?? []).reduce((most, pair) => Math.max(most, pair ? visibleWidth(pair[1]) : 0), 0);
    /** What a row has for its words: the line less the space before it, the arrow or its place, and the box to tick. */
    const roomOf = (width: number) => width - 4 - (batching || options.toggles?.some((toggle) => toggle !== undefined) ? 4 : 0) - (options.opens?.some(Boolean) ? 3 : 0);
    /** The fewest characters of a name kept when a long value would cut it (a name cut to "Cac…"). */
    const KEPT = 12;
    /**
     * The names' column for a row. One column for all, narrowed so that the widest value fits beside it while that
     * leaves the names some room (rows that cut their own names stood out of line). A value that does
     * not fit beside it takes room from its own name only while the name keeps a readable start; otherwise the value is
     * cut at its end and shown whole under the list.
     */
    const columnOf = (pair: readonly [string, string], width: number) => {
      const room = roomOf(width);
      // On a narrow screen a readable start is half the row at most.
      const kept = Math.min(KEPT, Math.floor(room / 2));
      const shared = names + 2 + widest <= room || room - 2 - widest < kept ? names : room - 2 - widest;
      const value = visibleWidth(pair[1]);
      if (shared + 2 + value <= room) return shared;
      const squeezed = room - 2 - value;
      if (squeezed >= Math.min(kept, visibleWidth(pair[0]))) return squeezed;
      return Math.max(1, Math.min(shared, Math.max(kept, Math.floor(room / 2)), room - 3));
    };
    /** Whether a setting's value is cut short on this width: then it is shown whole under the list. */
    const valueCut = (pair: readonly [string, string], width: number) => columnOf(pair, width) + 2 + visibleWidth(pair[1]) > roomOf(width);
    /** A setting's name and value on the screen's width: the name in its column, the value after it, cut at its end if it must be. */
    const setting = (pair: readonly [string, string], width: number) => {
      const column = columnOf(pair, width);
      const name = visibleWidth(pair[0]) > column ? truncateToWidth(pair[0], column, "…") : pair[0];
      const value = truncateToWidth(pair[1], Math.max(1, roomOf(width) - column - 2), "…");
      return `${name}${" ".repeat(Math.max(0, column - visibleWidth(name)))}  ${value}`;
    };
    /** Whether a row leads on: → opens it, and its mark says so. The dots of a switch are only in its name. */
    const leadsOn = (row: Row | undefined) => {
      if (row === undefined) return false;
      const opens = "item" in row ? options.opens?.[row.item] : "action" in row ? options.actionOpens?.[row.action] : undefined;
      return opens ?? (!isSwitch(row) && labelOf(row).endsWith("…"));
    };
    /** `waits`: what is waited for is said in place of the row's words, until it is done. */
    const line = (label: string, chosen: boolean, box?: Toggle, item?: number, dim?: boolean, opens = false, waits = false) => {
      // The chosen row is drawn in one color, all of it: a color inside it would end the row's own.
      const pair = item === undefined ? undefined : options.columns?.[item];
      const render = (width: number) => {
        if (waits && loader) return [waitLine = ` ${truncateToWidth(`${chosen ? color("accent", "→ ") : "  "}${(loader.render(1000)[1] ?? "").trim()}`, Math.max(1, width - 2))}`];
        // A label of several lines, such as a here-document, is shown on one; the label itself is kept.
        const plain = pair ? setting(pair, width) : label.replace(/\s*[\r\n]+\s*/g, " ⏎ ").replace(opens ? /…$/ : /$^/, "");
        const flat = item !== undefined && !chosen && options.style ? options.style(plain, color) : plain;
        // A setting among items that can be ticked has no box, only its room: its value stays in the column of the others'.
        const marked = box === undefined ? (batching && item !== undefined && options.switches?.[item] ? `    ${flat}` : flat) : `${boxOf(box)} ${flat}`;
        const shown = chosen ? color("accent", `→ ${marked}`) : `  ${color(dim ? "dim" : "text", marked)}`;
        // One line each, cut short to the screen as Pi's lists do; the title and its text still wrap.
        const line = truncateToWidth(shown, Math.max(1, width - (opens ? 5 : 2)));
        const mark = opens ? color(chosen ? "accent" : "dim", "›") : "";
        return [` ${mark ? `${line}${" ".repeat(Math.max(1, width - 3 - visibleWidth(line)))}${mark}` : line}`];
      };
      return { render, invalidate: () => undefined };
    };
    /** The headings of groups, and the blank line before each, as this screen has room for them. */
    const groupsShown = { on: true, gaps: true };
    /** The blank lines between the blocks of actions, which the shortest screens have no room for. */
    let blocksApart = true;
    /** Whether the row at this place among those under the items starts a block of its own; the first is set apart anyway. */
    const startsBlock = (after: readonly Row[], place: number) => { const row = after[place]!; return place > 0 && "action" in row && options.actionApart?.[row.action] === true; };
    /** The first row of each block, in order. */
    const blockStarts = (all: readonly Row[]) => {
      const after = all.slice(shown.length);
      return [...(shown.length ? [0] : []), ...after.flatMap((_, place) => (place === 0 || startsBlock(after, place) ? [shown.length + place] : []))];
    };
    const draw = () => {
      const all = rows();
      if (selected >= 0) selected = Math.min(selected, Math.max(0, all.length - 1));
      // A long list shows some of its items around the chosen one, as Pi's SelectList does.
      if (selected >= 0 && selected < shown.length) top = Math.min(Math.max(top, selected - visible + 1), selected);
      top = Math.max(0, Math.min(top, Math.max(0, shown.length - visible)));
      // With nothing listed there is nothing to search; items that come into a live list bring it back.
      lists[0]!.clear();
      shown.slice(top, top + visible).forEach((index, place) => {
        const group = options.groups?.[index];
        if (group && groupsShown.on && !filter && state === undefined) {
          if (groupsShown.gaps && place > 0) lists[0]!.addChild({ render: () => [""], invalidate: () => undefined });
          lists[0]!.addChild(new Text(color("dim", group), 1, 0));
        }
        const toggle = options.toggles?.[index];
        lists[0]!.addChild(line(items[index]!, top + place === selected, toggle !== undefined ? toggle : batching && !options.switches?.[index] ? isTicked(index) : undefined, index, undefined, leadsOn({ item: index }), top + place === waitingRow()));
      });
      if (filter && !shown.length) lists[0]!.addChild(new Text(color("dim", `  ${keys.noMatch}`), 1, 0));
      // Where the cursor is in a long list: drawn by itself at the right, above the actions, not as a row.
      // Where the cursor is in a long list; on the actions it is in none, so nothing is said.
      cursorAt = shown.length > visible && selected < shown.length ? keys.position(Math.max(selected, 0) + 1, shown.length) : undefined;
      const after = all.slice(shown.length);
      const waited = waitingRow();
      // Tab goes from block to block; said only where there is another to go to.
      const starts = blockStarts(all);
      const to = starts.length > 1 || (starts.length === 1 && selected < 0) ? nextBlock(starts, selected, 1) : undefined;
      const landing = to === undefined ? undefined : all[to];
      // Where Tab goes, by the name of the row it lands on when that is the one action, or one of several blocks: "actions" alone was not read as a way to reach them. Its box, if it
      // has one, is left out; a name too long for the line gives way to "actions", and so does one that says it.
      // An action already named for going somewhere ("Go to…") would be said twice.
      const named = landing && "action" in landing && (after.length === 1 || starts.length > (shown.length ? 2 : 1)) ? labelOf(landing).replace(/^\[[x -]\] /, "").replace(/…$/, "") : undefined;
      const one = named !== undefined && !named.toLowerCase().startsWith(keys.toOne("").trim().toLowerCase()) ? named : undefined;
      const toActions = rawKeyHint("tab", keys.toActions);
      const jump = to !== undefined ? [to < shown.length ? rawKeyHint("tab", keys.toList) : one !== undefined ? [rawKeyHint("tab", keys.toOne(one)), toActions] as const : toActions] : [];
      const row = selected >= 0 ? all[selected] : undefined;
      const item = row && "item" in row ? row.item : undefined;
      const switching = isSwitch(row);
      const canRemove = item !== undefined && options.removable?.[item] === true && !searching;
      const idle = item !== undefined && options.idle?.[item] === true;
      const canPlay = item !== undefined && options.playable?.[item] === true && !searching;
      const page = scrolling ? [keyHint("tui.select.pageDown", keys.scroll)] : [];
      const space = switching ? [rawKeyHint("space", keys.toggle)] : batching && item !== undefined ? [rawKeyHint("space", keys.tick)] : [];
      const opening = leadsOn(row);
      const nextTab = tabs().length ? [rawKeyHint("`", keys.switchTab)] : [];
      // While a search is open ` is a character.
      const switchTab = searching ? [] : nextTab;
      const choosing = reading ? [...(scrolling ? [rawKeyHint("↑↓", keys.scroll)] : []), ...switchTab] : [rawKeyHint("↑↓", keys.navigate), ...jump, ...switchTab, ...((switching && !turnsApart(row)) || idle ? [] : [opening && !searching ? rawKeyHint(either(keyText("tui.select.confirm"), "→"), keys.open) : keyHint("tui.select.confirm", opening ? keys.open : keys.select)]), ...space, ...(canPlay ? [rawKeyHint("p", keys.play)] : []), ...(canRemove ? [rawKeyHint("d", keys.remove)] : []), ...(reading ? [] : page)];
      const leaving = searching ? keyHint("tui.select.cancel", keys.closeSearch)
        : options.question ? rawKeyHint(either("←", keyText("tui.select.cancel")), keys.back)
        : keyHint("tui.select.cancel", options.inside ? keys.firstPage : keys.close);
      // Said here, not in the field: an input method's text would cover it, and nothing tells this view it has begun.
      // A search not open yet is said in its own line, where it opens; an open one that is empty, here.
      const typing = searching && items.length && !filter ? [color("muted", keys.type)] : [];
      // Back one list: said where it is not the same as Esc.
      const quitting = !searching && options.inside ? [rawKeyHint("←", options.back ?? keys.back)] : [];
      hint.set(options.busy ? [...nextTab, keyHint("tui.select.cancel", keys.stop)] : editing !== undefined ? [keyHint("tui.select.confirm", keys.submit), keyHint("tui.select.cancel", keys.cancel)] : nudged ? color("warning", nudged) : [...typing, ...choosing, ...quitting, leaving]);
      status.clear();
      const said = options.live?.status?.() ?? [];
      if (said.length) status.addChild(new Text(said.map((line) => color("accent", line)).join("\n"), 1, 0));
      if (heard.length) status.addChild(new Text(heard.map((one) => color(one.type === "warning" ? "warning" : one.type === "error" ? "error" : "accent", one.message)).join("\n"), 1, 0));
      lists[1]!.clear();
      after.forEach((row, place) => {
        if (blocksApart && startsBlock(after, place)) lists[1]!.addChild({ render: () => [""], invalidate: () => undefined });
        const hidden = "batch" in row ? chosen().filter((index) => !shown.includes(index)).length : 0;
        if ("action" in row && row.action === editing) {
          field.focused = view.focused;
          lists[1]!.addChild({ render: (width: number) => [` ${color("accent", "→ ")}${field.render(Math.max(1, width - 4))[0] ?? ""}`], invalidate: () => undefined });
          return;
        }
        lists[1]!.addChild(line(`${labelOf(row)}${hidden ? keys.hidden(hidden, filter !== "", state !== undefined) : ""}`, shown.length + place === selected, undefined, undefined, "batch" in row && why(row.batch) !== undefined, leadsOn(row), shown.length + place === waited));
      });
    };
    // Where the cursor starts: on the row opened last, by what it is where the page says, else by its place.
    const from = options.selected;
    if (from && "key" in from) { const at = shown.findIndex((index) => itemKeys[index] === from.key); if (at !== -1) selected = at; }
    else if (from && "item" in from && shown.length) selected = Math.min(from.item, shown.length - 1);
    else if (from && "action" in from) { const at = rows().findIndex((row) => "action" in row && row.action === from.action); if (at !== -1) selected = at; }
    // Back from what an action for the ticked ones opened, on that action (Enter then opened the first item).
    else if (from && "batch" in from) { const at = rows().findIndex((row) => "batch" in row && row.batch === from.batch); if (at !== -1) selected = at; }
    /** `key`: the item the cursor was on, when the items were just given anew; then it is found by its key. */
    const narrow = (key?: string) => {
      const keep = selected >= 0 ? rows()[selected] : undefined;
      const at = selected;
      shown = matching();
      // The cursor stays on the row it was on, an item, an action or an action for the ticked ones, when it is still
      // there (drawn again by its page, it went back to the first item).
      const same = (row: Row) => (keep && "item" in keep ? "item" in row && (key !== undefined ? itemKeys[row.item] === key : row.item === keep.item) : keep && "action" in keep ? "action" in row && row.action === keep.action : keep && "batch" in keep ? "batch" in row && row.batch === keep.batch : false);
      const place = rows().findIndex(same);
      // A search moves the cursor among the items only: nothing found, it is on no row, and never on what acts on the
      // ticked ones.
      selected = place !== -1 ? place : filter && !shown.length ? -1 : key !== undefined ? Math.min(at, Math.max(0, shown.length - 1)) : 0;
    };
    draw();
    /** Moves the text; true when it did. */
    const scrollBy = (lines: number) => { const was = offset; offset = Math.max(0, Math.min(offset + lines, textLines - inView)); return offset !== was; };
    /** How many lines the text has, as last drawn. */
    let textLines = 0;
    /** Whether there is a list to go back to. */
    const leadsBack = options.inside === true || options.question === true;
    /** The keys' lines as the frame drew them last. */
    let footKeys: readonly string[] = [];
    const view = {
      focused: false,
      dispose: end,
      render: (width: number) => {
        const room = screenRoom(tui);
        const border = borderOf(width);
        // Loader's first line is a blank one of its own.
        const middle = body ? bodyText.render(width) : [];
        // Not a part of the text: it does not scroll away with it.
        const waits = loader && waitingRow() === undefined ? loader.render(width).slice(1) : [];
        waitLine = waits[0];
        textLines = middle.length;
        const position = (first: number, last: number, total: number) => ` ${color("muted", keys.lines(first, last, total))}`;
        // Rows in groups take the blank lines of the page, so that they fit a 24-line screen with their headings.
        const grouped = options.groups?.some(Boolean) === true;
        let dense = false;
        const header = options.header ? options.header(width).map((line) => truncateToWidth(line, width)) : [];
        const tabbed = tabLine(width);
        const topOf = () => [...border, ...(dense ? [] : [""]), ...titleText.render(width), ...(tabbed.length ? [...(dense ? [] : [""]), ...tabbed] : []), ...(header.length ? [...(dense ? [] : [""]), ...header] : []), ...(middle.length ? [""] : [])];
        let top = topOf();
        /** The part under the text, with `most` lines of help under the items. */
        const bottom = (most: number) => {
          aboutLines = most;
          tight = dense;
          draw();
          input.focused = view.focused;
          const field = options.search && (items.length || filter) ? (filter ? input.render(width - 1).map((line) => ` ${line}`) : [searching ? ` ${color("muted", "> ")}${view.focused ? CURSOR_MARKER : ""}` : ` ${color("muted", keys.press)} ${rawKeyHint("/", keys.search)}`]) : [];
          const over = [...field, ...stateLine(width)];
          if (over.length && !dense) over.push("");
          const listed = lists[0]!.render(width);
          const below = lists[1]!.render(width);
          const where = cursorAt === undefined ? undefined : color("muted", cursorAt);
          // The line between the items and the actions holds it; with no actions it has a line of its own.
          const gap = where !== undefined ? [truncateToWidth(`${" ".repeat(Math.max(0, width - 1 - visibleWidth(where)))}${where}`, width)] : listed.length && below.length ? [""] : [];
          const told = status.render(width);
          const said = [...told, ...(told.length ? [""] : [])];
          toldMost = Math.max(toldMost, said.length);
          footKeys = hint.render(width);
          // The help is under the items; on a page with actions only, under the actions.
          return [...(!dense && waits.length && !middle.length ? [""] : []), ...waits, ...(!dense && (listed.length || over.length || below.length) ? [""] : []), ...over, ...listed, ...(listed.length ? [...about.render(width), ...gap, ...below] : [...below, ...about.render(width)]), ...(dense ? [] : [""]), ...said, ...Array(toldMost - said.length).fill(""), ...footKeys, ...(dense ? [] : [""]), ...border];
        };
        let foot: string[] = [];
        // A list in groups is a page of settings, shown whole where the screen has room; a long list scrolls.
        visible = grouped ? Math.max(VISIBLE, shown.length) : VISIBLE;
        // The help gives way first, then the headings of groups, then items.
        groupsShown.on = true;
        groupsShown.gaps = true;
        blocksApart = true;
        // What every step below counts for the text, one measure for all (one step counted the whole text,
        // another what it scrolls in, and a help was cut on a page that had room for it): its lines when it has no more than
        // the fewest a scrolling text shows; more, it scrolls in those and a line that says where. The frame gives it the rest.
        const textNeeds = middle.length > LEAST ? LEAST + 1 : middle.length;
        // The blank lines of the page and between groups go first, on a screen that cannot have them (in a list
        // without groups too; Pi's footer of three lines leaves a 24-line screen nineteen).
        const over = top.length + textNeeds + bottom(Infinity).length > room;
        if (over) groupsShown.gaps = false;
        if (over) { dense = true; top = topOf(); }
        if (options.helpFirst) while (top.length + textNeeds + bottom(Infinity).length > room && visible > 3 && shown.length > 3) visible -= 1;
        for (const most of options.helpFirst ? [Infinity, 2, 1, 0] : [Infinity, 2, 0]) { foot = bottom(most); if (top.length + textNeeds + foot.length <= room) break; }
        if (top.length + textNeeds + foot.length > room) { groupsShown.on = false; foot = bottom(0); }
        while (top.length + textNeeds + foot.length > room && visible > 3 && shown.length > 3) { visible -= 1; foot = bottom(0); }
        scrolling = top.length + middle.length + foot.length > room;
        foot = bottom(aboutLines);
        let fitted = frame(top, middle, foot, room, offset, position);
        // Shown whole after all: no key to scroll, drawn again without it.
        if (scrolling && fitted.shown >= fitted.total) { scrolling = false; foot = bottom(aboutLines); fitted = frame(top, middle, foot, room, offset, position); }
        // The blank lines between blocks of actions go before the page is cut down to the rows around the cursor.
        if (fitted.lines.length > room && options.actionApart?.some(Boolean)) { blocksApart = false; foot = bottom(aboutLines); fitted = frame(top, middle, foot, room, offset, position); }
        offset = fitted.offset;
        inView = fitted.shown;
        if (fitted.lines.length <= room) return fitted.lines;
        // Rows alone do not fit: the part around the chosen one, the keys last. While it waits, around the line that says so.
        // The keys may hold an arrow of their own.
        const drawnKeys = new Set(footKeys);
        const waiting = options.busy && waitLine !== undefined ? fitted.lines.indexOf(waitLine) : -1;
        const at = waiting !== -1 ? waiting : Math.max(0, fitted.lines.map((text) => !drawnKeys.has(text) && text.includes("→ ")).lastIndexOf(true));
        const from = Math.max(0, Math.min(at - 1, fitted.lines.length - room));
        const keyLines = hint.render(width);
        // The keys once, last: what is cut is above them. The keys drawn in the frame may read otherwise by now.
        const rest = fitted.lines.filter((line) => !drawnKeys.has(line) && !/^(\x1b\[[0-9;]*m)*─/.test(line));
        return [...rest.slice(Math.min(from, Math.max(0, rest.length - (room - keyLines.length))), Math.min(from, Math.max(0, rest.length - (room - keyLines.length))) + room - keyLines.length), ...keyLines];
      },
      invalidate: () => { titleText.invalidate(); bodyText.invalidate(); lists[0]!.invalidate(); lists[1]!.invalidate(); hint.invalidate(); input.invalidate(); },
      /** The wheel moves the text when it scrolls, else the cursor. */
      handleMouse(event: Wheel) {
        if (event.type !== "wheel" || !event.wheelDelta) return undefined;
        if (scrolling) return { handled: true, render: scrollBy(event.wheelDelta < 0 ? -1 : 1) };
        if (reading || nothingFound()) return undefined;
        const was = selected;
        selected = Math.max(0, Math.min(rows().length - 1, selected + (event.wheelDelta < 0 ? -1 : 1)));
        return { handled: true, render: selected !== was };
      },
      handleInput(data: string) {
        const bindings = getKeybindings();
        // What was said stays until the next key.
        if (heard.length) { heard = []; draw(); tui.requestRender(); }
        /** A letter as typed: a terminal that speaks the Kitty keyboard protocol may send it as a code. */
        const typed = decodeKittyPrintable(data) ?? data;
        // A row being typed in takes every key: Enter gives what was typed, Esc puts the row back.
        if (editing !== undefined) {
          if (bindings.matches(data, "tui.select.cancel")) editing = undefined;
          else if (bindings.matches(data, "tui.select.confirm") || data === "\n") {
            const text = field.getValue().trim();
            if (text) return done({ action: editing, text });
            return;
          } else field.handleInput(data);
          draw(); tui.requestRender();
          return;
        }
        const all = rows();
        // The next tab, round the end. A Chinese input method types · with the key of `.
        const nextTab = () => {
          if (!(typed === "`" || typed === "·") || !tabs().length) return false;
          const now = tabs();
          const row = selected >= 0 ? all[selected] : undefined;
          done({ tab: now[(Math.max(0, now.findIndex((one) => one.id === options.tab)) + 1) % now.length]!.id, ...(row ? { at: "item" in row ? { key: itemKeys[row.item]! } : row } : {}) });
          return true;
        };
        // While it waits nothing is typed or chosen: it stops, or goes to the next tab.
        if (options.busy) {
          if (bindings.matches(data, "tui.select.cancel")) done({ stop: true });
          else nextTab();
          return;
        }
        // While a search is open ` is a character.
        if (!searching && nextTab()) return;
        if (reading) {
          // The arrows move it a line, the page keys a screen less one line, so nothing is skipped; ← goes back, Esc to the first list.
          if (bindings.matches(data, "tui.select.cancel")) return done(options.inside ? { quit: true } : undefined);
          if (matchesKey(data, "left")) { if (leadsBack) done(undefined); return; }
          const step = Math.max(1, inView - 1);
          if (bindings.matches(data, "tui.select.up")) scrollBy(-1);
          else if (bindings.matches(data, "tui.select.down")) scrollBy(1);
          else if (bindings.matches(data, "tui.select.pageUp")) scrollBy(-step);
          else if (bindings.matches(data, "tui.select.pageDown")) scrollBy(step);
          else return;
          tui.requestRender();
          return;
        }
        nudged = undefined;
        if (matchesKey(data, "tab") || matchesKey(data, "shift+tab")) {
          const starts = blockStarts(all);
          if (!starts.length || (starts.length === 1 && selected >= 0)) return;
          if (selected >= 0 && selected < shown.length) left = selected;
          const to = nextBlock(starts, selected, matchesKey(data, "tab") ? 1 : -1);
          // Among the items, back to the one it left.
          selected = to < shown.length ? Math.min(left, shown.length - 1) : to;
        } else if (nothingFound() && (bindings.matches(data, "tui.select.up") || bindings.matches(data, "tui.select.down"))) return;
        else if (bindings.matches(data, "tui.select.up") || (!searching && typed === "k")) selected = Math.max(0, selected - 1);
        else if (bindings.matches(data, "tui.select.down") || (!searching && typed === "j")) selected = Math.min(all.length - 1, selected + 1);
        // The page keys move the text when it scrolls; else a page at a time among the items; the actions are a Tab away.
        else if (bindings.matches(data, "tui.select.pageDown") && scrolling) scrollBy(Math.max(1, inView - 1));
        else if (bindings.matches(data, "tui.select.pageUp") && scrolling) scrollBy(-Math.max(1, inView - 1));
        else if (bindings.matches(data, "tui.select.pageDown") && selected < shown.length) selected = Math.min(shown.length - 1, selected + visible);
        else if (bindings.matches(data, "tui.select.pageUp") && selected < shown.length) selected = Math.max(0, selected - visible);
        else if (!searching && matchesKey(data, "left")) { if (leadsBack) done(undefined); return; }
        else if (!searching && matchesKey(data, "right") && !leadsOn(all[selected])) return;
        else if (bindings.matches(data, "tui.select.confirm") || data === "\n" || (!searching && matchesKey(data, "right"))) {
          const row = selected >= 0 ? all[selected] : undefined;
          if (!row || ("item" in row && options.idle?.[row.item] === true)) return;
          // Nothing ticked yet, or nothing for it to act on: it says why, and the list stays as it is.
          if ("batch" in row && why(row.batch) !== undefined) nudged = why(row.batch);
          else if ("action" in row && options.actionTyped?.[row.action] !== undefined) { editing = row.action; field = fieldOf(options.actionTyped[row.action]!); }
          else return done("batch" in row ? { batch: row.batch, chosen: chosen(), keys: chosen().map((index) => itemKeys[index]!) } : "item" in row ? { item: row.item, key: itemKeys[row.item]! } : row);
        } else if (bindings.matches(data, "tui.select.cancel")) {
          // An open search closes, with what was typed in it; then back to the first list, or out of it.
          if (!searching) return done(options.inside ? { quit: true } : undefined);
          searching = false;
          input.setValue(""); filter = ""; options.onFilter?.(""); narrow();
        } else if (typed === " " && selected >= 0 && (isSwitch(all[selected]) || (selected < shown.length && batching))) {
          const row = all[selected]!;
          const turn = turnsApart(row) ? { turn: true as const } : {};
          if ("action" in row) return done({ ...row, ...turn });
          if (!("item" in row)) return;
          const key = itemKeys[row.item]!;
          if (isSwitch(row)) return done({ item: row.item, key, ...turn });
          if (ticked.has(key)) ticked.delete(key); else ticked.add(key);
        } else if (typed === " " && selected >= shown.length) {
          // Among the actions, Space is for a switch: it does not go to the search, which would empty the list.
          return;
        } else if (!searching && typed === "/" && options.search && items.length) {
          searching = true;
        } else if (!searching && typed === "f" && states().length) {
          const order = [undefined, ...states()];
          state = order[(order.indexOf(state) + 1) % order.length];
          options.onState?.(state);
          narrow();
        } else if (typed === "d" && !searching && selected >= 0) {
          const row = all[selected];
          if (!row || !("item" in row) || options.removable?.[row.item] !== true) return;
          return done({ remove: itemKeys[row.item]! });
        } else if (typed === "p" && !searching && selected >= 0) {
          const row = all[selected];
          if (!row || !("item" in row) || options.playable?.[row.item] !== true) return;
          options.onPlay?.(itemKeys[row.item]!);
          return;
        } else if (searching && (items.length || filter)) {
          input.handleInput(data);
          if (input.getValue() === filter) return;
          filter = input.getValue();
          options.onFilter?.(filter);
          narrow();
        } else return;
        draw();
        tui.requestRender();
      },
    };
    return view;
  };
  /** What it shows, in the order Pi's own dialog would, how many of them are items, and what each item is: for whatever drives it without a screen. */
  factory.list = { title, options: [...initial, ...initialActions], items: initial.length, keys: [...itemKeys], removable: initial.map((_, index) => options.removable?.[index] === true) };
  if (options.signal?.aborted) return Promise.resolve(undefined);
  return (ui as CustomUi).custom<Picked>(factory);
}
