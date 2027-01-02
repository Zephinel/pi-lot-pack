/**
 * Names on both sides. An item's path is relative to Pi's agent folder, or, for an item outside it, to the home folder
 * after `~/`, so that it is the same path on every computer; a key is what a target calls a file. Both are clean paths:
 * relative, `/` between the parts, in Unicode's composed form (NFC), no part that is empty, `.` or `..`. A name a
 * target lists is less trusted than this computer's settings: it is made clean here, or it is not used, so no name can
 * lead a write out of the item it belongs to, other than through a link that is already on this computer. Everything
 * else takes a name only through `cleanPath`.
 */
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join, matchesGlob, relative, sep } from "node:path";

import { PACKAGE_FOLDER } from "../shared/folder.ts";

/** The sync extension's own files, relative to the agent folder: its settings, and its folder (state, trash, caches). */
const OWN = [`${PACKAGE_FOLDER}/sync.json`, `${PACKAGE_FOLDER}/sync`] as const;

/** Where the sync extension keeps its state, trash and caches on this computer. */
export const ownFolder = (agentDir: string): string => join(agentDir, OWN[1]);
/** Where Pi keeps its sessions on this computer: a folder for each working folder (Pi's default `sessionDir`). */
export const sessionsFolder = (agentDir: string): string => join(agentDir, "sessions");
/** What permission diagnostics collected here, with their switch and key: they stay on the computer they are of. */
export const diagnosticsPaths = (agentDir: string): string[] => ["diagnostics", "state/diagnostics.json"].map((path) => join(agentDir, PACKAGE_FOLDER, "permissions", path));
/** This computer's sync settings. */
export const settingsPath = (agentDir: string): string => join(agentDir, OWN[0]);

/** The folder on a target that holds the list of its items; no item's key is in it. */
const RESERVED = "_sync";
/** The list of a target's items. */
export const MANIFEST_KEY = `${RESERVED}/items.json`;
/** Where a target keeps Pi's sessions: a folder for each project, as Pi has them on this computer. */
export const SESSIONS_KEY = `${RESERVED}/sessions`;

// A control character (C0, DEL or C1), a mark that changes the direction of text (a name would read as another one), a
// backslash (a folder mark on Windows), or a character Windows cannot store in a name (a colon would make an alternate
// stream of a file there).
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\\:*?"<>|]/;
// A part that Windows cannot store: one that ends in a dot or a space, or a device name with or without an extension.
const UNSAFE_PART = /[. ]$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/** `raw` as a clean path, or `undefined` when it is not one. */
export function cleanPath(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const path = raw.normalize("NFC");
  if (path === "" || UNSAFE.test(path)) return undefined;
  return path.split("/").every((part) => part !== "" && !UNSAFE_PART.test(part)) ? path : undefined;
}

/** The first part of an item's path that names the home folder: `~/.zshrc` is `.zshrc` in it. */
const HOME = "~";

/** Whether an item's path is in the home folder, outside the agent folder. */
export const inHome = (path: string): boolean => path.startsWith(`${HOME}/`);

/** The path on this computer of an item's path, or of a file of an item. */
export const localPath = (agentDir: string, path: string): string => (inHome(path) ? join(homedir(), path.slice(HOME.length + 1)) : join(agentDir, path));

/**
 * Where `path` is below `root`, as paths on this computer: `""` for `root` itself, `undefined` when it is not in it. A
 * name that starts with two dots (`..notes`) is in it.
 */
export function below(root: string, path: string): string | undefined {
  const rel = relative(root, path);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? undefined : rel;
}

/**
 * How this computer keeps that it turned an item on. An item outside the Pi folder is kept with its path: one whose path
 * another computer changes is off here until it is turned on again.
 */
export const joinKey = (item: { readonly id: string; readonly path: string }): string => (inHome(item.path) ? `${item.id} ${item.path}` : item.id);

/** An item's path for `rel`, a clean path relative to the home folder. */
export const homePath = (rel: string): string => `${HOME}/${rel}`;

/** Whether `path` is `root` or a path inside it. */
export const within = (root: string, path: string): boolean => path === root || path.startsWith(`${root}/`);

/** Whether one of two paths is within the other. */
export const overlap = (a: string, b: string): boolean => within(a, b) || within(b, a);

/** The part of `path` below `root` (which it is within); empty when it is `root`. */
export const relativeTo = (root: string, path: string): string => (path === root ? "" : path.slice(root.length + 1));

/** `rest` below `root`; `root` when `rest` is empty. */
export const joinPath = (root: string, rest: string): string => (rest === "" ? root : `${root}/${rest}`);

/** The name of a file being written beside the one it replaces, on this computer or on a folder location. */
const UNFINISHED = /^\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.sync-[0-9]+$/;

/** A new name for a file being written in `folder`, to be renamed over the file once it is whole. */
export const unfinishedIn = (folder: string): string => join(folder, `.${randomUUID()}.sync-${process.pid}`);

/** Whether `name`, the last part of a path, is a file being written (or left by a sync that stopped): never synced. */
export const isUnfinished = (name: string): boolean => UNFINISHED.test(name);

/**
 * Whether `name`, the last part of a path, is a file a Mac makes by itself: its notes on a folder (`.DS_Store`), and the
 * `._` files that hold a file's extra data on a drive or share that cannot store it. Never synced, on either side.
 */
export const isSystemFile = (name: string): boolean => name === ".DS_Store" || name.startsWith("._");

/** `name` as a system that ignores case sees it (a Mac's or Windows' file system, by default): one form for every case. */
export const anyCase = (name: string): string => name.toUpperCase().toLowerCase();

/** Whether `path` is one of the sync extension's own files, or inside its folder, in any letter case. */
export const isOwn = (path: string): boolean => OWN.some((own) => within(own, anyCase(path)));

/** Whether `key` is in the folder a target keeps for the list of its items, in any letter case. */
export const reservedKey = (key: string): boolean => within(RESERVED, anyCase(key));

/**
 * Whether the file at `rel`, below a folder item, is in it: some include matches it (or there is no include list), and
 * no exclude does. `*` stays within one folder, `**` crosses folders; neither stands for a hidden name (`.env`).
 */
export function matches(rel: string, include: readonly string[] | undefined, exclude: readonly string[] | undefined): boolean {
  if (include && !include.some((pattern) => matchesGlob(rel, pattern))) return false;
  return !exclude?.some((pattern) => matchesGlob(rel, pattern));
}

/**
 * Whether `matches` lets in nothing at all below the folder `rel` of a folder item, so that it need not be read. Only
 * where the include list is `**`: that does not stand for a hidden name, at any depth. Without it an exclude such as
 * `build/**` leaves the hidden files of `build/` in, and a file that is in and not read would count as deleted.
 */
export function leavesOut(rel: string, include: readonly string[] | undefined, exclude: readonly string[] | undefined): boolean {
  if (!include?.length || include.some((pattern) => pattern !== "**")) return false;
  return !matchesGlob(rel, "**") || exclude?.some((pattern) => pattern.endsWith("/**") && matchesGlob(rel, pattern.slice(0, -3))) === true;
}

/** The groups of names that are the same name on a system that ignores case. */
export function clashes(paths: readonly string[]): string[][] {
  const groups = new Map<string, Set<string>>();
  for (const path of paths) {
    const folded = anyCase(path);
    groups.set(folded, (groups.get(folded) ?? new Set()).add(path));
  }
  return [...groups.values()].filter((group) => group.size > 1).map((group) => [...group].sort());
}
