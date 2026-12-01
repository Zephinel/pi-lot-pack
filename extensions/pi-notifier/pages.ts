/**
 * The page of /pi-notifier, drawn in one view by the same dialogs as /permissions. It reads the settings
 * file each time it draws, and each change reads and writes the file again, so what another window saved stays.
 */
import { dialogs, type Acted, type DialogContext, type Option, type Shown } from "../shared/dialog.ts";
import { hold } from "../shared/screen.ts";
import { words } from "./copy.ts";
import { playSound } from "./delivery-adapters.ts";
import { channelAvailable, channelOn, commandRuns, configPath, loadConfigOrDefault, setEventChannel, setEventTone, toggleNotifierEnabled, toneOf } from "./notifier-config.ts";
import type { EventChannel, NotifierConfig, NotifyEvent } from "./notifier-types.ts";
import { SOUNDS } from "./sounds.ts";

const EVENTS: readonly NotifyEvent[] = ["complete", "subagent_complete", "error", "permission", "question"];
const CHANNELS: readonly EventChannel[] = ["sound", "notification", "bell"];
const nothingKept = { fresh: async () => undefined, seen: () => undefined };

const valueOf = (config: NotifierConfig, event: NotifyEvent): string => {
  const on = [...CHANNELS.filter((channel) => channelAvailable(config, channel) && channelOn(config, event, channel)), ...(commandRuns(config, event) ? ["command" as const] : [])];
  return on.length ? on.map((name) => words.inRow[name]).join(", ") : words.off;
};

/** With all notifications off, the rows below the switch are kept and drawn dim: they say what comes back, not what happens. */
const dimmedWhenOff = (config: NotifierConfig): Pick<Shown, "style"> => (config.enabled ? {} : {
  style: (item, paint) => (item.startsWith(words.all) ? item : paint("dim", item)),
});

export async function openNotifications(context: DialogContext): Promise<void> {
  const screen = hold(context as never) as unknown as { context: DialogContext; end(): void };
  try {
    const ui = dialogs(screen.context, nothingKept);
    const saving = (change: () => void): Acted => {
      try { change(); } catch { screen.context.ui.notify(words.notSaved(configPath()), "warning"); }
    };
    // The sounds made for `from` that `event` can play: first those made for the event itself, with a row for each
    // other event's sounds, so that the page fits a small screen. Choosing a sound saves it and plays it, and the page
    // stays, so that the next one can be heard.
    const tonePage = (event: NotifyEvent, from: NotifyEvent = event): Promise<void> => ui.list(() => {
      const current = toneOf(loadConfigOrDefault(), event);
      const sounds = SOUNDS[from].map((tone): Option => ({
        id: tone, label: words.sounds[tone].name, description: words.sounds[tone].help,
        ...(tone === current ? { value: words.inUse } : {}),
        act: () => saving(() => { setEventTone(event, tone); void playSound(loadConfigOrDefault(), event, tone); }),
      }));
      const others = from === event ? EVENTS.filter((other) => other !== event).map((other, place): Option => ({
        id: `from:${other}`, label: words.events[other].name, description: words.otherSounds.help(other), opens: true,
        ...((SOUNDS[other] as readonly string[]).includes(current) ? { value: words.soundInUse(words.sounds[current].name) } : {}),
        ...(place === 0 ? { group: words.otherSounds.group } : {}),
        act: async () => { await tonePage(event, other); },
      })) : [];
      return { title: from === event ? words.toneTitle(event) : words.otherSounds.title(event, from), cursor: current, items: [...sounds, ...others] };
    });
    const eventPage = (event: NotifyEvent) => ui.list(() => {
      const config = loadConfigOrDefault();
      const channels: Option[] = CHANNELS.map((channel): Option => (channelAvailable(config, channel) ? {
        id: channel, onOff: true, label: words.channels[channel], value: channelOn(config, event, channel) ? words.on : words.off, description: words.channelHelp[channel],
        act: () => saving(() => setEventChannel(event, channel, !channelOn(loadConfigOrDefault(), event, channel))),
      } : {
        id: channel, label: words.channels[channel], value: words.notAvailable, description: words.whyNotAvailable[channel],
        act: () => { screen.context.ui.notify(words.whyNotAvailable[channel], "warning"); },
      }));
      // Which sound, under the switch of the sound, where sounds can play.
      const tone: Option[] = channelAvailable(config, "sound") ? [{
        id: "tone", label: words.tone.label, value: words.sounds[toneOf(config, event)].name, description: words.tone.help, opens: true,
        act: async () => { await tonePage(event); },
      }] : [];
      const items = [channels[0]!, ...tone, ...channels.slice(1)];
      const notes: Option[] = [...(config.enabled ? [] : [{ id: "all-off", label: words.allOff }]), ...(commandRuns(config, event) ? [{ id: "command", label: words.commandRuns }] : [])];
      return { title: words.eventTitle(event), items: [...notes, ...items], ...dimmedWhenOff(config) };
    });
    await ui.list(() => {
      const config = loadConfigOrDefault();
      return {
        title: words.title,
        ...dimmedWhenOff(config),
        items: [
          { id: "all", onOff: true, label: words.all, value: config.enabled ? words.on : words.off, description: words.allHelp, act: () => saving(() => { toggleNotifierEnabled(); }) },
          ...EVENTS.map((event, place): Option => ({
            id: event, label: words.events[event].name, value: valueOf(config, event), description: words.events[event].help, opens: true,
            ...(place === 0 ? { group: words.eventsGroup } : {}),
            act: async () => { await eventPage(event); },
          })),
        ],
      };
    }, { main: true });
  } finally { screen.end(); }
}
