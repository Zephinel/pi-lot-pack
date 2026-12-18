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
import type { BatchChoice, ListOptions, Picked } from "./list-view.ts";

/** What an act came to: done (nothing), refused by a store as changed since shown, or the page is to be left. */
export type Acted = void | "changed" | "leave";

export interface Option {
  /** What it is, from its data: the same however it reads. A fixed answer may be known by its words. */
  id: string;
  label: string;
  /** What choosing it does, made from what was shown. None: a line that only says something. */
  act?: () => Promise<Acted> | Acted;
  /** It opens a page or a question of its own, which reads what it shows anew: it is not compared before. */
  opens?: boolean;
  /** It takes something away or switches it off: what it is about, gone by the answer, is as good as done. */
  removes?: true;
  /** For a setting in a list: its name and value, drawn in two columns. */
  column?: readonly [string, string];
  /** On the main page: what the row says it is set to. */
  value?: string;
  /** What the row is for, shown under the list while the cursor is on it. */
  description?: string;
  /** Something it switches on or off, and whether it is on now: choosing it switches it at once, and `act` does that. */
  toggle?: boolean;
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
  /** The item the cursor starts on the first time, by its id. */
  cursor?: string;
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
  /** What `b` does here, in the keys, where it is not going back one page (one folder, say). */
  back?: string;
  /** The first list, or a question: Esc closes it rather than going back to the first list. Set here, not by a page. */
  root?: true;
  /** What is typed in a list's search, and the state it shows only, kept between showings. */
  search?: { text: string; state?: string };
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
const isNote = (shown: Shown, item: Option) => shown.list === true && !item.act && !item.remove;
const listedOf = (shown: Shown) => (shown.items ?? []).filter((item) => !isNote(shown, item));
const headingOf = (shown: Shown) => { const notes = (shown.items ?? []).filter((item) => isNote(shown, item)).map((item) => item.label); return notes.length ? `${shown.title}\n\n${notes.join("\n")}` : shown.title; };
const BACK: Option = { id: "back", label: words.page.back };

/**
 * The lists open now, one inside the other, on a page: by the context the page made its dialogs with, which what it
 * opens (a folder picker) is given too. Esc in a list inside the first goes back to the first: each list between
 * closes, and one that opens meanwhile (a page that opens its list again after the one it opened ended) closes at once.
 */
const opened = new WeakMap<object, { lists: number; unwinding: boolean }>();

/** A switch among the actions has no box of the list's: its words carry it. */
const boxed = (item: Option) => `${item.toggle === undefined ? "" : item.toggle ? "[x] " : "[ ] "}${item.label}`;

/** What was answered: an option, the ticked rows for one of `batch`, or nothing (Esc, Back). */
type Answer = { option: Option } | { remove: Option } | { batch: Batch; rows: readonly Option[] } | { quit: true } | undefined;

export function dialogs<Seen>(context: DialogContext, kept: Kept<Seen>) {
  const open = opened.get(context) ?? { lists: 0, unwinding: false };
  opened.set(context, open);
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
  async function read(render: (seen: Seen) => Shown | undefined | Promise<Shown | undefined>, list = false): Promise<Shown | undefined> {
    await kept.fresh();
    const seen = kept.seen();
    readAs = seen;
    const shown = await render(seen);
    return shown && (list ? { ...shown, list } : shown);
  }

  /**
   * Shows `shown` and waits for the answer. `ticked` holds the ticked rows' ids across showings; `last`, the option the
   * cursor comes back to. In a live list, what is shown may be drawn again meanwhile: the answer is about what it last showed.
   */
  async function show(on: DialogContext, current: { shown: Shown }, ticked: Set<string>, last: string | undefined, options: Options & { list: boolean }): Promise<Answer> {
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
      const labels = () => distinct([...listedOf(current.shown).map((item) => item.label), ...[...(current.shown.actions ?? []), ...ending].map(boxed)]);
      const live = options.live && {
        items: () => labels().slice(0, listedOf(current.shown).length),
        keys: () => listedOf(current.shown).map((item) => item.id),
        stateOf: () => listedOf(current.shown).map((item) => item.state),
        actions: () => labels().slice(listedOf(current.shown).length),
        status: () => current.shown.status ?? [],
        on: options.live,
      };
      const all = labels();
      const picked: Picked = await view.showList(on.ui, headingOf(shown), all.slice(0, listed.length), all.slice(listed.length), {
        ticked, keys: listed.map((item) => item.id), columns: listed.map((item) => item.column ?? (item.value !== undefined && item.value !== "" ? [item.label, item.value] as const : undefined)), descriptions: listed.map((item) => item.description),
        ...(options.back ? { back: options.back } : {}), ...(options.list && !options.root ? { inside: true } : {}),
        toggles: listed.map((item) => item.toggle), switches: listed.map((item) => item.onOff), groups: listed.map((item) => item.group), opens: listed.map((item) => item.opens), actionOpens: [...(shown.actions ?? []), ...ending].map((item) => item.opens), actionToggles: [...(shown.actions ?? []), ...ending].map((item) => item.toggle), actionDescriptions: [...(shown.actions ?? []), ...ending].map((item) => item.description), ...(shown.helpFirst ? { helpFirst: true } : {}), ...(shown.search && options.search ? { filter: options.search.text, onFilter: (filter: string) => { options.search!.text = filter; } } : {}), removable: listed.map((item) => item.remove !== undefined), ...(options.list ? { idle: listed.map((item) => !item.act && item.remove !== undefined) } : {}),
        ...(shown.filter ? { states: shown.filter, stateOf: listed.map((item) => item.state), ...(options.search?.state !== undefined ? { state: options.search.state } : {}), onState: (state: string | undefined) => { if (options.search) options.search.state = state; } } : {}),
        ...(shown.search ? { search: true } : {}), ...(shown.style ? { style: shown.style } : {}), ...(selected ? { selected } : {}), ...(shown.header ? { header: shown.header } : {}),
        ...(batch ? { batch: (chosen: readonly number[]) => choices(chosen.flatMap((index) => { const row = listedOf(current.shown)[index]; return row ? [row] : []; }), inView(current.shown) ?? inView(shown)) } : {}),
        ...(live ? { live } : shown.status?.length ? { live: { items: () => all.slice(0, listed.length), actions: () => all.slice(listed.length), status: () => shown.status ?? [], on: () => () => undefined } } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        ...(listed.some((item) => item.play) ? { playable: listed.map((item) => item.play !== undefined), onPlay: (key: string) => listedOf(current.shown).find((item) => item.id === key)?.play?.() } : {}),
      });
      if (!picked) return undefined;
      if ("quit" in picked) return picked;
      if ("remove" in picked) { const option = listedOf(current.shown).find((item) => item.id === picked.remove); return option ? { remove: option } : undefined; }
      if ("item" in picked) { const option = listedOf(current.shown).find((item) => item.id === picked.key); return option ? { option } : undefined; }
      if ("action" in picked) { const option = [...(current.shown.actions ?? []), ...ending][picked.action]; return option && option !== BACK ? { option } : undefined; }
      const one = (inView(current.shown) ?? inView(shown))![picked.batch];
      return one ? { batch: one, rows: rowsOf(picked.keys) } : undefined;
    }
    // Pi's own dialog, where only Enter answers: "Select several…" opens the items with a box each, and then what can be done.
    const several = batch && listed.length > 1 ? [words.page.batch.several] : [];
    const signal = options.signal ? { signal: options.signal } : undefined;
    const said = (item: Option) => `${boxed(item)}${item.value ? `: ${item.value}` : ""}${options.list ? "" : item.description ? `: ${item.description}` : ""}`;
    const close = options.main ? [words.page.close] : [];
    const labels = distinct([...listed.map(said), ...several, ...actions.map(boxed), ...close]);
    const answer = await on.ui.select(headingOf(shown), labels, signal);
    const at = labels.indexOf(answer ?? "");
    if (at === -1) return undefined;
    if (at < listed.length) return { option: listed[at]! };
    if (!several.length || at !== listed.length) { const option = actions[at - listed.length - several.length]; return option && option !== BACK ? { option } : undefined; }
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
  const same = (before: Shown, now: Shown | undefined, option: Option, about: boolean) => {
    if (!now) return false;
    if (about && now.title !== before.title) return false;
    const there = [...(now.items ?? []), ...(now.actions ?? [])].find((item) => item.id === option.id);
    return there !== undefined && (option.opens === true || (there.label === option.label && there.toggle === option.toggle && there.value === option.value));
  };

  const ask = {
    /** A question about one thing (`asking`), as a flow of its own in the one view. */
    async ask(render: (seen: Seen) => Shown | undefined | Promise<Shown | undefined>, options: Options = {}): Promise<string | undefined> {
      // Drawn in the one view, in place of what was there (`screen.ts`).
      const screen = hold(context);
      try { return await asking(screen.context, render, options); } finally { screen.end(); }
    },

    /** A list shown again after each choice (`listing`), likewise. */
    async list(render: (seen: Seen) => Shown | Promise<Shown>, options: Options = {}): Promise<"quit" | void> {
      const screen = hold(context);
      try { return await listing(screen.context, render, options); } finally { screen.end(); }
    },
  };
  return ask;

  /**
   * A question about one thing: shown, answered, and what was chosen done, unless it changed meanwhile, when it is
   * shown again as it is now. Resolves to the id of what was done, or undefined. `render` gives nothing when what the
   * question is about is gone.
   */
  async function asking(on: DialogContext, render: (seen: Seen) => Shown | undefined | Promise<Shown | undefined>, options: Options): Promise<string | undefined> {
    for (;;) {
      // Going back to the first list: a question asked on the way (again, after a list it opened) does not show.
      if (back()) return undefined;
      const shown = await read(render);
      if (!shown) return undefined;
      const answer = await show(on, { shown }, new Set(), undefined, { ...options, list: false, root: true });
      if (!answer || !("option" in answer)) return undefined;
      const { option } = answer;
      // An answer that does nothing, such as Back, needs nothing compared.
      if (!option.act) return option.id;
      const now = await read(render);
      if (!same(shown, now, option, true)) {
        // Gone, by another window: what it was to take away is taken away.
        if (!now && option.removes) return option.id;
        notify(words.page.changed);
        if (!now) return undefined;
        continue;
      }
      if (await option.act?.() === "changed") { notify(words.page.changed); continue; }
      return option.id;
    }
  }

  /**
   * A list, shown again after each choice until the user goes back. Ticks and the row last opened are kept between
   * showings, by what each row is.
   */
  async function listing(on: DialogContext, render: (seen: Seen) => Shown | Promise<Shown>, options: Options): Promise<"quit" | void> {
    // Going back to the first list: one inside it does not show.
    if (back()) return "quit";
    open.unwinding = false;
    open.lists++;
    try { return await listed(on, render, { ...options, ...(open.lists === 1 ? { root: true } : {}) }); } finally { open.lists--; }
  }

  async function listed(on: DialogContext, render: (seen: Seen) => Shown | Promise<Shown>, options: Options): Promise<"quit" | void> {
    /** After what a row did: back at the first list, its showing goes on; inside it, this list closes too. */
    const goesBack = () => { if (!open.unwinding) return false; if (options.root) { open.unwinding = false; return false; } return true; };
    const ticked = new Set<string>();
    const search: { text: string; state?: string } = { text: "" };
    let last: string | undefined;
    for (;;) {
      const current = { shown: (await read(render, true))! };
      /** What was read for this showing: a row taken away with its key is compared with that. */
      const seen = readAs!;
      // A live list is drawn again when what it shows changes, from what is read then.
      const live = options.live && ((update: () => void) => options.live!(() => { void read(render, true).then((now) => { if (now) { current.shown = now; update(); } }); }));
      const answer = await show(on, current, ticked, last, { ...options, ...(live ? { live } : {}), ...(options.main ? { noBack: true as const } : {}), list: true, search });
      if (!answer) return;
      if ("quit" in answer) { open.unwinding = true; return "quit"; }
      const shown = current.shown;
      if ("remove" in answer) {
        // As any option: what it shows now is compared with what was shown; gone, it is as good as done (⑥).
        const { remove } = answer;
        const rows = listedOf(shown);
        const at = rows.findIndex((row) => row.id === remove.id);
        const next = [rows[at + 1], rows[at - 1]].find((row) => row && !row.avoidCursor)?.id;
        const now = await read(render, true);
        const there = now && listedOf(now).find((row) => row.id === remove.id);
        last = next;
        if (!there) continue;
        if (there.label !== remove.label) { last = remove.id; notify(words.page.changed); continue; }
        if (await remove.remove?.(seen as never) === "changed") { last = remove.id; notify(words.page.changed); }
        if (goesBack()) return "quit";
        continue;
      }
      const now = await read(render, true);
      if ("batch" in answer) {
        last = answer.batch.id;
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
        const done = await answer.batch.act(rows);
        if (goesBack()) return "quit";
        if (done === "changed") { notify(words.page.changed); continue; }
        for (const id of done) ticked.delete(id);
        continue;
      }
      const { option } = answer;
      last = option.id;
      if (!option.act) continue;
      if (!same(shown, now, option, false)) {
        if (!(now && [...(now.items ?? []), ...(now.actions ?? [])].some((item) => item.id === option.id)) && option.removes) continue;
        notify(words.page.changed);
        continue;
      }
      const acted = await option.act?.();
      if (goesBack()) return "quit";
      if (acted === "changed") notify(words.page.changed);
      if (acted === "leave") return;
    }
  }
}

export type Dialogs<Seen> = ReturnType<typeof dialogs<Seen>>;
