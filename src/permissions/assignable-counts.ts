/**
 * How many times the user allowed a call that was asked about only because of a variable outside the
 * assignment whitelist, by name (scope table 2.1). From the third such question the prompt offers to put the
 * name on the list. Kept on this computer, beside the suggestions; removing a name from the list starts it
 * again from 0. A count that cannot be read or written is 0: it only decides whether an option is offered.
 */
import { readFileSync } from "node:fs";

import { save, type Write } from "./storage/document.ts";

export interface AssignableCounts {
  count(name: string): number;
  /** One more allow for each name; the names of one answer are counted once (2.5). */
  add(names: readonly string[]): void;
  reset(name: string): void;
}

export function createAssignableCounts(file: string): AssignableCounts {
  const parse = (text: string | undefined): Map<string, number> => {
    const found = new Map<string, number>();
    try {
      const parsed = JSON.parse(text ?? "{}") as { counts?: Record<string, unknown> };
      for (const [name, value] of Object.entries(parsed.counts ?? {})) if (typeof value === "number" && value > 0) found.set(name, value);
    } catch { /* a count that cannot be read is 0 */ }
    return found;
  };
  /** What the file holds, as this window last read or wrote it: read on first use, so that loading reads nothing. */
  let known: Map<string, number> | undefined;
  const counts = () => (known ??= (() => { try { return parse(readFileSync(file, "utf8")); } catch { return new Map<string, number>(); } })());
  /**
   * Each change is written at once to what the file holds then, under the lock every Pi uses: another window's
   * counts add up with these. A count is not a choice: one that cannot be written is let go.
   */
  const change = (writes: Write[]) => { try { known = parse(JSON.stringify(save({ file, writes }))); } catch { /* let go */ } };
  return {
    count: (name) => counts().get(name) ?? 0,
    add(names) { change([...new Set(names)].map((name) => ({ path: ["counts", name], by: 1 }))); },
    reset(name) { change([{ path: ["counts", name] }]); },
  };
}
