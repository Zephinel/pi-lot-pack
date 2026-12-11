/**
 * The saved tool sets, in a file of their own in the package's folder. Only this user-level file is read. A file that
 * cannot be read is left as it is and not written to; the user is told, and the presets apply meanwhile.
 */
import { randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { isPreset, NORMAL_NAME, PURE_PI_NAME, PRESETS, readSet, type ToolSet } from "./model.ts";

export interface SavedSets {
  /** The presets, as the user changed them, then the user's own. */
  sets: ToolSet[];
  /** The file holds something this version cannot use, whole or for these sets. */
  problem?: "file" | readonly string[];
}

export const TOOLSET_FLAG = "toolset";
export const TOOLSET_CYCLE_KEY = "ctrl+alt+t";
/** `folder`: the package's folder, where each extension keeps its own file. */
export const toolsetsFile = (folder: string): string => join(folder, "toolsets.json");

/** Completions for `/toolset`: a whole name offers nothing so Enter runs the command. */
export function toolsetCompletions(file: string): (prefix: string) => { value: string; label: string }[] | null {
  return (prefix: string) => {
    const names = [NORMAL_NAME, ...readSets(file).sets.map((set) => set.name), PURE_PI_NAME];
    const fits = names.filter((name) => name.startsWith(prefix));
    return names.includes(prefix) || !fits.length ? null : fits.map((name) => ({ value: name, label: name }));
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

export function readSets(file: string): SavedSets {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch (error) {
    return (error as { code?: string }).code === "ENOENT" ? { sets: [...PRESETS] } : { sets: [...PRESETS], problem: "file" };
  }
  let document: unknown;
  try { document = JSON.parse(text); } catch { return { sets: [...PRESETS], problem: "file" }; }
  if (!isObject(document)) return { sets: [...PRESETS], problem: "file" };
  const saved = document.sets ?? {};
  if (saved === null || typeof saved !== "object" || Array.isArray(saved)) return { sets: [...PRESETS], problem: "file" };
  const entries = Object.entries(saved as Record<string, unknown>);
  const read = entries.map(([name, value]) => ({ name, set: readSet(name, value) }));
  const bad = read.filter((item) => !item.set).map((item) => item.name);
  const usable = new Map(read.flatMap((item) => (item.set ? [[item.name, item.set] as const] : [])));
  const own = [...usable.values()].filter((set) => !isPreset(set.name));
  return { sets: [...PRESETS.map((set) => usable.get(set.name) ?? set), ...own], ...(bad.length ? { problem: bad } : {}) };
}

/** Where a write lands: through a link to where it points, so that a link into a synced folder stays a link; a broken link throws. */
function writePath(file: string): string {
  let link = false;
  try { link = lstatSync(file).isSymbolicLink(); } catch { /* not there yet; what else is wrong shows when it is read */ }
  return link ? realpathSync(file) : file;
}

const textOf = (file: string): string | undefined => {
  try { return readFileSync(file, "utf8"); } catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; return undefined; }
};

/** How often a save starts over when another window saved meanwhile. */
const TRIES = 5;

/**
 * Saves one set, or takes it away: a preset taken away is the preset again. What else the file holds stays, also what
 * another window saved while this one was being written. Written whole under a name of its own, then renamed, so that a
 * file half written is never read. Throws when nothing was saved, also when the file holds what this version cannot read:
 * it is not written over.
 */
export function writeSet(file: string, name: string, set: ToolSet | undefined): void {
  const target = writePath(file);
  mkdirSync(dirname(target), { recursive: true });
  for (let left = TRIES; ; left--) {
    const text = textOf(target);
    const document: unknown = text === undefined ? {} : JSON.parse(text);
    if (!isObject(document)) throw new Error("unreadable");
    const sets = document.sets ?? {};
    if (!isObject(sets)) throw new Error("unreadable");
    if (set) sets[name] = Object.fromEntries(Object.entries(set).filter(([key]) => key !== "name"));
    else delete sets[name];
    document.sets = sets;
    const temporary = join(dirname(target), `.${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, `${JSON.stringify(document, null, 2)}\n`);
      // Who may read the file stays as the user set it.
      if (text !== undefined) chmodSync(temporary, statSync(target).mode & 0o777);
      if (textOf(target) === text) { renameSync(temporary, target); return; }
      if (left === 1) throw new Error("busy");
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}
