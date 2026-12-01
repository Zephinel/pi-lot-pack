import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { channelAvailable, debugLog, DEFAULT_SOUND_DIR, toneOf } from "./notifier-config.ts";
import type { DispatchContext, NotifierConfig, NotifyEvent } from "./notifier-types.ts";
import { isSoundName, type SoundName } from "./sounds.ts";
import { renderTemplate } from "./template-config.ts";

function soundPath(tone: SoundName): string {
  return path.join(DEFAULT_SOUND_DIR, `${tone}.wav`);
}

function expandExecutablePath(command: string): string {
  if (command === "~" || command === "$HOME") {
    return os.homedir();
  }
  if (command.startsWith("~/") || command.startsWith("~\\")) {
    return path.join(os.homedir(), command.slice(2));
  }
  if (command.startsWith("$HOME/") || command.startsWith("$HOME\\")) {
    return path.join(os.homedir(), command.slice(6));
  }
  return command;
}

export function runDetached(
  command: string,
  args: string[],
  debug?: (...args: unknown[]) => void,
): boolean | Promise<boolean> {
  try {
    const child = spawn(expandExecutablePath(command), args, {
      detached: true,
      stdio: "ignore",
    });
    const deliveryResult = new Promise<boolean>((resolve) => {
      let settled = false;
      function settle(delivered: boolean): void {
        if (settled) return;
        settled = true;
        resolve(delivered);
      }

      child.once("spawn", () => settle(true));
      child.once("error", (error) => {
        debug?.("command spawn error", command, String(error));
        settle(false);
      });
    });
    child.unref();
    return deliveryResult;
  } catch (error) {
    debug?.("command spawn failed", command, String(error));
    return false;
  }
}

/** Plays the event's sound, or `tone` when given: the settings page plays a sound as it is chosen. */
export function playSound(
  config: NotifierConfig,
  event: NotifyEvent,
  tone: SoundName = toneOf(config, event),
): boolean | Promise<boolean> {
  const customCommand = config.soundCommand || process.env.PI_NOTIFY_SOUND_CMD;
  const debug = (...args: unknown[]) => debugLog(config, ...args);

  if (!channelAvailable(config, "sound")) return false;
  // Only a sound that comes with the notifier: a name is never a path to another file.
  if (!isSoundName(tone)) {
    debug("not a sound of the notifier", tone);
    return false;
  }
  // A player started on a file that is not there plays nothing and still counts as started.
  if (!existsSync(soundPath(tone))) {
    debug("sound file missing", soundPath(tone));
    return false;
  }

  return runDetached(customCommand || "afplay", [soundPath(tone)], debug);
}

export function ringBell(debug?: (...args: unknown[]) => void): boolean {
  try {
    process.stdout.write("\u0007");
    return true;
  } catch (error) {
    debug?.("bell failed", String(error));
    return false;
  }
}

function notifyWithOsascript(
  title: string,
  message: string,
  debug?: (...args: unknown[]) => void,
): boolean | Promise<boolean> {
  const script = `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`;
  return runDetached("osascript", ["-e", script], debug);
}

function notifyWithTerminalNotifier(
  title: string,
  message: string,
  debug?: (...args: unknown[]) => void,
): boolean | Promise<boolean> {
  return runDetached(
    "terminal-notifier",
    ["-title", title, "-message", message],
    debug,
  );
}

function oscEscape(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f;]/g, " ").trim();
}

function notifyWithGhostty(
  title: string,
  message: string,
  debug?: (...args: unknown[]) => void,
): boolean {
  try {
    // Ghostty supports terminal notifications through OSC 777.
    // This should not render visible text in the terminal scrollback.
    process.stdout.write(
      `\u001b]777;notify;${oscEscape(title)};${oscEscape(message)}\u0007`,
    );
    return true;
  } catch (error) {
    // Notification failure must not affect Pi runtime.
    debug?.("ghostty notify failed", String(error));
    return false;
  }
}

export function notify(
  config: NotifierConfig,
  title: string,
  message: string,
): boolean | Promise<boolean> {
  const debug = (...args: unknown[]) => debugLog(config, ...args);

  if (!channelAvailable(config, "notification")) {
    debug("notification skipped because no system is available");
    return false;
  }

  if (config.notificationSystem === "terminal-notifier") {
    return notifyWithTerminalNotifier(title, message, debug);
  }

  if (config.notificationSystem === "ghostty") {
    return notifyWithGhostty(title, message, debug);
  }

  if (config.notificationSystem === "osascript") {
    return notifyWithOsascript(title, message, debug);
  }

  return notifyWithOsascript(title, message, debug);
}

export function runCommand(
  config: NotifierConfig,
  ctx: DispatchContext,
  title: string,
  message: string,
): void {
  const command = config.command;
  if (!command?.enabled || !command.path) return;
  if ((ctx.durationMs ?? 0) < (command.minDuration ?? 0)) return;

  const args = (command.args ?? []).map((arg) =>
    renderTemplate(arg, { ...ctx, title, message }, arg),
  );
  runDetached(command.path, args, (...args2: unknown[]) =>
    debugLog(config, ...args2),
  );
}
