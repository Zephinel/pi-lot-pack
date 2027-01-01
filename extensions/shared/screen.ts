/**
 * One view for everything this extension shows in the terminal (an option that changed something in
 * place made the whole page flash). Pi draws right after it hands a view a key, before anything the key set going; a
 * view that closed on Enter left Pi its editor to draw until the next view was ready. So, as Pi's own settings do with
 * their submenus, the view is opened once and what it shows is changed in place: the pages, a permission question, the
 * wait for Approve for me, a site's question, and Pi's own text box and lists, drawn with Pi's own components.
 *
 * What asks something is a flow (`hold`): a visit to /permissions, a question from the wait for Approve for me to the
 * answer, the first-run guide. It shows one thing at a time; what answered stays drawn, taking no keys, until its flow
 * shows the next thing. It stops all it does once it answered (`dispose`), drawn or not: a wait's spinner that went on
 * under the page drawn over it made Pi draw again and again, and kept a process from ending. The flow shown last is on
 * top and has the keys: a question that comes while a page is open is drawn over it, and the page is back once the
 * question is answered. A flow that ends leaves its last view drawn while
 * the others work, unless another waits for keys. The view stays while a flow shows something or has yet to show its
 * first thing, however long that takes (on a loaded machine the second of two questions needed more
 * than the time the view waited, and Pi's editor showed between them). A flow that only waits, as a question does for
 * Approve for me or behind another question, does not keep it until it says that it shows next (`coming`). With no
 * such flow the view closes a few frames later, so that a flow that starts just then takes it over: the one case nothing
 * here can know of. A key pressed while nothing waits for keys closes it at once and goes to Pi's editor. Closing it
 * keeps what Pi's editor holds. A view another took the place or the keys of is not shown in again: the
 * next thing is shown in a new one.
 *
 * No UI module is imported here; Pi's text box and list come from `screen-view.ts` when they are drawn.
 */
import { words } from "./copy.ts";
import { DRAWN, ORIGIN } from "./own-dialogs.ts";

interface Component { render(width: number): string[]; handleInput?(data: string): void; handleMouse?(event: unknown): unknown; invalidate?(): void; dispose?(): void; focused?: boolean; showing?(): unknown }
/** What draws something, as Pi's `ui.custom` takes it. `list`: what a list shows, for whatever drives it without a screen. */
export type Draw = ((tui: never, theme: never, keys: never, done: (result: never) => void) => unknown) & { list?: unknown };
/** Whatever drives the view without a screen, such as a test: handed each thing to show, it answers for it. */
export type Driver = (draw: Draw) => unknown;
type Ask<A extends unknown[], T> = ((...args: A) => Promise<T>) | undefined;
/** A sentence said with `notify` while a page was open. */
export interface Said { message: string; type?: "info" | "warning" | "error" }

interface Ui {
  custom?(factory: unknown, options?: unknown): Promise<unknown>;
  notify?(message: string, type?: Said["type"]): void;
  select?: Ask<[string, string[], { signal?: AbortSignal }?], string | undefined>;
  input?: Ask<[string, string?, { signal?: AbortSignal; secret?: boolean; text?: string }?], string | undefined>;
  editor?(title: string, prefill?: string): Promise<string | undefined>;
  confirm?: Ask<[string, string, { signal?: AbortSignal }?], boolean>;
  getEditorText?(): string;
  setEditorText?(text: string): void;
}
type Screen = { focusedComponent?: unknown; requestRender?(): void };
/** What Pi tells the terminal while a view waits for the user (OSC 7501), set when a view opens. Pi 1.4.0 ignores it. */
type Blocked = { kind: string; message: string };

/** Drawn over what is on the screen, the whole width at the bottom, when the view opens away from Pi's editor. */
const OVER = { overlay: true, overlayOptions: { width: "100%", anchor: "bottom-center" } };
/**
 * How long the view stays once no flow shows anything or is about to, for a flow that starts just then to take it over:
 * a few of Pi's frames (it draws at most every 16 ms). A flow there already needs no such time: it keeps the view.
 */
const LINGER = 50;
/** Pi's editor, the one that holds text, as `look-view.ts` tells it too. */
const isEditor = (component: unknown) => typeof (component as { getText?: unknown } | undefined)?.getText === "function" && typeof (component as { setText?: unknown }).setText === "function";

/** `finish`: answers for it; what is taken away unanswered answers nothing. `stopped`: its component was told to stop (`dispose`). */
interface Shown { component?: Component; live: boolean; seq: number; finish(result: unknown): void; stopped?: boolean }
/**
 * Tells what `shown` drew to stop all it does, once; it may still be drawn. Answering (`finish`) does it; this is for
 * what answered before it was drawn, and for what is taken away unanswered.
 */
const stop = (shown: Shown | undefined): void => { if (!shown?.component || shown.stopped) return; shown.stopped = true; shown.component.dispose?.(); };
/**
 * `coming`: it has yet to show its first thing and will; the view stays for it. `told`: what its page said and has not
 * shown yet, shared by the flows held from the page's own (each list of a page is a flow of its own), so only that page's
 * next list or box shows it, never another page's; `page`: this flow is the page's own, and its end ends the page.
 */
interface Flow { shown?: Shown; ended: boolean; coming: boolean; told: { said: Said[] }; page: boolean }
/** One view Pi opened: the component it was given, and how Pi closes it. `placed`: Pi gave it the keys, once it put it on the screen. */
interface Opened { component: Component; tui: Screen; theme: unknown; keys: unknown; done: (result: unknown) => void; overlay: boolean; blocked: boolean; hide?: () => void; placed?: boolean }

class Host {
  private readonly flows = new Set<Flow>();
  /** What a flow that ended left drawn, until something newer is shown or the view closes. */
  private left?: Shown;
  /** The view open now. */
  private open?: Opened;
  /** A view closed while another had the keys: Pi is told once it has them again, or once its editor has. */
  private stale?: Opened;
  private opening = 0;
  private started = false;
  private driver?: Driver;
  private driven?: () => void;
  private seq = 0;
  private closing?: ReturnType<typeof setTimeout>;
  private focused = false;
  private readonly ui: Ui;

  constructor(ui: Ui) { this.ui = ui; }

  /** What `flow` said, for its list or box about to be drawn to show; said once, so taken. */
  take(flow: Flow): Said[] { const said = flow.told.said; flow.told.said = []; return said; }

  /** What `flow` said that none of its lists or boxes shows (Pi's own dialog comes next, or it ended): in Pi's chat. */
  pass(flow: Flow): void { for (const said of this.take(flow)) this.ui.notify?.(said.message, said.type); }

  /** Driven without a screen: Pi's own dialogs answer what would be drawn with its components. */
  get headless(): boolean { return this.driver !== undefined; }

  begin(coming: boolean, told?: Flow["told"]): Flow { const flow: Flow = { ended: false, coming: false, told: told ?? { said: [] }, page: told === undefined }; this.flows.add(flow); if (coming) this.expect(flow); return flow; }

  /** `flow` shows something next: the view stays for it, with what is drawn now, until it does or ends. */
  expect(flow: Flow): void {
    if (flow.ended || flow.shown) return;
    flow.coming = true;
    this.stay();
  }

  end(flow: Flow): void {
    if (flow.ended) return;
    flow.ended = true;
    flow.coming = false;
    this.flows.delete(flow);
    // A list of a page that goes on leaves what was said for the page's next one.
    if (flow.page) this.pass(flow);
    const shown = flow.shown;
    flow.shown = undefined;
    if (shown) {
      // Another flow waits for keys: it is drawn now. Otherwise this one stays until what comes next, unless something
      // newer is drawn already, such as a page shown after this flow's text box.
      if ([...this.flows].some((other) => other.shown?.live) || (this.left && this.left.seq > shown.seq)) { shown.finish(undefined); }
      else { this.disposeLeft(); this.left = shown; }
    }
    this.refocus();
    this.request();
    // A flow that only waits, such as a question waiting for Approve for me, does not keep the view; one that has yet to
    // show its first thing does.
    if (!this.kept()) this.closeSoon();
  }

  /**
   * Opens the view if it is not open: over what is there when `over`. One another took the place or the keys of, as
   * another extension's dialog does, is closed first and a new one opened.
   */
  start(over: boolean, blocked?: Blocked): void {
    this.stay();
    if (this.open && this.lost(this.open)) { const lost = this.open; this.reset(); this.tell(lost, true); }
    if (this.started) return;
    if (this.stale && this.safe(this.stale)) { const stale = this.stale; this.stale = undefined; this.tell(stale, true); }
    this.started = true;
    const generation = ++this.opening;
    const component = this.wrap();
    const overlay = over;
    const factory = Object.assign((tui: Screen, theme: unknown, keys: unknown, done: (result: unknown) => void) => {
      this.open = { component, tui, theme, keys, done, overlay, blocked: blocked !== undefined && !overlay };
      return component;
    }, { screen: { drive: (driver: Driver) => { this.driver = driver; return new Promise<void>((closed) => { this.driven = closed; }); } } });
    const options = overlay ? { ...OVER, onHandle: (handle: { hide(): void }) => { if (this.open?.component === component) this.open.hide = () => handle.hide(); } } : blocked ? { blocked } : undefined;
    // Closed by Pi, or by `tell`: what was shown goes, unless a view opened since.
    const closed = () => { if (this.opening !== generation) return; this.reset(); this.drop(); };
    try { void this.ui.custom!(factory, options).then(closed, closed); } catch (error) { closed(); throw error; }
  }

  /** Shows `draw` for `flow`, in place of what it showed; resolves to its answer. */
  show<T>(flow: Flow, draw: Draw, over: boolean, blocked?: Blocked): Promise<T> {
    // A view not opened as waiting (the wait for Approve for me, a page) cannot become one: it is opened again in the same
    // moment, what it shows is the host's. Never the other way: a key must not open a view again.
    if (blocked && this.open && !this.open.blocked && !this.open.overlay && !this.driver) { const was = this.open; this.reset(); this.tell(was, true); }
    this.start(over, blocked);
    if (this.driver) { const driver = this.driver; return Promise.resolve().then(() => driver(draw)) as Promise<T>; }
    return new Promise<T>((resolve, reject) => {
      const open = this.open;
      if (!open) { reject(new Error("the view did not open")); return; }
      const shown: Shown = { live: true, seq: ++this.seq, finish: (result) => { if (!shown.live) return; shown.live = false; stop(shown); this.refocus(); this.request(); resolve(result as T); } };
      const put = (component: unknown) => {
        shown.component = component as Component;
        // Answered while it was being made: it stops now.
        if (!shown.live) stop(shown);
        if (flow.ended) { shown.finish(undefined); return; }
        const was = flow.shown;
        flow.shown = shown;
        flow.coming = false;
        was?.finish(undefined);
        this.disposeLeft();
        this.refocus();
        this.request();
      };
      try {
        const made = draw(open.tui as never, open.theme as never, open.keys as never, shown.finish as (result: never) => void);
        if (made instanceof Promise) made.then(put, reject); else put(made);
      } catch (error) { reject(error); }
    });
  }

  /** On top: what was shown last; a view left by a flow that ended gives way to one that waits for keys. */
  top(): Shown | undefined {
    const shown = [...this.flows].flatMap((flow) => (flow.shown ? [flow.shown] : []));
    const last = shown.reduce<Shown | undefined>((most, one) => (!most || one.seq > most.seq ? one : most), undefined);
    if (this.left && !shown.some((one) => one.live) && (!last || this.left.seq > last.seq)) return this.left;
    return last ?? this.left;
  }

  /** The component Pi is given for one view: it draws what is on top while it is the view open. */
  private wrap(): Component {
    const host = this;
    const mine = () => host.open?.component === component;
    const component: Component = {
      render: (width) => (mine() ? host.top()?.component?.render(width) ?? [] : []),
      handleInput: (data) => host.key(component, data),
      handleMouse: (event) => (mine() ? host.top()?.component?.handleMouse?.(event) : undefined),
      invalidate: () => { for (const shown of host.all()) shown.component?.invalidate?.(); },
      dispose: () => { if (mine()) host.drop(); },
      /** What is on top, for what asks Pi which view has the keys, such as the line under the editor. */
      showing: () => (mine() ? host.top()?.component : undefined),
      get focused() { return mine() && host.focused; },
      set focused(value: boolean) {
        // A view closed while an overlay of another had the keys gets them back: Pi is told now.
        if (value && host.stale?.component === component) { const stale = host.stale; host.stale = undefined; host.tell(stale, true); return; }
        if (!mine()) return;
        if (value) host.open!.placed = true;
        host.focused = value;
        host.refocus();
      },
    };
    return component;
  }

  /** A key for `component`: to what is on top while it waits for keys; with nothing left to show, the view closes and the key goes on. */
  private key(component: Component, data: string): void {
    const open = this.open;
    if (open?.component === component) {
      const top = this.top();
      if (top?.live) { top.component?.handleInput?.(data); return; }
      if (this.showing()) return;
      this.closeNow();
    } else if (this.stale?.component === component) { const stale = this.stale; this.stale = undefined; this.tell(stale, true); }
    // What has the keys now, Pi's editor as a rule, gets this one: none is lost to a view on its way out.
    const tui = (open ?? this.stale)?.tui;
    const next = tui?.focusedComponent as Component | undefined;
    if (next && next !== component) next.handleInput?.(data);
  }

  private showing(): boolean { return [...this.flows].some((flow) => flow.shown); }
  /** Whether the view has a reason to stay: something shown, or a flow about to show its first thing. */
  private kept(): boolean { return [...this.flows].some((flow) => flow.shown || flow.coming); }
  private all(): Shown[] { return [...[...this.flows].flatMap((flow) => (flow.shown ? [flow.shown] : [])), ...(this.left ? [this.left] : [])]; }
  /** Pi's text box shows its cursor only while it has the keys. */
  private refocus(): void { const top = this.top(); for (const shown of this.all()) if (shown.component && "focused" in shown.component) shown.component.focused = this.focused && shown === top && shown.live; }
  private request(): void { this.open?.tui.requestRender?.(); }
  private disposeLeft(): void { stop(this.left); this.left = undefined; }
  private drop(): void { const all = this.all(); this.left = undefined; for (const flow of this.flows) flow.shown = undefined; for (const shown of all) { shown.finish(undefined); } }
  private stay(): void { if (this.closing) { clearTimeout(this.closing); this.closing = undefined; } }
  /** The view is no longer the one things are shown in; a later start opens another. */
  private reset(): void { this.opening++; this.started = false; this.open = undefined; this.driver = undefined; }
  /**
   * Another took its place (Pi's editor is back) or its keys (another's dialog or overlay is up). A view Pi has not put on
   * the screen yet, which it does a moment after it is opened, is not lost.
   */
  private lost(open: Opened): boolean { const focused = open.tui.focusedComponent; return open.placed === true && focused !== undefined && focused !== open.component; }
  /** Pi may be told to close it without putting its editor over another's dialog, or taking another's overlay away. */
  private safe(open: Opened): boolean { const focused = open.tui.focusedComponent; return focused === undefined || focused === open.component || (!open.overlay && isEditor(focused)); }

  /**
   * Tells Pi to close `open`, keeping what its editor holds: Pi puts back the text it found when the view opened, over
   * what was written since, such as the request "Ask Pi to fix these" leaves there. `now`: whatever
   * has the keys, as when a new view takes its place at once. Otherwise one that is not safe to close waits, stale.
   * An overlay is taken away by its own handle: Pi's way takes away the overlay on top, which may be another's.
   */
  private tell(open: Opened, now: boolean): void {
    if (!now && !this.safe(open)) { this.stale = open; return; }
    if (open.overlay && open.tui.focusedComponent !== undefined && open.tui.focusedComponent !== open.component) { open.hide?.(); return; }
    const kept = open.overlay ? undefined : this.ui.getEditorText?.();
    open.done(undefined);
    if (kept !== undefined) this.ui.setEditorText?.(kept);
  }

  /** Closes once nothing is left to show, a few frames later: a flow that starts meanwhile keeps the view. */
  private closeSoon(): void {
    this.stay();
    this.closing = setTimeout(() => { this.closing = undefined; if (!this.kept()) this.closeNow(); }, LINGER);
    this.closing.unref?.();
  }

  private closeNow(): void {
    this.stay();
    if (this.showing() || !this.started) return;
    const { open, driven } = this;
    this.driven = undefined;
    this.reset();
    this.drop();
    if (driven) { driven(); return; }
    if (open) this.tell(open, false);
  }
}

const hosts = new WeakMap<object, Host>();
const HELD = Symbol("held");
/** On a held `ui`: its flow, whose page's notices a list drawn with it shows. */
const TOLD = Symbol("told");

/**
 * The context one flow shows things with, and what ends it. Where no view can be drawn (not the terminal, or no
 * `ui.custom`), the context as it is. `over`: when the view is not open yet, it opens over what is on the screen, as
 * from a key pressed while another extension's view is there. Used after it ended, it shows in a flow of its own.
 *
 * A flow shows its first thing soon after it is held, and the view stays for it. `waiting`: this one may wait long
 * before it shows anything, or show nothing; the view does not stay for it until `coming()` says that it shows next.
 */
export function hold<C extends { ui?: unknown; mode?: string }>(context: C, options: { over?: boolean; waiting?: boolean } = {}): { context: C; end(): void; coming(): void } {
  const given = context.ui as (Ui & { [HELD]?: Ui; [ORIGIN]?: Ui; [DRAWN]?: () => void }) | undefined;
  // A `ui` that says what it draws is its own (`own-dialogs.ts`) shares the view of the `ui` under it, and is told here
  // when this draws in it.
  const ui = given?.[HELD] ?? given?.[ORIGIN] ?? given;
  const drawn = () => given?.[DRAWN]?.();
  if (!ui || context.mode !== "tui" || typeof ui.custom !== "function") return { context, end: () => undefined, coming: () => undefined };
  let host = hosts.get(ui);
  if (!host) { host = new Host(ui); hosts.set(ui, host); }
  const screen = host;
  // Held from a page's context (a list of the page): what is said is the page's.
  const page = (given as { [TOLD]?: unknown } | undefined)?.[TOLD] as { flow: Flow } | undefined;
  const flow = screen.begin(options.waiting !== true, page && !page.flow.ended ? page.flow.told : undefined);
  const over = options.over === true;
  /** After the flow ended: the same, in a flow of its own. */
  const own = <T>(ask: (ui: Ui) => Promise<T> | undefined): Promise<T> => { const again = hold(context, { over }); return Promise.resolve(ask(again.context.ui as Ui)).finally(again.end) as Promise<T>; };
  /** Pi's own dialog drawn in the view with Pi's component; without a screen, Pi's own dialog. */
  // What was said before it shows above it, taken when it is drawn, as a list takes it; Pi's own dialog, drawn
  // elsewhere, leaves it to Pi's chat. Stopped before it shows, it is left for the page.
  const inView = async <T>(signal: AbortSignal | undefined, make: (views: typeof import("./screen-view.ts"), told: () => Said[]) => Draw, pi: () => Promise<T | undefined> | undefined): Promise<T | undefined> => {
    const views = await import("./screen-view.ts").catch(() => undefined);
    if (signal?.aborted) return pi();
    if (views) {
      screen.start(over);
      if (!screen.headless) return screen.show<T>(flow, make(views, () => screen.take(flow)), over);
    }
    screen.pass(flow);
    return pi();
  };
  const held: Ui & { [HELD]: Ui } = Object.create(ui as object, {
    [HELD]: { value: ui },
    [TOLD]: { value: { flow } },
    // A flow held again from this one still tells what it draws.
    [DRAWN]: { value: drawn },
    // A list takes what its flow said when it is drawn (`said`); a view that only passes, such as one that waits, leaves
    // it for the flow's next list.
    custom: { value: (factory: Draw, options?: { blocked?: Blocked }) => (drawn(), flow.ended ? own((again) => again.custom!(factory, options)) : screen.show(flow, factory, over, options?.blocked)) },
    notify: { value: (message: string, type?: Said["type"]) => (flow.ended || screen.headless ? ui.notify?.(message, type) : flow.told.said.push({ message, ...(type ? { type } : {}) })) },
    // `secret`: what is typed is drawn as dots. Pi's own box, where nothing is drawn in the view, cannot hide it.
    // `text`: what the box starts with. Pi's own box cannot start with text, so there Pi's editor, which can, takes it:
    // an empty box would turn the saved text into nothing on Enter.
    input: {
      value: (title: string, placeholder?: string, opts?: { signal?: AbortSignal; secret?: boolean; text?: string }) => (drawn(), flow.ended ? own((again) => again.input!(title, placeholder, opts))
        : inView<string>(opts?.signal, (views, told) => views.input(title, placeholder, opts?.signal, told, opts?.secret === true, opts?.text), () => (opts?.text && ui.editor ? ui.editor(title, opts.text) : ui.input?.(title, placeholder, opts)))),
    },
    select: {
      value: (title: string, choices: string[], opts?: { signal?: AbortSignal }) => (drawn(), flow.ended ? own((again) => again.select!(title, choices, opts))
        : inView<string>(opts?.signal, (views, told) => views.select(title, choices, opts?.signal, told), () => ui.select?.(title, choices, opts))),
    },
    confirm: {
      value: async (title: string, message: string, opts?: { signal?: AbortSignal }) => {
        drawn();
        if (flow.ended) return own((again) => again.confirm!(title, message, opts));
        const pi = ui.confirm && (() => ui.confirm!(title, message, opts).then((yes) => (yes ? words.screen.yes : words.screen.no)));
        return (await inView<string>(opts?.signal, (views, told) => views.select([title, message].join("\n"), [words.screen.yes, words.screen.no], opts?.signal, told), () => pi?.())) === words.screen.yes;
      },
    },
  });
  return { context: Object.create(context as object, { ui: { value: held } }) as C, end: () => screen.end(flow), coming: () => screen.expect(flow) };
}

/**
 * A box to change a saved text in: it starts with `text`, so that the text is changed rather than typed again, and an
 * empty answer is one the user made. Held in the view, the view's box; elsewhere, as without a terminal, Pi's own box
 * cannot start with text, so Pi's editor, which can, takes it.
 */
export function changeText(ui: unknown, title: string, text: string): Promise<string | undefined> {
  const given = ui as (Ui & { [HELD]?: Ui }) | undefined;
  if (given?.[HELD]) return Promise.resolve(given.input?.(title, undefined, { text }));
  return Promise.resolve(text && given?.editor ? given.editor(title, text) : given?.input?.(title));
}

/**
 * What the flow that holds `ui` said with `notify` and has not shown, for a list about to be drawn with it to show
 * above its keys, in the page rather than at the top of the chat. Taken: no other list shows it again.
 */
export function said(ui: unknown): Said[] {
  const held = (ui as { [TOLD]?: { flow: Flow } } | undefined)?.[TOLD];
  const host = held && hosts.get((ui as { [HELD]?: object })[HELD] as object);
  return held && host ? host.take(held.flow) : [];
}

/**
 * Gives back what `said` took, for the next list or box of the page: the list that showed it ended without a key of the
 * user's, such as one that waited or was read again, so nobody is known to have read it.
 */
export function unsaid(ui: unknown, given: readonly Said[]): void {
  const held = (ui as { [TOLD]?: { flow: Flow } } | undefined)?.[TOLD];
  if (held) held.flow.told.said.unshift(...given);
}
