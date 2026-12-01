import { type ModuleOptions, part, type FooterModule, type Part, type Snapshot, type ThinkingLevel } from "./types.ts";

export const model: FooterModule = {
  id: "model",
  group: "model",
  priority: 90,
  forms(snapshot, words) {
    return snapshot.model ? { full: [part(snapshot.model.id, "text")] } : { full: [part(words.modules.model.none, "warning")] };
  },
  values: {
    id: (snapshot, words) => [snapshot.model ? part(snapshot.model.id, "text") : part(words.modules.model.none, "warning")],
    provider: (snapshot) => (snapshot.model ? [part(snapshot.model.provider, "muted")] : undefined),
  },
};

/** The levels with a rainbow, and how fast each flows: once round in 12, 6 and 3 seconds (`effects.ts`). */
const DEEP: Readonly<Record<string, number>> = { high: 0.5, xhigh: 1, max: 2 };

/**
 * A rainbow from high up: a costly turn, seen at a glance. It flows all the while Pi works, faster the deeper the level
 * (only while the model thought, and stilled by a light or a breath, it was hardly seen).
 * The user may give a level an effect of its own, or none; a choice is drawn whatever the switches say, as a
 * module's is.
 */
const effectOf = (snapshot: Snapshot, options: ModuleOptions | undefined): Pick<Part, "effect" | "chosen" | "pace"> => {
  const chosen = options?.levels?.[snapshot.thinking as ThinkingLevel];
  const pace = Object.hasOwn(DEEP, snapshot.thinking) ? { pace: DEEP[snapshot.thinking]! } : {};
  if (chosen) return chosen === "none" ? {} : { effect: chosen, chosen: true, ...pace };
  return Object.hasOwn(DEEP, snapshot.thinking) ? { effect: "flow", ...pace } : {};
};

/** Shown only for a model that can think, as Pi's own footer does. */
export const thinking: FooterModule = {
  stateEffects: ["rainbow", "flow"],
  id: "thinking",
  group: "model",
  priority: 50,
  options: ["levels"],
  forms(snapshot, words, options) {
    if (!snapshot.model?.reasoning) return undefined;
    const tone = snapshot.thinking === "off" ? "dim" : "muted";
    const shown = (text: string): Part => ({ ...part(text, tone), ...effectOf(snapshot, options) });
    return { full: [shown(words.modules.thinking.full(snapshot.thinking))], short: [shown(snapshot.thinking)] };
  },
  values: {
    level: (snapshot, _words, options) => (snapshot.model?.reasoning
      ? [{ ...part(snapshot.thinking, snapshot.thinking === "off" ? "dim" : "muted"), ...effectOf(snapshot, options) }]
      : undefined),
  },
};
