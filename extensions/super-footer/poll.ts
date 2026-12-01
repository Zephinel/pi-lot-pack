/**
 * One program read in the background, again every `every` ms while it is wanted (pr, runtime, custom
 * commands). The same rules as git status: one run at a time, a result from before `clear` or
 * `dispose` is dropped, a failed run is no value. Never while drawing.
 */
export interface PollOptions<T> {
  run(signal: AbortSignal): Promise<T | undefined>;
  /** Told when the value changed. */
  changed(): void;
  /** Read again this long after a run ends; none: only on `request`. */
  every?: number;
  later?: (work: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The longest wait Node's timers hold (2^31 - 1 ms, about 24.8 days). A longer one fires after 1 ms, which would run a
 * program without pause: every wait is kept within it here, for every caller, and an interval that
 * is not a number waits the longest.
 */
export const LONGEST = 2_147_483_647;
export const within = (ms: number): number => (Number.isFinite(ms) ? Math.min(Math.max(0, ms), LONGEST) : LONGEST);

export function createPoll<T>(options: PollOptions<T>) {
  const later = options.later ?? ((work, ms) => setTimeout(work, ms));
  const cancel = options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let value: T | undefined;
  let timer: unknown;
  let controller: AbortController | undefined;
  let running = false;
  let generation = 0;
  let stopped = false;

  const schedule = (ms: number) => {
    if (stopped || timer !== undefined) return;
    timer = later(() => { timer = undefined; void run(); }, within(ms));
  };

  async function run(): Promise<void> {
    if (stopped || running) return;
    running = true;
    const mine = generation;
    controller = new AbortController();
    let next: T | undefined;
    try {
      next = await options.run(controller.signal);
    } catch {
      next = undefined;
    }
    running = false;
    if (stopped || mine !== generation) return;
    if (!same(next, value)) {
      value = next;
      options.changed();
    }
    if (options.every !== undefined) schedule(options.every);
  }

  return {
    get value(): T | undefined { return value; },
    /** Read soon; a run already going or waiting covers it. */
    request(): void { if (!running) schedule(0); },
    /** Not wanted now: forget the value, drop a run going and one waiting. */
    clear(): void {
      generation += 1;
      controller?.abort();
      if (timer !== undefined) cancel(timer);
      timer = undefined;
      running = false;
      if (value !== undefined) { value = undefined; options.changed(); }
    },
    dispose(): void {
      stopped = true;
      generation += 1;
      if (timer !== undefined) cancel(timer);
      timer = undefined;
      controller?.abort();
    },
  };
}

export type Poll<T> = ReturnType<typeof createPoll<T>>;
