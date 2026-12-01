/**
 * A question does not open while the user types. A key meant for the message being written would answer it: Enter
 * would pick its first option. A question opens at once when no key came in the last second, else one second after the
 * last key, as Codex holds an approval while the composer is busy (`bottom_pane/mod.rs`,
 * `APPROVAL_PROMPT_TYPING_IDLE_DELAY`). An extension that asks watches the terminal of its session from its start, as only
 * keys seen before the question is due count.
 */
import { onStop } from "./stop.ts";

/** How long no key must come before a question opens. */
export const QUIET_MS = 1000;

interface TerminalUi { onTerminalInput?(handler: (data: string) => { consume?: boolean } | undefined): () => void }
interface Clock { now(): number; wait(ms: number, signal?: AbortSignal): Promise<void> }

/** The hold could not be kept: no question is shown, and the call is blocked as one that could not be judged. */
export class TypingUnknown extends Error {}

const realClock: Clock = {
  now: () => Date.now(),
  wait: (ms, signal) => new Promise((done) => {
    const timer = setTimeout(() => { stop(); done(); }, ms);
    const stop = onStop(signal, () => { clearTimeout(timer); done(); });
  }),
};
let clock = realClock;
/** Tests replace the clock; without one, the real one. */
export function useClock(next?: Clock): void { clock = next ?? realClock; }

const watched = new WeakMap<object, { last: number; users: number; holding: number; release(): void }>();

/**
 * What comes from the terminal and is no key pressed, told by its kind in the terminal's protocol, not one answer at a
 * time: a key let go (the kitty keyboard protocol's `:3`, as pi-tui's `isKeyRelease` reads it); a string the terminal
 * sends (OSC, DCS, APC, PM, SOS: colors, the clipboard, graphics); a report (a CSI with a private mark `< = > ?`, as
 * the mouse and the answers about the terminal and its modes have, or with an intermediate byte, or ending in `c`, `n`,
 * `t`; the cursor's place, `row;column R`, but not `1;… R`, which is also F3; the window getting or losing the
 * keyboard; the older mouse report). A key has none of these forms.
 */
const NOT_A_KEY = new RegExp(`^(?:${[
  /\x1b\[[\d;:]*;\d+:3(?:;[\d:]*)?[u~A-HPQS]/,
  /\x1b[\]P_^X][\s\S]+(?:\x07|\x1b\\)/,
  /\x1b\[[<=>?][\s\S]*/,
  /\x1b\[[\d;:]*[ -/]+[@-~]/,
  /\x1b\[[\d;:]*[cnt]/,
  /\x1b\[(?!1;)\d+;\d+R/,
  /\x1b\[[IO]/,
  /\x1b\[M[\s\S]{3}/,
].map((kind) => kind.source).join("|")})$`);

/**
 * Whether a piece of terminal input is the user typing. Every input is, but the kinds above: the keys are not listed
 * (Delete, the arrows, Home and End were not in the list, and an Enter after one answered a
 * question). An input this does not know holds a question for a second; one wrongly left out would let a key answer it.
 * This reads the terminal's bytes a second time, after Pi: Pi hands a listener no kind with them.
 */
function typed(data: string): boolean {
  if (!data.startsWith("\x1b") || data.startsWith("\x1b[200~")) return true;
  return !NOT_A_KEY.test(data);
}

/** Starts watching `ui`'s keys, without taking any; returns what stops it. A UI without terminal input is not watched. */
export function watchTyping(ui: unknown): () => void {
  const terminal = ui as TerminalUi | undefined;
  if (!terminal || typeof terminal.onTerminalInput !== "function") return () => undefined;
  let entry = watched.get(terminal);
  if (!entry) {
    const made = { last: -Infinity, users: 0, holding: 0, release: () => undefined as void };
    made.release = terminal.onTerminalInput((data) => {
      // A key for an open question of ours is its answer, not typing.
      if (made.holding === 0 && typed(data)) made.last = clock.now();
      return undefined;
    });
    watched.set(terminal, made);
    entry = made;
  }
  entry.users++;
  let done = false;
  const own = entry;
  return () => {
    if (done) return;
    done = true;
    if (--own.users > 0) return;
    own.release();
    watched.delete(terminal);
  };
}

/** The watch of `ui`, or of the UI it was made from (the one view hands out a UI made from Pi's, `screen.ts`). */
function watchOf(ui: unknown): { last: number; holding: number } | undefined {
  for (let at = ui; at && typeof at === "object"; at = Object.getPrototypeOf(at)) {
    const entry = watched.get(at);
    if (entry) return entry;
  }
  return undefined;
}

/**
 * While a question of ours is open, the keys are its answer, not typing: they do not hold the next question. Keys typed
 * once it is closed count again. Returns what ends it; safe to call twice.
 */
export function holdKeys(ui: unknown): () => void {
  const watch = watchOf(ui);
  if (!watch) return () => undefined;
  watch.holding++;
  let ended = false;
  return () => { if (!ended) { ended = true; watch.holding--; } };
}

/**
 * Resolves when no key has come for `QUIET_MS`, and at a stop; `undefined` when nothing needs waiting for: nothing
 * watches, or no key came within the last second. Throws, or rejects, with `TypingUnknown` when the hold cannot be kept.
 */
export function untilQuiet(ui: unknown, signal?: AbortSignal): Promise<void> | undefined {
  const failed = (error: unknown) => new TypingUnknown(error instanceof Error ? error.message : String(error));
  let watch: { last: number } | undefined;
  try {
    watch = watchOf(ui);
    if (!watch || signal?.aborted || !(watch.last + QUIET_MS - clock.now() > 0)) return undefined;
  } catch (error) { throw failed(error); }
  const held = watch;
  return (async () => {
    try {
      for (;;) {
        const left = held.last + QUIET_MS - clock.now();
        if (signal?.aborted || !(left > 0)) return;
        await clock.wait(left, signal);
      }
    } catch (error) { throw failed(error); }
  })();
}
