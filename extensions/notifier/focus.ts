/**
 * Whether this Pi window is in front, as the terminal says. Asked to report focus (CSI ? 1004 h), a terminal sends
 * ESC [ I when its window comes to the front and ESC [ O when it goes behind, and says which at once each time it is
 * asked. Only Ghostty reports it for the whole app: Rex reports its own tabs and panes, not another app in front, so
 * there a window behind another app would count as in front, and its sounds would be lost. In every other terminal it
 * is not asked, and the window counts as behind: nothing is held back.
 */
const ASK = "\x1b[?1004h";
const STOP = "\x1b[?1004l";
/** Each report, to remove them from what is typed. */
const REPORTS = /\x1b\[[IO]/g;
/** The last report in what came in. */
const LAST = /\x1b\[([IO])(?![\s\S]*\x1b\[[IO])/;
/** The start of a report, at the end of what came in: the rest comes in the next part. */
const STARTED = /\x1b\[?$/;

type Input = { on(event: "data", listener: (chunk: unknown) => void): unknown; off(event: "data", listener: (chunk: unknown) => void): unknown };
type TerminalInput = (data: string) => { consume?: boolean; data?: string } | undefined;

export type Focus = {
  /** Only a report says so: before the first one, the window counts as behind. */
  inFront(): boolean;
  /** Asks again. The terminal answers at once, so a report that was lost does not count for long. */
  ask(): void;
  stop(): void;
};

/**
 * The reports are read where they enter, beside Pi: in its full-screen mode Pi takes them first for its own use, and an
 * extension's input handler never sees them. That handler only removes them from what is typed, where Pi does not.
 */
export function watchFocus(input: Input, write: (text: string) => unknown, ui?: { onTerminalInput?(handler: TerminalInput): () => void }): Focus {
  let front: boolean | undefined;
  let started = "";
  const read = (chunk: unknown) => {
    const text = started + String(chunk);
    const last = LAST.exec(text);
    if (last) front = last[1] === "I";
    started = STARTED.exec(text)?.[0] ?? "";
  };
  input.on("data", read);
  const unhook = ui?.onTerminalInput?.((data) => {
    const rest = data.replace(REPORTS, "");
    if (rest === data) return undefined;
    return rest ? { data: rest } : { consume: true };
  });
  return {
    inFront: () => front === true,
    ask: () => { write(ASK); },
    stop: () => {
      input.off("data", read);
      unhook?.();
      front = undefined;
      started = "";
      write(STOP);
    },
  };
}
