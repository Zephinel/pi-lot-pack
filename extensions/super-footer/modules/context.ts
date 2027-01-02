import { type ModuleOptions, part, type FooterModule, type Part, type Snapshot, type Tone } from "./types.ts";

/** While Pi compacts, what tells how full the context is breathes with the activity. */
export const whileCompacting = (snapshot: Snapshot, parts: Part[]): Part[] =>
  snapshot.activity.phase === "compacting" ? parts.map((piece) => ({ ...piece, effect: "breath" })) : parts;

/** Above 70% the context is nearly full, above 90% Pi is about to compact: Pi's own footer uses the same marks. */
export const WARN = 70;
export const ERROR = 90;
/** The user's own lines, or Pi's. */
const linesOf = (options: ModuleOptions | undefined) => ({ warn: options?.warn ?? WARN, error: options?.error ?? ERROR });
const toneOf = (percent: number, options: ModuleOptions | undefined): Tone => {
  const { warn, error } = linesOf(options);
  return percent > error ? "error" : percent > warn ? "warning" : "text";
};
/** The color follows the number shown: 89.6% and 90.4% both read 90% and are both yellow. */
const shownTone = (percent: number, options: ModuleOptions | undefined): Tone => toneOf(percent < 10 ? percent : Math.round(percent), options);

const percentOf = (snapshot: Snapshot, words: Parameters<FooterModule["forms"]>[1], options: ModuleOptions | undefined): Part | undefined => {
  const usage = snapshot.context;
  if (!usage || usage.window <= 0) return undefined;
  if (usage.percent === null) return part(words.modules.context.unknown, "muted");
  return part(words.units.percent(usage.percent), shownTone(usage.percent, options));
};

export const context: FooterModule = {
  stateEffects: ["breath"],
  id: "context",
  group: "context",
  priority: 100,
  options: ["warn", "error"],
  forms(snapshot, words, options) {
    const usage = snapshot.context;
    const percent = percentOf(snapshot, words, options);
    if (!usage || !percent) return undefined;
    const used = usage.tokens === null ? words.modules.context.unknown : words.units.tokens(usage.tokens);
    return {
      full: whileCompacting(snapshot, [part(words.modules.context.short(percent.text), percent.tone), part(words.modules.context.used(used, words.units.tokens(usage.window)), "muted")]),
      short: whileCompacting(snapshot, [part(words.modules.context.short(percent.text), percent.tone)]),
      min: whileCompacting(snapshot, [percent]),
    };
  },
  values: {
    percent: (snapshot, words, options) => { const shown = percentOf(snapshot, words, options); return shown && whileCompacting(snapshot, [shown]); },
    used: (snapshot, words) => (snapshot.context?.tokens ? whileCompacting(snapshot, [part(words.units.tokens(snapshot.context.tokens), "muted")]) : undefined),
    window: (snapshot, words) => (snapshot.context?.window ? whileCompacting(snapshot, [part(words.units.tokens(snapshot.context.window), "muted")]) : undefined),
  },
};

const CELLS = 10;
/** Each cell fills in eighths, so the bar moves every 1.25%. */
const STEPS = 8;

/**
 * The context as a bar on a gray track: each cell colored by where it ends, green, then yellow from the cell that
 * reaches the warning line, red from the one that reaches the error line (the user's lines). The last filled cell can be
 * filled in part.
 */
const cellsOf = (snapshot: Snapshot, words: Parameters<FooterModule["forms"]>[1], options: ModuleOptions | undefined): Part[] | undefined => {
  const usage = snapshot.context;
  if (!usage || usage.window <= 0 || usage.percent === null) return undefined;
  const { warn, error } = linesOf(options);
  const glyphs = words.modules.contextBar;
  const state = shownTone(usage.percent, options);
  const filled = Math.max(0, Math.min(CELLS * STEPS, Math.round((usage.percent / 100) * CELLS * STEPS)));
  return Array.from({ length: CELLS }, (_, index) => {
    const end = ((index + 1) * 100) / CELLS;
    const tone: Tone = end >= error ? "error" : end >= warn ? "warning" : "success";
    const eighths = filled - index * STEPS;
    const text = eighths >= STEPS ? glyphs.full : eighths > 0 ? glyphs.eighths[eighths - 1]! : glyphs.empty;
    return { ...part(text, eighths > 0 ? tone : "dim"), track: true, ...(state === "text" ? {} : { state }), ...(eighths > 0 ? {} : { offTrack: glyphs.offTrack }) };
  });
};

export const contextBar: FooterModule = {
  stateEffects: ["breath"],
  id: "context.bar",
  group: "context",
  priority: 95,
  options: ["warn", "error"],
  forms(snapshot, words, options) {
    const cells = cellsOf(snapshot, words, options);
    const shown = percentOf(snapshot, words, options);
    if (!cells || !shown) return undefined;
    const percent = { ...shown, text: ` ${shown.text}` };
    return { full: whileCompacting(snapshot, [...cells, percent]), short: whileCompacting(snapshot, [percent]) };
  },
  values: {
    bar: (snapshot, words, options) => { const cells = cellsOf(snapshot, words, options); return cells && whileCompacting(snapshot, cells); },
    percent: (snapshot, words, options) => { const shown = snapshot.context?.percent !== null ? percentOf(snapshot, words, options) : undefined; return shown && whileCompacting(snapshot, [shown]); },
  },
};
