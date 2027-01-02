import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { channelAvailable, debugLog, DEFAULT_SOUND_DIR, isTerminalSystem, toneOf } from "./notifier-config.ts";
import { isBuiltinEvent, type EventId } from "./events.ts";
import { importedPath } from "./imported.ts";
import type { DispatchContext, NotifierConfig } from "./notifier-types.ts";
import { ALL_SOUNDS, DEFAULT_SOUND, importedName, isSoundName, type Tone } from "./sounds.ts";
import { renderTemplate } from "./template-config.ts";

/** The file of a sound: one that comes with the notifier, or an imported one; a name is never a path to another file. */
function soundPath(tone: Tone): string | undefined {
  if (isSoundName(tone)) return path.join(DEFAULT_SOUND_DIR, `${tone}.wav`);
  const name = importedName(tone);
  return name ? importedPath(name) : undefined;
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

/** A program started and let go: whether it started, and when it has ended. */
/** A program started, or not; `nothing`: there was no sound to play, so no program was started and none failed. `tone`: the sound it was given. */
interface Started { delivered: boolean | Promise<boolean>; ended: Promise<void>; nothing?: true; tone?: Tone }

function startDetached(
  command: string,
  args: string[],
  debug?: (...args: unknown[]) => void,
): Started {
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
    const ended = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
    });
    child.unref();
    return { delivered: deliveryResult, ended };
  } catch (error) {
    debug?.("command spawn failed", command, String(error));
    return { delivered: false, ended: Promise.resolve() };
  }
}

export function runDetached(
  command: string,
  args: string[],
  debug?: (...args: unknown[]) => void,
): boolean | Promise<boolean> {
  return startDetached(command, args, debug).delivered;
}

/** Starts the player on the event's sound, or on `tone`; nothing starts when the sound cannot be played. */
function startSound(config: NotifierConfig, event: EventId, tone: Tone = toneOf(config, event)): Started {
  const customCommand = config.soundCommand || process.env.PI_NOTIFY_SOUND_CMD;
  const debug = (...args: unknown[]) => debugLog(config, ...args);
  const none: Started = { delivered: false, ended: Promise.resolve(), nothing: true };

  if (!channelAvailable(config, "sound")) return none;
  const file = soundPath(tone);
  if (!file) {
    debug("not a sound of the notifier", tone);
    return none;
  }
  // A player started on a file that is not there plays nothing and still counts as started. An imported sound that
  // was removed outside the page gives way to the event's own sound: the event is still heard.
  if (!existsSync(file)) {
    debug("sound file missing", file);
    const own = isBuiltinEvent(event) ? DEFAULT_SOUND[event] : ALL_SOUNDS[0]!;
    if (isSoundName(tone) || !existsSync(soundPath(own)!)) return none;
    return { ...startDetached(customCommand || "afplay", [soundPath(own)!], debug), tone: own };
  }

  return { ...startDetached(customCommand || "afplay", [file], debug), tone };
}

/** Plays the event's sound, or `tone` when given, at once: the settings page plays a sound as it is chosen. */
export function playSound(
  config: NotifierConfig,
  event: EventId,
  tone?: Tone,
): boolean | Promise<boolean> {
  return startSound(config, event, tone).delivered;
}

/** After an event's sound ends, the next one waits this long, so that two sounds in a row are heard as two. */
export const SOUND_GAP_MS = 500;
/** The longest a sound is waited for: a sound command that does not end does not hold back the sounds after it. */
export const SOUND_WAIT_MS = 5_000;

/**
 * Sounds that start one after another: each when the one before it has ended, or `SOUND_WAIT_MS` has passed, and
 * then `SOUND_GAP_MS`. A sound that did not start holds nothing back. `wait` is the only clock, so a test gives its own.
 */
export function soundQueue(wait: (ms: number) => Promise<void>) {
  let previous: Promise<void> = Promise.resolve();
  /** Whether the player started; `undefined` when there was nothing to play. */
  return (start: () => Started): Promise<boolean | undefined> => {
    const turn = previous.then(start);
    const delivered = turn.then(async (started) => (started.nothing ? undefined : (await started.delivered) === true)).catch(() => false);
    previous = turn.then(async (started) => {
      if (!(await started.delivered)) return;
      await Promise.race([started.ended, wait(SOUND_WAIT_MS)]);
      await wait(SOUND_GAP_MS);
    }).catch(() => undefined);
    return delivered;
  };
}

const eventSounds = soundQueue((ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref(); }));

/**
 * Plays the event's sound after the event sounds before it, so that sounds close together do not run into each other.
 * `played` is told the sound that the player was given, once the player started.
 */
export function playSoundInTurn(config: NotifierConfig, event: EventId, played?: (tone: Tone) => void): Promise<boolean | undefined> {
  let tone: Tone | undefined;
  const playing = eventSounds(() => { const started = startSound(config, event); tone = started.tone; return started; });
  if (played) void playing.then((ok) => { if (ok && tone) played(tone); });
  return playing;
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

function notifyThroughTerminal(
  title: string,
  message: string,
  debug?: (...args: unknown[]) => void,
): boolean {
  try {
    // Ghostty and Rex show the notifications a program in them sends through OSC 777.
    // This should not render visible text in the terminal scrollback.
    process.stdout.write(
      `\u001b]777;notify;${oscEscape(title)};${oscEscape(message)}\u0007`,
    );
    return true;
  } catch (error) {
    // Notification failure must not affect Pi runtime.
    debug?.("terminal notify failed", String(error));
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

  if (isTerminalSystem(config.notificationSystem)) {
    return notifyThroughTerminal(title, message, debug);
  }

  if (config.notificationSystem === "osascript") {
    return notifyWithOsascript(title, message, debug);
  }

  return notifyWithOsascript(title, message, debug);
}

/** The program that plays a sound here: the settings' command, or the Mac's player. */
export const soundProgram = (config: NotifierConfig): string => config.soundCommand || process.env.PI_NOTIFY_SOUND_CMD || "afplay";

/** Runs the command of the settings; whether it started, or `undefined` when it is not to run. */
export function runCommand(
  config: NotifierConfig,
  ctx: DispatchContext,
  title: string,
  message: string,
): boolean | Promise<boolean> | undefined {
  const command = config.command;
  if (!command?.enabled || !command.path) return undefined;
  if (ctx.durationMs !== undefined && ctx.durationMs < (command.minDuration ?? 0)) return undefined;

  const args = (command.args ?? []).map((arg) =>
    renderTemplate(arg, { ...ctx, title, message }, arg),
  );
  return runDetached(command.path, args, (...args2: unknown[]) =>
    debugLog(config, ...args2),
  );
}
