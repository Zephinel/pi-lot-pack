import { part, type FooterModule } from "./types.ts";

export const tokens: FooterModule = {
  id: "tokens",
  group: "context",
  priority: 15,
  forms(snapshot, words) {
    const { input, output } = snapshot.usage;
    if (!input && !output) return undefined;
    return { full: [part(words.modules.tokens(words.units.tokens(input), words.units.tokens(output)), "dim")] };
  },
  values: {
    input: (snapshot, words) => (snapshot.usage.input ? [part(words.units.tokens(snapshot.usage.input), "dim")] : undefined),
    output: (snapshot, words) => (snapshot.usage.output ? [part(words.units.tokens(snapshot.usage.output), "dim")] : undefined),
  },
};

/** Reads and writes of the prompt cache, and how much of the latest prompt it served. */
export const cache: FooterModule = {
  id: "cache",
  group: "context",
  priority: 20,
  forms(snapshot, words) {
    const { cacheRead, cacheWrite } = snapshot.usage;
    if (!cacheRead && !cacheWrite) return undefined;
    const counts = part(words.modules.cache.counts(words.units.tokens(cacheRead), words.units.tokens(cacheWrite)), "dim");
    if (snapshot.cacheHit === undefined) return { full: [counts] };
    const hit = part(words.modules.cache.hit(words.units.percent(snapshot.cacheHit)), "muted");
    return { full: [counts, part(" ", "dim"), hit], short: [hit] };
  },
  values: {
    read: (snapshot, words) => (snapshot.usage.cacheRead ? [part(words.units.tokens(snapshot.usage.cacheRead), "dim")] : undefined),
    write: (snapshot, words) => (snapshot.usage.cacheWrite ? [part(words.units.tokens(snapshot.usage.cacheWrite), "dim")] : undefined),
    hit: (snapshot, words) => (snapshot.cacheHit !== undefined ? [part(words.units.percent(snapshot.cacheHit), "muted")] : undefined),
  },
};
