/**
 * Where the scores of Approve for me's model are in the records. They are numbers of ours, not of a tool or a user, but one
 * of their names (`no_credentials`) reads like a secret's: at its place in a judgement a score is kept as it is, both when
 * a record is made and when it is exported. The same name or number anywhere else is looked at like anything.
 */
import { HARM_QUESTIONS, probability } from "../delegate/judge.ts";

/** Whether this is a score of a judgement: what the model can say, under exactly these names in it (`path`). */
export const isScore = (path: readonly string[], value: unknown): value is number => probability(value)
  && (path.length === 1 ? path[0] === "unrelated" : path.length === 2 && path[0] === "answers" && (HARM_QUESTIONS as readonly string[]).includes(path[1]!));

/** The field in which a record keeps a judgement, if it does: a step of Approve for me with its answer, and the decision. */
export const judgementIn = ({ kind, state }: { kind: string; state?: unknown }): "judgement" | "delegate" | undefined =>
  (kind === "decision" ? "delegate" : kind === "delegate" && (state === "answered" || state === "failed" || state === "reused") ? "judgement" : undefined);
