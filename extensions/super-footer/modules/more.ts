/**
 * The modules of phase 5 that read what Pi, the session or the system already give, plus the ones read in the
 * background: nothing here runs a program while drawing.
 */
import { whileCompacting } from "./context.ts";
import { part, type FooterModule, type Part } from "./types.ts";

/** Only after this long does a cost an hour mean something. */
const RATE_AFTER = 5 * 60_000;

export const provider: FooterModule = {
  id: "provider",
  group: "model",
  priority: 35,
  forms: (snapshot) => (snapshot.model ? { full: [part(snapshot.model.provider, "dim")] } : undefined),
  values: { name: (snapshot) => (snapshot.model ? [part(snapshot.model.provider, "dim")] : undefined) },
};

/** The provider signs in with OAuth: the nearest extensions get to Pi's own subscription check. */
export const subscription: FooterModule = {
  id: "subscription",
  group: "model",
  priority: 30,
  forms: (snapshot, words) => (snapshot.subscription ? { full: [part(words.modules.subscription, "dim")] } : undefined),
  values: { text: (snapshot, words) => (snapshot.subscription ? [part(words.modules.subscription, "dim")] : undefined) },
};

export const contextLeft: FooterModule = {
  stateEffects: ["breath"],
  id: "context.left",
  group: "context",
  priority: 45,
  forms(snapshot, words) {
    const used = snapshot.context?.tokens;
    if (snapshot.compactAt === undefined || used === null || used === undefined) return undefined;
    const left = words.units.tokens(Math.max(0, snapshot.compactAt - used));
    return {
      full: whileCompacting(snapshot, [part(words.modules.contextLeft.full(left), "muted")]),
      short: whileCompacting(snapshot, [part(words.modules.contextLeft.short(left), "muted")]),
    };
  },
  values: {
    left: (snapshot, words) => {
      const used = snapshot.context?.tokens;
      if (snapshot.compactAt === undefined || used === null || used === undefined) return undefined;
      return whileCompacting(snapshot, [part(words.units.tokens(Math.max(0, snapshot.compactAt - used)), "muted")]);
    },
  },
};

export const compactions: FooterModule = {
  id: "compactions",
  group: "context",
  priority: 12,
  forms: (snapshot, words) => (snapshot.counts.compactions ? { full: [part(words.modules.compactions(snapshot.counts.compactions), "dim")] } : undefined),
  values: { count: (snapshot) => (snapshot.counts.compactions ? [part(String(snapshot.counts.compactions), "dim")] : undefined) },
};

export const costRate: FooterModule = {
  id: "cost.rate",
  group: "context",
  priority: 25,
  forms(snapshot, words) {
    if (!snapshot.usage.cost || snapshot.startedAt === undefined || snapshot.now - snapshot.startedAt < RATE_AFTER) return undefined;
    const hours = (snapshot.now - snapshot.startedAt) / 3_600_000;
    return { full: [part(words.modules.cost.rate(words.units.cost(snapshot.usage.cost / hours)), "dim")] };
  },
  values: {
    rate: (snapshot, words) => {
      if (!snapshot.usage.cost || snapshot.startedAt === undefined || snapshot.now - snapshot.startedAt < RATE_AFTER) return undefined;
      return [part(words.units.cost(snapshot.usage.cost / ((snapshot.now - snapshot.startedAt) / 3_600_000)), "dim")];
    },
  },
};

export const speed: FooterModule = {
  id: "speed",
  group: "context",
  priority: 22,
  forms: (snapshot, words) => (snapshot.speed ? { full: [part((snapshot.speed.now ? words.modules.speedNow : words.modules.speed)(snapshot.speed.perSecond), "dim")] } : undefined),
  values: { speed: (snapshot) => (snapshot.speed ? [part(String(Math.round(snapshot.speed.perSecond)), "dim")] : undefined) },
};

export const turn: FooterModule = {
  id: "turn",
  group: "session",
  priority: 18,
  forms: (snapshot, words) => (snapshot.counts.turns ? { full: [part(words.modules.turn(snapshot.counts.turns), "dim")] } : undefined),
  values: { count: (snapshot) => (snapshot.counts.turns ? [part(String(snapshot.counts.turns), "dim")] : undefined) },
};

/** The turn going on, counting while Pi works; then how long the last one took. */
export const elapsed: FooterModule = {
  id: "elapsed",
  group: "session",
  priority: 28,
  forms(snapshot, words) {
    const { startedAt, lastMs } = snapshot.turn;
    const ms = startedAt !== undefined ? Math.max(0, snapshot.now - startedAt) : lastMs;
    if (ms === undefined) return undefined;
    const time = words.units.seconds(ms);
    const tone = startedAt !== undefined ? "muted" : "dim";
    return { full: [part(words.modules.elapsed(time), tone)], short: [part(time, tone)] };
  },
  values: {
    time: (snapshot, words) => {
      const { startedAt, lastMs } = snapshot.turn;
      const ms = startedAt !== undefined ? Math.max(0, snapshot.now - startedAt) : lastMs;
      return ms === undefined ? undefined : [part(words.units.seconds(ms), startedAt !== undefined ? "muted" : "dim")];
    },
  },
};

export const sessionTime: FooterModule = {
  id: "session.time",
  group: "session",
  priority: 8,
  forms(snapshot, words) {
    if (snapshot.startedAt === undefined) return undefined;
    const time = words.units.minutes(Math.max(0, snapshot.now - snapshot.startedAt));
    return { full: [part(words.modules.sessionTime(time), "dim")], short: [part(time, "dim")] };
  },
  values: { time: (snapshot, words) => (snapshot.startedAt === undefined ? undefined : [part(words.units.minutes(Math.max(0, snapshot.now - snapshot.startedAt)), "dim")]) },
};

export const time: FooterModule = {
  id: "time",
  group: "system",
  priority: 5,
  forms: (snapshot, words) => ({ full: [part(words.units.clock(snapshot.now), "dim")] }),
  values: { time: (snapshot, words) => [part(words.units.clock(snapshot.now), "dim")] },
};

export const sessionId: FooterModule = {
  id: "session.id",
  group: "session",
  priority: 3,
  forms(snapshot) {
    const id = snapshot.sessionId;
    return id ? { full: [part(id.length > 9 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id, "dim")] } : undefined;
  },
  values: { id: (snapshot) => (snapshot.sessionId ? [part(snapshot.sessionId, "dim")] : undefined) },
};

export const messages: FooterModule = {
  id: "messages",
  group: "session",
  priority: 6,
  forms: (snapshot, words) => (snapshot.counts.messages ? { full: [part(words.modules.messages(snapshot.counts.messages), "dim")] } : undefined),
  values: { count: (snapshot) => (snapshot.counts.messages ? [part(String(snapshot.counts.messages), "dim")] : undefined) },
};

export const version: FooterModule = {
  id: "version",
  group: "system",
  priority: 2,
  forms: (snapshot, words) => ({ full: [part(words.modules.version(snapshot.version), "dim")] }),
  values: { version: (snapshot) => [part(snapshot.version, "dim")] },
};

export const host: FooterModule = {
  id: "host",
  group: "system",
  priority: 32,
  forms(snapshot, words) {
    const { name, remote } = snapshot.host;
    if (!name) return undefined;
    return remote ? { full: [part(words.modules.host.remote(name), "warning")], short: [part(name, "warning")] } : { full: [part(name, "dim")] };
  },
  values: { name: (snapshot) => (snapshot.host.name ? [part(snapshot.host.name, snapshot.host.remote ? "warning" : "dim")] : undefined) },
};

export const container: FooterModule = {
  id: "container",
  group: "system",
  priority: 31,
  forms: (snapshot) => (snapshot.container ? { full: [part(snapshot.container, "muted")] } : undefined),
  values: { name: (snapshot) => (snapshot.container ? [part(snapshot.container, "muted")] : undefined) },
};

export const runtime: FooterModule = {
  id: "runtime",
  group: "system",
  priority: 26,
  forms: (snapshot, words) => (snapshot.runtime ? { full: [part(words.modules.runtime(snapshot.runtime.name, snapshot.runtime.version), "dim")] } : undefined),
  values: {
    name: (snapshot) => (snapshot.runtime ? [part(snapshot.runtime.name, "dim")] : undefined),
    version: (snapshot) => (snapshot.runtime ? [part(snapshot.runtime.version, "dim")] : undefined),
  },
};

export const gitLines: FooterModule = {
  id: "git.lines",
  group: "git",
  priority: 65,
  forms(snapshot, words) {
    const { added, removed } = snapshot.git ?? {};
    if (!added && !removed) return undefined;
    return { full: [part(words.modules.lines.added(added ?? 0), "success"), part(" ", "dim"), part(words.modules.lines.removed(removed ?? 0), "error")] };
  },
  values: {
    added: (snapshot) => (snapshot.git?.added ? [part(String(snapshot.git.added), "success")] : undefined),
    removed: (snapshot) => (snapshot.git?.removed ? [part(String(snapshot.git.removed), "error")] : undefined),
  },
};

/** A rebase, merge, cherry-pick, revert or bisect going on: what to finish before anything else. */
export const gitOperation: FooterModule = {
  id: "git.state",
  group: "git",
  priority: 85,
  forms: (snapshot) => (snapshot.repo?.operation ? { full: [part(snapshot.repo.operation, "warning")] } : undefined),
  values: { operation: (snapshot) => (snapshot.repo?.operation ? [part(snapshot.repo.operation, "warning")] : undefined) },
};

export const gitWorktree: FooterModule = {
  id: "git.worktree",
  group: "git",
  priority: 55,
  forms(snapshot, words) {
    const name = snapshot.repo?.worktree;
    return name ? { full: [part(words.modules.worktree(name), "muted")], short: [part(name, "muted")] } : undefined;
  },
  values: { name: (snapshot) => (snapshot.repo?.worktree ? [part(snapshot.repo.worktree, "muted")] : undefined) },
};

export const pr: FooterModule = {
  id: "pr",
  group: "git",
  priority: 58,
  forms(snapshot, words) {
    const found = snapshot.pr;
    if (!found) return undefined;
    const say = words.modules.pr;
    const number = part(say.number(found.number), found.draft ? "dim" : "accent");
    const tone: Part["tone"] = found.checks === "failed" ? "error" : found.checks === "passed" ? "success" : "warning";
    const draft = found.draft ? [part(" ", "dim"), part(say.draft, "dim")] : [];
    if (!found.checks) return { full: [number, ...draft] };
    return {
      full: [number, ...draft, part(" ", "dim"), part(say.checks[found.checks], tone)],
      short: [number, part(" ", "dim"), part(say.mark[found.checks], tone)],
      min: [number],
    };
  },
  values: {
    number: (snapshot, words) => (snapshot.pr ? [part(words.modules.pr.number(snapshot.pr.number), snapshot.pr.draft ? "dim" : "accent")] : undefined),
    draft: (snapshot, words) => (snapshot.pr?.draft ? [part(words.modules.pr.draft, "dim")] : undefined),
    checks: (snapshot, words) => {
      const checks = snapshot.pr?.checks;
      return checks ? [part(words.modules.pr.checks[checks], checks === "failed" ? "error" : checks === "passed" ? "success" : "warning")] : undefined;
    },
  },
};
