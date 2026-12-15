/**
 * What this computer last synced with each target: for each key, the hash of the content then, the target's revision
 * then, and the item. The content itself is kept too, by its hash, so that a JSON file synced by its fields can be
 * merged field by field against it. A state that cannot be read is no state: with no base nothing is deleted.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ownFolder } from "./paths.ts";

export interface BaseEntry {
  readonly hash: string;
  readonly rev: string;
  readonly item: string;
}

export interface State {
  readonly targets: Record<string, Record<string, BaseEntry>>;
}

const VERSION = 1;
const stateFile = (agentDir: string) => join(ownFolder(agentDir), "state.json");
const baseFolder = (agentDir: string) => join(ownFolder(agentDir), "base");

const isEntry = (value: unknown): value is BaseEntry => typeof value === "object" && value !== null
  && ["hash", "rev", "item"].every((key) => typeof (value as Record<string, unknown>)[key] === "string");

export async function loadState(agentDir: string): Promise<State> {
  try {
    const data = JSON.parse(await readFile(stateFile(agentDir), "utf8")) as { v?: unknown; targets?: unknown };
    if (data.v !== VERSION || typeof data.targets !== "object" || data.targets === null) return { targets: {} };
    const targets: Record<string, Record<string, BaseEntry>> = {};
    for (const [id, files] of Object.entries(data.targets as Record<string, unknown>)) {
      if (typeof files !== "object" || files === null) continue;
      targets[id] = Object.fromEntries(Object.entries(files as Record<string, unknown>).filter(([, entry]) => isEntry(entry))) as Record<string, BaseEntry>;
    }
    return { targets };
  } catch {
    return { targets: {} };
  }
}

/** Writes a file whole: a new file beside it takes its place. */
export async function replace(file: string, text: string | Uint8Array): Promise<void> {
  const unfinished = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(unfinished, text, { flag: "wx" });
    await rename(unfinished, file);
  } catch (error) {
    await rm(unfinished, { force: true });
    throw error;
  }
}

/** Saves `state`, and takes away the kept contents no entry names any more. */
export async function saveState(agentDir: string, state: State): Promise<void> {
  await mkdir(ownFolder(agentDir), { recursive: true });
  await replace(stateFile(agentDir), `${JSON.stringify({ v: VERSION, targets: state.targets }, null, 2)}\n`);
  const named = new Set(Object.values(state.targets).flatMap((files) => Object.values(files).map((entry) => entry.hash)));
  let kept: string[] = [];
  try { kept = await readdir(baseFolder(agentDir)); } catch { /* none yet */ }
  for (const name of kept) if (!named.has(name)) await rm(join(baseFolder(agentDir), name), { force: true });
}

/** Keeps `content`, whose hash is `hash`, as the base of a file. */
export async function keepBase(agentDir: string, hash: string, content: Uint8Array | string): Promise<void> {
  await mkdir(baseFolder(agentDir), { recursive: true });
  await replace(join(baseFolder(agentDir), hash), content);
}

/** The kept content with hash `hash`, or `undefined` when it was not kept. */
export async function readBase(agentDir: string, hash: string): Promise<Uint8Array | undefined> {
  if (!/^[0-9a-f]{64}$/.test(hash)) return undefined;
  try { return await readFile(join(baseFolder(agentDir), hash)); } catch { return undefined; }
}
