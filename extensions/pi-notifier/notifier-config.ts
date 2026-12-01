import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { packageFolder } from "../shared/folder.ts";
import { words } from "./copy.ts";
import type { EventChannel, EventConfig, NotifierConfig, NotifyEvent } from "./notifier-types.ts";
import { DEFAULT_SOUND, isSoundName, type SoundName } from "./sounds.ts";
import { isRecord, localTimestamp } from "./notifier-utils.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_SOUND_DIR = path.join(__dirname, "sounds");

export function configPath(): string {
  return path.join(packageFolder(), "pi-notifier.json");
}

function debugLogPath(): string {
  return path.join(packageFolder(), "pi-notifier.debug.log");
}

function defaultConfig(): NotifierConfig {
  return {
    enabled: true,
    sound: true,
    notification: true,
    bell: false,
    showProjectName: false,
    showSessionTitle: false,
    suppressWhenFocused: false,
    notificationSystem: "auto",
    minDuration: 0,
    permissionRequestSource: "event",
    permissionFallbackNotify: true,
    command: {
      enabled: false,
      path: "",
      args: [],
      minDuration: 0,
    },
    titles: { ...words.defaultTitles },
    messages: {
      complete: "{toolSummary}{modelSuffix}{timestampSuffix}",
      subagent_complete: "{toolSummary}{modelSuffix}{timestampSuffix}",
      error: "{error}{modelSuffix}{timestampSuffix}",
      permission: "{toolSummary}{scopeSuffix}{timestampSuffix}",
      question: "{toolSummary}{modelSuffix}{timestampSuffix}",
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
        playWhenFocused: true,
      },
      question: {
        sound: true,
        notification: true,
        bell: false,
        command: false,
        playWhenFocused: true,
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

function configWarning(message: string): void {
  appendDebugLine("warning", message);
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
      `[pi-notifier] Ignoring invalid config field ${pathLabel}: expected ${type}.`,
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
      `[pi-notifier] Ignoring invalid config field ${pathLabel}: expected string[].`,
    );
    delete user[key];
    return;
  }

  const normalized = value.filter(
    (item): item is string => typeof item === "string",
  );

  if (normalized.length !== value.length) {
    configWarning(
      `[pi-notifier] Dropping invalid config entries ${pathLabel}: expected string[].`,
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
    `[pi-notifier] Ignoring invalid config field ${pathLabel}: expected boolean.`,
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
        `[pi-notifier] Ignoring invalid config field ${key}.${entryKey}: expected string.`,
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
    if (!isRecord(eventConfigValue)) {
      configWarning(
        `[pi-notifier] Ignoring invalid config field events.${eventName}: expected object.`,
      );
      delete user.events[eventName];
      continue;
    }

    for (const key of [
      "sound",
      "notification",
      "bell",
      "command",
      "playWhenFocused",
    ]) {
      normalizeBooleanField(eventConfigValue, key, `events.${eventName}.${key}`);
    }

    if ("tone" in eventConfigValue && !isSoundName(eventConfigValue.tone)) {
      configWarning(
        `[pi-notifier] Ignoring invalid config field events.${eventName}.tone: expected the name of a sound that comes with the notifier.`,
      );
      delete eventConfigValue.tone;
    }

    for (const key of ["title", "message"]) {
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
    ["suppressWhenFocused", "boolean"],
    ["minDuration", "number"],
    ["permissionFallbackNotify", "boolean"],
    ["permissionConfigPath", "string"],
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
    "permissionRequestSource" in user &&
    user.permissionRequestSource !== "event" &&
    user.permissionRequestSource !== "prediction" &&
    user.permissionRequestSource !== "both"
  ) {
    configWarning(
      '[pi-notifier] Ignoring invalid config field permissionRequestSource: expected "event", "prediction", or "both".',
    );
    delete user.permissionRequestSource;
  }

  if (
    "notificationSystem" in user &&
    user.notificationSystem !== "auto" &&
    user.notificationSystem !== "terminal-notifier" &&
    user.notificationSystem !== "osascript" &&
    user.notificationSystem !== "ghostty" &&
    user.notificationSystem !== "none"
  ) {
    configWarning(
      "[pi-notifier] Ignoring invalid config field notificationSystem.",
    );
    delete user.notificationSystem;
  }

  normalizeCommandConfig(user);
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

  for (const event of Object.keys(base.events ?? {}) as NotifyEvent[]) {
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

export function loadConfigOrDefault(): NotifierConfig {
  const base = defaultConfig();
  const currentConfigPath = configPath();

  if (!fs.existsSync(currentConfigPath)) {
    return base;
  }

  try {
    const raw = fs.readFileSync(currentConfigPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) {
      configWarning(
        "[pi-notifier] Config root must be an object; using defaults.",
      );
      return base;
    }
    return mergeConfig(base, validateUserConfig(parsed));
  } catch (error) {
    configWarning(`[pi-notifier] Failed to read config: ${String(error)}`);
    return base;
  }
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

    throw new Error("[pi-notifier] Config root must be an object.");
  } catch (error) {
    configWarning(`[pi-notifier] Failed to read raw config: ${String(error)}`);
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
      `[pi-notifier] Failed to inspect config path: ${String(error)}`,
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

export function toggleNotifierEnabled(): boolean {
  const config = readRawConfigOrDefault();
  const enabled = typeof config.enabled === "boolean" ? !config.enabled : false;
  config.enabled = enabled;
  writeRawConfig(config);
  return enabled;
}

/** Whether an event uses a channel. Dispatch and the settings page both read this, so the page shows what happens. */
export function channelOn(config: NotifierConfig, event: NotifyEvent, channel: EventChannel): boolean {
  return config.events?.[event]?.[channel] ?? config[channel];
}

/** Whether a channel can send anything here, whatever its switch says. Delivery and the settings page both read this. */
export function channelAvailable(config: NotifierConfig, channel: EventChannel): boolean {
  if (channel === "notification") return config.notificationSystem === "ghostty" || config.notificationSystem === "terminal-notifier" || config.notificationSystem === "osascript" || (config.notificationSystem === "auto" && process.platform === "darwin");
  if (channel === "sound") return Boolean(config.soundCommand || process.env.PI_NOTIFY_SOUND_CMD) || process.platform === "darwin";
  return true;
}

export function commandRuns(config: NotifierConfig, event: NotifyEvent): boolean {
  return Boolean(config.events?.[event]?.command && config.command?.enabled && config.command.path);
}

/** The sound an event plays: the one the settings name, or its default. Dispatch and the settings page both read this. */
export function toneOf(config: NotifierConfig, event: NotifyEvent): SoundName {
  return config.events?.[event]?.tone ?? DEFAULT_SOUND[event];
}

/** One setting of one event written into the file as it is now, everything else in it kept. */
function setEventSetting(event: NotifyEvent, key: "sound" | "notification" | "bell" | "tone", value: boolean | SoundName): void {
  const config = readRawConfigOrDefault();
  const events = isRecord(config.events) ? config.events : {};
  const current = events[event];
  config.events = { ...events, [event]: { ...(isRecord(current) ? current : {}), [key]: value } };
  writeRawConfig(config);
}

export function setEventChannel(event: NotifyEvent, channel: EventChannel, on: boolean): void {
  setEventSetting(event, channel, on);
}

export function setEventTone(event: NotifyEvent, tone: SoundName): void {
  setEventSetting(event, "tone", tone);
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
  appendDebugLine("[pi-notifier]", ...args);
}
