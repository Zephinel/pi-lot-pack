/**
 * What a sync says when it ends: one line for each location that did not sync, each file that was not synced and each
 * added item that could not go on a list, and the same for Pi's sessions; then the items put on lists, what changed on
 * this computer, the sessions other computers went on with, and how many questions wait.
 */
import { words } from "./copy.ts";
import { summary, type Outcome } from "./service.ts";
import type { SessionResult } from "./session-run.ts";

/** The sessions a pass could not sync with the location `label`, and why. */
export const sessionsLeft = (label: string, { conflicts, problems }: SessionResult): string[] => [
  ...(conflicts.length ? [words.sync.sessionConflicts(conflicts.length, label)] : []),
  ...problems.map(({ side, path, why }) => words.sync.sessionProblem(side, path, why, label)),
];

/** `handled`: whether an extension reads the file again itself, so that it needs no /reload. */
export function report(outcomes: readonly Outcome[], handled?: (path: string) => boolean): { text: string; warning: boolean } {
  const lines: string[] = [];
  for (const outcome of outcomes) {
    if (outcome.error) lines.push(words.sync.failed(outcome.label, outcome.error));
    for (const held of outcome.result?.held ?? []) lines.push(words.sync.held(held.path, outcome.label));
    for (const problem of outcome.result?.problems ?? []) lines.push(words.sync.problem(problem.side, problem.path, problem.why, outcome.label));
    const sessions = outcome.sessions;
    if (!sessions) continue;
    if (sessions.error) lines.push(words.sync.sessionsFailed(outcome.label, sessions.error));
    lines.push(...sessionsLeft(outcome.label, sessions));
  }
  const { waiting, changedHere, reload, failed } = summary(outcomes, handled);
  const warning = lines.length > 0 || waiting > 0;
  for (const outcome of outcomes) if (outcome.result?.added) lines.push(words.sync.itemsAdded(outcome.result.added, outcome.label));
  if (failed < outcomes.length) lines.push(words.sync.done(changedHere, reload, failed > 0));
  else if (changedHere) lines.push(words.sync.changedHere(changedHere, reload));
  for (const outcome of outcomes) {
    const newer = outcome.sessions?.brought.filter((one) => one.ahead).length;
    if (newer) lines.push(words.sync.sessionsNewer(newer, outcome.label));
  }
  if (waiting) lines.push(words.sync.later(waiting));
  return { text: lines.join("\n"), warning };
}
