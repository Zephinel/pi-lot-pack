/**
 * How often the user allowed each rule a question offered, one call at a time, for the question to say from the third
 * time, and which tools are allowed so again and again that a look at their code is offered.
 * Read from the log file, never on the way of a call; the answers given since it was read are counted apart.
 */
import type { AuditLog } from "../../src/permissions/audit-log.ts";
import { allowedCounts, HABIT, keyOf } from "../../src/permissions/allowed-counts.ts";
import type { Catalog } from "../../src/permissions/catalog.ts";
import type { Decision, Suggestion } from "../../src/permissions/evaluate/types.ts";

/** `habitual`: told after each reading, with the tools allowed one call at a time at least `HABIT` times. */
export function createHabits(log: AuditLog, catalog: Catalog, habitual: (tools: readonly string[]) => Promise<void>) {
  /** How often the user allowed each rule a question offered, one call at a time, for the question to say from the third time. */
  const allowedBefore = new Map<string, number>();
  /**
   * The answers given since, each numbered as it is recorded: a reading of the log counts those recorded before it began
   * (it writes what is pending first), and they then leave this list.
   */
  let allowedSince: { key: string; seq: number }[] = [];
  let allowSeq = 0;
  let counting: Promise<void> = Promise.resolve();
  return {
    /** Read from the log file: never on the way of a call. */
    count(): void { counting = counting.then(async () => {
      const upTo = allowSeq;
      const counts = allowedCounts(await log.history(), (tool) => catalog.identify(tool));
      allowedBefore.clear();
      for (const [key, { count }] of counts) allowedBefore.set(key, count);
      allowedSince = allowedSince.filter((allow) => allow.seq > upTo);
      const tools = [...counts.values()].flatMap(({ count, offered }) => (offered.kind === "tool" && count >= HABIT ? [offered.tool] : []));
      await habitual(tools).catch(() => undefined);
    }).catch(() => undefined); },
    /** Resolves when the answers have been counted after the last one. */
    counted: () => counting,
    /** What the log counted, and the answers given since it was read, which it could not count yet. */
    habit(suggestion: Suggestion, project: string): number { const key = keyOf(suggestion, project) ?? ""; return (allowedBefore.get(key) ?? 0) + allowedSince.filter((allow) => allow.key === key).length; },
    /** The user allowed a call once: each rule its question offered counts. */
    allowedOnce(decision: Decision, project: string): void {
      for (const offered of decision.suggestion ? [decision.suggestion, ...(decision.more ?? [])] : []) {
        const key = keyOf(offered, project);
        if (key) allowedSince.push({ key, seq: ++allowSeq });
      }
    },
  };
}
