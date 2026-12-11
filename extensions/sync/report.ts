/**
 * What a sync says when it ends: one line for each location that did not sync, each file that was not synced and each
 * added item that could not go on a list, then the items put on lists, what changed on this computer and how many
 * questions wait.
 */
import { words } from "./copy.ts";
import { summary, type Outcome } from "./service.ts";

export function report(outcomes: readonly Outcome[]): { text: string; warning: boolean } {
  const lines: string[] = [];
  for (const outcome of outcomes) {
    if (outcome.error) lines.push(words.sync.failed(outcome.label, outcome.error));
    for (const held of outcome.result?.held ?? []) lines.push(words.sync.held(held.path, outcome.label));
    for (const problem of outcome.result?.problems ?? []) lines.push(words.sync.problem(problem.side, problem.path, problem.why, outcome.label));
  }
  const { waiting, changedHere, failed } = summary(outcomes);
  const warning = lines.length > 0 || waiting > 0;
  for (const outcome of outcomes) if (outcome.result?.added) lines.push(words.sync.itemsAdded(outcome.result.added, outcome.label));
  if (failed < outcomes.length) lines.push(words.sync.done(changedHere, failed > 0));
  if (waiting) lines.push(words.sync.later(waiting));
  return { text: lines.join("\n"), warning };
}
