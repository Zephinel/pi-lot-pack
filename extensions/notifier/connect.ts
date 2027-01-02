/**
 * Connecting extensions: which extensions this session loaded, which have an adapter, and what is written to an agent
 * so that it makes one with `/skill:notifier`. Also the notifier's own state on this computer
 * (`notifier-local.json`): the extensions the user said need no notifications, whether a test notification was seen,
 * and which adapters already said they work. That file is not the settings file: it is about this computer only, and
 * the sync templates of Pi-lot Pack do not name it.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { packageFolder } from "../shared/folder.ts";
import { words } from "./copy.ts";
import { isPart, PART_MAX } from "./events.ts";
import { pathFromInput } from "../shared/paths.ts";
import { isRecord } from "./notifier-utils.ts";

/** An extension this session loaded, by the name its adapter has. */
export interface Loaded {
  readonly name: string;
  /** Where its code is: its package's folder, an `index` file's folder, or its own file. */
  readonly code: string;
  /** Its entry file, links followed. */
  readonly entry: string;
  /**
   * The name of its entry file, links followed, when it differs: the package `pi-lot-pack-permissions` and a link
   * `my-permissions.ts` both lead to `extensions/permissions`, whose adapter is named `permissions`.
   */
  readonly also?: string;
}

/** Whether `one` is the extension that an adapter named `source` is for. */
export const isNamed = (one: Loaded, source: string): boolean => one.name === source || one.also === source;

/** Where Pi says a command or tool comes from (`SourceInfo`). */
interface Source { path?: unknown; source?: unknown; origin?: unknown; baseDir?: unknown }
interface Registered { source?: unknown; sourceInfo?: Source }

/** The skill that writes an adapter, as an agent other than Pi reads it. */
export const SKILL_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "skills", "notifier", "SKILL.md");
/** The notifier's own entry file: the notifier needs no adapter, whatever its package is called. */
export const OWN_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "index.ts");

/** A name an adapter can have (`isPart`), from a package's or a file's name. */
export function adapterName(raw: string): string | undefined {
  const name = raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, PART_MAX).replace(/-+$/, "");
  return isPart(name) ? name : undefined;
}

/** A package's name, from Pi's source of it: `npm:@scope/name@1.2.3`, `git:host/user/name.git@v1`, or a path. */
const packageName = (source: string): string => {
  const last = source.replace(/^(npm|git):/, "").split(/[\\/:]/).filter(Boolean).pop() ?? source;
  return last.replace(/@[^@]*$/, "").replace(/\.git$/, "") || last;
};

const isIndex = (file: string): boolean => path.basename(file).replace(/\.[^.]+$/, "") === "index";

/** A file's own name, or its folder's for an `index` file. */
function fileName(file: string): string {
  const base = path.basename(file).replace(/\.[^.]+$/, "");
  if (base !== "index") return base;
  // `extensions/x/index.ts`, `x/src/index.ts`, `x/dist/index.js`: the folder above a `src`, `dist` or `bundle`.
  const parts = path.dirname(file).split(path.sep);
  while (parts.length > 1 && ["src", "dist", "bundle", "lib", "extensions"].includes(parts[parts.length - 1]!)) parts.pop();
  return parts[parts.length - 1] ?? base;
}

/**
 * The extensions this session loaded, from the commands and tools Pi lists with where each comes from. An extension of a
 * package (`origin: "package"`) that is the package's only one is named after the package; any other, after its own
 * file (`source` is then `auto`, `local`, `cli` or a path, never a package). Pi's built-in tools and commands, skills,
 * prompts and the notifier itself are left out. An extension with neither a command nor a tool is not listed.
 * In the order Pi lists them, those with a command before those with only a tool, as Pi gives two lists and no order
 * between them: of two installs, the first in that order counts.
 */
export function loadedExtensions(commands: readonly Registered[], tools: readonly Registered[], own: string = OWN_FILE): Loaded[] {
  // The same file, also when Pi names it through a link.
  const real = (file: string): string => { try { return fs.realpathSync(file); } catch { return path.resolve(file); } };
  const ownFile = real(own);
  const files = new Map<string, { source: string; base: string; packaged: boolean }>();
  for (const one of [...commands.filter((command) => command.source === "extension"), ...tools]) {
    const info = one.sourceInfo;
    if (!info || typeof info.path !== "string" || info.path.startsWith("builtin:") || real(info.path) === ownFile) continue;
    const packaged = info.origin === "package" && typeof info.source === "string" && info.source !== "";
    files.set(info.path, { source: packaged ? info.source as string : "", base: typeof info.baseDir === "string" ? info.baseDir : "", packaged });
  }
  const perPackage = new Map<string, number>();
  for (const { source, packaged } of files.values()) if (packaged) perPackage.set(source, (perPackage.get(source) ?? 0) + 1);
  const found = new Map<string, Loaded>();
  for (const [file, { source, base, packaged }] of files) {
    const alone = packaged && perPackage.get(source) === 1;
    const name = adapterName(alone ? packageName(source) : fileName(file));
    if (!name || found.has(name)) continue;
    // The adapter it brings is found beside that file, so that file's name is its name too.
    const entry = real(file);
    const own = adapterName(fileName(entry));
    found.set(name, { name, code: alone && base ? base : isIndex(file) ? path.dirname(file) : file, entry, ...(own && own !== name ? { also: own } : {}) });
  }
  return [...found.values()];
}

/** What an agent is asked: connect the extension, from its code, into the file the user's adapters folder gives it. */
export const request = (extension: { name: string; code?: string }, folder: string): string =>
  words.connect.request(extension.name, extension.code, path.join(folder, `${extension.name}.json`));

/** The line put in Pi's editor: the skill, then the request. */
export const piLine = (extension: { name: string; code?: string }, folder: string): string => `/skill:notifier ${request(extension, folder)}`;

/** What another agent is given: the skill to read, then the request. */
export const agentPrompt = (extension: { name: string; code?: string }, folder: string): string => words.connect.agentPrompt(SKILL_FILE, request(extension, folder));

/**
 * What the user typed for an extension that is not listed: its name, or a path to its folder or file, typed, quoted or
 * dragged into the terminal (`pathFromInput`). A path must exist. `undefined`: nothing typed.
 */
export function typedExtension(typed: string): { name: string; code?: string } | "bad-name" | "no-path" | undefined {
  const text = typed.trim();
  if (!text) return undefined;
  if (/^['"]?[~./]/.test(text)) {
    const code = pathFromInput(text);
    if (code === undefined || !fs.existsSync(code)) return "no-path";
    const name = adapterName(fileName(code));
    return name ? { name, code } : "bad-name";
  }
  const name = adapterName(packageName(text.replace(/^(['"])(.*)\1$/, "$2")));
  return name ? { name } : "bad-name";
}

/** What the notifier keeps about this computer. */
export interface Local {
  /** A test notification was seen here. */
  checked: boolean;
  /** The terminals in which whether to send through that terminal was answered. */
  terminalsAsked: string[];
  /** Extensions the user said need no notifications. */
  notNeeded: string[];
  /** Extensions the user said an adapter of theirs with another name connects: extension, then adapter. */
  sameAs: Record<string, string>;
  /** Adapters of the user's that already said they work. */
  announced: string[];
  /** The first sound played here was explained: which event it means, and where the others are heard. */
  soundExplained: boolean;
}

export const localPath = (): string => path.join(packageFolder(), "notifier-local.json");

const names = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isPart) : []);
const pairs = (value: unknown): Record<string, string> => (isRecord(value) ? Object.fromEntries(Object.entries(value).filter(([key, name]) => isPart(key) && isPart(name))) as Record<string, string> : {});

/** The state of this computer; a file that is missing or cannot be read is the state of a new computer. */
export function readLocal(): Local {
  try {
    const parsed = JSON.parse(fs.readFileSync(localPath(), "utf8")) as unknown;
    if (isRecord(parsed)) return { checked: parsed.checked === true, terminalsAsked: names(parsed.terminalsAsked), notNeeded: names(parsed.notNeeded), sameAs: pairs(parsed.sameAs), announced: names(parsed.announced), soundExplained: parsed.soundExplained === true };
  } catch { /* a new computer */ }
  return { checked: false, terminalsAsked: [], notNeeded: [], sameAs: {}, announced: [], soundExplained: false };
}

/** Changes the state of this computer, read again first, so that another window's change stays. */
export function editLocal(change: (local: Local) => void): void {
  const local = readLocal();
  change(local);
  const file = localPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // A name of its own: two windows that save at once must not write into one file.
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ v: 1, ...local }, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, file);
}
