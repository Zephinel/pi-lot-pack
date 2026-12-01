/**
 * The saved tool sets, in a file of their own in the extension's state folder: a problem here must not pause the
 * permission rules. Only this user-level file is read. A file that cannot be read is left as it is and not written to;
 * the user is told, and the presets apply meanwhile.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { save } from "../permissions/storage/document.ts";
import { isPreset, PRESETS, readSet, type ToolSet } from "./model.ts";

export interface SavedSets {
  /** The presets, as the user changed them, then the user's own. */
  sets: ToolSet[];
  /** The file holds something this version cannot use, whole or for these sets. */
  problem?: "file" | readonly string[];
}

export const toolsetsFile = (state: string): string => join(state, "toolsets.json");

export function readSets(file: string): SavedSets {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch (error) {
    return (error as { code?: string }).code === "ENOENT" ? { sets: [...PRESETS] } : { sets: [...PRESETS], problem: "file" };
  }
  let saved: unknown;
  try { saved = (JSON.parse(text) as { sets?: unknown }).sets ?? {}; } catch { return { sets: [...PRESETS], problem: "file" }; }
  if (saved === null || typeof saved !== "object" || Array.isArray(saved)) return { sets: [...PRESETS], problem: "file" };
  const entries = Object.entries(saved as Record<string, unknown>);
  const read = entries.map(([name, value]) => ({ name, set: readSet(name, value) }));
  const bad = read.filter((item) => !item.set).map((item) => item.name);
  const usable = new Map(read.flatMap((item) => (item.set ? [[item.name, item.set] as const] : [])));
  const own = [...usable.values()].filter((set) => !isPreset(set.name));
  return { sets: [...PRESETS.map((set) => usable.get(set.name) ?? set), ...own], ...(bad.length ? { problem: bad } : {}) };
}

/** Saves one set, or takes it away: a preset taken away is the preset again. Throws when nothing was saved. */
export function writeSet(file: string, name: string, set: ToolSet | undefined): void {
  if (readSets(file).problem === "file") throw new Error("unreadable");
  const value = set && Object.fromEntries(Object.entries(set).filter(([key]) => key !== "name"));
  save({ file, writes: [{ path: ["sets", name], ...(value ? { value } : {}) }] });
}
