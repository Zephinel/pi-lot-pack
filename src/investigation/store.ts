/**
 * Looks at tools' code and what came of them (`permissions/state/investigations.json`): what an entry
 * holds. One entry per tool; a change reads the file again under the lock every Pi uses and replaces only that tool's
 * entry, so two Pi looking at different tools keep both. The file is read and changed in
 * `extensions/permissions/investigate.ts`; what a window holds of it, and what it has not saved, is in `storage/kept.ts`
 *, as for the rules.
 */
/** What the model reported, as the page shows it and a rule can be made of it. */
export interface Finding {
  pathFields: string[];
  /** Those of `pathFields` the tool only reads or lists. Left out when there are none. */
  readFields?: string[];
  recommend: "allow" | "ask";
  summary: string;
  evidence: { file: string; line: number; note: string }[];
  unsure: string[];
  dependencies: string[];
  /** Whether the tool may change anything, and whether it may send data out of this computer. Results from before say nothing. */
  changes?: "yes" | "no" | "unknown";
  sendsOut?: "yes" | "no" | "unknown";
  /** It stopped repeating itself before it was sure. */
  insufficient?: boolean;
  /**
   * The tool it is about, as it was looked at, and by which model and when. A result is for that tool only:
   * whether it is out of date, and the rule accepting it saves, are judged by this, never by a later look.
   */
  made: { source: string; schema: string; params: string[]; model: string; at: string; id: string };
}

export interface Investigation {
  tool: string;
  /** The tool as the latest look found it: its source, the shape of its parameters and their names. */
  source: string;
  schema: string;
  params: string[];
  /** The directories the user confirmed. */
  roots: string[];
  model: string;
  thinking: string;
  state: "running" | "done" | "failed" | "stopped";
  started: string;
  ended?: string;
  /** Why it failed or stopped, as a code that copy.ts words, or the provider's own message. */
  reason?: string;
  /** The last result that came back; a later look that fails keeps it. */
  finding?: Finding;
  /** The result was decided about: accepted in /permissions, or a rule saved for the tool by hand. Kept for the tool sets' page. */
  decided?: true;
  /**
   * The user decided about the tool after this entry's look: accepted its result, or saved a rule for it by hand. What
   * the look left waits no more. A new look writes its entry without it, so how that one ends is said again.
   */
  settled?: true;
}

/** What became of a change to a result: kept on disk, not written, or not made because the result changed meanwhile. */
export type { Outcome } from "../permissions/storage/kept.ts";
