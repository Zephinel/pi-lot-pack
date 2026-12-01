import { words } from "./copy.ts";
import {
  notify,
  playSound,
  ringBell,
  runCommand,
} from "./delivery-adapters.ts";
import { channelOn, debugLog, loadConfigOrDefault } from "./notifier-config.ts";
import type { DispatchContext, EventConfig, NotifierConfig, NotifyEvent } from "./notifier-types.ts";
import { renderTemplate } from "./template-config.ts";

function eventConfig(config: NotifierConfig, event: NotifyEvent): EventConfig {
  return config.events?.[event] ?? {};
}

function shouldSuppressForFocus(
  config: NotifierConfig,
  eventCfg: EventConfig,
): boolean {
  if (!config.suppressWhenFocused) return false;
  if (eventCfg.playWhenFocused) return false;

  // Do not infer focus from Ghostty environment variables. They only tell us
  // where the process is running, not whether the window is focused.
  return process.env.PI_FOCUSED === "1";
}

export function dispatch(
  event: NotifyEvent,
  partial: Partial<DispatchContext> = {},
): void {
  const config = loadConfigOrDefault();
  const ctx: DispatchContext = {
    event,
    ...partial,
  };

  if (!config.enabled) {
    debugLog(config, "dispatch skipped because pi-notifier is disabled", {
      event,
    });
    return;
  }

  if ((ctx.durationMs ?? 0) < config.minDuration) {
    debugLog(config, "dispatch skipped by minDuration", event, ctx.durationMs);
    return;
  }

  const cfg = eventConfig(config, event);
  if (shouldSuppressForFocus(config, cfg)) {
    debugLog(config, "dispatch skipped by focus suppression", event);
    return;
  }

  const title = renderTemplate(
    cfg.title ?? config.titles?.[event],
    ctx,
    ctx.title ?? words.defaultTitles[event],
  );
  const message = renderTemplate(
    cfg.message ?? config.messages?.[event],
    ctx,
    ctx.message ?? "",
  );

  debugLog(config, "dispatch", { event, title, message, ctx });

  if (channelOn(config, event, "notification")) {
    notify(config, title, message);
  }
  if (channelOn(config, event, "sound")) {
    playSound(config, event);
  }
  if (channelOn(config, event, "bell")) {
    ringBell((...args: unknown[]) => debugLog(config, ...args));
  }
  if (cfg.command) {
    runCommand(config, ctx, title, message);
  }
}
