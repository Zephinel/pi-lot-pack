import type { EventId } from "./events.ts";
import type { Tone } from "./sounds.ts";

export type EventChannel = "sound" | "notification" | "bell";

export type EventConfig = {
  sound?: boolean;
  /** Which sound this event plays; none: its default. */
  tone?: Tone;
  notification?: boolean;
  bell?: boolean;
  command?: boolean;
  title?: string;
  message?: string;
  /** A custom event's name and clause, as its extension last declared them: shown while it is not loaded. */
  name?: string;
  when?: string;
};

export type CommandConfig = {
  enabled?: boolean;
  path?: string;
  args?: string[];
  minDuration?: number;
};

export type NotifierConfig = {
  enabled: boolean;
  sound: boolean;
  notification: boolean;
  bell: boolean;
  showProjectName: boolean;
  showSessionTitle: boolean;
  /** Whether each plays or shows also while the Pi window is in front. Only a terminal that reports it knows. */
  whenInFront: { sound: boolean; notification: boolean };
  notificationSystem:
    | "auto"
    | "terminal-notifier"
    | "osascript"
    | "ghostty"
    | "rex"
    | "none";
  minDuration: number;
  soundCommand?: string;
  command?: CommandConfig;
  titles?: Partial<Record<EventId, string>>;
  messages?: Partial<Record<EventId, string>>;
  events?: Partial<Record<EventId, EventConfig>>;
  debug?: boolean;
};

export type DispatchContext = {
  event: EventId;
  /** The event's name on the settings page. */
  name?: string;
  /** What the event says: the title and message an extension sent, the question's title, the fallback words. */
  title?: string;
  message?: string;
  prompt?: string;
  projectName?: string;
  sessionTitle?: string;
  model?: string;
  provider?: string;
  cwd?: string;
  durationMs?: number;
};
