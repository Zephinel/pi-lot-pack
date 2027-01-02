import type { ExtensionContext, ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";

import type { Snapshot, Status, Usage } from "./modules/types.ts";
import { clean } from "./text.ts";

type Manager = ExtensionContext["sessionManager"];
type Model = ExtensionContext["model"];

const NONE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };

interface Counted {
  readonly input?: number;
  readonly output?: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
  readonly cost?: { readonly total?: number };
}

const add = (sum: { -readonly [K in keyof Usage]: number }, usage: Counted | undefined) => {
  if (!usage) return;
  sum.input += usage.input ?? 0;
  sum.output += usage.output ?? 0;
  sum.cacheRead += usage.cacheRead ?? 0;
  sum.cacheWrite += usage.cacheWrite ?? 0;
  sum.cost += usage.cost?.total ?? 0;
};

export interface Counts {
  readonly usage: Usage;
  /** Of the latest answer, as Pi's own footer reads it: cache reads over its whole prompt. */
  readonly cacheHit: number | undefined;
  readonly counts: Snapshot["counts"];
  /** What `timeUsed` counts from. */
  readonly made: readonly Made[];
}

/** A longer time without anything new in the session, while Pi does not work, is a break: it is not counted. */
export const BREAK_MS = 30 * 60_000;

const at = (timestamp: string | undefined): number | undefined => {
  const ms = Date.parse(timestamp ?? "");
  return Number.isNaN(ms) ? undefined : ms;
};
const counted = (gap: number, worked: boolean): number => (gap > 0 && (worked || gap <= BREAK_MS) ? gap : 0);
interface Entry { readonly type: string; readonly timestamp?: string; readonly message?: { readonly role?: string } }
/** When something was written down in the session, and by whom, for a message. */
interface Made { readonly ms: number; readonly role?: string }
/** By the entries' times, never by their places in the file: a copied session has its header's time and its labels after the messages it took over. */
const madeIn = (started: string | undefined, entries: readonly Entry[]): Made[] =>
  [{ type: "session", timestamp: started }, ...entries]
    .flatMap((entry: Entry) => { const ms = at(entry.timestamp); return ms === undefined ? [] : [{ ms, ...(entry.type === "message" ? { role: entry.message?.role ?? "" } : {}) }]; })
    .sort((a, b) => a.ms - b.ms);
/**
 * The time used in a session until now. What Pi or a tool answered, and the answer it works on now, was worked on since
 * the message before it or the start of its turn, however long that took and whatever else was written down meanwhile
 * (a label): so from now back.
 */
function timeUsed(made: readonly Made[], { busy, turn }: Pick<Snapshot, "busy" | "turn">, now: number): number | undefined {
  if (!made.length) return undefined;
  const all = busy && turn.startedAt !== undefined ? [...made, { ms: turn.startedAt, role: "user" }].sort((a, b) => a.ms - b.ms) : made;
  let used = 0;
  let next = now;
  let worked = busy;
  for (let index = all.length - 1; index >= 0; index--) {
    const { ms, role } = all[index]!;
    used += counted(next - ms, worked);
    next = ms;
    if (role !== undefined) worked = role === "assistant" || role === "toolResult";
  }
  return used;
}

/**
 * Tokens and cost of the whole session file, every branch, as Pi's own footer counts them. Scanning
 * copies all entries, so the result is kept until the session, its leaf or the model changes: every entry added moves
 * the leaf.
 */
export function createUsageCache() {
  let last: { manager: Manager; id: string; leaf: string | null; model: Model; counts: Counts } | undefined;
  return (manager: Manager, model: Model): Counts => {
    const id = manager.getSessionId();
    const leaf = manager.getLeafId();
    if (last && last.manager === manager && last.id === id && last.leaf === leaf && last.model === model) return last.counts;
    const sum = { ...NONE };
    let cacheHit: number | undefined;
    let messages = 0, turns = 0, compactions = 0;
    const entries = manager.getEntries() as readonly (Entry & { usage?: Counted; message?: { usage?: Counted } })[];
    for (const entry of entries) {
      if (entry.type === "message" && (entry.message?.role === "user" || entry.message?.role === "assistant")) messages += 1;
      if (entry.type === "message" && entry.message?.role === "user") turns += 1;
      if (entry.type === "compaction") compactions += 1;
      if (entry.type === "usage") add(sum, entry.usage);
      else if (entry.type === "message" && entry.message?.role === "assistant") {
        add(sum, entry.message.usage);
        const usage = entry.message.usage;
        const prompt = (usage?.input ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0);
        cacheHit = prompt > 0 ? ((usage?.cacheRead ?? 0) / prompt) * 100 : undefined;
      } else if (entry.type === "message" && entry.message?.role === "toolResult") add(sum, entry.message.usage);
      else if (entry.type === "branch_summary" || entry.type === "compaction") add(sum, entry.usage);
    }
    const counts = { usage: sum, cacheHit, counts: { messages, turns, compactions }, made: madeIn(manager.getHeader()?.timestamp, entries) };
    last = { manager, id, leaf, model, counts };
    return counts;
  };
}

export type UsageCache = ReturnType<typeof createUsageCache>;

/** What the modules read, taken fresh each frame: the cheap values have no event to wait for. */
export type Live = Pick<Snapshot, "thinking" | "git" | "activity" | "busy" | "turn" | "speed" | "version" | "host" | "container" | "runtime" | "pr" | "repo" | "custom"> & {
  /** Pi's compaction settings (`pi.getSettings().compaction`), to tell where it compacts by itself. */
  readonly compaction: Compaction | undefined;
};

interface Compaction {
  readonly enabled?: boolean;
  readonly reserveTokens?: number;
  readonly modelOverrides?: Readonly<Record<string, { readonly reserveTokens?: number } | undefined>>;
}

/**
 * Pi's own default room kept free before it compacts (`DEFAULT_COMPACTION_SETTINGS` in
 * `core/compaction/compaction.js`, not exported). A Pi with another default makes `context.left` off by the difference.
 */
const RESERVE = 16384;

/** Where Pi compacts by itself, as `getCompactionTokenSetting` resolves it: the model's own, the setting, the default. */
export function compactAt(compaction: Compaction | undefined, model: { provider: string; id: string } | undefined, window: number): number | undefined {
  if (compaction?.enabled === false || !model || !window) return undefined;
  const reserve = compaction?.modelOverrides?.[`${model.provider}/${model.id}`]?.reserveTokens ?? compaction?.reserveTokens ?? RESERVE;
  return window - reserve;
}

export function readSnapshot(ctx: ExtensionContext, data: ReadonlyFooterDataProvider, live: Live, usage: UsageCache, now: number): Snapshot {
  const model = ctx.model;
  const contextUsage = ctx.getContextUsage();
  const counts = usage(ctx.sessionManager, model);
  const window = contextUsage?.contextWindow || model?.contextWindow || 0;
  return {
    now,
    counts: counts.counts,
    sessionMs: timeUsed(counts.made, live, now),
    turn: live.turn,
    speed: live.speed,
    compactAt: compactAt(live.compaction, model, window),
    sessionId: ctx.sessionManager.getSessionId(),
    version: live.version,
    host: live.host,
    container: live.container,
    runtime: live.runtime,
    pr: live.pr,
    repo: live.repo,
    custom: live.custom,
    cwd: ctx.sessionManager.getCwd(),
    home: process.env.HOME ?? process.env.USERPROFILE,
    branch: data.getGitBranch(),
    sessionName: ctx.sessionManager.getSessionName(),
    model: model ? { id: model.id, provider: model.provider, reasoning: Boolean(model.reasoning) } : undefined,
    thinking: live.thinking,
    context: contextUsage ? { percent: contextUsage.percent, tokens: contextUsage.tokens, window } : undefined,
    usage: counts.usage,
    cacheHit: counts.cacheHit,
    git: live.git,
    activity: live.activity,
    busy: live.busy,
    // Pi's own footer asks its model runtime; extensions can ask only whether the provider signs in with OAuth.
    subscription: model ? ctx.modelRegistry.isUsingOAuth(model) : false,
    statuses: statusesOf(data),
  };
}

/** The texts other extensions set, by key in alphabetical order, cleaned; an empty one is not there. */
/** The keys are cleaned too: they are names on the settings pages; one with nothing left is not there. */
export const statusesOf = (data: Pick<ReadonlyFooterDataProvider, "getExtensionStatuses">): Status[] =>
  [...data.getExtensionStatuses().entries()].map(([key, text]) => ({ key: clean(key), text: clean(text) })).filter((one) => one.key && one.text).sort((a, b) => a.key.localeCompare(b.key));
