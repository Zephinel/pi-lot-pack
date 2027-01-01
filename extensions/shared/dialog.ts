/**
 * The one way a page shows something and acts on the answer. A page only says how what is kept
 * reads as options, from what was read just before; each option carries what choosing it does, made from what it shows
 * (as Gemini CLI's confirmations carry their `onConfirm`). Before an answer is acted on, the page is read again: an
 * option that reads otherwise by then, or is gone, is not acted on; the page shows it as it is now, and says that it
 * changed. What an option writes is compared once more by the stores, with the files read again right before they are
 * written, against what was read for it (`seen`); a store that finds it changed is answered the same way.
 *
 * In the terminal a list is drawn by `list-view.ts`; elsewhere, Pi's own dialog
 * shows every option in order. Either way an option is known by its id, from its data, never by its words or place.
 */
import { words } from "./copy.ts";
import { hold } from "./screen.ts";
import type { BatchChoice, ListOptions, Picked, Tab, Toggle } from "./list-view.ts";

/**
 * What an act came to: done (nothing), refused by a store as changed since shown, or the page is to be left. `again`: a
 * question is to be shown as it is now, as after `changed`, and the act has said why itself.
 */
export type Acted = void | "changed" | "leave" | "again";

export interface Option {
  /** What it is, from its data: the same however it reads. A fixed answer may be known by its words. */
  id: string;
  label: string;
  /** What choosing it does, made from what was shown. None: a line that only says something. */
  act?: () => Promise<Acted> | Acted;
  /** It opens a page or a question of its own, which reads what it shows anew: it is not compared before. */
  opens?: boolean;
  /**
   * In a question: once it is done, the question is asked again, as it is then. What it opens is left for the question,
   * and says so in its keys.
   */
  again?: true;
  /** It takes something away or switches it off: what it is about, gone by the answer, is as good as done. */
  removes?: true;
  /** For a setting in a list: its name and value, drawn in two columns. */
  column?: readonly [string, string];
  /** On the main page: what the row says it is set to. */
  value?: string;
  /** What the row is for, shown under the list while the cursor is on it. */
  description?: string;
  /** Something it switches on or off, and whether it is on now: choosing it switches it at once, and `act` does that. `some`:
   * it stands for several things, and only some of them are on; then `turn` says how to switch them all. */
  toggle?: Toggle;
  /**
   * In a list, switches a `toggle`: everything it stands for on, or off when all of it was on, never worked out by the
   * page. With an `act` too, which opens a page, Space does this and Enter opens; without one, both do this.
   */
  turn?: (on: boolean) => Promise<Acted> | Acted;
  /** An action that starts a block of its own: a blank line above it, and Tab stops there. */
  apart?: true;
  /** After a removal the cursor does not land here: Enter on it does something large at once. */
  avoidCursor?: true;
  /** A setting with on and off: no box, and Space turns it as Enter does. */
  onOff?: true;
  /** The heading of the group this row starts. */
  group?: string;
  /** Taking it away without a page of its own, from what the list read: the key for it in the terminal. */
  remove?: (seen: never) => Promise<Acted> | Acted;
  /** The state it is in, one of the page's `filter`. */
  state?: string;
  /**
   * An action that takes one short value, typed in its own row in the terminal's view: the example shown there, and
   * what to do with what was typed. `act` asks for it in Pi's own text box, where there is no such view.
   */
  typed?: { placeholder: string; done: (text: string) => Promise<Acted> | Acted };
  /** Something to hear, such as a sound, without choosing it: its key plays it, and the page stays as it is. */
  play?: () => void;
}

/** One thing to do with the ticked rows: its words for them, why it cannot be used for them, and what it does. */
export interface Batch {
  id: string;
  label: (rows: readonly Option[]) => string;
  unusable?: (rows: readonly Option[]) => string | undefined;
  /** Resolves to the ids of the rows it is done with, which are ticked no more; or `changed`. */
  act: (rows: readonly Option[]) => Promise<readonly string[] | "changed">;
  /** Rows it takes away: one gone by the answer is as good as done. */
  removes?: true;
}

/** What a page shows: its title and lines, what is listed, what can be done with it, and with what is ticked. */
export interface Shown {
  title: string;
  items?: readonly Option[];
  actions?: readonly Option[];
  /** On a short screen the rows scroll before the help gives way. */
  helpFirst?: boolean;
  batch?: readonly Batch[];
  /** `/` opens a search: typing then narrows the list. */
  search?: boolean;
  /** The states its items can be in, in the order to offer them: `f` shows only the items in one, then in the next. */
  filter?: readonly string[];
  /** How an item is drawn, with the theme's colors. */
  style?: ListOptions["style"];
  /** Lines about what just happened, drawn above the keys. */
  status?: readonly string[];
  /**
   * Lines drawn under the title for the width the page has, again on every frame: a live preview of what the page
   * changes (Super Footer's). They count in the page's height.
   */
  header?: (width: number) => readonly string[];
  /** What the page is reading meanwhile, said under its text with a turning mark (see `reading`, to show what was read). */
  waiting?: string;
  /**
   * What the page reads behind itself, for what this showing shows: when it ends, in the terminal's own view, the page
   * is read and shown again, the cursor where it is. A showing without it is not drawn again by a read it does not show.
   * Pi's own dialogs draw nothing again by themselves.
   */
  reading?: Promise<unknown>;
  /** The item the cursor starts on the first time, by its id. */
  cursor?: string;
  /** Set by `list`: the tabs of the page, and the one that this shows. */
  tabs?: readonly Tab[];
  tab?: string;
  /** Set by `list`: a page shown again after each choice, whose items that do nothing are its text. */
  list?: boolean;
}

/** What the pages read, and what they read it as, for what is chosen from it to be compared with. */
export interface Kept<Seen> {
  /** Reads again what may have changed outside: another window, the user's own hand. */
  fresh(): Promise<void>;
  /** What was read, to be given to the stores by what is chosen from it. */
  seen(): Seen;
}

export interface DialogContext {
  mode?: string;
  ui: {
    select(title: string, options: string[], opts?: { signal?: AbortSignal }): Promise<string | undefined>;
    notify(message: string, type?: "info" | "warning" | "error"): void;
    custom?: unknown;
  };
}

interface Options {
  /** Stops what asked: the dialog closes as Esc closes it. */
  signal?: AbortSignal;
  /** Told when what the page shows may have changed by itself; returns the way to stop. */
  live?: (update: () => void) => () => void;
  /** The main page: its rows read "name: value" in Pi's own dialog, which ends with Close. */
  main?: true;
  /** A list that ends with an action of its own, such as Done: no Back row in Pi's dialog, where Esc goes back. */
  noBack?: true;
  /** What ← does here, in the keys, where it is not going back one page (one folder, say). */
  back?: string;
}

/**
 * For a list: the tabs of its page, in order, from what was read. Asked at every reading, so it reads nothing large
 * itself. `tab`: the one it opens on, where not the first (a page just made, whose work is in another tab).
 */
interface ListPage<Seen> extends Options { tabs?: (seen: Seen) => readonly Tab[]; tab?: string }

/** What is known here of where something is opened from, and no page says. */
interface Showing extends Options {
  list: boolean;
  /** The first list, or a question: Esc closes it rather than going back to the first list. */
  root?: true;
  /** Not inside a list, or a question, and left for something that shows again: ← goes back to that, as Esc does. */
  returns?: true;
  /** What is typed in a list's search, and the state it shows only, kept between showings. */
  search?: { text: string; state?: string };
  /** The list waits for something: nothing on it can be chosen, and Esc stops what it waits for. */
  busy?: true;
  /** The option that it waits for, by its id: the wait is said on its row. */
  waitingOn?: string;
}

/** A setting's row in two columns: its name, given by the page, and what follows it; a row that does not start so stays as it is. */
export const asSetting = (name: string | undefined, label: string): readonly [string, string] | undefined =>
  (name && label.startsWith(`${name}: `) ? [name, label.slice(name.length + 2)] : undefined);

/**
 * The labels with none alike: the first of each keeps its words, and a repeat gets the lowest number that no row has,
 * so one that reads "x (2)" by itself keeps them and a second "x" becomes "x (3)".
 */
export function distinct(labels: readonly string[]): string[] {
  const first = new Set<string>();
  const repeated = labels.map((label) => { const again = first.has(label); first.add(label); return again; });
  const used = new Set(first);
  return labels.map((label, index) => {
    if (!repeated[index]) return label;
    let count = 2;
    while (used.has(words.page.again(label, count))) count++;
    const shown = words.page.again(label, count);
    used.add(shown);
    return shown;
  });
}

/**
 * In a list, an item that says something and does nothing is part of the page's text, not a row to choose. One that can
 * be removed does something: it is a row, on which Enter does nothing. In a question every item is an answer.
 */
const isNote = (shown: Shown, item: Option) => shown.list === true && !item.act && !item.turn && !item.remove;
const listedOf = (shown: Shown) => (shown.items ?? []).filter((item) => !isNote(shown, item));
const headingOf = (shown: Shown) => { const notes = (shown.items ?? []).filter((item) => isNote(shown, item)).map((item) => item.label); return notes.length ? `${shown.title}\n\n${notes.join("\n")}` : shown.title; };
const BACK: Option = { id: "back", label: words.page.back };

/**
 * The lists open now, one inside the other, on a page: by the context the page made its dialogs with, which what it
 * opens (a folder picker) is given too. Esc in a list inside the first goes back to the first: each list between
 * closes, and one that opens meanwhile (a page that opens its list again after the one it opened ended) closes at once.
 * `returning`: the questions open now that are asked again once what they opened is done (`again`).
 * A flow held from the page's context (`hold`, which derives its context from it) is on the same page, also when
 * another extension shows it (a tool's code read from the tool sets' page): each extension loads its own copy of this
 * file, so this is kept on `globalThis`.
 */
const OPENED = Symbol.for("pi-lot-pack.open-lists.v1");
/** Waits for `work` on a list open now, which says `waiting` meanwhile; `undefined` when it was stopped. */
type Waiter = (waiting: string, work: (signal: AbortSignal) => Promise<unknown>) => Promise<unknown>;
/** `waiters`: one for each list open now in the terminal's own view, the innermost last. */
interface Open { lists: number; returning: number; unwinding: boolean; waiters: Waiter[] }
const opened = ((globalThis as { [OPENED]?: WeakMap<object, Open> })[OPENED] ??= new WeakMap());
const openOn = (context: object) => {
  for (let at: object | null = context; at; at = Object.getPrototypeOf(at)) { const open = opened.get(at); if (open) return open; }
  const open: Open = { lists: 0, returning: 0, unwinding: false, waiters: [] };
  opened.set(context, open);
  return open;
};

/** A switch among the actions has no box of the list's: its words carry it. */
const boxed = (item: Option) => `${item.toggle === undefined ? "" : item.toggle === "some" ? "[-] " : item.toggle ? "[x] " : "[ ] "}${item.label}`;

/** A row that Enter opens and Space turns. */
const opensApart = (item: Option) => item.turn !== undefined && item.act !== undefined;

/** What was answered: an option (`turn`: to be switched, not opened), another tab, the ticked rows for one of `batch`, or nothing (Esc, Back). */
type Answer = { option: Option; turn?: true; text?: string } | { tab: string; last?: string } | { again: true; last?: string } | { remove: Option } | { batch: Batch; rows: readonly Option[] } | { quit: true } | undefined;
/** What was answered on a page that waits: another tab, the page read again, Esc (`stop`), or nothing (the showing closed). */
type Waited = { tab: string; last?: string } | { again: true; last?: string } | { stop: true } | undefined;
/** Has a list shown again once `reading` ends, unless the list ended before. */
const againWhen = (reading: Promise<unknown>) => (again: () => void) => {
  let shown = true;
  void reading.then(() => { if (shown) again(); }, () => undefined);
  return () => { shown = false; };
};

export function dialogs<Seen>(context: DialogContext, kept: Kept<Seen>) {
  const open = openOn(context);
  /** Whether Esc is taking the user back to the first list, which is not reached yet: nothing opened now shows. */
  const back = () => open.unwinding && open.lists > 0;
  const notify = (message: string) => context.ui.notify(message, "warning");
  /**
   * Several things to do with the ticked rows are one row of the list, which opens them: the page
   * keeps its height, and only what can be used for those rows is offered.
   */
  const oneRow = (batches: readonly Batch[]): Batch[] => (batches.length < 2 ? [...batches] : [{
    id: "with-selected",
    label: (rows) => words.page.batch.withSelected(rows.length),
    // With none of them usable it says why, on the list, as one of them would alone.
    unusable: (rows) => { const whys = batches.map((one) => one.unusable?.(rows)); return whys.every((why) => why !== undefined) ? whys[0] : undefined; },
    act: async (rows) => {
      const usable = batches.filter((one) => one.unusable?.(rows) === undefined);
      const picked = await ask.ask(() => ({ title: words.page.batch.withTitle(rows.length), actions: usable.map((one) => ({ id: one.id, label: one.label(rows) })) }));
      const one = usable.find((item) => item.id === picked);
      return one ? one.act(rows) : [];
    },
  }]);

  /** Reads again, then what the page shows now. */
  /** What the last showing was read as. */
  let readAs: Seen | undefined;
  async function read(render: (seen: Seen, tab: string) => Shown | undefined | Promise<Shown | undefined>, list = false, tabsOf?: (seen: Seen) => readonly Tab[], asked?: string): Promise<Shown | undefined> {
    await kept.fresh();
    const seen = kept.seen();
    readAs = seen;
    // Only the tab shown is worked out; one that is gone gives way to the first.
    const tabs = tabsOf?.(seen) ?? [];
    const tab = (tabs.find((one) => one.id === asked) ?? tabs[0])?.id;
    const shown = await render(seen, tab ?? "");
    return shown && (list ? { ...shown, list, ...(tab !== undefined ? { tabs, tab } : {}) } : shown);
  }

  /**
   * Shows `shown` and waits for the answer. `ticked` holds the ticked rows' ids across showings; `last`, the option the
   * cursor comes back to. In a live list, what is shown may be drawn again meanwhile: the answer is about what it last showed.
   */
  function show(on: DialogContext, current: { shown: Shown }, ticked: Set<string>, last: string | undefined, options: Showing & { busy: true }): Promise<Waited>;
  function show(on: DialogContext, current: { shown: Shown }, ticked: Set<string>, last: string | undefined, options: Showing & { busy?: undefined }): Promise<Answer>;
  async function show(on: DialogContext, current: { shown: Shown }, ticked: Set<string>, last: string | undefined, options: Showing): Promise<Answer | Waited> {
    const { shown } = current;
    const listed = listedOf(shown);
    const ending = options.list && !options.noBack ? [BACK] : [];
    const actions = [...(shown.actions ?? []), ...ending];
    // What can be done with the ticked rows as the list shows them now: a live list drawn again brings its own (Codex
    // The actions of the list as first drawn acted on what it showed then).
    const batchOf = (now: Shown) => (now.batch?.length && listedOf(now).length ? now.batch : undefined);
    const batch = batchOf(shown);
    const rowsOf = (ids: readonly string[]) => ids.flatMap((id) => { const row = listedOf(current.shown).find((item) => item.id === id); return row ? [row] : []; });
    const choices = (rows: readonly Option[], of = batch): BatchChoice[] => (of ?? []).map((one) => { const why = one.unusable?.(rows); return { label: one.label(rows), ...(why !== undefined ? { unusable: why } : {}) }; });
    const view = on.mode === "tui" && typeof on.ui.custom === "function" ? await import("./list-view.ts").catch(() => undefined) : undefined;
    if (view) {
      const inView = (now: Shown) => { const batches = batchOf(now); return batches && oneRow(batches); };
      const place = (id: string | undefined) => {
        const item = listedOf(current.shown).findIndex((row) => row.id === id);
        if (item !== -1) return { key: id! };
        const action = actions.findIndex((row) => row.id === id);
        if (action !== -1) return { action };
        const one = (inView(current.shown) ?? []).findIndex((row) => row.id === id);
        return one !== -1 ? { batch: one } : undefined;
      };
      const selected = place(last ?? shown.cursor);
      const waitingOn = place(options.waitingOn);
      const labels = () => distinct([...listedOf(current.shown).map((item) => item.label), ...[...(current.shown.actions ?? []), ...ending].map(boxed)]);
      const live = options.live && {
        items: () => labels().slice(0, listedOf(current.shown).length),
        keys: () => listedOf(current.shown).map((item) => item.id),
        stateOf: () => listedOf(current.shown).map((item) => item.state),
        actions: () => labels().slice(listedOf(current.shown).length),
        status: () => current.shown.status ?? [],
        tabs: () => current.shown.tabs ?? [],
        on: options.live,
      };
      const all = labels();
      const picked: Picked = await view.showList(on.ui, headingOf(shown), all.slice(0, listed.length), all.slice(listed.length), {
        ticked, keys: listed.map((item) => item.id), columns: listed.map((item) => item.column ?? (item.value !== undefined && item.value !== "" ? [item.label, item.value] as const : undefined)), descriptions: listed.map((item) => item.description),
        ...(options.back ? { back: options.back } : {}), ...(options.list && !options.root ? { inside: true } : {}), ...(options.returns ? { question: true } : {}),
        ...(shown.tabs ? { tabs: shown.tabs, tab: shown.tab } : {}),
        turns: listed.map(opensApart), actionTurns: [...(shown.actions ?? []), ...ending].map(opensApart), actionApart: [...(shown.actions ?? []), ...ending].map((item) => item.apart), actionTyped: [...(shown.actions ?? []), ...ending].map((item) => item.typed?.placeholder),
        toggles: listed.map((item) => item.toggle), switches: listed.map((item) => item.onOff), groups: listed.map((item) => item.group), opens: listed.map((item) => item.opens), actionOpens: [...(shown.actions ?? []), ...ending].map((item) => item.opens), actionToggles: [...(shown.actions ?? []), ...ending].map((item) => item.toggle), actionDescriptions: [...(shown.actions ?? []), ...ending].map((item) => item.description), ...(shown.helpFirst ? { helpFirst: true } : {}), ...(shown.search && options.search ? { filter: options.search.text, onFilter: (filter: string) => { options.search!.text = filter; } } : {}), removable: listed.map((item) => item.remove !== undefined), ...(options.list ? { idle: listed.map((item) => !item.act && !item.turn && item.remove !== undefined) } : {}),
        ...(shown.filter ? { states: shown.filter, stateOf: listed.map((item) => item.state), ...(options.search?.state !== undefined ? { state: options.search.state } : {}), onState: (state: string | undefined) => { if (options.search) options.search.state = state; } } : {}),
        ...(shown.search ? { search: true } : {}), ...(shown.style ? { style: shown.style } : {}), ...(selected ? { selected } : {}), ...(shown.header ? { header: shown.header } : {}), ...(shown.waiting !== undefined ? { waiting: shown.waiting } : {}),
        ...(batch ? { batch: (chosen: readonly number[]) => choices(chosen.flatMap((index) => { const row = listedOf(current.shown)[index]; return row ? [row] : []; }), inView(current.shown) ?? inView(shown)) } : {}),
        ...(live ? { live } : shown.status?.length ? { live: { items: () => all.slice(0, listed.length), actions: () => all.slice(listed.length), status: () => shown.status ?? [], on: () => () => undefined } } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        ...(shown.reading ? { again: againWhen(shown.reading) } : {}),
        ...(options.busy ? { busy: true } : {}), ...(waitingOn ? { waitingOn } : {}),
        ...(listed.some((item) => item.play) ? { playable: listed.map((item) => item.play !== undefined), onPlay: (key: string) => listedOf(current.shown).find((item) => item.id === key)?.play?.() } : {}),
      });
      if (!picked) return undefined;
      if ("quit" in picked || "stop" in picked) return picked;
      if ("tab" in picked || "again" in picked) {
        const { at } = picked;
        const last = at && ("key" in at ? at.key : "action" in at ? [...(current.shown.actions ?? []), ...ending][at.action]?.id : (inView(current.shown) ?? inView(shown))?.[at.batch]?.id);
        return "tab" in picked ? { tab: picked.tab, ...(last !== undefined ? { last } : {}) } : { again: true, ...(last !== undefined ? { last } : {}) };
      }
      const turn = "turn" in picked && picked.turn ? { turn: true as const } : {};
      if ("remove" in picked) { const option = listedOf(current.shown).find((item) => item.id === picked.remove); return option ? { remove: option } : undefined; }
      if ("item" in picked) { const option = listedOf(current.shown).find((item) => item.id === picked.key); return option ? { option, ...turn } : undefined; }
      if ("action" in picked) { const option = [...(current.shown.actions ?? []), ...ending][picked.action]; return option && option !== BACK ? { option, ...turn, ...(picked.text !== undefined ? { text: picked.text } : {}) } : undefined; }
      const one = (inView(current.shown) ?? inView(shown))![picked.batch];
      return one ? { batch: one, rows: rowsOf(picked.keys) } : undefined;
    }
    // Pi's own dialog, where only Enter answers: "Select several…" opens the items with a box each, and then what can be done.
    const several = batch && listed.length > 1 ? [words.page.batch.several] : [];
    const signal = options.signal ? { signal: options.signal } : undefined;
    const said = (item: Option) => `${boxed(item)}${item.value ? `: ${item.value}` : ""}${options.list ? "" : item.description ? `: ${item.description}` : ""}`;
    const close = options.main ? [words.page.close] : [];
    // It has no tab bar: the title says which tab this is, and each other one has a row.
    const tab = (shown.tabs?.length ?? 0) > 1 ? shown.tabs!.find((one) => one.id === shown.tab) : undefined;
    const others = new Map<Option, string>(tab ? shown.tabs!.filter((one) => one !== tab).map((one) => [{ id: `tab:${one.id}`, label: words.page.goToTab(one.label) }, one.id]) : []);
    const choosable = [...(shown.actions ?? []), ...others.keys(), ...ending];
    const labels = distinct([...listed.map(said), ...several, ...choosable.map(boxed), ...close]);
    const answer = await on.ui.select(tab ? headingOf({ ...shown, title: shown.title.replace(/^.*/, (line) => words.page.inTab(line, tab.label)) }) : headingOf(shown), labels, signal);
    const at = labels.indexOf(answer ?? "");
    if (at === -1) return undefined;
    if (at < listed.length) return { option: listed[at]! };
    if (!several.length || at !== listed.length) {
      const option = choosable[at - listed.length - several.length];
      const to = option && others.get(option);
      return to !== undefined ? { tab: to } : option && option !== BACK ? { option } : undefined;
    }
    // A setting is switched, not ticked, as in the list view.
    const tickable = listed.filter((item) => !item.onOff);
    for (;;) {
      const rows = tickable.filter((item) => ticked.has(item.id));
      const boxes = tickable.map((item) => `${ticked.has(item.id) ? "[x]" : "[ ]"} ${item.label}`);
      // Only what can be used for them: Pi's dialog has no dimmed option.
      const doable = rows.length ? batch!.flatMap((one, place) => (choices(rows)[place]!.unusable === undefined ? [{ one, label: choices(rows)[place]!.label }] : [])) : [];
      const options = distinct([...boxes, ...doable.map((choice) => choice.label), words.page.back]);
      const picked = options.indexOf((await on.ui.select(words.page.batch.title, options, signal)) ?? "");
      if (picked === -1 || picked === options.length - 1) return undefined;
      if (picked < boxes.length) { const id = tickable[picked]!.id; if (ticked.has(id)) ticked.delete(id); else ticked.add(id); continue; }
      return { batch: doable[picked - boxes.length]!.one, rows };
    }
  }

  /**
   * Whether `option`, as `before` showed it, is shown the same now. An option that opens something of its own is
   * not compared: what it opens reads anew (⑧). `about`: the dialog is about one thing, said in its title, which is
   * compared too.
   */
  const same = (before: Shown, now: Shown | undefined, option: Option, about: boolean, turn = false) => {
    if (!now) return false;
    if (about && now.title !== before.title) return false;
    const there = [...(now.items ?? []), ...(now.actions ?? [])].find((item) => item.id === option.id);
    return there !== undefined && ((option.opens === true && !turn) || (there.label === option.label && there.toggle === option.toggle && there.value === option.value));
  };

  const ask = {
    /**
     * Waits for `work` on the list open now, from which what does it was chosen: the page stays, says `waiting` on the
     * row chosen, with a turning mark, and takes no choice meanwhile; its tabs can still be gone through, and Esc stops the
     * work. Resolves to what it came to, or `undefined` when it was stopped. With no list open in the terminal's own view
     * (Pi's own dialogs draw nothing again by themselves), `otherwise` waits.
     */
    async wait<T>(waiting: string, work: (signal: AbortSignal) => Promise<T>, otherwise: () => Promise<T | undefined>): Promise<T | undefined> {
      const waiter = open.waiters.at(-1);
      return waiter ? (await waiter(waiting, work)) as T | undefined : otherwise();
    },
    /** A question about one thing (`asking`), as a flow of its own in the one view. */
    async ask(render: (seen: Seen) => Shown | undefined | Promise<Shown | undefined>, options: Options = {}): Promise<string | undefined> {
      // Drawn in the one view, in place of what was there (`screen.ts`).
      const answer = await askedOnce(render, options);
      return typeof answer === "object" ? answer.done : undefined;
    },

    /**
     * A question about each of `about`, one after another, until the user goes back from one: the others are not asked.
     * One that is gone by its turn is passed. Resolves to the id of what was done for each that was answered.
     */
    async each<T>(about: readonly T[], render: (one: T, seen: Seen) => Shown | undefined | Promise<Shown | undefined>, options: Options = {}): Promise<Map<T, string>> {
      const answers = new Map<T, string>();
      for (const one of about) {
        const answer = await askedOnce((seen) => render(one, seen), options);
        if (answer === "left") break;
        if (answer !== "gone") answers.set(one, answer.done);
      }
      return answers;
    },

    /** A list shown again after each choice (`listing`), likewise. */
    async list(render: (seen: Seen, tab: string) => Shown | Promise<Shown>, options: ListPage<Seen> = {}): Promise<"quit" | void> {
      const screen = hold(context);
      try { return await listing(screen.context, render, options); } finally { screen.end(); }
    },
  };
  return ask;

  async function askedOnce(render: (seen: Seen) => Shown | undefined | Promise<Shown | undefined>, options: Options) {
    const screen = hold(context);
    try { return await asking(screen.context, render, options); } finally { screen.end(); }
  }

  /**
   * A question about one thing: shown, answered, and what was chosen done, unless it changed meanwhile, when it is
   * shown again as it is now. Resolves to the id of what was done, `left` when the user went back, or `gone`: `render`
   * gives nothing when what the question is about is gone.
   */
  async function asking(on: DialogContext, render: (seen: Seen) => Shown | undefined | Promise<Shown | undefined>, options: Options): Promise<{ done: string } | "left" | "gone"> {
    for (;;) {
      // Going back to the first list: a question asked on the way (again, after a list it opened) does not show.
      if (back()) return "left";
      const shown = await read(render);
      if (!shown) return "gone";
      const answer = await show(on, { shown }, new Set(), undefined, { ...options, list: false, root: true, ...(open.lists || open.returning ? { returns: true as const } : {}) });
      if (!answer || !("option" in answer)) return "left";
      const { option } = answer;
      // An answer that does nothing, such as Back, needs nothing compared.
      if (!option.act) return { done: option.id };
      const now = await read(render);
      if (!same(shown, now, option, true)) {
        // Gone, by another window: what it was to take away is taken away.
        if (!now && option.removes) return { done: option.id };
        notify(words.page.changed);
        if (!now) return "gone";
        continue;
      }
      if (option.again) open.returning++;
      let acted: Acted;
      try { acted = await option.act(); } finally { if (option.again) open.returning--; }
      if (acted === "changed") notify(words.page.changed);
      if (acted === "changed" || acted === "again" || (option.again && acted !== "leave")) continue;
      return { done: option.id };
    }
  }

  /**
   * A list, shown again after each choice until the user goes back. Ticks and the row last opened are kept between
   * showings, by what each row is.
   */
  async function listing(on: DialogContext, render: (seen: Seen, tab: string) => Shown | Promise<Shown>, options: ListPage<Seen>): Promise<"quit" | void> {
    // Going back to the first list: one inside it does not show.
    if (back()) return "quit";
    open.unwinding = false;
    open.lists++;
    try { return await listed(on, render, { ...options, list: true, ...(open.lists === 1 ? { root: true, ...(open.returning ? { returns: true } : {}) } : {}) }); } finally { open.lists--; }
  }

  async function listed(on: DialogContext, render: (seen: Seen, tab: string) => Shown | Promise<Shown>, options: Showing & ListPage<Seen> & { busy?: undefined }): Promise<"quit" | void> {
    /** After what a row did: back at the first list, its showing goes on; inside it, this list closes too. */
    const goesBack = () => { if (!open.unwinding) return false; if (options.root) { open.unwinding = false; return false; } return true; };
    /** What is kept between showings, for each tab on its own: the ticks, the search and the row the cursor was on. */
    interface Place { ticked: Set<string>; search: { text: string; state?: string }; last?: string }
    const places = new Map<string | undefined, Place>();
    let tab: string | undefined = options.tab;
    /** The tab that the user just went to. */
    let wanted: string | undefined;
    /** The row whose choice is being acted on: what waits is said there. */
    let acting: string | undefined;
    const readTab = () => read(render, true, options.tabs, tab);
    const placeOf = (at: string | undefined): Place => { const place = places.get(at) ?? { ticked: new Set(), search: { text: "" } }; places.set(at, place); return place; };
    const waiter: Waiter = async (waiting, work) => {
      const stop = new AbortController();
      // What stops the page stops the work too.
      const stopped = options.signal ? AbortSignal.any([stop.signal, options.signal]) : stop.signal;
      const ended = new AbortController();
      const result = work(stopped).finally(() => ended.abort());
      const from = tab;
      // Shown again for each tab gone to; closed by the end of the work, by Esc, or by what stops the page.
      while (!ended.signal.aborted) {
        const current = { shown: { ...(await readTab())!, waiting } };
        tab = current.shown.tab;
        const place = placeOf(tab);
        const signal = options.signal ? AbortSignal.any([options.signal, ended.signal]) : ended.signal;
        const answer = await show(on, current, place.ticked, tab === from ? acting ?? place.last : place.last, { ...options, list: true, search: place.search, busy: true, signal, ...(acting !== undefined ? { waitingOn: acting } : {}) });
        // Esc stops the work. No answer: the work ended, or the showing was closed from outside, which leaves the work
        // to end. Another tab, or the page read again, shows it again, waiting still.
        if (answer === undefined) break;
        if ("stop" in answer) { stop.abort(); break; }
        // On the tab it was chosen from, the row to go to afterwards is the choice's to say.
        if (tab !== from) place.last = answer.last;
        if ("tab" in answer) tab = answer.tab;
      }
      const value = await result;
      // A work that was stopped says nothing.
      return stopped.aborted ? undefined : value;
    };
    const inView = on.mode === "tui" && typeof on.ui.custom === "function";
    if (inView) open.waiters.push(waiter);
    try { return await listedShown(); } finally { if (inView) open.waiters.splice(open.waiters.lastIndexOf(waiter), 1); }
    async function listedShown(): Promise<"quit" | void> {
    for (;;) {
      const current = { shown: (await readTab())! };
      tab = current.shown.tab;
      if (wanted !== undefined && wanted !== tab) notify(words.page.changed);
      wanted = undefined;
      const place = placeOf(tab);
      const { ticked, search } = place;
      /** What was read for this showing: a row taken away with its key is compared with that. */
      const seen = readAs!;
      // A live list is drawn again when what it shows changes, from what is read then. With its tab gone it stays as it
      // is until it is answered: the first tab then takes its place, with its own cursor and ticks.
      const live = options.live && ((update: () => void) => options.live!(() => { void readTab().then((now) => { if (now && now.tab === current.shown.tab) { current.shown = now; update(); } }); }));
      const answer = await show(on, current, ticked, place.last, { ...options, ...(live ? { live } : {}), ...(options.main ? { noBack: true as const } : {}), list: true, search });
      if (!answer) return;
      if ("quit" in answer) { open.unwinding = true; return "quit"; }
      if ("tab" in answer) { place.last = answer.last; tab = wanted = answer.tab; continue; }
      if ("again" in answer) { place.last = answer.last; continue; }
      const shown = current.shown;
      if ("remove" in answer) {
        // As any option: what it shows now is compared with what was shown; gone, it is as good as done (⑥).
        const { remove } = answer;
        const rows = listedOf(shown);
        const at = rows.findIndex((row) => row.id === remove.id);
        const next = [rows[at + 1], rows[at - 1]].find((row) => row && !row.avoidCursor)?.id;
        const now = await readTab();
        if (now?.tab !== shown.tab) { notify(words.page.changed); continue; }
        const there = now && listedOf(now).find((row) => row.id === remove.id);
        place.last = next;
        if (!there) continue;
        if (there.label !== remove.label) { place.last = remove.id; notify(words.page.changed); continue; }
        acting = remove.id;
        if (await remove.remove?.(seen as never) === "changed") { place.last = remove.id; notify(words.page.changed); }
        if (goesBack()) return "quit";
        continue;
      }
      const now = await readTab();
      if (now?.tab !== shown.tab) { notify(words.page.changed); continue; }
      if ("batch" in answer) {
        place.last = answer.batch.id;
        // The ticked rows as they read now: one that reads otherwise is not acted on, nor are the others.
        const listed = now ? listedOf(now) : [];
        const gone = answer.rows.filter((row) => !listed.some((item) => item.id === row.id));
        const changed = answer.rows.filter((row) => listed.some((item) => item.id === row.id && item.label !== row.label));
        const rows = answer.rows.filter((row) => !gone.includes(row));
        if (changed.length || (gone.length && !answer.batch.removes)) {
          for (const row of [...changed, ...gone]) ticked.delete(row.id);
          notify(words.page.changedRows([...changed, ...gone].map((row) => row.label)));
          continue;
        }
        for (const row of gone) ticked.delete(row.id);
        if (!rows.length) continue;
        acting = answer.batch.id;
        const done = await answer.batch.act(rows);
        if (goesBack()) return "quit";
        if (done === "changed") { notify(words.page.changed); continue; }
        for (const id of done) ticked.delete(id);
        continue;
      }
      const { option } = answer;
      place.last = option.id;
      const turn = option.turn && (answer.turn || !option.act) ? option.turn : undefined;
      if (!option.act && !turn && !(answer.text !== undefined && option.typed)) continue;
      if (!same(shown, now, option, false, turn !== undefined)) {
        if (!(now && [...(now.items ?? []), ...(now.actions ?? [])].some((item) => item.id === option.id)) && option.removes) continue;
        notify(words.page.changed);
        continue;
      }
      const { text } = answer;
      acting = option.id;
      const acted = await (turn ? turn(option.toggle !== true) : text !== undefined && option.typed ? option.typed.done(text) : option.act?.());
      if (goesBack()) return "quit";
      if (acted === "changed") notify(words.page.changed);
      if (acted === "leave") return;
    }
    }
  }
}

export type Dialogs<Seen> = ReturnType<typeof dialogs<Seen>>;
