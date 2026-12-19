/**
 * A list in the terminal, drawn like Pi's own selector: what is listed, a blank line, then
 * what can be done. There is no Back row: `b` goes back one list and Esc to the first, and the keys say so. A list may let the
 * user tick several items with Space and act on them at once, and may be narrowed by typing. Like the other views,
 * this file may import UI modules; its callers do not.
 *
 * It never draws more lines than the screen has room for (`frame.ts`): the title, the rows and the keys stay, and the text
 * between them scrolls. What is picked is told by its place.
 */
import { DynamicBorder, keyHint, rawKeyHint } from "@earendil-works/pi-coding-agent";
import { Container, CURSOR_MARKER, decodeKittyPrintable, getKeybindings, Input, matchesKey, Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { words } from "./copy.ts";
import { onStop } from "./stop.ts";
import { frame, LEAST, roomOf as screenRoom } from "./frame.ts";
import type { CustomUi as Custom, Keys, Theme } from "./terminal.ts";
import { said as saidBefore } from "./screen.ts";

/**
 * An action for the ticked items, as they are now: its words, which may count them, and why it cannot be used for them,
 * such as one with nothing among them to act on. One that cannot is dimmed, and Enter on it says why
 * and keeps the list; Pi's own dialog does not offer it.
 */
export interface BatchChoice { label: string; unusable?: string }

export interface ListOptions {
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
   * Until then the letters are keys of their own (`j`, `k`, `b`, `d`, `f`, `p`).
   */
  search?: boolean;
  /**
   * A list opened from another on its page: `b` goes back one list, and Esc back to the first one, as `{ quit: true }`.
   * On a first list (without it) both close it.
   */
  inside?: boolean;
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
    on(update: () => void): () => void;
  };
  /** For each item that switches something on or off, whether it is on: drawn as a box; Space or Enter picks it. */
  toggles?: readonly (boolean | undefined)[];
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
  actionToggles?: readonly (boolean | undefined)[];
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
  /** What `b` does here, in the keys, where it is not going back one page (one folder, say). */
  back?: string;
  /** How an item is drawn, with the theme's colors (what was blocked stands out). Searching and picking use the label as it is. */
  style?: (item: string, paint: (color: string, text: string) => string) => string;
  /** Lines under the title for the page's width, drawn again on every frame (a live preview). */
  header?: (width: number) => readonly string[];
  /** Stops what asked, such as the turn the first-run guide asks in: the list closes as Esc closes it. */
  signal?: AbortSignal;
}
/**
 * What was picked, by its place (a row is not known by its words, which two may share): an
 * item of `items`, an action of `actions`, or an action for the ticked items, with which ones by their place in `items`.
 */
export type Picked = { item: number; key: string } | { remove: string } | { action: number } | { batch: number; chosen: number[]; keys: string[] } | { quit: true } | undefined;

/** How many items show at once at most. The actions always show. */
const VISIBLE = 10;
/** Pi's wheel, as a view is told of it. */
interface Wheel { type: string; wheelDelta?: number }
type Screen = { requestRender(): void; terminal?: { rows?: number } };
type CustomUi = Custom<Screen>;
type Factory = ((tui: Screen, theme: Theme, keybindings: Keys, done: (result: Picked) => void) => unknown) & { list?: { title: string; options: string[]; items: number; keys: string[]; removable: boolean[] } };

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
    const done = (result: Picked) => { stop?.(); listening(); finished(result); };
    listening = onStop(options.signal, () => done(undefined));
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
    /** The item the cursor left for the actions, to come back to. */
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
    /** Whether a row turns something on or off, wherever it stands: Space does that, as Enter does. */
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
    const lists = [new Container(), new Container()];
    const status = new Container();
    const hint = keyLine();
    const titleText = new Text(color("accent", bold(heading)), 1, 0);
    const bodyText = new Text(color("text", body), 1, 0);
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
    const roomOf = (width: number) => width - 4 - (batching ? 4 : 0) - (options.opens?.some(Boolean) ? 3 : 0);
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
    /** Whether a row leads on. */
    const leadsOn = (row: Row | undefined) => row !== undefined && ("item" in row && options.opens?.[row.item] === false ? false : labelOf(row).endsWith("…") || ("item" in row ? options.opens?.[row.item] === true : "action" in row ? options.actionOpens?.[row.action] === true : false));
    const line = (label: string, chosen: boolean, box?: boolean, item?: number, dim?: boolean, opens = false) => {
      // The chosen row is drawn in one color, all of it: a color inside it would end the row's own.
      const pair = item === undefined ? undefined : options.columns?.[item];
      const render = (width: number) => {
        // A label of several lines, such as a here-document, is shown on one; the label itself is kept.
        const plain = pair ? setting(pair, width) : label.replace(/\s*[\r\n]+\s*/g, " ⏎ ").replace(opens ? /…$/ : /$^/, "");
        const flat = item !== undefined && !chosen && options.style ? options.style(plain, color) : plain;
        // A setting among items that can be ticked has no box, only its room: its value stays in the column of the others'.
        const marked = box === undefined ? (batching && item !== undefined && options.switches?.[item] ? `    ${flat}` : flat) : `${box ? "[x]" : "[ ]"} ${flat}`;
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
        lists[0]!.addChild(line(items[index]!, top + place === selected, toggle !== undefined ? toggle : batching && !options.switches?.[index] ? isTicked(index) : undefined, index, undefined, leadsOn({ item: index })));
      });
      if (filter && !shown.length) lists[0]!.addChild(new Text(color("dim", `  ${keys.noMatch}`), 1, 0));
      // Where the cursor is in a long list: drawn by itself at the right, above the actions, not as a row.
      // Where the cursor is in a long list; on the actions it is in none, so nothing is said.
      cursorAt = shown.length > visible && selected < shown.length ? keys.position(Math.max(selected, 0) + 1, shown.length) : undefined;
      const after = all.slice(shown.length);
      // Tab goes between the items and the actions; said only where there are both.
      const onActions = selected >= shown.length;
      // Where Tab goes, by name when it is one action: "actions" alone was not read as a way to reach them. Its box, if it
      // has one, is left out; a name too long for the line gives way to "actions", and so does one that says it.
      // An action already named for going somewhere ("Go to…") would be said twice.
      const named = after.length === 1 && "action" in after[0]! ? labelOf(after[0]!).replace(/^\[[x ]\] /, "").replace(/…$/, "") : undefined;
      const one = named !== undefined && !named.toLowerCase().startsWith(keys.toOne("").trim().toLowerCase()) ? named : undefined;
      const toActions = rawKeyHint("tab", keys.toActions);
      const jump = after.length && (shown.length || nothingFound()) ? [onActions ? rawKeyHint("tab", keys.toList) : one !== undefined ? [rawKeyHint("tab", keys.toOne(one)), toActions] as const : toActions] : [];
      const row = selected >= 0 ? all[selected] : undefined;
      const item = row && "item" in row ? row.item : undefined;
      const switching = isSwitch(row);
      const canRemove = item !== undefined && options.removable?.[item] === true && !searching;
      const idle = item !== undefined && options.idle?.[item] === true;
      const canPlay = item !== undefined && options.playable?.[item] === true && !searching;
      const page = scrolling ? [keyHint("tui.select.pageDown", keys.scroll)] : [];
      const space = switching ? [rawKeyHint("space", keys.toggle)] : batching && item !== undefined ? [rawKeyHint("space", keys.tick)] : [];
      const opening = leadsOn(row);
      const choosing = reading ? (scrolling ? [rawKeyHint("↑↓", keys.scroll)] : []) : [rawKeyHint("↑↓", keys.navigate), ...jump, ...(switching || idle ? [] : [keyHint("tui.select.confirm", opening ? keys.open : keys.select)]), ...space, ...(canPlay ? [rawKeyHint("p", keys.play)] : []), ...(canRemove ? [rawKeyHint("d", keys.remove)] : []), ...(reading ? [] : page)];
      const leaving = searching ? keys.closeSearch : options.inside ? keys.firstPage : keys.back;
      // Said here, not in the field: an input method's text would cover it, and nothing tells this view it has begun.
      // A search not open yet is said in its own line, where it opens; an open one that is empty, here.
      const typing = searching && items.length && !filter ? [color("muted", keys.type)] : [];
      // Back one list: said where it is not the same as Esc.
      const quitting = !searching && options.inside ? [rawKeyHint("b", options.back ?? keys.back)] : [];
      hint.set(nudged ? color("warning", nudged) : [...typing, ...choosing, ...quitting, keyHint("tui.select.cancel", leaving)]);
      status.clear();
      const said = options.live?.status?.() ?? [];
      if (said.length) status.addChild(new Text(said.map((line) => color("accent", line)).join("\n"), 1, 0));
      if (heard.length) status.addChild(new Text(heard.map((one) => color(one.type === "warning" ? "warning" : one.type === "error" ? "error" : "accent", one.message)).join("\n"), 1, 0));
      lists[1]!.clear();
      after.forEach((row, place) => {
        const hidden = "batch" in row ? chosen().filter((index) => !shown.includes(index)).length : 0;
        lists[1]!.addChild(line(`${labelOf(row)}${hidden ? keys.hidden(hidden, filter !== "", state !== undefined) : ""}`, shown.length + place === selected, undefined, undefined, "batch" in row && why(row.batch) !== undefined, leadsOn(row)));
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
    /** The keys' lines as the frame drew them last. */
    let footKeys: readonly string[] = [];
    const view = {
      focused: false,
      render: (width: number) => {
        const room = screenRoom(tui);
        const border = borderOf(width);
        const middle = body ? bodyText.render(width) : [];
        textLines = middle.length;
        const position = (first: number, last: number, total: number) => ` ${color("muted", keys.lines(first, last, total))}`;
        // Rows in groups take the blank lines of the page, so that they fit a 24-line screen with their headings.
        const grouped = options.groups?.some(Boolean) === true;
        let dense = false;
        const header = options.header ? options.header(width).map((line) => truncateToWidth(line, width)) : [];
        const topOf = () => [...border, ...(dense ? [] : [""]), ...titleText.render(width), ...(header.length ? [...(dense ? [] : [""]), ...header] : []), ...(body ? [""] : [])];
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
          return [...(!dense && (listed.length || over.length || below.length) ? [""] : []), ...over, ...listed, ...(listed.length ? [...about.render(width), ...gap, ...below] : [...below, ...about.render(width)]), ...(dense ? [] : [""]), ...said, ...Array(toldMost - said.length).fill(""), ...hint.render(width), ...(dense ? [] : [""]), ...border];
        };
        let foot: string[] = [];
        // A list in groups is a page of settings, shown whole where the screen has room; a long list scrolls.
        visible = grouped ? Math.max(VISIBLE, shown.length) : VISIBLE;
        // The help gives way first, then the headings of groups, then items.
        groupsShown.on = true;
        groupsShown.gaps = true;
        // What every step below counts for the text, one measure for all (one step counted the whole text,
        // another what it scrolls in, and a help was cut on a page that had room for it): its lines when it has no more than
        // the fewest a scrolling text shows; more, it scrolls in those and a line that says where. The frame gives it the rest.
        const textNeeds = middle.length > LEAST ? LEAST + 1 : middle.length;
        // The blank lines of the page and between groups go first, on a screen that cannot have them (in a list
        // without groups too; Pi's footer of three lines leaves a 24-line screen nineteen).
        if (top.length + textNeeds + bottom(Infinity).length > room) { groupsShown.gaps = false; dense = true; top = topOf(); }
        if (options.helpFirst) while (top.length + textNeeds + bottom(Infinity).length > room && visible > 3 && shown.length > 3) visible -= 1;
        for (const most of options.helpFirst ? [Infinity, 2, 1, 0] : [Infinity, 2, 0]) { foot = bottom(most); if (top.length + textNeeds + foot.length <= room) break; }
        if (top.length + textNeeds + foot.length > room) { groupsShown.on = false; foot = bottom(0); }
        while (top.length + textNeeds + foot.length > room && visible > 3 && shown.length > 3) { visible -= 1; foot = bottom(0); }
        scrolling = top.length + middle.length + foot.length > room;
        foot = bottom(aboutLines);
        let fitted = frame(top, middle, foot, room, offset, position);
        // Shown whole after all: no key to scroll, drawn again without it.
        if (scrolling && fitted.shown >= fitted.total) { scrolling = false; foot = bottom(aboutLines); fitted = frame(top, middle, foot, room, offset, position); }
        offset = fitted.offset;
        inView = fitted.shown;
        if (fitted.lines.length <= room) return fitted.lines;
        // Rows alone do not fit: the part around the chosen one, the keys last.
        const at = Math.max(0, fitted.lines.map((text) => text.includes("→ ")).lastIndexOf(true));
        const from = Math.max(0, Math.min(at - 1, fitted.lines.length - room));
        const keyLines = hint.render(width);
        // The keys once, last: what is cut is above them. The keys drawn in the frame may read otherwise by now.
        const drawnKeys = new Set(footKeys);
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
        if (reading) {
          // The arrows move it a line, the page keys a screen less one line, so nothing is skipped; b goes back, Esc to the first list.
          if (bindings.matches(data, "tui.select.cancel")) return done(options.inside ? { quit: true } : undefined);
          if (typed === "b") return done(undefined);
          const step = Math.max(1, inView - 1);
          if (bindings.matches(data, "tui.select.up")) scrollBy(-1);
          else if (bindings.matches(data, "tui.select.down")) scrollBy(1);
          else if (bindings.matches(data, "tui.select.pageUp")) scrollBy(-step);
          else if (bindings.matches(data, "tui.select.pageDown")) scrollBy(step);
          else return;
          tui.requestRender();
          return;
        }
        const all = rows();
        nudged = undefined;
        if (matchesKey(data, "tab") || matchesKey(data, "shift+tab")) {
          if (nothingFound()) { selected = shown.length; draw(); tui.requestRender(); return; }
          if (!shown.length || all.length === shown.length) return;
          if (selected < shown.length) { left = selected; selected = shown.length; } else selected = Math.min(left, shown.length - 1);
        } else if (nothingFound() && (bindings.matches(data, "tui.select.up") || bindings.matches(data, "tui.select.down"))) return;
        else if (bindings.matches(data, "tui.select.up") || (!searching && typed === "k")) selected = Math.max(0, selected - 1);
        else if (bindings.matches(data, "tui.select.down") || (!searching && typed === "j")) selected = Math.min(all.length - 1, selected + 1);
        // The page keys move the text when it scrolls; else a page at a time among the items; the actions are a Tab away.
        else if (bindings.matches(data, "tui.select.pageDown") && scrolling) scrollBy(Math.max(1, inView - 1));
        else if (bindings.matches(data, "tui.select.pageUp") && scrolling) scrollBy(-Math.max(1, inView - 1));
        else if (bindings.matches(data, "tui.select.pageDown") && selected < shown.length) selected = Math.min(shown.length - 1, selected + visible);
        else if (bindings.matches(data, "tui.select.pageUp") && selected < shown.length) selected = Math.max(0, selected - visible);
        else if (bindings.matches(data, "tui.select.confirm") || data === "\n") {
          const row = selected >= 0 ? all[selected] : undefined;
          if (!row || ("item" in row && options.idle?.[row.item] === true)) return;
          // Nothing ticked yet, or nothing for it to act on: it says why, and the list stays as it is.
          if ("batch" in row && why(row.batch) !== undefined) nudged = why(row.batch);
          else return done("batch" in row ? { batch: row.batch, chosen: chosen(), keys: chosen().map((index) => itemKeys[index]!) } : "item" in row ? { item: row.item, key: itemKeys[row.item]! } : row);
        } else if (bindings.matches(data, "tui.select.cancel")) {
          // An open search closes, with what was typed in it; then back to the first list, or out of it.
          if (!searching) return done(options.inside ? { quit: true } : undefined);
          searching = false;
          input.setValue(""); filter = ""; options.onFilter?.(""); narrow();
        } else if (typed === " " && selected >= 0 && (isSwitch(all[selected]) || (selected < shown.length && batching))) {
          const row = all[selected]!;
          if ("action" in row) return done(row);
          if (!("item" in row)) return;
          const key = itemKeys[row.item]!;
          if (isSwitch(row)) return done({ item: row.item, key });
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
        } else if (!searching && typed === "b") {
          return done(undefined);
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
