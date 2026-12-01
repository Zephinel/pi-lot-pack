/**
 * The settings of the approve-for-me delegate: the agreement, which is the switch, how sure the model
 * must be, and whether anything is shown while it decides. Kept with the global decisions, a user-level file; a project
 * directory cannot set them.
 */

import { ANSWERING, DELEGATE, isRecord, placed, problemsOf, type Problem } from "../storage/shapes.ts";
import { SENDS } from "./state.ts";

/** How sure the model must be before it would approve: a named step, not a number. */
export type Bar = "high" | "medium" | "low";
export const BARS: readonly Bar[] = ["high", "medium", "low"];

/**
 * The user's agreement to what is sent and to whom, which is also the switch: written whole by the one question
 * that asks for it, removed to switch it off. `sends` is the fingerprint of the list of what is sent that the user saw.
 */
export interface Answering {
  provider: string;
  model: string;
  sends: string;
}

export interface DelegateSettings {
  /** Present: it answers, with this model. Absent, unreadable, or given to another list of what is sent: off. */
  answering?: Answering;
  /**
   * The file holds an agreement to another list of what is sent: off, and the page says why. The model it was
   * given for, so that turning it on again asks about that model at once.
   */
  changed?: { provider: string; model: string };
  bar: Bar;
  /** Answering, nothing is shown while it decides: no waiting line, so no Esc either. */
  quiet?: boolean;
}

export const DELEGATE_DEFAULTS: DelegateSettings = { bar: "high" };

/**
 * Whatever the file holds, by the shapes of `storage/shapes.ts`: a value that is not understood takes the default,
 * never a guess, and is named for the user (`problems`). An agreement that cannot be read as written is none: off, which
 * the page alone turns on again.
 */
export function readDelegate(value: unknown, file = "", at: readonly (string | number)[] = ["delegate"]): { settings: DelegateSettings; problems: Problem[] } {
  const stored = isRecord(value) ? value : {};
  const settings: DelegateSettings = { ...DELEGATE_DEFAULTS };
  const problems: Problem[] = value === undefined || isRecord(value) ? [] : placed(file, at, [{ why: "not-an-entry" }], "off");
  for (const problem of problemsOf(stored, DELEGATE)) problems.push(...placed(file, at, [problem], problem.field === "answering" ? "off" : problem.why === "unknown" ? "ignored" : "default"));
  if (BARS.includes(stored.bar as Bar)) settings.bar = stored.bar as Bar;
  if (stored.quiet === true) settings.quiet = true;
  if (isRecord(stored.answering)) {
    const found = problemsOf(stored.answering, ANSWERING);
    problems.push(...placed(file, [...at, "answering"], found, "off"));
    const { provider, model, sends } = stored.answering as Record<string, unknown>;
    if (!found.length && sends === SENDS) settings.answering = { provider: provider as string, model: model as string, sends };
    else if (!found.length) settings.changed = { provider: provider as string, model: model as string };
  }
  return { settings, problems };
}
/** The delegate's settings as a file holds them, without what could not be read. */
export const delegateFrom = (value: unknown): DelegateSettings => readDelegate(value).settings;
