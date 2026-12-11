import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { packageFolder } from "../shared/folder.ts";
import { words } from "./copy.ts";
import { BUILTIN_EVENTS, isBuiltinEvent, isCustomEvent, type Declared, type EventId } from "./events.ts";
import { listImported } from "./imported.ts";
import type { EventChannel, EventConfig, NotifierConfig } from "./notifier-types.ts";
import { ALL_SOUNDS, DEFAULT_SOUND, importedTone, isTone, type Tone } from "./sounds.ts";
import { isRecord, localTimestamp } from "./notifier-utils.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_SOUND_DIR = path.join(__dirname, "sounds");

export function configPath(): string {
  return path.join(packageFolder(), "notifier.json");
}

function debugLogPath(): string {
  return path.join(packageFolder(), "notifier.debug.log");
}

function defaultConfig(): NotifierConfig {
  return {
    enabled: true,
    sound: true,
    notification: true,
    bell: false,
    showProjectName: false,
    showSessionTitle: false,
    whenInFront: { sound: true, notification: false },
    notificationSystem: "auto",
    minDuration: 0,
    command: {
      enabled: false,
      path: "",
      args: [],
      minDuration: 0,
    },
    titles: { ...words.defaultTitles },
    messages: {
      complete: "{message}{modelSuffix}{timestampSuffix}",
      subagent_complete: "{message}{timestampSuffix}",
      error: "{message}{modelSuffix}{timestampSuffix}",
      permission: "{message}{timestampSuffix}",
      question: "{message}{modelSuffix}{timestampSuffix}",
    },
    events: {
      complete: {
        sound: true,
        notification: true,
        bell: false,
        command: false,
      },
      subagent_complete: {
        sound: true,
        notification: true,
        bell: false,
        command: false,
      },
      error: { sound: true, notification: true, bell: false, command: false },
      permission: {
        sound: true,
        notification: true,
        bell: false,
        command: false,
      },
      question: {
        sound: true,
        notification: true,
        bell: false,
        command: false,
      },
    },
    debug: false,
  };
}

/** A debug log that reaches this size moves aside. What was moved stays up to three times this, the newest first. */
const DEBUG_LOG_LIMIT = 5 * 1024 * 1024;

/**
 * Every move has a name of its own: two Pi windows at the limit at once each move what they find, and neither moves its
 * file over the other's. What goes is decided by size, so that a small file moved in such a moment takes no place.
 */
function rotateDebugLog(logPath: string): void {
  try {
    if (fs.statSync(logPath).size < DEBUG_LOG_LIMIT) return;
    fs.renameSync(logPath, `${logPath}.old-${Date.now()}-${process.pid}`);
    const folder = path.dirname(logPath);
    const stem = `${path.basename(logPath)}.old-`;
    const time = (name: string) => Number(name.slice(stem.length).split("-")[0]);
    let kept = 0;
    for (const name of fs.readdirSync(folder).filter((one) => one.startsWith(stem)).sort((a, b) => time(b) - time(a) || b.localeCompare(a))) {
      const file = path.join(folder, name);
      kept += fs.statSync(file).size;
      if (kept > DEBUG_LOG_LIMIT * 3) fs.rmSync(file, { force: true });
    }
  } catch {
    // No log yet, or it cannot be moved: the line is still written.
  }
}

function appendDebugLine(...args: unknown[]): void {
  try {
    const logPath = debugLogPath();
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    rotateDebugLog(logPath);
    const line = `${localTimestamp(new Date(), true)} ${args
      .map((arg) => {
        if (typeof arg === "string") return arg;
        try {
          return JSON.stringify(arg);
        } catch {
          return String(arg);
        }
      })
      .join(" ")}\n`;
    fs.appendFileSync(logPath, line, "utf8");
  } catch {
    // Debug logging must never affect Pi runtime output.
  }
}

/** The settings that the read in progress did not take, by their path in the file; `undefined` between reads. */
let ignoring: Set<string> | undefined;

/** What the reads before said, and what the read in progress says: a file read at each key press logs a change once. */
let warned = new Set<string>();
let warning: Set<string> | undefined;

/** Writes `message` to the debug log unless the read before wrote it, and notes `field` as a setting that was not taken. */
function configWarning(message: string, field?: string): void {
  if (field) ignoring?.add(field);
  warning?.add(message);
  if (!warned.has(message)) appendDebugLine("warning", message);
}

function warnIfPresentWithWrongType(
  user: Record<string, unknown>,
  key: string,
  type: "boolean" | "number" | "string" | "object",
  pathLabel = key,
): void {
  if (!(key in user)) return;
  const value = user[key];
  const valid = type === "object" ? isRecord(value) : typeof value === type;
  if (!valid) {
    configWarning(
      `[notifier] Ignoring invalid config field ${pathLabel}: expected ${type}.`,
      pathLabel,
    );
    delete user[key];
  }
}

function normalizeStringArrayField(
  user: Record<string, unknown>,
  key: string,
  pathLabel: string,
): void {
  if (!(key in user)) return;

  const value = user[key];
  if (!Array.isArray(value)) {
    configWarning(
      `[notifier] Ignoring invalid config field ${pathLabel}: expected string[].`,
      pathLabel,
    );
    delete user[key];
    return;
  }

  const normalized = value.filter(
    (item): item is string => typeof item === "string",
  );

  if (normalized.length !== value.length) {
    configWarning(
      `[notifier] Dropping invalid config entries ${pathLabel}: expected string[].`,
      pathLabel,
    );
  }

  user[key] = normalized;
}

function normalizeBooleanField(
  user: Record<string, unknown>,
  key: string,
  pathLabel: string,
): void {
  if (!(key in user)) return;

  const value = user[key];
  if (typeof value === "boolean") return;

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "false") {
      user[key] = normalized === "true";
      return;
    }
  }

  configWarning(
    `[notifier] Ignoring invalid config field ${pathLabel}: expected boolean.`,
    pathLabel,
  );
  delete user[key];
}

function normalizeStringRecord(
  user: Record<string, unknown>,
  key: string,
): void {
  const value = user[key];
  if (!isRecord(value)) return;

  for (const [entryKey, entryValue] of Object.entries(value)) {
    if (typeof entryValue !== "string") {
      configWarning(
        `[notifier] Ignoring invalid config field ${key}.${entryKey}: expected string.`,
        `${key}.${entryKey}`,
      );
      delete value[entryKey];
    }
  }
}

function normalizeCommandConfig(user: Record<string, unknown>): void {
  if (!isRecord(user.command)) return;

  normalizeBooleanField(user.command, "enabled", "command.enabled");
  warnIfPresentWithWrongType(user.command, "path", "string", "command.path");
  warnIfPresentWithWrongType(
    user.command,
    "minDuration",
    "number",
    "command.minDuration",
  );
  normalizeStringArrayField(user.command, "args", "command.args");
}

function normalizeEventConfig(user: Record<string, unknown>): void {
  if (!isRecord(user.events)) return;

  for (const [eventName, eventConfigValue] of Object.entries(user.events)) {
    if (!isBuiltinEvent(eventName) && !isCustomEvent(eventName)) {
      configWarning(
        `[notifier] Ignoring config field events.${eventName}: not an event the notifier knows, nor <extension>.<name>.`,
        `events.${eventName}`,
      );
      delete user.events[eventName];
      continue;
    }
    if (!isRecord(eventConfigValue)) {
      configWarning(
        `[notifier] Ignoring invalid config field events.${eventName}: expected object.`,
        `events.${eventName}`,
      );
      delete user.events[eventName];
      continue;
    }

    for (const key of [
      "sound",
      "notification",
      "bell",
      "command",
    ]) {
      normalizeBooleanField(eventConfigValue, key, `events.${eventName}.${key}`);
    }

    if ("tone" in eventConfigValue && !isTone(eventConfigValue.tone)) {
      configWarning(
        `[notifier] Ignoring invalid config field events.${eventName}.tone: expected the name of a sound that comes with the notifier, or imported:<name>.`,
        `events.${eventName}.tone`,
      );
      delete eventConfigValue.tone;
    }

    for (const key of ["title", "message", "name", "when"]) {
      warnIfPresentWithWrongType(
        eventConfigValue,
        key,
        "string",
        `events.${eventName}.${key}`,
      );
    }
  }
}

function validateUserConfig(
  user: Record<string, unknown>,
): Record<string, unknown> {
  for (const [key, type] of [
    ["enabled", "boolean"],
    ["sound", "boolean"],
    ["notification", "boolean"],
    ["bell", "boolean"],
    ["showProjectName", "boolean"],
    ["showSessionTitle", "boolean"],
    ["whenInFront", "object"],
    ["minDuration", "number"],
    ["soundCommand", "string"],
    ["command", "object"],
    ["titles", "object"],
    ["messages", "object"],
    ["events", "object"],
    ["debug", "boolean"],
  ] as const) {
    warnIfPresentWithWrongType(user, key, type);
  }

  if (
    "notificationSystem" in user &&
    user.notificationSystem !== "auto" &&
    user.notificationSystem !== "terminal-notifier" &&
    user.notificationSystem !== "osascript" &&
    !isTerminalSystem(user.notificationSystem) &&
    user.notificationSystem !== "none"
  ) {
    configWarning(
      "[notifier] Ignoring invalid config field notificationSystem.",
      "notificationSystem",
    );
    delete user.notificationSystem;
  }

  normalizeCommandConfig(user);
  if (isRecord(user.whenInFront)) for (const key of ["sound", "notification"]) normalizeBooleanField(user.whenInFront, key, `whenInFront.${key}`);
  normalizeStringRecord(user, "titles");
  normalizeStringRecord(user, "messages");
  normalizeEventConfig(user);

  return user;
}

function mergeConfig(
  base: NotifierConfig,
  user: Record<string, unknown>,
): NotifierConfig {
  const merged: NotifierConfig = {
    ...base,
    ...user,
    command: {
      ...base.command,
      ...(isRecord(user.command) ? user.command : {}),
    },
    whenInFront: {
      ...base.whenInFront,
      ...(isRecord(user.whenInFront) ? user.whenInFront : {}),
    },
    titles: {
      ...base.titles,
      ...(isRecord(user.titles) ? user.titles : {}),
    },
    messages: {
      ...base.messages,
      ...(isRecord(user.messages) ? user.messages : {}),
    },
    events: {
      ...base.events,
      ...(isRecord(user.events) ? user.events : {}),
    },
  } as NotifierConfig;

  for (const event of Object.keys(base.events ?? {})) {
    merged.events = merged.events ?? {};
    merged.events[event] = {
      ...(base.events?.[event] ?? {}),
      ...(isRecord(user.events) && isRecord(user.events[event])
        ? user.events[event]
        : {}),
    } as EventConfig;
  }

  return merged;
}

/**
 * Why the settings file is not what the settings are made of: it cannot be read, it is not a JSON object, or it is a
 * link to a file that is not there. The defaults are used in its place.
 */
export type ConfigTrouble = "unreadable" | "not-json" | "not-object" | "broken-link";

/** The settings, and what of the file was not used: all of it (`trouble`), or the settings at these paths (`ignored`). */
export interface ConfigRead {
  readonly config: NotifierConfig;
  readonly trouble?: ConfigTrouble;
  readonly ignored: readonly string[];
}

export function readConfig(): ConfigRead {
  const base = defaultConfig();
  const currentConfigPath = configPath();

  if (!fs.existsSync(currentConfigPath)) {
    // A link whose file is gone (a synced folder that moved) is not "no settings": the user's settings are missing.
    let link = false;
    try { link = fs.lstatSync(currentConfigPath).isSymbolicLink(); } catch { /* no file */ }
    return link ? { config: base, trouble: "broken-link", ignored: [] } : { config: base, ignored: [] };
  }

  ignoring = new Set();
  warning = new Set();
  try {
    const raw = fs.readFileSync(currentConfigPath, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      configWarning(`[notifier] Config is not JSON: ${String(error)}`);
      return { config: base, trouble: "not-json", ignored: [] };
    }
    if (!isRecord(parsed)) {
      configWarning(
        "[notifier] Config root must be an object; using defaults.",
      );
      return { config: base, trouble: "not-object", ignored: [] };
    }
    const config = mergeConfig(base, validateUserConfig(parsed));
    return { config, ignored: [...ignoring] };
  } catch (error) {
    configWarning(`[notifier] Failed to read config: ${String(error)}`);
    return { config: base, trouble: "unreadable", ignored: [] };
  } finally {
    ignoring = undefined;
    warned = warning;
    warning = undefined;
  }
}

export function loadConfigOrDefault(): NotifierConfig {
  return readConfig().config;
}

function readRawConfigOrDefault(): Record<string, unknown> {
  const currentConfigPath = configPath();
  if (!fs.existsSync(currentConfigPath)) {
    return { enabled: defaultConfig().enabled };
  }

  try {
    const parsed = JSON.parse(
      fs.readFileSync(currentConfigPath, "utf8"),
    ) as unknown;
    if (isRecord(parsed)) return { ...parsed };

    throw new Error("[notifier] Config root must be an object.");
  } catch (error) {
    configWarning(`[notifier] Failed to read raw config: ${String(error)}`);
    throw error;
  }
}

function resolveConfigWritePath(): string {
  const currentConfigPath = configPath();
  try {
    const stat = fs.lstatSync(currentConfigPath);

    if (!stat.isSymbolicLink()) {
      return currentConfigPath;
    }

    try {
      return fs.realpathSync(currentConfigPath);
    } catch (error) {
      throw new Error(
        `Config path is a broken symlink and will not be overwritten: ${currentConfigPath}; ${String(error)}`,
      );
    }
  } catch (error) {
    const code =
      isRecord(error) && typeof error.code === "string" ? error.code : "";

    if (code === "ENOENT") {
      return currentConfigPath;
    }

    configWarning(
      `[notifier] Failed to inspect config path: ${String(error)}`,
    );
    throw error;
  }
}

function writeRawConfig(config: Record<string, unknown>): void {
  const writePath = resolveConfigWritePath();
  fs.mkdirSync(path.dirname(writePath), { recursive: true });
  // A name of its own: two windows that save at once must not write into one file.
  const tmpPath = `${writePath}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, writePath);
}

export function setNotifierEnabled(enabled: boolean): boolean {
  const config = readRawConfigOrDefault();
  config.enabled = enabled;
  writeRawConfig(config);
  return enabled;
}

/** How desktop notifications are sent; the rest of the file stays. */
export function setNotificationSystem(system: NotifierConfig["notificationSystem"]): void {
  const config = readRawConfigOrDefault();
  config.notificationSystem = system;
  writeRawConfig(config);
}

export function toggleNotifierEnabled(): boolean {
  const config = readRawConfigOrDefault();
  const enabled = typeof config.enabled === "boolean" ? !config.enabled : false;
  config.enabled = enabled;
  writeRawConfig(config);
  return enabled;
}

/** Turns playing a sound, or showing a desktop notification, while the Pi window is in front on or off. */
export function toggleWhenInFront(channel: "sound" | "notification"): void {
  const config = readRawConfigOrDefault();
  const now = isRecord(config.whenInFront) ? config.whenInFront : {};
  const on = typeof now[channel] === "boolean" ? now[channel] : defaultConfig().whenInFront[channel];
  config.whenInFront = { ...now, [channel]: !on };
  writeRawConfig(config);
}

/** Whether an event uses a channel. Dispatch and the settings page both read this, so the page shows what happens. */
export function channelOn(config: NotifierConfig, event: EventId, channel: EventChannel): boolean {
  return config.events?.[event]?.[channel] ?? config[channel];
}

/**
 * Terminals that show the desktop notifications a program in them sends (OSC 777), each by its own value of
 * notificationSystem: the name of the terminal the user uses.
 */
export const TERMINALS = ["ghostty", "rex"] as const;
export type TerminalSystem = (typeof TERMINALS)[number];
export const isTerminalSystem = (value: unknown): value is TerminalSystem => (TERMINALS as readonly unknown[]).includes(value);
/** The terminal this process runs in, when it is one of them: as the terminal says, so not over SSH or in tmux. */
export const terminalHere = (): TerminalSystem | undefined => {
  const program = (process.env.TERM_PROGRAM ?? "").toLowerCase();
  return isTerminalSystem(program) ? program : undefined;
};

/** Where the terminal cannot be told: over SSH no terminal says its name, and in tmux tmux says its own. */
const terminalUntold = (): boolean => !process.env.TERM_PROGRAM || process.env.TERM_PROGRAM === "tmux";

/**
 * The terminal that shows a notification sent through a terminal: the one this process runs in, as Ghostty and Rex show
 * the same sequence; the one the settings name where that cannot be told (over SSH, in tmux). In another terminal, none.
 */
export function showingTerminal(config: NotifierConfig): TerminalSystem | undefined {
  if (!isTerminalSystem(config.notificationSystem)) return undefined;
  return terminalHere() ?? (terminalUntold() ? config.notificationSystem : undefined);
}

/** The program that shows a desktop notification, by the system the settings name; none when they turn it off. */
export function notificationApp(config: NotifierConfig): string {
  const system = config.notificationSystem === "auto" ? "osascript" : showingTerminal(config) ?? config.notificationSystem;
  return system === "none" ? "" : words.check.apps[system];
}

/** The program started to show a desktop notification: the one that did not start is named, not the app macOS shows. */
export function notificationProgram(config: NotifierConfig): string {
  return config.notificationSystem === "terminal-notifier" ? "terminal-notifier" : isTerminalSystem(config.notificationSystem) ? words.check.apps[showingTerminal(config) ?? config.notificationSystem] : "osascript";
}

/**
 * Why a channel sends nothing here, whatever its switch says: the settings turn desktop notifications off, or this
 * computer has no program for it that the notifier knows. A terminal is not checked: over SSH or in tmux, this process
 * cannot tell which terminal it is in, so a setting of ghostty or rex is sent as the user asked.
 * `undefined` when it can send.
 */
export type Unavailable = "off" | "no-program";

export function unavailable(config: NotifierConfig, channel: EventChannel): Unavailable | undefined {
  if (channel === "notification") {
    if (config.notificationSystem === "none") return "off";
    // The terminal is the user's word: over SSH or in tmux, this process cannot tell which terminal it is in.
    if (isTerminalSystem(config.notificationSystem)) return undefined;
    if (config.notificationSystem === "terminal-notifier" || config.notificationSystem === "osascript") return undefined;
    return process.platform === "darwin" ? undefined : "no-program";
  }
  if (channel === "sound") return config.soundCommand || process.env.PI_NOTIFY_SOUND_CMD || process.platform === "darwin" ? undefined : "no-program";
  return undefined;
}

/** Whether a channel can send anything here, whatever its switch says. Delivery and the settings page both read this. */
export function channelAvailable(config: NotifierConfig, channel: EventChannel): boolean {
  return unavailable(config, channel) === undefined;
}

export function commandRuns(config: NotifierConfig, event: EventId): boolean {
  return Boolean(config.events?.[event]?.command && config.command?.enabled && config.command.path);
}

/**
 * The sound an event plays: the one the settings name, or its default. A custom event is given a sound of its own when
 * it is first declared (`rememberDeclared`); without one, it plays the first sound. Dispatch and the settings page both read this.
 */
export function toneOf(config: NotifierConfig, event: EventId): Tone {
  return config.events?.[event]?.tone ?? (isBuiltinEvent(event) ? DEFAULT_SOUND[event] : ALL_SOUNDS[0]!);
}

/** The custom events the settings file holds. */
export function customEventsIn(config: NotifierConfig): EventId[] {
  return Object.keys(config.events ?? {}).filter((id) => isCustomEvent(id));
}

/**
 * Every sound in the order a new event takes one: those that come with the notifier, then the imported ones. The first
 * no event plays (also an event with its sound off) is a new custom event's; when every one is taken, the first.
 * `except`: a sound about to be removed, never given.
 */
export function firstUnusedTone(config: NotifierConfig, events: readonly EventId[], except?: Tone): Tone {
  const used = new Set(events.map((event) => toneOf(config, event)));
  const order: Tone[] = [...ALL_SOUNDS, ...listImported().names.map(importedTone)].filter((tone) => tone !== except);
  return order.find((tone) => !used.has(tone)) ?? order[0]!;
}

/** The settings file as it is now, changed by `change`, written only when something changed. */
function editRaw(change: (config: Record<string, unknown>, events: Record<string, unknown>) => boolean): void {
  const config = readRawConfigOrDefault();
  const events = isRecord(config.events) ? { ...config.events } : {};
  if (!change(config, events)) return;
  config.events = events;
  writeRawConfig(config);
}

/** One setting of one event written into the file as it is now, everything else in it kept. */
function setEventSetting(event: EventId, key: "sound" | "notification" | "bell" | "tone", value: boolean | Tone): void {
  editRaw((_config, events) => {
    const current = events[event];
    events[event] = { ...(isRecord(current) ? current : {}), [key]: value };
    return true;
  });
}

export function setEventChannel(event: EventId, channel: EventChannel, on: boolean): void {
  setEventSetting(event, channel, on);
}

export function setEventTone(event: EventId, tone: Tone): void {
  setEventSetting(event, "tone", tone);
}

/**
 * Keeps what the custom events just declared are called, so that their rows can be shown while their extension is not
 * loaded, and gives each event that has no sound yet the first one no event plays. Written only when that changes.
 */
export function rememberDeclared(declared: readonly Declared[]): void {
  if (!declared.length) return;
  const known = loadConfigOrDefault();
  editRaw((_config, events) => {
    let changed = false;
    const ids = [...BUILTIN_EVENTS, ...customEventsIn(known)];
    for (const { id, name, when } of declared) {
      const current = isRecord(events[id]) ? { ...(events[id] as Record<string, unknown>) } : {};
      if (current.name !== name || current.when !== when) { current.name = name; current.when = when; changed = true; }
      if (!isTone(current.tone)) {
        // Each one taken counts for the next, also among those declared together.
        current.tone = firstUnusedTone({ ...known, events: { ...known.events, ...(events as NotifierConfig["events"]) } }, [...ids, ...Object.keys(events)]);
        changed = true;
      }
      events[id] = current;
      if (!ids.includes(id)) ids.push(id);
    }
    return changed;
  });
}

/** A custom event and its title and message taken out of the settings file. */
/** Removes custom events and their titles and messages, in one write: a removal that fails leaves all of them. */
export function forgetEvents(given: readonly EventId[]): void {
  const gone = given.filter((event) => isCustomEvent(event));
  if (!gone.length) return;
  editRaw((config, events) => {
    for (const event of gone) delete events[event];
    for (const key of ["titles", "messages"]) if (isRecord(config[key])) { const kept = { ...(config[key] as Record<string, unknown>) }; for (const event of gone) delete kept[event]; config[key] = kept; }
    return true;
  });
}

/** The events that played an imported sound go back to their default; their custom events to the first sound no event plays. */
export function forgetImportedTone(name: string): void {
  const gone = importedTone(name);
  const known = loadConfigOrDefault();
  editRaw((_config, events) => {
    const playing = Object.keys(events).filter((event) => isRecord(events[event]) && (events[event] as Record<string, unknown>).tone === gone);
    for (const event of playing) {
      const kept = { ...(events[event] as Record<string, unknown>) };
      delete kept.tone;
      events[event] = kept;
    }
    for (const event of playing.filter((one) => isCustomEvent(one))) {
      const now = { ...known, events: { ...known.events, ...(events as NotifierConfig["events"]) } };
      (events[event] as Record<string, unknown>).tone = firstUnusedTone(now, [...BUILTIN_EVENTS, ...Object.keys(events).filter((one) => isCustomEvent(one))].filter((one) => one !== event), gone);
    }
    return playing.length > 0;
  });
}

export function notifierEnabledStatus(): boolean {
  return loadConfigOrDefault().enabled;
}

export function formatNotifierStatus(enabled: boolean): string {
  return enabled ? words.enabled : words.disabled;
}

export function debugLog(
  config: Pick<NotifierConfig, "debug">,
  ...args: unknown[]
): void {
  if (!config.debug) return;
  appendDebugLine("[notifier]", ...args);
}
