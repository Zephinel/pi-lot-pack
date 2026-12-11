import {
  notify,
  playSoundInTurn,
  ringBell,
  runCommand,
  soundProgram,
} from "./delivery-adapters.ts";
import { channelAvailable, channelOn, debugLog, loadConfigOrDefault, notificationProgram, toneOf } from "./notifier-config.ts";
import type { Tone } from "./sounds.ts";
import { words } from "./copy.ts";
import { isBuiltinEvent, type Delivery, type EventId } from "./events.ts";
import type { DispatchContext, EventConfig, NotifierConfig } from "./notifier-types.ts";
import { renderTemplate } from "./template-config.ts";

function eventConfig(config: NotifierConfig, event: EventId): EventConfig {
  return config.events?.[event] ?? {};
}

/** A custom event says what its extension sent, as an event of Pi's says what it has. */
const CUSTOM_TITLE = "{title}";
const CUSTOM_MESSAGE = "{message}{timestampSuffix}";

export function dispatch(
  event: EventId,
  partial: Partial<DispatchContext> = {},
  /** Told the sound once its player started: nothing is told for one that could not play. */
  played?: (tone: Tone) => void,
  /** Told whether each way that was tried started, and its program: what did not is shown on the settings page. */
  started?: (delivery: Delivery, ok: boolean, program: string) => void,
  /** This Pi window is in front, as the terminal said: then a sound and a desktop notification are each a setting. */
  inFront = false,
): void {
  /** `undefined`, or a promise of it: nothing was started, so nothing worked or failed. */
  const tell = (delivery: Delivery, program: string, result: boolean | undefined | Promise<boolean | undefined>) => {
    void Promise.resolve(result).then((ok) => { if (ok !== undefined) started?.(delivery, ok, program); }, () => started?.(delivery, false, program));
  };
  const config = loadConfigOrDefault();
  const name = partial.name || (isBuiltinEvent(event) ? words.events[event].name : event);
  const ctx: DispatchContext = {
    event,
    ...partial,
    name,
    // What an extension did not give: the event's name as the title.
    title: partial.title || name,
  };

  if (!config.enabled) {
    debugLog(config, "dispatch skipped because notifier is disabled", {
      event,
    });
    return;
  }

  if ((ctx.durationMs ?? 0) < config.minDuration) {
    debugLog(config, "dispatch skipped by minDuration", event, ctx.durationMs);
    return;
  }

  const cfg = eventConfig(config, event);
  /** Held back because the window is in front: the user sees Pi already. */
  const heldBack = (channel: "sound" | "notification") => {
    const held = inFront && !config.whenInFront[channel];
    if (held) debugLog(config, `${channel} not sent: the window is in front`, event);
    return held;
  };

  const title = renderTemplate(
    cfg.title ?? config.titles?.[event] ?? CUSTOM_TITLE,
    ctx,
    ctx.title ?? name,
  );
  const message = renderTemplate(
    cfg.message ?? config.messages?.[event] ?? CUSTOM_MESSAGE,
    ctx,
    ctx.message ?? "",
  );

  debugLog(config, "dispatch", { event, title, message, ctx });

  if (channelOn(config, event, "notification") && channelAvailable(config, "notification") && !heldBack("notification")) {
    tell("notification", notificationProgram(config), notify(config, title, message));
  }
  if (channelOn(config, event, "sound") && channelAvailable(config, "sound") && !heldBack("sound")) {
    // The sound as it was when the event came: a change of the settings meanwhile does not change what was heard.
    const tone = toneOf(config, event);
    const playing = playSoundInTurn(config, event);
    tell("sound", soundProgram(config), playing);
    void playing.then((ok) => { if (ok) played?.(tone); });
  }
  if (channelOn(config, event, "bell")) {
    ringBell((...args: unknown[]) => debugLog(config, ...args));
  }
  if (cfg.command) {
    tell("command", config.command?.path ?? "", runCommand(config, ctx, title, message));
  }
}
