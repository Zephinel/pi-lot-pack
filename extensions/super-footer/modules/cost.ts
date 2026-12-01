import { part, type FooterModule } from "./types.ts";

export const cost: FooterModule = {
  id: "cost",
  group: "context",
  priority: 40,
  forms(snapshot, words) {
    if (!snapshot.usage.cost && !snapshot.subscription) return undefined;
    const amount = words.units.cost(snapshot.usage.cost);
    return snapshot.subscription
      ? { full: [part(words.modules.cost.subscription(amount), "muted")], short: [part(amount, "muted")] }
      : { full: [part(amount, "muted")] };
  },
  values: { amount: (snapshot, words) => (snapshot.usage.cost ? [part(words.units.cost(snapshot.usage.cost), "muted")] : undefined) },
};
