/**
 * Sets of items to start from. A template is copied into the location's list of items when the user adds from it, and
 * is nothing after that: the items are the user's to change. An item marked `caution` is not chosen for the user,
 * because what it syncs runs as code on the other computers.
 */
import { PACKAGE_FOLDER } from "../shared/folder.ts";
import type { Item } from "./manifest.ts";
import { anyCase, matches, overlap } from "./paths.ts";

export type TemplateItem = Omit<Item, "key"> & { readonly caution?: true };

export interface Template {
  readonly id: "pi" | "agents-and-extensions" | "pi-lot-pack";
  readonly items: readonly TemplateItem[];
}

/**
 * The keys of Pi's settings that belong to one computer: its id, its paths (the extension, skill, prompt and theme
 * paths are on this computer's disk), how Pi is installed and reaches the network here, what it has seen.
 */
const PI_OWN_KEYS = [
  "deviceId", "trackingId", "shellPath", "sessionDir", "npmCommand", "lastChangelogVersion", "extensionChangelogVersions",
  "extensions", "skills", "prompts", "themes", "selfUpdateCommand", "httpProxy",
];

export const TEMPLATES: readonly Template[] = [
  {
    id: "pi",
    items: [
      { id: "pi-settings", path: "settings.json", kind: "file", json: { mode: "omit", keys: PI_OWN_KEYS, keepLocalPackages: true } },
      { id: "pi-keybindings", path: "keybindings.json", kind: "file" },
      { id: "pi-system-prompt", path: "APPEND_SYSTEM.md", kind: "file" },
    ],
  },
  {
    id: "agents-and-extensions",
    items: [
      { id: "pi-agents", path: "agents", kind: "folder", include: ["**/*.md"] },
      { id: "pi-extensions", path: "extensions", kind: "folder", include: ["**"], exclude: ["**/node_modules/**"], caution: true },
    ],
  },
  {
    id: "pi-lot-pack",
    items: [
      { id: "super-footer", path: "pi-lot-pack/super-footer.json", kind: "file" },
      { id: "notifier", path: "pi-lot-pack/notifier.json", kind: "file" },
      { id: "notifier-adapters", path: "pi-lot-pack/notifier-adapters", kind: "folder", include: ["*.json"] },
      { id: "copy-shortcut", path: "pi-lot-pack/copy-shortcut.json", kind: "file" },
      { id: "toolsets", path: "pi-lot-pack/toolsets.json", kind: "file" },
    ],
  },
];

/**
 * Places whose files decide what Pi may do on the computer they come to. Such an item can be added and turned on like any
 * other, after a reminder; it is not turned on for the user.
 */
const PERMISSION_PLACES = [`${PACKAGE_FOLDER}/permissions`];

/** Whether `item` holds, or is in, a place whose files decide what Pi may do; in any letter case. */
export const setsPermissions = (item: Pick<Item, "path">): boolean => PERMISSION_PLACES.some((place) => overlap(place, anyCase(item.path)));

/** A file that a program runs, by its name. */
const CODE = /\.(?:[cm]?[jt]s|sh|py)$/i;
/** Names of such files, one in a folder and one deeper, to try a folder item's include and exclude lists on. */
const CODE_NAMES = ["a.ts", "a.js", "a.mjs", "a.cjs", "a.sh", "a.py"].flatMap((name) => [name, `a/${name}`]);

/**
 * Whether what `item` syncs runs as code on every computer that syncs it: it is in a place that a template marks so
 * (Pi's extensions folder), it is such a file, or it is a folder whose lists let such a file in (a folder with no
 * include list lets in every file). Decided here from the item's path and lists, never from a mark that the location
 * gives: the location is written by every computer that syncs it.
 */
export function runsAsCode(item: Pick<Item, "path" | "kind" | "include" | "exclude">): boolean {
  const marked = TEMPLATES.some((template) => template.items.some((one) => one.caution && overlap(one.path, item.path)));
  if (marked || CODE.test(item.path)) return true;
  return item.kind === "folder" && CODE_NAMES.some((name) => matches(name, item.include, item.exclude));
}
