/**
 * How often the user allowed the same thing one call at a time, read from the log. A question says so from the third
 * time ("You have allowed … N times"), and a tool allowed so offers a look at its code.
 * Nothing here is on the path that allows a call. The list of suggestions built on these counts is gone: the
 * question offers to always allow the first time, and says the count when it asks again.
 */
import type { AuditEntry } from "./audit-log.ts";
import { stillFor, type Offered } from "./rules/model.ts";

/** From how many single answers a question says the count, and a tool offers a look at its code. */
export const HABIT = 3;

/** What a tool is now; an answer given for a tool of the same name that was something else does not count. */
export type Identify = (tool: string) => { source: string; schema: string } | undefined;

/** A command counts in the project it was run in; a directory or a tool is the same one everywhere. */
export function keyOf(offered: Offered, project: string | undefined): string | undefined {
  if (offered.kind === "command") return project === undefined ? undefined : `command:${project}:${offered.prefix.join(" ")}`;
  if (offered.kind === "directory") return `directory:${offered.path}`;
  if (offered.kind === "tool") return `tool:${offered.tool}:${offered.source ?? ""}:${offered.schema ?? ""}`;
  return undefined;
}

/** What the counts below read of a log entry: all that is kept of one, so that a count can use nothing else. */
export type Counted = Pick<AuditEntry, "id" | "order" | "time" | "project" | "by" | "outcome" | "decision" | "answer" | "offered" | "allowedBy" | "overruled"> & { summary?: string };

/** An entry as the counts need it; nothing for one no count can use: neither the user's answer nor let through by a rule of theirs. */
export function countedPart({ id, order, time, project, by, outcome, decision, answer, offered, allowedBy, overruled, summary }: AuditEntry): Counted | undefined {
  if (by !== "user" && !allowedBy) return undefined;
  return { id, order, time, project, by, outcome, decision, answer, offered, allowedBy, overruled, ...(overruled ? { summary } : {}) };
}

/** `entries` oldest first: for each rule a question offered, how many times the user allowed that call once. */
export function allowedCounts(entries: readonly Counted[], identify: Identify): Map<string, { count: number; offered: Offered }> {
  const counts = new Map<string, { count: number; offered: Offered }>();
  for (const entry of entries) {
    if (entry.by !== "user" || entry.outcome !== "allow" || entry.answer !== "once") continue;
    for (const offered of (Array.isArray(entry.offered) ? entry.offered : []) as Offered[]) {
      if (typeof offered !== "object" || offered === null || typeof offered.kind !== "string") continue;
      if (offered.kind === "tool" && (!identify(offered.tool) || !stillFor(offered, identify))) continue;
      const key = keyOf(offered, entry.project);
      if (!key) continue;
      const seen = counts.get(key) ?? { count: 0, offered };
      seen.count++;
      counts.set(key, seen);
    }
  }
  return counts;
}

/** For one allow rule (`CommandRule.id`), from the log: calls it let through, calls the user was still asked about although it held, and the last of those. */
export interface RuleCount { allowed: number; asked: number; last?: string; /** When the last one was decided. */ lastTime?: string }

/** The ids a log entry names in one of its fields: a field written by hand or by an older version counts nothing. */
const idsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** `entries` oldest first: for each allow rule the log names, how it fared (`RuleCount`). */
export function ruleCounts(entries: readonly Counted[]): Map<string, RuleCount> {
  const counts = new Map<string, RuleCount>();
  const of = (id: string) => { const known = counts.get(id) ?? { allowed: 0, asked: 0 }; counts.set(id, known); return known; };
  for (const entry of entries) {
    if (entry.outcome === "allow" && entry.decision === "allow") for (const id of new Set(idsIn(entry.allowedBy))) of(id).allowed++;
    if (entry.by === "user") for (const id of new Set(idsIn(entry.overruled))) {
      const count = of(id);
      count.asked++;
      // The latest decided: an entry can be written after a later one.
      if (typeof entry.summary === "string" && entry.summary && !(count.lastTime !== undefined && count.lastTime > entry.time)) { count.last = entry.summary; count.lastTime = entry.time; }
    }
  }
  return counts;
}
