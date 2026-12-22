/**
 * How often the user allowed each rule a question offered, one call at a time, for the question to say from the third
 * time, and which tools are allowed so again and again that a look at their code is offered.
 * Read from the log file, never on the way of a call; the answers given since it was read are counted apart.
 */
import type { AuditEntry, AuditLog } from "../../src/permissions/audit-log.ts";
import { allowedCounts, HABIT, keyOf, ruleCounts, type RuleCount } from "../../src/permissions/allowed-counts.ts";
import type { Catalog } from "../../src/permissions/catalog.ts";
import type { Decision, Suggestion } from "../../src/permissions/evaluate/types.ts";

/** `habitual`: told after each reading, with the tools allowed one call at a time at least `HABIT` times. */
export function createHabits(log: AuditLog, catalog: Catalog, habitual: (tools: readonly string[]) => Promise<void>) {
  /** How often the user allowed each rule a question offered, one call at a time, for the question to say from the third time. */
  const allowedBefore = new Map<string, number>();
  /**
   * The answers given since, each by the id of its log entry: a reading of the log counts those it found, whenever they
   * were written, and they then leave this list; the others stay until a reading finds them.
   */
  let allowedSince: { key: string; id: string }[] = [];
  /** How each allow rule fared in the log, and the calls recorded since it was read, by the id of their entries as the answers are. */
  const rulesBefore = new Map<string, RuleCount>();
  let rulesSince: { allowed: readonly string[]; asked: readonly string[]; summary?: string; time: string; id: string }[] = [];
  let counting: Promise<void> = Promise.resolve();
  return {
    /** Read from the log file: never on the way of a call. */
    count(): void { counting = counting.then(async () => {
      const history = await log.forCounts();
      const read = new Set(history.map((entry) => entry.id));
      const counts = allowedCounts(history, (tool) => catalog.identify(tool));
      allowedBefore.clear();
      for (const [key, { count }] of counts) allowedBefore.set(key, count);
      allowedSince = allowedSince.filter((allow) => !read.has(allow.id));
      rulesBefore.clear();
      for (const [id, count] of ruleCounts(history)) rulesBefore.set(id, count);
      rulesSince = rulesSince.filter((call) => !read.has(call.id));
      const tools = [...counts.values()].flatMap(({ count, offered }) => (offered.kind === "tool" && count >= HABIT ? [offered.tool] : []));
      await habitual(tools).catch(() => undefined);
    }).catch(() => undefined); },
    /** Resolves when the answers have been counted after the last one. */
    counted: () => counting,
    /** What the log counted, and the answers given since it was read, which it could not count yet. */
    habit(suggestion: Suggestion, project: string): number { const key = keyOf(suggestion, project) ?? ""; return (allowedBefore.get(key) ?? 0) + allowedSince.filter((allow) => allow.key === key).length; },
    /** How an allow rule fared: in the log, and in the calls recorded since it was read. */
    ruleCount(id: string): RuleCount {
      const known = rulesBefore.get(id) ?? { allowed: 0, asked: 0 };
      const since = rulesSince.filter((call) => call.allowed.includes(id) || call.asked.includes(id));
      const asked = since.filter((call) => call.asked.includes(id));
      // The latest by when it was decided, as a reading of the log has it: an entry can be written after a later one.
      const latest = asked.filter((call) => call.summary).reduce<(typeof asked)[number] | undefined>((found, call) => (found && found.time > call.time ? found : call), undefined);
      const newer = latest && !(known.lastTime !== undefined && known.lastTime > latest.time);
      const last = newer ? { last: latest.summary, lastTime: latest.time } : known.last === undefined ? {} : { last: known.last, lastTime: known.lastTime };
      return { allowed: known.allowed + since.filter((call) => call.allowed.includes(id)).length, asked: known.asked + asked.length, ...last };
    },
    /** A call was recorded: the allow rules its entry names count, as a reading of the log counts them (`ruleCounts`). */
    recorded(entry: AuditEntry & { id: string }): void {
      const counted = ruleCounts([entry]);
      const allowed = [...counted].filter(([, count]) => count.allowed).map(([id]) => id);
      const asked = [...counted].filter(([, count]) => count.asked).map(([id]) => id);
      if (allowed.length || asked.length) rulesSince.push({ allowed, asked, summary: typeof entry.summary === "string" ? entry.summary : undefined, time: entry.time, id: entry.id });
    },
    /** The user allowed a call once, recorded as the log entry `id`: each rule its question offered counts. */
    allowedOnce(decision: Decision, project: string, id: string): void {
      for (const offered of decision.suggestion ? [decision.suggestion, ...(decision.more ?? [])] : []) {
        const key = keyOf(offered, project);
        if (key) allowedSince.push({ key, id });
      }
    },
  };
}
