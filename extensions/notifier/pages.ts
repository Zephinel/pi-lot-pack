/**
 * The page of /notifier, drawn in one view by the same dialogs as /permissions. It reads the settings
 * file each time it draws, and each change reads and writes the file again, so what another window saved stays.
 */
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { type Copied, copyToClipboard } from "../shared/clipboard.ts";
import { dialogs, type Acted, type DialogContext, type Option, type Shown } from "../shared/dialog.ts";
import { pickPath } from "../shared/path-picker.ts";
import { showThinking } from "../shared/prompt-view.ts";
import { hold } from "../shared/screen.ts";
import { userAdaptersFolder } from "./adapters.ts";
import { agentPrompt, editLocal, isNamed, localPath, piLine, readLocal, typedExtension, type Loaded } from "./connect.ts";
import { words } from "./copy.ts";
import { notify, playSound as startSound } from "./delivery-adapters.ts";
import { BUILTIN_EVENTS, createRegistry, isBuiltinEvent, isStandardEvent, PI_EVENTS, sourceOf, STANDARD_EVENTS, type BuiltinEvent, type EventId, type Registry } from "./events.ts";
import { importedFolder, importedPath, importedTaken, listImported, nameFromFile, prepareImport, removeImported, saveImported } from "./imported.ts";
import { channelAvailable, channelOn, commandRuns, configPath, customEventsIn, forgetEvents, forgetImportedTone, isTerminalSystem, TERMINALS, loadConfigOrDefault, notificationApp, notificationProgram, readConfig, setEventChannel, showingTerminal, setEventTone, setNotificationSystem, terminalHere, toggleNotifierEnabled, toggleWhenInFront, toneOf, unavailable } from "./notifier-config.ts";
import type { EventChannel, NotifierConfig } from "./notifier-types.ts";
import { ALL_SOUNDS, DEFAULT_SOUND, importedName, importedTone, isImportedName, isSoundName, soundLabel, SOUND_GROUPS, SOUNDS, type Tone } from "./sounds.ts";

const CHANNELS: readonly EventChannel[] = ["sound", "notification", "bell"];
const nothingKept = { fresh: async () => undefined, seen: () => undefined };
/** How long Rex's test notification waits, so that the user can go to another tab or app first. */
const REX_WAIT = 5000;

type UI = DialogContext["ui"] & {
  input(title: string, placeholder?: string): Promise<string | undefined>;
  confirm(title: string, message: string): Promise<boolean>;
  setEditorText?(text: string): void;
  getEditorText?(): string;
};

/** The sound an event names, as its row says it: an imported one that was removed says so, and which sound plays instead. */
const toneValue = (config: NotifierConfig, event: EventId): string => {
  const tone = toneOf(config, event);
  const name = importedName(tone);
  if (name === undefined || existsSync(importedPath(name))) return soundLabel(tone);
  return words.missingSound(name, soundLabel(isBuiltinEvent(event) ? DEFAULT_SOUND[event] : ALL_SOUNDS[0]!));
};

const valueOf = (config: NotifierConfig, event: EventId): string => {
  const on = [...CHANNELS.filter((channel) => channelAvailable(config, channel) && channelOn(config, event, channel)), ...(commandRuns(config, event) ? ["command" as const] : [])];
  // The sound by its name: the page says which sound means which event.
  return on.length ? on.map((name) => (name === "sound" ? toneValue(config, event) : words.inRow[name])).join(", ") : words.off;
};

/** A time of this session as a row says it. */
const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * With all notifications off, the event rows are kept and drawn dim: they say what comes back, not what happens. The
 * switch, connecting extensions and the test notification work as before, so they are not dim.
 */
const dimmedWhenOff = (config: NotifierConfig): Pick<Shown, "style"> => (config.enabled ? {} : {
  style: (item, paint) => ([words.all, words.connect.label, words.check.label].some((label) => item.startsWith(label)) ? item : paint("dim", item)),
});


/** What connecting extensions needs from outside: the extensions loaded, and the clipboard. */
export interface Connecting {
  /** The extensions this session loaded, as Pi lists them now (`connect.ts`); `undefined` when Pi cannot say. */
  extensions?: () => readonly Loaded[] | undefined;
  copy?: (text: string) => Promise<Copied>;
}

/** A command put in the editor is put there once the page is closed, as the editor is not shown before. */
export async function openNotifications(context: DialogContext, registry: Registry = createRegistry(), { extensions = () => [], copy: toClipboard = copyToClipboard }: Connecting = {}): Promise<void> {
  /** Fails too where only the remote computer's clipboard took it: the user cannot paste it here. */
  const copy = async (text: string): Promise<void> => { if ((await toClipboard(text)).where !== "here") throw new Error("copied on the remote computer only"); };
  const screen = hold(context as never) as unknown as { context: DialogContext & { ui: UI }; end(): void };
  const { ui: shown } = screen.context;
  /** Text for the editor, given to it once the page is closed: the command for Pi, or a prompt the clipboard did not take. */
  let handOff: { text: string; kind: "command" | "prompt" } | undefined;
  /** The page was left: what was waiting to happen in it happens no more. */
  let left = false;
  // What Pi loaded does not change while the page is open: it is asked once.
  let listed: { all: readonly Loaded[]; known: boolean } | undefined;
  const listing = () => (listed ??= ((all) => ({ all: all ?? [], known: all !== undefined }))(extensions()));
  const loaded = (): readonly Loaded[] => listing().all;
  // A sound or a notification that starts here shows that it works again: its old failure goes.
  const playSound = (...args: Parameters<typeof startSound>) => {
    const started = startSound(...args);
    void Promise.resolve(started).then((ok) => { if (ok) registry.failed.delete("sound"); });
    return started;
  };
  try {
    const ui = dialogs(screen.context, nothingKept);
    /** Whether the change was saved; when not, the user is told. */
    const saved = (change: () => void): boolean => {
      try { change(); return true; } catch { shown.notify(words.notSaved(configPath()), "warning"); return false; }
    };
    const saving = (change: () => void): Acted => { saved(change); };
    /** This computer's state, read once until the page changes it: each row asks it while the page is drawn. */
    let localRead: ReturnType<typeof readLocal> | undefined;
    const local = () => (localRead ??= readLocal());
    const savedHere = (change: Parameters<typeof editLocal>[0]): boolean => {
      localRead = undefined;
      try { editLocal(change); return true; } catch { shown.notify(words.notSaved(localPath()), "warning"); return false; }
    };

    /** The custom events there are: those declared in this session, and those the settings file remembers. */
    const customEvents = (config: NotifierConfig): EventId[] => [...new Set([...registry.custom.keys(), ...customEventsIn(config)])]
      .sort((a, b) => nameOf(config, a).localeCompare(nameOf(config, b)));
    const allEvents = (config: NotifierConfig): EventId[] => [...BUILTIN_EVENTS, ...customEvents(config)];
    const nameOf = (config: NotifierConfig, event: EventId): string => (isBuiltinEvent(event) ? words.events[event].name : registry.custom.get(event)?.name ?? config.events?.[event]?.name ?? event);
    const whenOf = (config: NotifierConfig, event: EventId): string => (isBuiltinEvent(event) ? words.events[event].when : registry.custom.get(event)?.when ?? config.events?.[event]?.when ?? event);
    /**
     * Whether `source` is here to send in this session. An extension that declared through the protocol is: it ran. An
     * adapter is read whether or not its extension is loaded, so its source is here only when an extension of that name
     * is loaded, the user said that one of the loaded extensions is it, or its events were heard.
     */
    const here = (source: string): boolean => {
      if (registry.spoke.has(source) || !registry.adapters.some((adapter) => adapter.name === source && !adapter.problem)) return true;
      // Where Pi cannot list what it loaded, nothing is said to be missing.
      if (!listing().known) return true;
      return loaded().some((one) => isNamed(one, source) || local().sameAs[one.name] === source)
        || registry.heard.has(source) || registry.unmatched.has(source);
    };
    /** A standard event no extension here sends, or a custom event whose extension is not loaded: what its row says instead. */
    const absent = (event: EventId): { value: string; note: string } | undefined => {
      if (isStandardEvent(event)) {
        const senders = [...(registry.senders.get(event) ?? [])];
        if (!senders.length) {
          // Only a broken file in place of one that an extension brings is named: an unrelated file is not why.
          const broken = registry.adapters.filter((adapter) => adapter.problem && adapter.origin === "yours" && adapter.replaces?.includes(event)).map((adapter) => adapter.name);
          return { value: words.noSender, note: broken.length ? words.noSenderBroken(broken) : words.noSenderNote };
        }
        return senders.some(here) ? undefined : { value: words.notFound, note: words.sentByAbsent(senders) };
      }
      if (isBuiltinEvent(event)) return undefined;
      const declared = registry.custom.get(event);
      if (!declared) return { value: words.notLoaded, note: words.notLoadedNote };
      return here(declared.source) ? undefined : { value: words.notFound, note: words.sentByAbsent([declared.source]) };
    };
    /** The names of the events that play `tone`, but `event`. */
    const players = (config: NotifierConfig, tone: Tone, event?: EventId): string[] => allEvents(config)
      .filter((one) => one !== event && toneOf(config, one) === tone)
      .map((one) => nameOf(config, one));

    /** Chooses `tone` for `event`: asked first when another event plays it; saved, then played. */
    const choose = async (event: EventId, tone: Tone): Promise<Acted> => {
      const config = loadConfigOrDefault();
      const others = toneOf(config, event) === tone ? [] : players(config, tone, event);
      if (others.length && !(await shown.confirm(words.share.title(soundLabel(tone)), words.share.message(others)))) return;
      saving(() => { setEventTone(event, tone); void playSound(loadConfigOrDefault(), event, tone); });
    };

    /** A row for each sound: what plays it, and choosing it for `event`. */
    const soundRows = (config: NotifierConfig, event: EventId, tones: readonly Tone[]): Option[] => tones.map((tone): Option => {
      const value = words.playedBy(toneOf(config, event) === tone, players(config, tone, event));
      return {
        id: tone, label: soundLabel(tone),
        description: isSoundName(tone) ? words.sounds[tone].help : words.yourSounds.pickHelp,
        ...(value ? { value } : {}),
        act: () => choose(event, tone),
        ...(channelAvailable(config, "sound") ? { play: () => { void playSound(loadConfigOrDefault(), event, tone); } } : {}),
      };
    });

    /**
     * Asks for a file and a name, imports the sound, and plays it; for `event`, also chooses it, which asks nothing:
     * no event plays a sound just imported.
     */
    const importSound = async (event?: EventId): Promise<Acted> => {
      const file = await pickPath(screen.context, { title: words.importing.pathTitle, pick: "file", start: path.join(os.homedir(), "Downloads") });
      if (!file) return;
      const prepared = await prepareImport(file);
      if (!prepared.ok) { shown.notify(words.importing.problem(prepared.problem), "warning"); return; }
      let suggested = nameFromFile(file);
      for (;;) {
        const answer = await shown.input(words.importing.nameTitle(suggested), suggested);
        if (answer === undefined) return;
        const name = answer.trim() || suggested;
        if (!isImportedName(name)) { shown.notify(words.importing.badName, "warning"); suggested = nameFromFile(name); continue; }
        let saved: boolean;
        try { saved = !importedTaken(name) && saveImported(name, prepared.samples); } catch { shown.notify(words.importing.notSaved(importedFolder()), "warning"); return; }
        if (!saved) { shown.notify(words.importing.nameTaken(name), "warning"); continue; }
        if (event) saving(() => setEventTone(event, importedTone(name)));
        void playSound(loadConfigOrDefault(), event ?? "complete", importedTone(name));
        shown.notify(words.importing.done(name), "info");
        return;
      }
    };
    const importRow = (event?: EventId): Option => ({ id: "import", label: words.importing.label, description: words.importing.help, opens: true, act: () => importSound(event) });

    // The sounds `event` can play. A built-in event lists those made for it, then the imported ones, with a row for each
    // other group, so that the page fits a small screen; with `from`, a group's sounds. Choosing one saves it and plays
    // it, and the page stays, so that the next one can be heard.
    const tonePage = (event: EventId, from?: BuiltinEvent): Promise<void | "quit"> => ui.list(() => {
      const config = loadConfigOrDefault();
      const current = toneOf(config, event);
      const when = whenOf(config, event);
      if (from) return { title: words.otherSounds.title(when, from), cursor: current, items: soundRows(config, event, SOUNDS[from]) };
      const own = isBuiltinEvent(event) ? soundRows(config, event, SOUNDS[event]) : [];
      const imported = soundRows(config, event, listImported().names.map(importedTone)).map((row, place) => (place === 0 ? { ...row, group: words.yourSounds.group } : row));
      const groups = SOUND_GROUPS.filter((group) => group !== event).map((group, place): Option => ({
        id: `from:${group}`, label: words.events[group].name, description: words.otherSounds.help(group), opens: true,
        ...((SOUNDS[group] as readonly string[]).includes(current) ? { value: words.soundInUse(soundLabel(current)) } : {}),
        ...(place === 0 ? { group: isBuiltinEvent(event) ? words.otherSounds.group : words.otherSounds.groupOfCustom } : {}),
        act: async () => { await tonePage(event, group); },
      }));
      return { title: words.toneTitle(when), cursor: current, items: [...own, ...imported, ...groups], actions: [importRow(event)] };
    });

    const eventPage = (event: EventId) => ui.list(() => {
      const config = loadConfigOrDefault();
      const channels: Option[] = CHANNELS.map((channel): Option => (channelAvailable(config, channel) ? {
        id: channel, onOff: true, label: words.channels[channel], value: channelOn(config, event, channel) ? words.on : words.off, description: words.channelHelp[channel],
        act: () => saving(() => setEventChannel(event, channel, !channelOn(loadConfigOrDefault(), event, channel))),
      } : ((why) => ({
        id: channel, label: words.channels[channel], value: why === "off" ? words.off : words.notAvailable, description: words.whyNotAvailable(channel, why, configPath()),
        act: () => { shown.notify(words.whyNotAvailable(channel, why, configPath()), why === "off" ? "info" : "warning"); },
      }))(unavailable(config, channel)!)));
      // Which sound, under the switch of the sound, where sounds can play.
      const tone: Option[] = channelAvailable(config, "sound") ? [{
        id: "tone", label: words.tone.label, value: toneValue(config, event), description: words.tone.help, opens: true,
        act: async () => { await tonePage(event); },
        play: () => { void playSound(loadConfigOrDefault(), event); },
      }] : [];
      const items = [channels[0]!, ...tone, ...channels.slice(1)];
      const away = absent(event);
      const notes: Option[] = [
        ...(config.enabled ? [] : [{ id: "all-off", label: words.allOff }]),
        ...(away ? [{ id: "absent", label: away.note }] : []),
        ...(commandRuns(config, event) ? [{ id: "command", label: words.commandRuns }] : []),
      ];
      return { title: words.eventTitle(whenOf(config, event)), items: [...notes, ...items], ...dimmedWhenOff(config) };
    });

    const yourSoundsPage = () => ui.list(() => {
      const config = loadConfigOrDefault();
      const { names, unusable } = listImported();
      const rows = names.map((name): Option => {
        const tone = importedTone(name);
        const value = words.playedBy(false, players(config, tone));
        return {
          id: tone, label: name, description: words.yourSounds.soundHelp, ...(value ? { value } : {}),
          act: () => { void playSound(config, "complete", tone); },
          remove: async () => {
            if (!(await shown.confirm(words.yourSounds.removeTitle(name), words.yourSounds.removeMessage(players(loadConfigOrDefault(), tone))))) return;
            // The events stop playing it first: a file gone while the settings still name it would leave them silent.
            saving(() => { forgetImportedTone(name); removeImported(name); });
          },
        };
      });
      const notes: Option[] = [...(names.length ? [] : [{ id: "none", label: words.yourSounds.none }]), ...(unusable ? [{ id: "unusable", label: words.yourSounds.unusable(unusable) }] : [])];
      return { title: words.yourSounds.title, items: [...notes, ...rows], actions: [importRow()] };
    });

    /**
     * The loaded extensions, by whether they have an adapter: one this session read and can use, by their name or by
     * the user's word (`sameAs`), or one in the user's folder that it has not read yet (it is read after /reload). A file
     * that cannot be used connects nothing. Of the rest, those the user marked as not needed. `spare`: adapters of the
     * user's that no loaded extension has the name of, which can be the adapter of one of them.
     */
    const sorted = () => {
      const usable = new Set(registry.adapters.filter((adapter) => !adapter.problem).map((adapter) => adapter.name));
      const read = new Set(registry.adapters.map((adapter) => adapter.name));
      const fileOf = (name: string) => path.join(userAdaptersFolder(), `${name}.json`);
      const state = local();
      const notNeeded = new Set(state.notNeeded);
      const all = [...loaded()].sort((a, b) => a.name.localeCompare(b.name));
      const adapted = (one: Loaded) => [...usable].some((name) => isNamed(one, name));
      const linked = all.filter((one) => !adapted(one) && usable.has(state.sameAs[one.name] ?? ""));
      const pending = all.filter((one) => ![...read].some((name) => isNamed(one, name)) && !linked.includes(one) && existsSync(fileOf(one.name)));
      const loose = all.filter((one) => !adapted(one) && !linked.includes(one) && !pending.includes(one));
      const names = new Set(all.flatMap((one) => [one.name, ...(one.also ? [one.also] : [])]));
      return {
        all, linked, pending, fileOf, sameAs: state.sameAs,
        spare: registry.adapters.filter((adapter) => adapter.origin === "yours" && !adapter.problem && !names.has(adapter.name)).map((adapter) => adapter.name),
        // With the adapters heard whose extension Pi does not list (one without a command or a tool).
        connected: all.length - loose.length - pending.length + registry.adapters.filter((adapter) => !adapter.problem && !names.has(adapter.name) && registry.heard.has(adapter.name)).length,
        open: loose.filter((one) => !notNeeded.has(one.name)),
        notNeeded: loose.filter((one) => notNeeded.has(one.name)),
      };
    };

    /**
     * How to connect an extension: the command for Pi, given to the editor once the page is closed; a prompt for another
     * agent, copied; or, for a listed one, not needed, connected by an adapter of the user's with another name, or back to
     * not connected. Each says where its code is and where the adapter goes.
     */
    const connectOne = async (extension: { name: string; code?: string }, kind?: "open" | "not-needed" | "same-as"): Promise<Acted> => {
      const folder = userAdaptersFolder();
      const spare = kind === "open" ? sorted().spare : [];
      const answer = await ui.ask(() => ({
        title: words.connect.how(extension.name),
        actions: [
          { id: "pi", label: words.connect.withPi },
          { id: "agent", label: words.connect.withAgent },
          ...spare.map((adapter) => ({ id: `same:${adapter}`, label: words.connect.sameAs(adapter) })),
          ...(kind === "open" ? [{ id: "not-needed", label: words.connect.markNotNeeded }] : []),
          ...(kind === "not-needed" || kind === "same-as" ? [{ id: "needed", label: words.connect.markNeeded }] : []),
        ],
      }));
      if (answer?.startsWith("same:")) {
        const adapter = answer.slice("same:".length);
        savedHere((local) => { local.sameAs = { ...local.sameAs, [extension.name]: adapter }; });
        return;
      }
      if (answer === "pi") { handOff = { text: piLine(extension, folder), kind: "command" }; return "leave"; }
      if (answer === "agent") {
        const prompt = agentPrompt(extension, folder);
        try { await copy(prompt); } catch { handOff = { text: prompt, kind: "prompt" }; return "leave"; }
        shown.notify(words.connect.copied, "info");
        return;
      }
      if (answer === "not-needed") savedHere((local) => { local.notNeeded = [...new Set([...local.notNeeded, extension.name])]; });
      if (answer === "needed") {
        savedHere((local) => {
          local.notNeeded = local.notNeeded.filter((name) => name !== extension.name);
          local.sameAs = Object.fromEntries(Object.entries(local.sameAs).filter(([name]) => name !== extension.name));
        });
      }
    };

    // The extensions with an adapter, the files that cannot be used, the extensions without one, and those not needed;
    // then the folder of the user's adapters, as this Pi resolves it, and an extension that is not listed.
    const connectPage = () => ui.list(() => {
      localRead = undefined;
      const { all, linked, pending, fileOf, sameAs, open, notNeeded } = sorted();
      const adapterRow = (adapter: Registry["adapters"][number]): Option => {
        const origin = words.adapters[adapter.origin];
        const about = words.adapters.about(adapter.origin, adapter.file, adapter.dropped, adapter.replaces !== undefined);
        if (adapter.problem) {
          const description = words.adapters.problem(adapter.problem, adapter.file, adapter.replaces !== undefined);
          return { id: `${adapter.origin}:${adapter.name}`, label: adapter.name, value: words.adapters.unused, description, act: () => { shown.notify(description, "warning"); } };
        }
        if (!here(adapter.name)) {
          const description = `${words.adapters.notLoadedHelp(adapter.name, adapter.origin)} ${about}`;
          return { id: `${adapter.origin}:${adapter.name}`, label: adapter.name, value: `${origin}, ${words.adapters.notLoaded}`, description, act: () => { shown.notify(description, "info"); } };
        }
        const heard = registry.heard.get(adapter.name);
        const unmatched = registry.unmatched.get(adapter.name);
        // Its extension sends events that its entries no longer take: the adapter is written again from its code.
        // Only while nothing of the form it reads was heard: an extension can send other messages on the same event too.
        if (unmatched !== undefined && heard === undefined) {
          // Written again under the adapter's own name, with the code of the extension it is for when there is one.
          const found = all.find((one) => isNamed(one, adapter.name) || sameAs[one.name] === adapter.name);
          const extension = { name: adapter.name, ...(found ? { code: found.code } : {}) };
          return {
            id: `${adapter.origin}:${adapter.name}`, label: adapter.name, value: `${origin}, ${words.adapters.unmatched(clock(unmatched))}`,
            description: `${words.adapters.unmatchedHelp(adapter.name)} ${about}`, opens: true, act: () => connectOne(extension),
          };
        }
        return {
          id: `${adapter.origin}:${adapter.name}`, label: adapter.name, description: about,
          value: `${origin}, ${heard ? words.adapters.heard(clock(heard)) : words.adapters.notHeard}`,
          act: () => { shown.notify(about, "info"); },
        };
      };
      const grouped = (rows: Option[], group: string): Option[] => rows.map((row, place) => (place === 0 ? { ...row, group } : row));
      const usable = registry.adapters.filter((adapter) => !adapter.problem);
      const connected: Option[] = [
        ...usable.filter((adapter) => here(adapter.name)).map(adapterRow),
        ...linked.map((extension): Option => ({
          id: `same-as:${extension.name}`, label: extension.name, value: words.connect.sameAsValue(sameAs[extension.name]!),
          description: words.connect.sameAsHelp(extension.name, sameAs[extension.name]!), opens: true,
          act: () => connectOne(extension, "same-as"),
        })),
      ];
      const waiting: Option[] = pending.map((extension): Option => ({
        id: `pending:${extension.name}`, label: extension.name, value: words.connect.pending, description: words.connect.pendingHelp(fileOf(extension.name)),
        act: () => { shown.notify(words.connect.pendingHelp(fileOf(extension.name)), "info"); },
      }));
      const loose = (list: readonly Loaded[], kind: "open" | "not-needed"): Option[] => list.map((extension): Option => ({
        id: `${kind}:${extension.name}`, label: extension.name, description: words.connect.extensionHelp(extension.code), opens: true,
        ...(kind === "not-needed" ? { value: words.connect.notNeededValue } : {}),
        act: () => connectOne(extension, kind),
      }));
      const note: Option[] = [
        ...(open.length ? [] : [{ id: "note", label: !all.length ? (listing().known ? words.connect.none : words.connect.unknown) : notNeeded.length ? words.connect.restNotNeeded : words.connect.allConnected }]),
        ...(registry.ignored ? [{ id: "ignored", label: words.connect.ignored(registry.ignored, configPath()) }] : []),
      ];
      const another: Option = {
        id: "another", label: words.connect.another, description: words.connect.anotherHelp, opens: true,
        act: async () => {
          const typed = await shown.input(words.connect.anotherTitle);
          const extension = typedExtension(typed ?? "");
          if (extension === undefined) return;
          if (extension === "no-path") { shown.notify(words.connect.noPath, "warning"); return; }
          if (extension === "bad-name") { shown.notify(words.connect.badName, "warning"); return; }
          return connectOne(extension);
        },
      };
      const folder: Option = { id: "folder", label: words.adapters.folder, description: words.adapters.folderHelp(userAdaptersFolder()), act: () => { shown.notify(userAdaptersFolder(), "info"); } };
      return {
        title: words.connect.title,
        items: [
          ...note,
          ...grouped(connected, words.connect.connected),
          ...grouped(waiting, words.connect.pendingGroup),
          ...grouped(registry.adapters.filter((adapter) => adapter.problem).map(adapterRow), words.connect.unusable),
          ...grouped(loose(open, "open"), words.connect.notConnected),
          ...grouped(loose(notNeeded, "not-needed"), words.connect.notNeeded),
          ...grouped(usable.filter((adapter) => !here(adapter.name)).map(adapterRow), words.connect.notLoadedGroup),
        ],
        actions: [another, folder],
      };
    });

    /**
     * Waits `ms` in the page's place, saying why, with Esc to stop. Whether it ran to its end with the page still open:
     * a page that was left, or a wait that was stopped, sends nothing afterwards.
     */
    const waitShown = (message: string, ms: number): Promise<boolean> => new Promise((done) => {
      let close = (): void => undefined;
      const timer = setTimeout(() => { close(); done(!left); }, ms);
      timer.unref?.();
      showThinking(shown, words.title, words.check.label, message, words.check.stopKey, () => { clearTimeout(timer); done(false); }, (closing) => { close = closing; });
    });
    /** The terminal this runs in, when sending through it was not offered on this computer yet: by the state read for this draw, or `state`. */
    const toOffer = (state = local()): ReturnType<typeof terminalHere> => {
      const terminal = terminalHere();
      return terminal && !state.terminalsAsked.includes(terminal) ? terminal : undefined;
    };
    /** Whether there is a way to send a test notification: the settings', or the terminal's, not yet offered. */
    const testable = (config: NotifierConfig): boolean => channelAvailable(config, "notification") || toOffer() !== undefined;

    /**
     * A test notification, and whether the user saw it. In a terminal that shows notifications itself (Ghostty, Rex),
     * sending through it is offered once on this computer for each; keeping the current system is offered only when it
     * can send. What the user answers is kept: seen or not.
     */
    const check = async (): Promise<Acted> => {
      const before = loadConfigOrDefault();
      const terminal = toOffer(readLocal());
      // Already through a terminal: Ghostty and Rex show the same sequence, so the other one is not offered in its place.
      if (terminal && !isTerminalSystem(before.notificationSystem)) {
        const name = words.check.apps[terminal];
        // Keeping is offered when the current system sends, or when the user turned desktop notifications off.
        const keep = channelAvailable(before, "notification") || before.notificationSystem === "none";
        const answer = await ui.ask(() => ({ title: words.check.terminalTitle(name), actions: [{ id: "terminal", label: words.check.useTerminal(name) }, ...(keep ? [{ id: "keep", label: words.check.keepSystem }] : [])] }));
        if (answer === undefined) return;
        if (answer === "terminal" && !saved(() => setNotificationSystem(terminal))) return;
        savedHere((local) => { local.terminalsAsked = [...new Set([...local.terminalsAsked, terminal])]; });
      }
      const config = loadConfigOrDefault();
      const why = unavailable(config, "notification");
      if (why) { shown.notify(words.whyNotAvailable("notification", why, configPath()), why === "off" ? "info" : "warning"); return; }
      const app = notificationApp(config);
      // Shown by Rex: Rex shows no notification from the tab the user looks at.
      const inRex = showingTerminal(config) === "rex";
      const send = async (): Promise<boolean> => {
        if (inRex && !(await waitShown(words.check.rexWait(REX_WAIT / 1000), REX_WAIT))) return false;
        if (!(await notify(config, words.check.testTitle, words.check.testMessage))) { shown.notify(words.check.notSent(notificationProgram(config), isTerminalSystem(config.notificationSystem)), "warning"); return false; }
        registry.failed.delete("notification");
        return true;
      };
      if (!(await send())) return;
      const answer = await ui.ask(() => ({ title: words.check.seenTitle, actions: [{ id: "yes", label: words.check.yes }, { id: "no", label: words.check.no }, { id: "again", label: words.check.again, again: true, act: async () => ((await send()) ? undefined : "leave") }] }));
      if (answer !== "yes" && answer !== "no") return;
      if (!savedHere((local) => { local.checked = answer === "yes"; })) return;
      if (answer === "no") shown.notify(inRex ? words.check.allowRex : words.check.allow(app, process.platform === "darwin"), "warning");
    };

    /**
     * What does not work now, above everything else on the main page, each with how to fix it: the settings file, a
     * desktop notification, sound or command that did not start, and where they appear over SSH.
     */
    const troubles = (read: ReturnType<typeof readConfig>): Option[] => {
      const file = configPath();
      const config = read.config;
      // A channel turned off, or that cannot send here, starts nothing: its old failure is no longer what happens.
      // The same measure as sending: a channel is in use while one of the events has it on.
      const used = (channel: "notification" | "sound") => channelAvailable(config, channel) && allEvents(config).some((event) => channelOn(config, event, channel));
      const inUse = { notification: used("notification"), sound: used("sound"), command: allEvents(config).some((event) => commandRuns(config, event)) };
      const failed = (["notification", "sound", "command"] as const).flatMap((delivery) => {
        const last = config.enabled && inUse[delivery] ? registry.failed.get(delivery) : undefined;
        return last ? [{ id: `failed:${delivery}`, label: delivery === "notification" ? words.trouble.notification(clock(last.at), last.program, file, TERMINALS.some((terminal) => words.check.apps[terminal] === last.program)) : words.trouble[delivery](clock(last.at), last.program, file) }] : [];
      });
      const ssh = Boolean(process.env.SSH_CONNECTION || process.env.SSH_TTY);
      // A channel the settings did not turn off that cannot send here: said where it is seen, not only on each event.
      const cannot = config.enabled ? (["notification", "sound"] as const).flatMap((channel) => {
        if (!allEvents(config).some((event) => channelOn(config, event, channel))) return [];
        const why = unavailable(config, channel);
        return why && why !== "off" ? [{ id: `cannot:${channel}`, label: words.whyNotAvailable(channel, why, file) }] : [];
      }) : [];
      return [
        ...cannot,
        ...(read.trouble ? [{ id: "config", label: words.trouble.config(read.trouble, file) }] : []),
        ...(read.ignored.length ? [{ id: "ignored", label: words.trouble.ignored(read.ignored, file) }] : []),
        ...failed,
        ...(ssh && config.enabled ? [{ id: "ssh", label: words.trouble.ssh(isTerminalSystem(config.notificationSystem) ? notificationApp(config) : undefined) }] : []),
      ];
    };

    /**
     * An event's row: on the main page a preset one says who sends it, Pi or an extension; on the page of an extension
     * (`inSource`) a preset one says that its setting is the one under Preset events.
     */
    const eventRow = (config: NotifierConfig, event: EventId, { group, inSource = false }: { group?: string; inSource?: boolean } = {}): Option => {
      const away = absent(event);
      const preset = isBuiltinEvent(event) && !inSource;
      return {
        id: event, label: preset ? words.presetLabel(nameOf(config, event), fromOf(event)) : nameOf(config, event), value: away ? away.value : valueOf(config, event),
        description: isBuiltinEvent(event) ? (inSource ? `${words.events[event].help} ${words.samePreset}` : words.events[event].help) : words.customHelp(sourceOf(event)), opens: true,
        ...(group ? { group } : {}),
        // Only one its extension does not declare in this session: it would declare it again, and its row would stay.
        ...(isBuiltinEvent(event) || registry.custom.has(event) ? {} : {
          remove: () => saving(() => forgetEvents([event])),
        }),
        act: async () => { await eventPage(event); },
        // Only where the row names the sound: a sound that is off is heard on its page, in the list of sounds.
        ...(!away && channelAvailable(config, "sound") && channelOn(config, event, "sound") ? { play: () => { void playSound(loadConfigOrDefault(), event); } } : {}),
      };
    };
    const fromOf = (event: BuiltinEvent): string => ((PI_EVENTS as readonly string[]).includes(event) ? words.from.pi : words.from.extension);
    /** Who sends a preset event is drawn dim beside its name: the name is what the row is about. */
    const markDim = (config: NotifierConfig): NonNullable<Shown["style"]> => (item, paint) => {
      const event = BUILTIN_EVENTS.find((one) => item.includes(words.presetLabel(nameOf(config, one), fromOf(one))));
      if (!event) return item;
      const name = nameOf(config, event);
      return item.replace(words.presetLabel(name, fromOf(event)), `${name}${paint("dim", words.presetLabel(name, fromOf(event)).slice(name.length))}`);
    };

    /** The other extensions on the page: those that send a preset event, and those whose own events the page knows. */
    const sources = (config: NotifierConfig): string[] => [...new Set([
      ...[...registry.senders.values()].flatMap((senders) => [...senders]),
      ...customEvents(config).map(sourceOf),
    ])].sort((a, b) => a.localeCompare(b));
    /** The events of `source`: the preset ones it sends, then its own. */
    const eventsOf = (config: NotifierConfig, source: string): EventId[] => [
      ...STANDARD_EVENTS.filter((event) => registry.senders.get(event)?.has(source)),
      ...customEvents(config).filter((event) => sourceOf(event) === source),
    ];
    /** Whether `source` said in this session that it sends one of its events: one only the settings file remembers did not. */
    const declares = (source: string, events: readonly EventId[]): boolean => events.some((event) => isStandardEvent(event) || registry.custom.get(event)?.source === source);

    /** The page of one extension: each of its events, set as on the main page. */
    const sourcePage = (source: string) => ui.list(() => {
      const config = loadConfigOrDefault();
      const events = eventsOf(config, source);
      return { title: words.sourceTitle(source), items: events.length ? events.map((event) => eventRow(config, event, { inSource: true })) : [{ id: "none", label: words.noEventsLeft }], ...dimmedWhenOff(config) };
    });

    /**
     * One row for each other extension, whatever number of events it sends: what they are set to when all are set the
     * same, else how many there are; or that it is not here.
     */
    const sourceRow = (config: NotifierConfig, source: string, group?: string): Option => {
      const events = eventsOf(config, source);
      const declared = declares(source, events);
      const values = [...new Set(events.map((event) => absent(event)?.value ?? valueOf(config, event)))];
      const same = values.length === 1;
      const value = !declared ? words.notLoaded : !here(source) ? words.notFound : same ? values[0]! : words.eventCount(events.length);
      const playable = declared && here(source) && same && channelAvailable(config, "sound") && events.every((event) => !absent(event) && channelOn(config, event, "sound"));
      return {
        id: `source:${source}`, label: source, value, description: words.sourceHelp(source), opens: true,
        ...(group ? { group } : {}),
        // Only an extension that declares none of its events in this session: it would declare them again, and its row would stay.
        ...(declared ? {} : {
          remove: () => saving(() => forgetEvents(eventsOf(loadConfigOrDefault(), source))),
        }),
        act: async () => { await sourcePage(source); },
        ...(playable ? { play: () => { void playSound(loadConfigOrDefault(), events[0]!); } } : {}),
      };
    };

    await ui.list(() => {
      // This computer's state is read again at each draw: another window can change it.
      localRead = undefined;
      const read = readConfig();
      const config = read.config;
      const { open, pending, connected, notNeeded } = sorted();
      const unusable = registry.adapters.filter((adapter) => adapter.problem).length;
      return {
        title: words.title,
        ...(config.enabled ? { style: markDim(config) } : dimmedWhenOff(config)),
        items: [
          ...troubles(read),
          { id: "all", onOff: true, label: words.all, value: config.enabled ? words.on : words.off, description: words.allHelp, act: () => saving(() => { toggleNotifierEnabled(); }) },
          {
            id: "connect", label: words.connect.label, value: !listing().known ? (unusable ? words.connect.count({ open: 0, pending: 0, connected: 0, notNeeded: 0, unusable }) : connected ? words.connect.connectedCount(connected) : "") : words.connect.count({ open: open.length, pending: pending.length, connected, notNeeded: notNeeded.length, unusable }), description: words.connect.help, opens: true,
            act: async () => { await connectPage(); return handOff === undefined ? undefined : "leave"; },
          },
          {
            id: "check", label: words.check.label, description: words.check.help, opens: true,
            value: testable(config) ? (local().checked ? words.check.checked : words.check.notChecked) : unavailable(config, "notification") === "off" ? words.off : words.notAvailable,
            act: check,
          },
          ...BUILTIN_EVENTS.map((event, place) => eventRow(config, event, place === 0 ? { group: words.eventsGroup } : {})),
          ...sources(config).map((source, place) => sourceRow(config, source, place === 0 ? words.customGroup : undefined)),
          { id: "front-sound", group: words.inFront.group, onOff: true, label: words.channels.sound, value: config.whenInFront.sound ? words.on : words.off, description: words.inFront.soundHelp, act: () => saving(() => { toggleWhenInFront("sound"); }) },
          { id: "front-notification", onOff: true, label: words.channels.notification, value: config.whenInFront.notification ? words.on : words.off, description: words.inFront.notificationHelp, act: () => saving(() => { toggleWhenInFront("notification"); }) },
        ],
        actions: [
          ...(channelAvailable(config, "sound") ? [{ id: "your-sounds", label: words.yourSounds.label, description: words.yourSounds.help, opens: true, act: async () => { await yourSoundsPage(); } }] : []),
        ],
      };
    }, { main: true });
  } finally { left = true; screen.end(); }
  if (handOff) await giveToEditor(context as DialogContext & { ui: UI }, handOff, copy);
}

/**
 * Text for the editor once the page is closed. Text the user wrote there is never replaced: the command is copied
 * instead. A prompt is given to the editor only because the clipboard did not take it. The last resort is the text itself.
 */
async function giveToEditor({ ui }: DialogContext & { ui: UI }, { text, kind }: { text: string; kind: "command" | "prompt" }, copy: (text: string) => Promise<void>): Promise<void> {
  const draft = ui.getEditorText?.() ?? "";
  if (ui.setEditorText && !draft.trim()) {
    ui.setEditorText(text);
    ui.notify(kind === "command" ? words.connect.inEditor : words.connect.promptInEditor, "info");
    return;
  }
  if (kind === "command") {
    try { await copy(text); ui.notify(words.connect.commandCopied, "info"); return; } catch { /* the text itself, below */ }
  }
  ui.notify(words.connect.notCopied(text), "info");
}
