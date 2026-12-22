/**
 * A dialog of an extension's own, said on Pi's event bus as the extension's own event `<extension>:dialog`
 * (`{ v: 1, open }`). A notifier may tell each dialog drawn while the model works (Pi's `ui_prompt_start`) as a
 * question from Pi; a dialog the extension opened for itself (a page the user asked for, a question it tells about
 * itself) is said to be its own, and notifier's adapter for the extension hears it. The extension knows no notifier.
 * It is said when the dialog is drawn, not before: until then the extension holds nothing, and a question that comes
 * meanwhile is still told.
 */

/** What draws a dialog: the methods of Pi's `ctx.ui` it tells notifier about. */
const DRAWS = ["custom", "select", "input", "confirm", "editor"] as const;

/**
 * On the `ui` given out: Pi's own `ui` under it, so that `hold` (`screen.ts`) keeps one view for it whoever draws, and
 * what says that a dialog is drawn, for `hold` to call when it draws in that view without calling the methods here.
 */
export const ORIGIN = Symbol("origin");
export const DRAWN = Symbol("drawn");

export interface Bus {
  events?: { emit?(channel: string, data: unknown): void };
}

const ACTIVE_OWN = new WeakMap<object, { readonly source: string; readonly active: () => boolean }>();

/**
 * `context` as one whose first dialog says it is the extension's own; `end` says it is over, if one was drawn. Pi's
 * context is read as it is used: its `ui` is read anew each time, as Pi's own getter checks the session is current.
 */
export function ownDialogs<C extends object>(pi: Bus, context: C, source: string): { context: C; end(): void } {
  const existing = ACTIVE_OWN.get(context);
  if (existing && existing.source === source && existing.active()) return { context, end: () => undefined };
  const channel = `${source}:dialog`;
  let drawn = false;
  /** After `end`: the context may still be kept and used (a later question), but what it draws is no longer its own. */
  let over = false;
  const wrapped = new WeakMap<object, object>();
  const wrap = (ui: unknown): unknown => {
    if (typeof ui !== "object" || ui === null) return ui;
    const known = wrapped.get(ui);
    if (known) return known;
    const methods = ui as Record<string | symbol, unknown>;
    const claim = () => {
      if (drawn || over) return;
      drawn = true;
      pi.events?.emit?.(channel, { v: 1, open: true });
    };
    const draws = Object.fromEntries(DRAWS.filter((name) => typeof methods[name] === "function").map((name) => [name, {
      value: (...args: unknown[]) => {
        claim();
        return (methods[name] as (...args: unknown[]) => unknown).apply(ui, args);
      },
    }]));
    const own = Object.create(ui, { ...draws, [ORIGIN]: { value: methods[ORIGIN] ?? ui }, [DRAWN]: { value: claim } }) as object;
    wrapped.set(ui, own);
    return own;
  };
  const wrappedContext = Object.create(context, { ui: { get: () => wrap((context as { ui?: unknown }).ui) } }) as C;
  ACTIVE_OWN.set(wrappedContext, { source, active: () => !over });
  return {
    context: wrappedContext,
    end: () => {
      over = true;
      if (!drawn) return;
      drawn = false;
      // Where a command opened another session, Pi took this one's event bus away, and those who listened on it.
      try { pi.events?.emit?.(channel, { v: 1, open: false }); } catch { /* no one is left to tell */ }
    },
  };
}
