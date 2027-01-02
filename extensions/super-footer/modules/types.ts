import type { Words } from "../copy.ts";
import type { GitState } from "../git.ts";

/** What Pi is doing now: the tools running, by name and how many. */
export interface Activity {
  readonly tools: readonly (readonly [string, number])[];
  /** What Pi does between tools: waits for the model, which thinks or writes, or compacts. */
  readonly phase?: Phase;
}

export type Phase = "waiting" | "thinking" | "writing" | "compacting";

/**
 * Which color a pill takes, so that it is told apart from the pill it touches: its
 * own, the scheme's bright one, or its own made lighter or darker. Two pills too close in their own colors are always
 * apart in one of the last two: moving one far enough in lightness away from the other, one way or the other, is room the
 * scale always has. A tint tries smaller changes first and steps far last, so it has one shade more; elsewhere 4
 * is as 3.
 */
export type Shade = 0 | 1 | 2 | 3 | 4;

/** A color of Pi's theme, by name. */
export type Tone = "text" | "muted" | "dim" | "accent" | "success" | "warning" | "error";

/** Effects: rainbow is still; flow, shimmer and breath move, and only while Pi works. */
export type Effect = "rainbow" | "flow" | "shimmer" | "breath";

/**
 * How a block is drawn: `capsule` is a block join's own (a tint on a dark terminal, full on a light one), `powerline`
 * is full, which Fill calls solid, and `soft` is a tint on both.
 */
export type BlockForm = "capsule" | "powerline" | "soft";

/** A piece of text in one color. */
export interface Part {
  readonly text: string;
  readonly tone: Tone;
  readonly effect?: Effect;
  /**
   * The user chose this effect for the module: it is drawn whatever the footer's effect switches say, and is not
   * stilled for another moving effect. It still moves only while moving effects can move.
   */
  readonly chosen?: true;
  /** Added around a module's text: padding, an outline, a sign. A cut shortens the text, never these. */
  readonly frame?: true;
  /** A background tinted from this color: an item with a block (`blockOf` in `skins.ts`). */
  readonly fill?: Tone;
  /**
   * The state a full block takes in place of `fill`: it has one color, so the cells of `context.bar` cannot show in it
   * which line the context passed. Only the terminal's colors say which blocks are full (`tinted` in `view.ts`).
   */
  readonly state?: Tone;
  /** Drawn in the tint of `tone` with no background: the round ends and arrows of those blocks. */
  readonly edge?: boolean;
  /** Which block this part belongs to: its colors and weight follow it. */
  readonly form?: BlockForm;
  /**
   * Where this part starts among the cells of its pill, and how many the pill has: a light or a breath covers the whole
   * pill, its ends too.
   */
  readonly sweep?: { readonly at: number; readonly of: number };
  /** How fast a flowing rainbow flows, as a multiple of its own pace; 1 when not said. */
  readonly pace?: number;
  /** The color role of the item it belongs to (`palettes.ts`), set when the row is made. */
  readonly role?: import("../palettes.ts").Role;
  /** A block's end, at its start or its end: where two blocks join, the ends that face each other go. */
  readonly cap?: "start" | "end";
  /** A pill in one color with others (`fillColor`): the role its letters take their color from, as on its own pill. */
  readonly letterRole?: import("../palettes.ts").Role;
  /** That pill's color, filled in when the row is laid out; none: the terminal's background. */
  /** The pill an end or arrow stands on, with that pill's effect: a breathing pill's color breathes under the arrow too. */
  readonly under?: { readonly tone: Tone; readonly state?: Tone; readonly form?: BlockForm; readonly role?: import("../palettes.ts").Role; readonly shade?: Shade; readonly effect?: Effect; readonly chosen?: boolean };
  /** 1: the other shade of the role's color, for a pill next to one of the same color (set when the row is laid out). */
  readonly shade?: Shade;
  /**
   * The letters in the user's own color: drawn as they are, not moved to read on what is under them, which the
   * user takes on with the choice. An effect in the letters (rainbow) still wins.
   */
  readonly letters?: import("../palettes.ts").ModuleColor;
  /** Bold, by the user's choice. */
  readonly bold?: true;
  /** On the bar's track: a gray background of its own where no pill is under it (`context.bar`). */
  readonly track?: true;
  /**
   * What it shows where its track is not drawn: in a block, with `NO_COLOR` and in the page's list of values. An empty
   * cell of the bar is only track, so there it is a faint mark instead.
   */
  readonly offTrack?: string;
}

/** What a module shows, from the longest to the shortest. A form left out falls back to the longer one. */
export interface Forms {
  readonly full: readonly Part[];
  readonly short?: readonly Part[];
  readonly min?: readonly Part[];
}

/** A text another extension set with `setStatus`, and its key. */
export interface Status {
  readonly key: string;
  readonly text: string;
}

/** Everything the modules read, taken fresh for each frame. */
export interface Snapshot {
  readonly cwd: string;
  readonly home: string | undefined;
  /** As Pi gives it: null outside a repository, "detached" for a detached HEAD. */
  readonly branch: string | null;
  readonly sessionName: string | undefined;
  readonly model: { readonly id: string; readonly provider: string; readonly reasoning: boolean } | undefined;
  readonly thinking: string;
  readonly context: { readonly percent: number | null; readonly tokens: number | null; readonly window: number } | undefined;
  readonly usage: Usage;
  /** Of the latest answer: what share of its prompt came from the cache, 0 to 100. */
  readonly cacheHit: number | undefined;
  readonly subscription: boolean;
  /** Undefined outside a repository, before the first read, or when git failed. */
  readonly git: GitState | undefined;
  readonly activity: Activity;
  /** Pi works on a turn: from agent_start to agent_settled. */
  readonly busy: boolean;
  /** The texts other extensions set with `setStatus`, by key in alphabetical order, already cleaned, none empty. */
  readonly statuses: readonly Status[];
  /** When this frame is drawn, in ms: the clock, the turn's time, the session's time and its cost an hour. */
  readonly now: number;
  /** Counted in the session file, every branch: messages of the user and Pi, the user's alone, compactions. */
  readonly counts: { readonly messages: number; readonly turns: number; readonly compactions: number };
  /** The time used in the session up to `now`, in ms, without the breaks between its messages (`BREAK_MS`). */
  readonly sessionMs: number | undefined;
  /** The turn going on began then; the last one took this long. */
  readonly turn: { readonly startedAt: number | undefined; readonly lastMs: number | undefined };
  /** Tokens a second of Pi's last answer. */
  /** Tokens a second of Pi's answer: `now` while it writes (a guess from the characters), else the last one's. */
  readonly speed: { readonly perSecond: number; readonly now: boolean } | undefined;
  /** At this many tokens of context Pi compacts by itself; undefined when it does not. */
  readonly compactAt: number | undefined;
  readonly sessionId: string;
  readonly version: string;
  readonly host: { readonly name: string; readonly remote: boolean };
  readonly container: string | undefined;
  /** Read in the background, only in a trusted folder. */
  readonly runtime: { readonly name: string; readonly version: string } | undefined;
  readonly pr: PullRequest | undefined;
  /** Read from the repository's files, which runs nothing: an operation going on, and a linked worktree's name. */
  readonly repo: { readonly operation: string | undefined; readonly worktree: string | undefined } | undefined;
  /** The user's own modules by name: the text to show, or that the command waits to be allowed. */
  readonly custom: ReadonlyMap<string, { readonly text: string; readonly tone: Tone } | "not allowed">;
}

export interface PullRequest {
  readonly number: number;
  readonly draft: boolean;
  /** Undefined when it has no checks. */
  readonly checks: "passed" | "failed" | "running" | undefined;
}

export interface Usage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cost: number;
}

/** What one module's own settings may hold that its drawing reads: the rest is applied around it. */
export interface ModuleOptions {
  /** `context`, `context.bar`: from this percent yellow, from this red (by default 70 and 90). */
  readonly warn?: number;
  readonly error?: number;
  /** `thinking`: an effect for a level of its own, or none. */
  readonly levels?: Readonly<Partial<Record<ThinkingLevel, import("../effects.ts").EffectChoice>>>;
}

/** Pi's thinking levels, lowest first. */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** A value a module's format may show: undefined when it is empty or 0 now, so a group around it is left out. */
export type Value = (snapshot: Snapshot, words: Words, options: ModuleOptions) => readonly Part[] | undefined;

/** Where the browser page's module library lists a module (by its group). */
export const MODULE_GROUPS = ["system", "git", "session", "model", "context"] as const;
export type ModuleGroup = (typeof MODULE_GROUPS)[number];

export interface FooterModule {
  readonly id: string;
  readonly group: ModuleGroup;
  /** 0 to 100. When the row is too narrow, the lowest gives way first. */
  readonly priority: number;
  /** Nothing to show: undefined. */
  forms(snapshot: Snapshot, words: Words, options?: ModuleOptions): Forms | undefined;
  /** What the user's format may show, by name. Every module has them: a format is open to each. */
  readonly values: Readonly<Record<string, Value>>;
  /** Which of `ModuleOptions` this module reads; the settings refuse the others for it. */
  readonly options?: readonly (keyof ModuleOptions)[];
  /** The footer's effects its states may show: each can be on or off for this module alone. */
  readonly stateEffects?: readonly Effect[];
}

export const part = (text: string, tone: Tone): Part => ({ text, tone });
