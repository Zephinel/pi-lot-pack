/**
 * The user's choices about their own commands, in a file of their own next to the settings:
 * whether a new command waits for a yes (`ask`, the default) or runs and is said (`notify`), the commands allowed, and
 * the commands already said in `notify`. The mode is here and not in the settings, so a write to the settings alone can
 * neither switch to `notify` nor allow a command. A model could write this file too, but that is a
 * write of its own, which the permission extension asks about. A command said in `notify` is only seen, not allowed:
 * back in `ask` it waits like any new one.
 */
import { join } from "node:path";

import { PACKAGE_FOLDER } from "../shared/folder.ts";
import { editJson, readText } from "./json-file.ts";

export type Mode = "ask" | "notify";

export interface Choices {
  readonly mode: Mode;
  /** Commands by key (`commandKey`). */
  readonly allowed: ReadonlySet<string>;
  readonly seen: ReadonlySet<string>;
}

export const allowedPath = (agentDir: string): string => join(agentDir, PACKAGE_FOLDER, "super-footer-allowed.json");

/** A command as one key: its words exactly, so `a b` and `"a b"` differ. */
export const commandKey = (cmd: readonly string[]): string => JSON.stringify(cmd);

const NONE: Choices = { mode: "ask", allowed: new Set(), seen: new Set() };

const keys = (value: unknown): Set<string> =>
  new Set((Array.isArray(value) ? value : []).filter((cmd): cmd is string[] => Array.isArray(cmd) && cmd.every((word) => typeof word === "string")).map(commandKey));

/** The choices a file's object holds. */
const choicesOf = (data: Record<string, unknown>): Choices => ({ mode: data.mode === "notify" ? "notify" : "ask", allowed: keys(data.commands), seen: keys(data.seen) });

/** The choices in use: a file that cannot be read as one JSON object allows nothing and asks (the safe side). */
export function readChoices(file: string): Choices {
  try {
    const data = JSON.parse(readText(file) ?? "{}") as unknown;
    return typeof data === "object" && data !== null && !Array.isArray(data) ? choicesOf(data as Record<string, unknown>) : NONE;
  } catch {
    return NONE;
  }
}

/**
 * Changes the choices as the file has them now, keeping every other key, through the same edit as the settings
 * (`json-file.ts`). Throws, writing nothing, when the file is there but not one JSON object (a hand edit with a mistake
 * is not lost, review of phase 5), or when it cannot be written.
 */
export function changeChoices(file: string, change: (choices: { mode: Mode; allowed: Set<string>; seen: Set<string> }) => void): void {
  const edited = editJson(file, (data) => {
    const now = choicesOf(data);
    const next = { mode: now.mode, allowed: new Set(now.allowed), seen: new Set(now.seen) };
    change(next);
    const list = (set: Set<string>) => [...set].map((key) => JSON.parse(key) as string[]);
    data.mode = next.mode;
    data.commands = list(next.allowed);
    data.seen = list(next.seen);
  });
  if (!edited.ok) throw new Error(`the file of allowed commands was not changed (${edited.why})`);
}
