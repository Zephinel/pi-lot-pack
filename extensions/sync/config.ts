/**
 * This computer's sync settings, in `pi-lot-pack/sync.json`: whether it syncs when Pi starts, its sync locations,
 * which items of each it joined, and the items added here that the next sync puts on the location's list. They are never synced: how a location is reached differs from computer to computer.
 * A change is made on the file as it is now, so that another window's change stays; a file that cannot be read is
 * said, and never written over.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { readItem, type Item } from "./manifest.ts";
import { settingsPath } from "./paths.ts";

/** An item added on this computer that is not on the location's list yet. */
export type PendingItem = Omit<Item, "key">;

export interface TargetConfig {
  readonly type: string;
  readonly label: string;
  readonly options: Readonly<Record<string, unknown>>;
  /** The ids of the location's items that this computer syncs. */
  readonly joined: readonly string[];
  /**
   * Items added here, in the order they were added. The next sync puts them on the location's list, with the files,
   * and turns them on; until then they are this computer's only.
   */
  readonly pending?: readonly PendingItem[];
  /** Which of Pi's sessions this computer syncs with the location; none when it is left out, never an empty choice. */
  readonly sessions?: SessionChoice;
}

/**
 * Which of Pi's sessions sync with a location. `true`: all of them, also those of projects that come later. Otherwise
 * the projects (Pi's folder names) whose sessions all sync, also those that come later, and single sessions of other
 * projects, by `<folder>/<file>`. A session not chosen is neither sent nor fetched.
 */
export type SessionChoice = true | { readonly folders: readonly string[]; readonly files: readonly string[] };

/** Whether the session at `<folder>/<file>` is in `choice`. */
export function chosen(choice: SessionChoice, path: string): boolean {
  return choice === true || choice.folders.includes(path.slice(0, path.indexOf("/"))) || choice.files.includes(path);
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);

/** A choice of no session is none: a location this computer syncs no sessions with has no `sessions`. */
const some = (choice: SessionChoice | undefined): SessionChoice | undefined => (choice === true || (choice && (choice.folders.length || choice.files.length)) ? choice : undefined);

function readChoice(value: unknown): SessionChoice | undefined {
  if (value === true) return true;
  return isRecord(value) ? some({ folders: strings(value.folders), files: strings(value.files) }) : undefined;
}

export interface SyncConfig {
  readonly atStart: boolean;
  readonly targets: Readonly<Record<string, TargetConfig>>;
}

const VERSION = 1;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DEFAULTS: SyncConfig = { atStart: true, targets: {} };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function readTarget(value: unknown): TargetConfig | undefined {
  if (!isRecord(value) || typeof value.type !== "string" || typeof value.label !== "string" || !value.label || !isRecord(value.options)) return undefined;
  const joined = Array.isArray(value.joined) ? value.joined.filter((id): id is string => typeof id === "string") : [];
  // Each checked as the location's list checks it: one changed by hand into one that is not usable is left out.
  const pending = Array.isArray(value.pending) ? value.pending.map(readItem).flatMap((item) => (typeof item === "string" ? [] : [(({ key: _key, ...rest }) => rest)(item)])) : [];
  return { type: value.type, label: value.label, options: value.options, joined, ...(pending.length ? { pending } : {}), ...((choice) => (choice ? { sessions: choice } : {}))(readChoice(value.sessions)) };
}

/** The file read, or `undefined` when there is none; `false` when it cannot be read as the settings. */
function readFile(agentDir: string): Record<string, unknown> | undefined | false {
  let text: string;
  try { text = readFileSync(settingsPath(agentDir), "utf8"); } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : false;
  }
  try {
    const data: unknown = JSON.parse(text);
    return isRecord(data) && data.v === VERSION ? data : false;
  } catch {
    return false;
  }
}

function fromData(data: Record<string, unknown>): SyncConfig {
  const targets: Record<string, TargetConfig> = {};
  if (isRecord(data.targets)) {
    for (const [id, value] of Object.entries(data.targets)) {
      const target = ID.test(id) ? readTarget(value) : undefined;
      if (target) targets[id] = target;
    }
  }
  return { atStart: typeof data.atStart === "boolean" ? data.atStart : DEFAULTS.atStart, targets };
}

export function loadConfig(agentDir: string): { config: SyncConfig; unusable?: true } {
  const data = readFile(agentDir);
  if (data === false) return { config: DEFAULTS, unusable: true };
  return { config: data ? fromData(data) : DEFAULTS };
}

/** Makes `change` on the settings as they are in the file now; given back as they were, nothing is written. Keys the extension does not know stay. */
export function updateConfig(agentDir: string, change: (config: SyncConfig) => SyncConfig): "saved" | "unusable" | "failed" {
  const data = readFile(agentDir);
  if (data === false) return "unusable";
  const config = data ? fromData(data) : DEFAULTS;
  const next = change(config);
  if (next === config) return "saved";
  const file = settingsPath(agentDir);
  const unfinished = `${file}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    // A choice of no session is written as none, wherever it was made.
    const targets = Object.fromEntries(Object.entries(next.targets).map(([id, target]) => {
      const { sessions, ...rest } = target;
      const kept = some(sessions);
      return [id, kept ? { ...rest, sessions: kept } : rest];
    }));
    writeFileSync(unfinished, `${JSON.stringify({ ...(data ?? {}), v: VERSION, atStart: next.atStart, targets }, null, 2)}\n`, { flag: "wx" });
    renameSync(unfinished, file);
    return "saved";
  } catch {
    rmSync(unfinished, { force: true });
    return "failed";
  }
}

/** An id for a new location named `label`, from its name, that no location has. */
export function newTargetId(label: string, targets: Readonly<Record<string, unknown>>): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "location";
  if (!(base in targets)) return base;
  let count = 2;
  while (`${base}-${count}` in targets) count++;
  return `${base}-${count}`;
}
