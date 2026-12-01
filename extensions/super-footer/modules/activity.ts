import { type Effect, part, type FooterModule } from "./types.ts";

/**
 * The tools running, or else what Pi does: a light passes over it while it runs a tool or writes, it
 * breathes while it waits for the model or compacts. Not whether Pi waits for an answer: Pi tells extensions that a view
 * opened, not whether it asks a question or is a page the user opened, so that could not be said truly.
 */
export const activity: FooterModule = {
  stateEffects: ["shimmer", "breath"],
  id: "activity",
  group: "session",
  priority: 70,
  forms(snapshot, words) {
    const now = snapshot.activity;
    if (!now.tools.length) {
      if (!now.phase) return undefined;
      const said = words.modules.activity[now.phase];
      const effect: Effect | undefined = now.phase === "writing" ? "shimmer" : now.phase === "thinking" ? undefined : "breath";
      return { full: [{ ...part(said, "accent"), ...(effect ? { effect } : {}) }] };
    }
    const names = now.tools.map(([name, count]) => words.modules.activity.tool(name, count));
    return { full: [{ ...part(words.modules.activity.running(names), "accent"), effect: "shimmer" }], short: [{ ...part(names[0]!, "accent"), effect: "shimmer" }] };
  },
  values: {
    // What the module says now, whatever it is: the tools running or what Pi does.
    now: (snapshot, words) => activity.forms(snapshot, words)?.full,
    tools: (snapshot, words) => (snapshot.activity.tools.length
      ? [{ ...part(snapshot.activity.tools.map(([name, count]) => words.modules.activity.tool(name, count)).join(", "), "accent"), effect: "shimmer" }]
      : undefined),
  },
};
