/**
 * Changes to which of Pi's sessions sync with a location (`SessionChoice`), as the list of sessions makes them. A level
 * chosen whole follows what comes to it later: all sessions (`true`) also take new projects, a whole project also takes
 * its new sessions. Only the user's own choice of a whole level makes it whole: ticking each of its parts does not.
 * `listed` is what the list showed, complete: each project (Pi's folder name) with its sessions, by `<folder>/<file>`,
 * on this computer and on the location. A whole level left in part is its other parts there.
 */
import { chosen, type SessionChoice } from "./config.ts";

export type Listed = ReadonlyMap<string, readonly string[]>;

type Parts = { folders: string[]; files: string[] };

const folderOfPath = (path: string) => path.slice(0, path.indexOf("/"));

/** `choice` as projects and sessions; all sessions as every project listed. */
const partsOf = (choice: SessionChoice, listed: Listed): Parts => (choice === true
  ? { folders: [...listed.keys()], files: [] }
  : { folders: [...choice.folders], files: [...choice.files] });

/** All sessions, or none. */
export const withAll = (on: boolean): SessionChoice => (on ? true : { folders: [], files: [] });

/** Whether it chooses nothing: no session syncs, and none that comes later. */
export const isNone = (choice: SessionChoice): boolean => choice !== true && !choice.folders.length && !choice.files.length;

/** The projects `folders` chosen whole, or not at all. */
export function withProjects(choice: SessionChoice, folders: readonly string[], on: boolean, listed: Listed): SessionChoice {
  // What already is so is left as it is: a whole level stays whole.
  if (folders.every((folder) => projectState(choice, folder, listed) === (on ? "all" : 0))) return choice;
  const parts = partsOf(choice, listed);
  parts.folders = parts.folders.filter((folder) => !folders.includes(folder));
  parts.files = parts.files.filter((path) => !folders.includes(folderOfPath(path)));
  if (on) parts.folders.push(...folders);
  return parts;
}

/** The session at `path` chosen or not; a project chosen whole before is then its other sessions listed. */
export function withSession(choice: SessionChoice, path: string, on: boolean, listed: Listed): SessionChoice {
  if (chosen(choice, path) === on) return choice;
  const parts = partsOf(choice, listed);
  const folder = folderOfPath(path);
  if (parts.folders.includes(folder)) {
    parts.folders = parts.folders.filter((one) => one !== folder);
    parts.files.push(...(listed.get(folder) ?? []).filter((one) => one !== path));
  }
  parts.files = parts.files.filter((one) => one !== path);
  if (on) parts.files.push(path);
  return parts;
}

/** How much of the project `folder` is chosen: whole, or how many of its sessions listed. */
export function projectState(choice: SessionChoice, folder: string, listed: Listed): "all" | number {
  if (choice === true || choice.folders.includes(folder)) return "all";
  return (listed.get(folder) ?? []).filter((path) => choice.files.includes(path)).length;
}
