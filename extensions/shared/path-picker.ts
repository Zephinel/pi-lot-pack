/**
 * Choosing a file or folder by going through the folders, instead of typing its path. Each folder is a list of
 * its own, opened from the one before it in the same view (`dialog.ts`): `b` goes back to the folder before, with the
 * cursor on the folder it came from, and what was typed to search one folder is not carried into the next; Esc goes
 * back to the first page, as it does anywhere. A path can still be typed (Go to), as a terminal gives it when a file is dragged in.
 * Where a folder can be chosen, one can be made in the folder shown, and is chosen then.
 *
 * It finds a path, and changes nothing on the disk but a folder made with New folder, which stays when the caller's flow
 * is left. Whether the path can be used is for the caller to say, as it does with a typed one, which this gives back
 * as well. `root` only keeps `..` from going above it; a link in it may lead out, as a typed path may.
 */
import type { Dirent } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

import { words } from "./copy.ts";
import { dialogs, type Acted, type DialogContext, type Option } from "./dialog.ts";
import { fromHome, pathFromInput } from "./paths.ts";

export interface Picking {
  /** What is chosen, as the page's title. */
  title: string;
  /** What can be chosen: a folder, a file, or either. */
  pick: "folder" | "file" | "either";
  /** The folder shown first. One that cannot be opened gives way to the nearest above it that can, then to the home folder. */
  start: string;
  /** No `..` above this folder. */
  root?: string;
  /** The home folder, written as `~` and opened when nothing else can be: the user's own unless the caller has another. */
  home?: string;
  /** Folders to go to at once, under Go to. */
  shortcuts?: readonly { label: string; path: string }[];
  /** An example of a path, shown in the box where a path is typed while it is empty. */
  placeholder?: string;
}

type Context = DialogContext & { ui: DialogContext["ui"] & { input?(title: string, placeholder?: string): Promise<string | undefined> } };

/** Characters that a terminal may read as a command. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
/** A folder name that some computer refuses: a separator or a character Windows refuses, a dot at the end, a reserved name. */
const REFUSED_NAME = /[\u0000-\u001f\u007f-\u009f/\\:*?"<>|]|\.$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
/** Why a folder was not made, by the error's code. */
const NOT_MADE: Record<string, "denied" | "long" | "read-only" | "full" | "gone"> = {
  EACCES: "denied", EPERM: "denied", ENAMETOOLONG: "long", EROFS: "read-only", ENOSPC: "full", EDQUOT: "full", ENOENT: "gone", ENOTDIR: "gone",
};

/** The most a folder lists: the rest is found by typing its path. */
export const LISTED_MAX = 1000;

interface Entry { name: string; folder: boolean }
interface Read { entries: Entry[]; total: number }

const nothingKept = { fresh: async () => undefined, seen: () => undefined };

/** A folder, a file, or neither (a link to nothing, a device). Only a link is looked up: a large folder stays fast. */
async function kindOf(folder: string, entry: Dirent): Promise<"folder" | "file" | undefined> {
  if (entry.isDirectory()) return "folder";
  if (entry.isFile()) return "file";
  if (!entry.isSymbolicLink()) return undefined;
  try {
    const target = await stat(join(folder, entry.name));
    return target.isDirectory() ? "folder" : target.isFile() ? "file" : undefined;
  } catch { return undefined; }
}

/** Folders first, then files; names that start with a dot after the others. `undefined`: the folder cannot be read. */
async function readFolder(folder: string, files: boolean): Promise<Read | undefined> {
  let found: Dirent[];
  try { found = await readdir(folder, { withFileTypes: true }); } catch { return undefined; }
  const kinds = await Promise.all(found.map((entry) => kindOf(folder, entry)));
  const entries: Entry[] = found.flatMap((entry, at) => (kinds[at] === "folder" || (kinds[at] === "file" && files) ? [{ name: entry.name, folder: kinds[at] === "folder" }] : []));
  const dotted = (name: string) => (name.startsWith(".") ? 1 : 0);
  entries.sort((a, b) => Number(b.folder) - Number(a.folder) || dotted(a.name) - dotted(b.name) || a.name.localeCompare(b.name));
  return { entries: entries.slice(0, LISTED_MAX), total: entries.length };
}

/** The path chosen, absolute; `undefined` when the user went back without one. */
export async function pickPath(context: Context, picking: Picking): Promise<string | undefined> {
  const home = picking.home ?? homedir();
  const files = picking.pick !== "folder";
  const root = picking.root === undefined ? undefined : resolve(picking.root);
  const typed = async (base: string): Promise<string | undefined> => {
    const text = (await context.ui.input?.(words.pick.typeTitle(picking.title, fromHome(base, home)), picking.placeholder))?.trim();
    return text ? pathFromInput(text, process.platform, base, home) : undefined;
  };
  // Without a screen to go through folders on, a shortcut is chosen or the path is typed, as before.
  if (context.mode !== "tui" || typeof context.ui.custom !== "function") {
    const places = picking.shortcuts ?? [];
    if (!places.length) return typed(resolve(picking.start));
    const labels = [...places.map((place) => place.label), words.pick.typePath];
    const answer = await context.ui.select(picking.title, labels);
    const place = places[labels.indexOf(answer ?? "")];
    return place ? resolve(place.path) : answer === words.pick.typePath ? typed(resolve(picking.start)) : undefined;
  }

  const page = dialogs(context, nothingKept);
  let chosen: string | undefined;
  const choose = (path: string): Acted => { chosen = path; return "leave"; };

  /**
   * A folder's own list, opened from the list of `from`. Resolves to `leave` once a path is chosen in it or in one
   * opened from it. `..` to the folder it was opened from goes back to that list, as `b` does, so that `b` never
   * opens again a folder the user went up from.
   */
  const open = async (folder: string, from?: string): Promise<Acted> => {
    // What was read to know that it opens is shown first; each showing after it reads again.
    let opened = await readFolder(folder, files);
    if (!opened) return void context.ui.notify(words.pick.unreadable(fromHome(folder, home)), "warning");
    const parent = dirname(folder);
    // `..` stays in root; at root itself, the root is not chosen either (a caller with a root wants what is in it).
    const inRoot = root !== undefined && folder.startsWith(`${root}${sep}`);
    const up = parent !== folder && (root === undefined || inRoot);
    await page.list(async () => {
      const read = opened ?? await readFolder(folder, files);
      opened = undefined;
      const entries = read?.entries ?? [];
      // Gone up with `..`: the cursor is on the folder it came from, as it is after `b`.
      const cameFrom = from !== undefined && dirname(from) === folder ? entries.find((entry) => entry.folder && join(folder, entry.name) === from) : undefined;
      const cursorOn = cameFrom ?? entries[0];
      const notes: Option[] = !read ? [{ id: "unreadable", label: words.pick.unreadable(fromHome(folder, home)) }]
        : !entries.length ? [{ id: "empty", label: files ? words.pick.empty : words.pick.noFolders }]
        : read.total > entries.length ? [{ id: "more", label: words.pick.more(entries.length, read.total) }] : [];
      return {
        title: `${picking.title}\n${words.pick.current(fromHome(folder, home))}`,
        search: true,
        ...(cursorOn ? { cursor: `${cursorOn.folder ? "folder" : "file"}:${cursorOn.name}` } : {}),
        items: [
          ...notes,
          ...(picking.pick === "file" || folder === root ? [] : [{ id: "use", label: words.pick.useFolder, act: () => choose(folder) }]),
          ...(up ? [{ id: "up", label: words.pick.up, description: words.pick.upHelp, opens: true, act: () => (parent === from ? "leave" : open(parent, folder)) }] : []),
          ...entries.map((entry): Option => (entry.folder
            ? { id: `folder:${entry.name}`, label: entry.name, opens: true, act: () => open(join(folder, entry.name), folder) }
            : { id: `file:${entry.name}`, label: entry.name, act: () => choose(join(folder, entry.name)) })),
        ],
        actions: [picking.shortcuts?.length
          ? { id: "go", label: words.pick.goTo, description: words.pick.goToHelp, opens: true, act: () => goTo(folder) }
          : { id: "type", label: words.pick.typePath, description: words.pick.typeHelp, opens: true, act: () => typedHere(folder) },
        ...(picking.pick === "file" || !read ? [] : [{ id: "new", label: words.pick.newFolder, description: words.pick.newFolderHelp, act: () => makeFolder(folder) }])],
      };
    // b goes back one folder; in the first, back to the page, as it does anywhere.
    }, from === undefined ? {} : { back: words.pick.previous });
    return chosen === undefined ? undefined : "leave";
  };

  /** A typed path: a folder to go through when a file is wanted, else the path chosen. Esc in the box stays here. */
  const typedHere = async (folder: string): Promise<Acted> => {
    const path = await typed(folder);
    if (path === undefined) return;
    if (picking.pick === "file" && (await stat(path).then((found) => found.isDirectory(), () => false))) return open(path, folder);
    return choose(path);
  };

  /**
   * A folder made in `folder` with the name typed, and chosen. A name that some computer refuses is not used, as the
   * folder may be synced to one: a separator would make it elsewhere, `.` and `..` none, and Windows drops a dot at the
   * end and refuses its reserved names and characters. What went wrong is said, and the list stays.
   */
  const makeFolder = async (folder: string): Promise<Acted> => {
    const name = (await context.ui.input?.(words.pick.newFolderTitle(fromHome(folder, home)), words.pick.newFolderPlaceholder))?.trim();
    if (!name) return;
    if (REFUSED_NAME.test(name)) return void context.ui.notify(words.pick.badFolderName(name.replace(CONTROL, "")), "warning");
    const path = join(folder, name);
    try { await mkdir(path); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      const said = code === "EEXIST" ? words.pick.folderTaken(name) : words.pick.folderNotMade(fromHome(folder, home), NOT_MADE[code] ?? "other");
      return void context.ui.notify(said, "warning");
    }
    return choose(path);
  };

  /** A list, as each folder is, so that Esc works here too; whatever is chosen in it, it closes, as a question would. */
  const goTo = async (folder: string): Promise<Acted> => {
    const places = picking.shortcuts ?? [];
    const then = (next: () => Promise<Acted>) => async (): Promise<Acted> => { await next(); return "leave"; };
    await page.list(() => ({
      title: words.pick.goToTitle,
      actions: [
        ...places.map((place, at): Option => {
          const where = fromHome(resolve(place.path), home);
          return { id: `place:${at}`, label: place.label, opens: true, ...(where === place.label ? {} : { description: where }), act: then(() => open(resolve(place.path), folder)) };
        }),
        { id: "type", label: words.pick.typePath, description: words.pick.typeHelp, act: then(() => typedHere(folder)) },
      ],
    }));
    return chosen === undefined ? undefined : "leave";
  };

  // The folder asked for, or the nearest above it (not above `root`) that can be read; then `root`, then home.
  const tried: string[] = [];
  for (let at = resolve(picking.start); ; at = dirname(at)) {
    tried.push(at);
    if (at === root || dirname(at) === at || (root !== undefined && !at.startsWith(`${root}${sep}`))) break;
  }
  const first = await (async () => {
    for (const at of [...tried, ...(root === undefined ? [] : [root]), home]) if (await readFolder(at, false)) return at;
    return undefined;
  })();
  if (first === undefined) return typed(resolve(picking.start));
  // A start that is not there (no Downloads folder) is not said each time; one that is there and cannot be read is.
  const there = await stat(resolve(picking.start)).then(() => true, () => false);
  if (first !== resolve(picking.start) && there) context.ui.notify(words.pick.startMoved(fromHome(resolve(picking.start), home), fromHome(first, home)), "warning");
  await open(first);
  return chosen;
}
