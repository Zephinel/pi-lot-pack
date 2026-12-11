/**
 * The trash: before a sync deletes a file of this computer, or writes over it, the file is copied here, in a folder of
 * that sync. It is the extension's own folder, so it is never synced. A sync's folder goes after 30 days, by the time
 * the sync is given.
 */
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { ownFolder } from "./paths.ts";

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const NAME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})\.(\d{3})Z_/;

const trashRoot = (agentDir: string): string => join(ownFolder(agentDir), "trash");

/** The folder of the sync that runs at `now`; `id` tells two syncs of the same moment apart. */
export const trashFolder = (agentDir: string, now: Date, id: string): string => join(trashRoot(agentDir), `${now.toISOString().replace(/:/g, "-")}_${id}`);

/** Takes away the folders of syncs older than 30 days at `now`; a folder with another name is not one, and stays. */
export async function pruneTrash(agentDir: string, now: Date): Promise<void> {
  let names: string[];
  try { names = await readdir(trashRoot(agentDir)); } catch { return; }
  for (const name of names) {
    const at = NAME.exec(name);
    if (!at) continue;
    const [year, month, day, hour, minute, second, ms] = at.slice(1).map(Number) as [number, number, number, number, number, number, number];
    if (now.getTime() - Date.UTC(year, month - 1, day, hour, minute, second, ms) > KEEP_MS) await rm(join(trashRoot(agentDir), name), { recursive: true, force: true });
  }
}
