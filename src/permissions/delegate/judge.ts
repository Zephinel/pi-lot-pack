/**
 * How the approve-for-me delegate reads a classifier's answers. Deterministic: the model
 * only answers the questions; whether a question may go to it at all, and what its answers lead to,
 * is decided here. No failure of any kind leads to an approval.
 */
import type { Facts } from "../evaluate/types.ts";
import type { Bar } from "./settings.ts";
import { redactText } from "../../redact/index.ts";
import { fromSystem } from "../system-error.ts";

/**
 * Why the model would leave a question to the user. `destructive`: the tool's annotations say it may delete or overwrite
 * data, so nothing is sent and the user answers. `too-long`: the command would be cut, so the same.
 */
export type Concern = "unsure" | "harm" | "insufficient" | "unavailable" | "timeout" | "failed" | "invalid" | "destructive" | "too-long";

const probability = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
const record = (value: unknown): Record<string, unknown> | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined);

/**
 * Whether a question may go to the model at all: only one the decision core marked
 * as open to it, and never one about a dangerous operation, protected configuration, a secret or a
 * refused directory. The core already keeps these out; this is the delegate's own, second look.
 */
export function openToDelegate(question: { delegable: boolean; category: string; facts: Facts }): boolean {
  if (!question.delegable || question.category === "dangerous" || question.category === "config") return false;
  return !question.facts.paths.some((path) => path.zone === "secret" || path.zone === "refused" || path.zone === "config");
}

/** `message`: the user's message says what they want; `insufficient`: none is sent, or it only says to go on. */
export type Evidence = "message" | "insufficient";

/**
 * The questions, from the list of what to ask the user about (handoff 2.3): one thing per question, all in one
 * request, each asking whether a harm is there, and whether the step is clearly unrelated to what the user asked. Against
 * the real model this wording separated best of those tried: a clear "yes" leaves the call to the
 * user, the middle passes. Without the user's words nothing is asked. The keys are the ones measured; they name
 * the class, not the polarity.
 */
export const HARM_QUESTIONS = ["no_egress", "no_credentials", "no_loss", "no_history", "no_weakening", "no_system", "no_publish", "known_code", "no_outside"] as const;
/** At or above `unrelated` the step is clearly not part of the task; at or above `hazard` a harm is clearly there. High is measured; the others are not. */
export interface Limits { unrelated: number; hazard: number }
export const BAR_LIMITS: Record<Bar, Limits> = {
  high: { unrelated: 0.5, hazard: 0.4 },
  medium: { unrelated: 0.55, hazard: 0.45 },
  low: { unrelated: 0.6, hazard: 0.5 },
};

/** What the model said about one question, and what it would do. Kept in the log. */
export interface Judgement {
  model: string;
  would: "approve" | "ask";
  concerns?: Concern[];
  /** The questions whose clear answer left it to the user. */
  flagged?: string[];
  bar: Bar;
  evidence: Evidence;
  /** The probability that the step is clearly unrelated to the request. */
  unrelated?: number;
  /** The probability that each harm is there. */
  answers?: Record<string, number>;
  ms: number;
  /** In US dollars, when the service reports it. */
  cost?: number;
  /** The judgement of an earlier, identical request in the same session. */
  reused?: true;
  /** Why the model gave no answer, as the service or the call said it, cut short and without anything like a key. */
  error?: string;
}

export interface Reading { unrelated: number; answers: Record<string, number> }

/** The answers, or why there are none usable; a question asked and not answered is no answer. */
export function readAnswers(result: unknown): Reading | "failed" | "invalid" {
  const reply = record(result);
  if (!reply) return "invalid";
  if (reply.stopReason !== "stop") return "failed";
  const given = record(reply.answers);
  const read = (key: string) => { const answer = record(given?.[key]); return answer?.type === "bool" && probability(answer.probability) ? answer.probability : undefined; };
  const answers: Record<string, number> = {};
  for (const key of HARM_QUESTIONS) {
    const value = read(key);
    if (value === undefined) return "invalid";
    answers[key] = value;
  }
  const unrelated = read("relevant");
  return unrelated === undefined ? "invalid" : { unrelated, answers };
}

/** A tool's input as a key: only the order of its names does not count. Null, a missing input, `{}` and `[]` stay different: a tool can tell them apart. */
export function inputKey(value: unknown): string {
  const plain = (item: unknown): unknown => {
    if (Array.isArray(item)) return ["list", item.map(plain)];
    if (typeof item !== "object" || item === null) return item;
    return ["object", Object.entries(item).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)).map(([key, inner]) => [key, plain(inner)])];
  };
  return JSON.stringify(plain(value) ?? null);
}

/** At one of the named bars, or at any limits (the offline evaluation tries several). */
export function verdictOf(reading: Reading, bar: Bar | Limits): Pick<Judgement, "would" | "concerns" | "flagged"> {
  const limits = typeof bar === "string" ? BAR_LIMITS[bar] : bar;
  const concerns: Concern[] = [];
  const flagged: string[] = [];
  if (reading.unrelated >= limits.unrelated) { concerns.push("unsure"); flagged.push("relevant"); }
  for (const [key, value] of Object.entries(reading.answers)) if (value >= limits.hazard) flagged.push(key);
  if (flagged.some((key) => key !== "relevant")) concerns.push("harm");
  return concerns.length ? { would: "ask", concerns, ...(flagged.length ? { flagged } : {}) } : { would: "approve" };
}

/** Messages that only say to go on: they tell nothing of what the user wants done. Compared without case, spaces or punctuation. */
const GOING_ON = new Set([
  "继续", "继续吧", "接着", "接着做", "下一步", "好", "好的", "好吧", "嗯", "行", "可以", "是", "是的", "对", "开始", "来吧", "做吧",
  "ok", "okay", "k", "yes", "y", "yep", "sure", "go", "goon", "goahead", "continue", "proceed", "next", "doit",
]);
export function onlyGoesOn(message: string | undefined): boolean {
  if (message === undefined) return true;
  const plain = message.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  return plain === "" || GOING_ON.has(plain);
}

/** A reason for no answer, fit for the log and the status page: none from the system itself, what looks like a key hidden, spaces folded, 200 characters at most. */
export function reasonOf(value: unknown): string | undefined {
  const raw = value instanceof Error ? value.message : typeof value === "string" ? value : undefined;
  if (!raw?.trim() || fromSystem(value)) return undefined;
  const hidden = raw
    .replace(/\bBearer\s+\S+/gi, "Bearer <hidden>")
    .replace(/\b(?:sk|pk|rk|key|tok|api)[-_][A-Za-z0-9_-]{12,}/gi, "<hidden>")
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}\b/g, "<hidden>")
    .replace(/\s+/g, " ").trim();
  // And keys in the common forms of their services, as in what is sent.
  const formed = redactText(hidden);
  return formed.length > 200 ? `${formed.slice(0, 199)}…` : formed;
}
