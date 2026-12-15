/**
 * The package's sandbox, of which a process has one, and the sessions that use it.
 *
 * A child session of pi-subagents runs in Pi's own process. The first session to arrive when the sandbox is down
 * owns it: it alone sets it up and takes it down. The others are guests, for as long as that set-up lasts.
 *
 *   down -> starting -> running -> draining -> closing -> down
 *
 * `draining` starts the moment the owner turns it off: nothing new is taken over, what runs finishes in it. A session
 * arriving during `draining` or `closing` waits, and finds it down. A set-up that fails goes back to down, and a guest
 * waiting for it does not take over.
 *
 * What is true of the package's sandbox is told by the phase alone. A session's `Hold` is usable while the phase is
 * `running` for the set-up it joined.
 */
import type { Told } from "../system-error.ts";

/** One time the sandbox is set up, until it is taken down. */
interface SetUp {
  /** Ends when it does: what went wrong, or nothing when it is up. */
  readonly up: Promise<Told | undefined>;
  /** The owner's: brings the running sandbox into line with the user's settings (BH-2). */
  readonly follow: () => void;
}

type Phase =
  | { name: "down" }
  | { name: "starting" | "running"; setUp: SetUp }
  | { name: "draining"; setUp: SetUp; gone: Promise<void>; done: () => void }
  | { name: "closing"; gone: Promise<void> };

/** A session's place in one set-up. */
export interface Hold {
  readonly owner: boolean;
  /** Ends when the set-up does: what went wrong, or nothing when it is up. */
  readonly up: Promise<Told | undefined>;
  usable(): boolean;
  /** The owner: from now on nothing new is taken over. A guest: nothing. Takes effect at once. */
  closeSoon(): void;
  /** The owner: takes the sandbox down, after its set-up has ended. A guest only stops using it. */
  leave(): Promise<void>;
}

/**
 * A note of the user's for the model: what the chat shows of it, and the text the model reads. Calls that one answer
 * was for share it, and the first of them to end sends it, in its own session. Plain data: another copy of this module
 * may make it.
 */
export interface SharedNote { readonly text: string; readonly details: { readonly about: readonly string[]; readonly note: string }; sent?: true }

export class SandboxCoordinator<Noted> {
  private phase: Phase = { name: "down" };
  private readonly takeDown: () => Promise<void>;

  private running = 0;
  private drained: (() => void)[] = [];
  /** The commands running now, as written, for the question about a site. */
  readonly commands = new Map<string, string>();
  /** What is being noted of each of them for the log. A site is the process's: the package does not say which command reached it. */
  readonly noting = new Map<string, Noted>();
  /** What is allowed while the commands run lasts while any command of the process runs (BF-2). */
  whileRunning = new Set<string>();
  /** Takes away a site question once the commands are done. */
  commandsDone = new AbortController();
  /** How many site questions are open, and who is told when that changes: a command's time limit stops while one is. */
  asking = 0;
  readonly onAsking = new Set<() => void>();

  constructor(takeDown: () => Promise<void>) { this.takeDown = takeDown; }

  /**
   * Joins the sandbox as it is now: as its owner when it is down, which calls `start` at once, or as a guest of the set-up
   * there is. Nothing, while one is on its way down: wait for `settled()`, then try again. `start` does not reject.
   */
  join(start: () => Promise<Told | undefined>, follow: () => void): Hold | undefined {
    const { phase } = this;
    if (phase.name === "draining" || phase.name === "closing") return undefined;
    if (phase.name !== "down") return this.guest(phase.setUp);
    let ended: (failed: Told | undefined) => void = () => {};
    const setUp: SetUp = { up: new Promise((resolve) => { ended = resolve; }), follow };
    this.phase = { name: "starting", setUp };
    void start().then((failed) => {
      const now = this.phase;
      // A set-up that failed has nothing to take down.
      if (failed && now.name === "draining" && now.setUp === setUp) now.done();
      if (failed && (now.name === "starting" || now.name === "draining") && now.setUp === setUp) this.phase = { name: "down" };
      if (!failed && now.name === "starting" && now.setUp === setUp) this.phase = { name: "running", setUp };
      ended(failed);
    });
    return this.owned(setUp);
  }

  private usable(setUp: SetUp): boolean {
    return this.phase.name === "running" && this.phase.setUp === setUp;
  }

  private guest(setUp: SetUp): Hold {
    return { owner: false, up: setUp.up, usable: () => this.usable(setUp), closeSoon: () => undefined, leave: () => Promise.resolve() };
  }

  private owned(setUp: SetUp): Hold {
    const closeSoon = () => {
      const now = this.phase;
      if ((now.name !== "starting" && now.name !== "running") || now.setUp !== setUp) return;
      let done = () => {};
      const gone = new Promise<void>((resolve) => { done = resolve; });
      this.phase = { name: "draining", setUp, gone, done };
    };
    return {
      owner: true, up: setUp.up, usable: () => this.usable(setUp), closeSoon,
      leave: async () => {
        closeSoon();
        await setUp.up;
        const now = this.phase;
        if (now.name !== "draining" || now.setUp !== setUp) return;
        const gone = this.takeDown().catch(() => undefined).then(() => { this.phase = { name: "down" }; now.done(); });
        this.phase = { name: "closing", gone };
        await gone;
      },
    };
  }

  /** Ends when the sandbox is no longer on its way down. */
  async settled(): Promise<void> {
    const { phase } = this;
    if (phase.name === "draining" || phase.name === "closing") await phase.gone;
  }

  /** Brings the running sandbox into line with the user's settings, before a command runs. */
  follow(): void {
    if (this.phase.name === "running") this.phase.setUp.follow();
  }

  commandStarted(id: string, command: string, noted: Noted): void {
    if (this.running++ === 0) this.commandsDone = new AbortController();
    this.commands.set(id, command);
    this.noting.set(id, noted);
  }

  commandEnded(id: string): void {
    this.noting.delete(id);
    this.commands.delete(id);
    if (--this.running > 0) return;
    // The process's commands are done: what was allowed while they ran ends, and a question still open goes away.
    this.whileRunning = new Set();
    this.commandsDone.abort();
    const waiting = this.drained;
    this.drained = [];
    for (const done of waiting) done();
  }

  get anyRunning(): boolean { return this.running > 0; }

  /** Ends when no command of the process runs. */
  idle(): Promise<void> {
    return this.running === 0 ? Promise.resolve() : new Promise((done) => { this.drained.push(done); });
  }
}

const KEY = Symbol.for("pi-permissions.sandbox-coordinators.v1");
const KEEPERS = Symbol.for("pi-permissions.sandbox-note-keepers.v1");

/**
 * By a running command's id, how a note reaches the session whose call runs it, which may be another session of this
 * process. Apart from the coordinator, whose shape copies of this module share: a coordinator an older copy made still
 * works, and its commands have no keeper.
 */
export function noteKeepers(): Map<string, (note: SharedNote) => void> {
  const root = globalThis as unknown as Record<symbol, Map<string, (note: SharedNote) => void> | undefined>;
  return (root[KEEPERS] ??= new Map());
}

/** The coordinator of a package's sandbox. Kept on `globalThis`: a child session may load its own copy of this module. */
export function coordinatorOf<Noted, Backend extends { reset(): Promise<void> }>(backend: Backend): SandboxCoordinator<Noted> {
  const root = globalThis as unknown as Record<symbol, WeakMap<object, SandboxCoordinator<Noted>> | undefined>;
  const all = (root[KEY] ??= new WeakMap());
  let coordinator = all.get(backend);
  if (!coordinator) { coordinator = new SandboxCoordinator<Noted>(() => backend.reset()); all.set(backend, coordinator); }
  return coordinator;
}
