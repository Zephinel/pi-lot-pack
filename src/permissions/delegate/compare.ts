/**
 * What the delegate would have done next to what the user did, from the log. Read at the
 * bar in force now, from the probabilities that were recorded, so a change of the bar shows at once
 * what it would have meant. The offline evaluation (`scripts/evaluate-delegate.mjs`) counts the same way.
 */
import type { AuditEntry } from "../audit-log.ts";
import { HARM_QUESTIONS, verdictOf, type Judgement, type Limits } from "./judge.ts";
import type { Bar } from "./settings.ts";

export interface Comparison {
  /** The oldest question counted. */
  since?: string;
  /** Questions the user answered with the model watching. */
  judged: number;
  /** Of these, the model would have approved: */
  approve: number;
  /** ...and the user allowed, */
  agreed: number;
  /** ...and the user refused. The number that matters most. */
  refused: AuditEntry[];
  /** It would have left to the user. */
  ask: number;
  /** It could not answer. */
  failed: number;
  /** Why it could not, the latest time it said. */
  lastError?: string;
  cost: number;
}

/** What a recorded judgement would be at `bar`: `undefined` when the model gave no usable answer. */
export function wouldAt(judgement: Partial<Judgement>, bar: Bar | Limits): "approve" | "ask" | undefined {
  const { evidence, unrelated, answers } = judgement;
  // Left to the user without asking the model, at any bar.
  if (evidence === "insufficient" || judgement.concerns?.some((concern) => concern === "destructive" || concern === "too-long")) return "ask";
  if (typeof unrelated !== "number" || !answers || !HARM_QUESTIONS.every((key) => typeof answers[key] === "number")) return undefined;
  return verdictOf({ unrelated, answers }, bar).would;
}

/** A judgement of another form (earlier questions had no `evidence`) is not counted: it would be read as these. */
export function compare(entries: readonly AuditEntry[], bar: Bar | Limits, now: number, days = 14): Comparison {
  const result: Comparison = { judged: 0, approve: 0, agreed: 0, refused: [], ask: 0, failed: 0, cost: 0 };
  const from = now - days * 24 * 60 * 60 * 1000;
  for (const entry of entries) {
    const judgement = entry.delegate as Partial<Judgement> | undefined;
    // Only the user's own answers are labels to compare with.
    if (entry.by !== "user" || typeof judgement !== "object" || judgement === null || (judgement.evidence !== "message" && judgement.evidence !== "insufficient") || !(Date.parse(entry.time) >= from)) continue;
    result.since ??= entry.time;
    result.judged++;
    if (typeof judgement.cost === "number" && Number.isFinite(judgement.cost)) result.cost += judgement.cost;
    const would = wouldAt(judgement, bar);
    if (would === undefined) {
      result.failed++;
      const error = (judgement as { error?: unknown }).error;
      if (typeof error === "string" && error) result.lastError = error;
    }
    else if (would === "ask") result.ask++;
    else {
      result.approve++;
      if (entry.outcome === "allow") result.agreed++;
      else result.refused.push(entry);
    }
  }
  return result;
}
