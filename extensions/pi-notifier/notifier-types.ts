import type { PermissionPredictionConfig } from "./permission-handler.ts";
import type { SoundName } from "./sounds.ts";

export type NotifyEvent =
  | "complete"
  | "subagent_complete"
  | "error"
  | "permission"
  | "question";

export type PermissionRequestSource = "event" | "prediction" | "both";

export type EventChannel = "sound" | "notification" | "bell";

export type EventConfig = {
  sound?: boolean;
  /** Which of the sounds that come with the notifier this event plays; none: its default. */
  tone?: SoundName;
  notification?: boolean;
  bell?: boolean;
  command?: boolean;
  playWhenFocused?: boolean;
  title?: string;
  message?: string;
};

export type CommandConfig = {
  enabled?: boolean;
  path?: string;
  args?: string[];
  minDuration?: number;
};

export type NotifierConfig = PermissionPredictionConfig & {
  enabled: boolean;
  sound: boolean;
  notification: boolean;
  bell: boolean;
  showProjectName: boolean;
  showSessionTitle: boolean;
  suppressWhenFocused: boolean;
  notificationSystem:
    | "auto"
    | "terminal-notifier"
    | "osascript"
    | "ghostty"
    | "none";
  minDuration: number;
  permissionRequestSource: PermissionRequestSource;
  permissionFallbackNotify: boolean;
  soundCommand?: string;
  command?: CommandConfig;
  titles?: Partial<Record<NotifyEvent, string>>;
  messages?: Partial<Record<NotifyEvent, string>>;
  events?: Partial<Record<NotifyEvent, EventConfig>>;
  debug?: boolean;
};

export type DispatchContext = {
  event: NotifyEvent;
  title?: string;
  message?: string;
  prompt?: string;
  projectName?: string;
  sessionTitle?: string;
  model?: string;
  provider?: string;
  cwd?: string;
  toolName?: string;
  toolSummary?: string;
  durationMs?: number;
  error?: string;
  permissionScope?: string;
  permissionResult?: string;
};
