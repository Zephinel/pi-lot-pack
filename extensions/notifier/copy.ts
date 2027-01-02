/** Every word of the notifier's command and settings page. How to write them: Plain words, one word for one thing, and no name of the extension's own that the user would have to learn. */
import type { AdapterIssue, DroppedEntry } from "./adapters.ts";
import type { BuiltinEvent } from "./events.ts";
import type { ImportProblem } from "./imported.ts";
import type { ConfigTrouble, Unavailable } from "./notifier-config.ts";
import type { EventChannel } from "./notifier-types.ts";
import type { SoundName } from "./sounds.ts";

export const words = {
  commandHelp: "Choose which notifications are sent, or turn them on or off",
  commands: {
    status: "Show whether notifications are on or off.",
    enable: "Turn notifications on.",
    disable: "Turn notifications off.",
    toggle: "Turn notifications on or off.",
  },
  usage: (command: string) => `Usage: /${command} <command>`,
  commandsHeading: "Commands:",
  /**
   * Default desktop notification titles. Uses suffix tokens so empty values leave no trailing separator. An event an
   * extension sends has the title it sent, or the event's name.
   */
  defaultTitles: {
    complete: "Done{promptSuffix}",
    subagent_complete: "{title}",
    error: "Pi error{promptSuffix}",
    permission: "{title}",
    question: "Question{promptSuffix}",
  } satisfies Record<BuiltinEvent, string>,
  /** What a desktop notification says when the event gives nothing better. */
  fallback: { question: "Pi asked a question", complete: "Ready for input", error: "Pi stopped because of an error" },
  enabled: "Notifications are on.",
  disabled: "Notifications are off.",
  title: "Notifications",
  all: "All notifications",
  allHelp: "Turns sounds, desktop notifications, the bell and commands on or off.",
  /** Only Ghostty says when another app is in front. In other terminals, sounds and notifications are never held back. */
  inFront: {
    group: "When Pi is in front",
    soundHelp: "Plays sounds even when Pi is in front. Works in Ghostty only.",
    notificationHelp: "Shows desktop notifications even when Pi is in front. Works in Ghostty only.",
  },
  on: "on",
  off: "off",
  eventsGroup: "Preset events",
  /** Beside a preset event's name: whether Pi itself sends it, or an extension does. */
  from: { pi: "Pi", extension: "extension" },
  presetLabel: (name: string, from: string) => `${name} · ${from}`,
  events: {
    complete: { name: "Pi finished", help: "Pi finished and is ready for your next message.", when: "Pi finishes" },
    subagent_complete: { name: "Subagent finished", help: "A subagent from another extension finished its work.", when: "a subagent finishes" },
    error: { name: "Error", help: "Pi stopped because of an error.", when: "Pi stops because of an error" },
    permission: { name: "Permission question", help: "Pi asks whether to allow a command or tool.", when: "Pi asks whether to allow a command or tool" },
    question: { name: "Question from Pi", help: "Pi asks you a question.", when: "Pi asks a question" },
  } satisfies Record<BuiltinEvent, { name: string; help: string; when: string }>,
  customGroup: "Events from other extensions",
  /** An extension's row on the main page, and its page: all its events, preset and its own. */
  sourceHelp: (source: string) => `Events sent by the extension ${source}.`,
  sourceTitle: (source: string) => `Events from ${source}`,
  /** An extension's row whose events are not all set the same. */
  eventCount: (count: number) => (count === 1 ? "1 event" : `${count} events`),
  /** A preset event on the page of an extension that sends it. */
  samePreset: "The same setting is under Preset events.",
  /** The page of an extension whose last event was removed. */
  noEventsLeft: "This extension has no events left.",
  /** The help of a custom event: who sends it. */
  customHelp: (source: string) => `Sent by the extension ${source}.`,
  /** A standard event that no extension in this session said it sends. */
  noSender: "no extension sends it",
  noSenderNote: "No extension in this session sends this event. To connect an extension that does, open Connect your extensions.",
  /** A standard event that no extension sends while a file in the user's adapters folder cannot be used. */
  noSenderBroken: (names: readonly string[]) => `No extension in this session sends this event. Your ${names.length === 1 ? "adapter" : "adapters"} ${list(names)} cannot be used, so ${names.length === 1 ? "it connects" : "they connect"} nothing. Open Connect your extensions to see why.`,
  /** A custom event whose extension did not declare it in this session. */
  notLoaded: "its extension is not loaded",
  notLoadedNote: "The extension that sends this event is not loaded now. Its settings are kept.",
  /** A standard event that only extensions that are not loaded said they send (through their adapters). */
  sentByAbsent: (names: readonly string[]) => names.length === 1
    ? `The adapter for ${names[0]} sends this event, but no extension with that name was found in this session.`
    : `The adapters for ${list(names)} send this event, but no extensions with those names were found in this session.`,
  /** A standard event whose only senders are adapters of extensions that were not found. */
  notFound: "its extension was not found",
  channels: { sound: "Sound", notification: "Desktop notification", bell: "Terminal bell" } satisfies Record<EventChannel, string>,
  channelHelp: {
    sound: "Plays a sound for this event.",
    notification: "Shows a desktop notification with the app that notifier.json sets.",
    bell: "Rings the terminal bell.",
  } satisfies Record<EventChannel, string>,
  /** A channel that can send nothing here, whatever its switch says. */
  notAvailable: "not available",
  /** Why a channel sends nothing here, and how to change that. `off`: the settings turn it off themselves. */
  whyNotAvailable: (channel: EventChannel, why: Unavailable, file: string): string => {
    if (channel === "sound") return `No program to play sounds is set for this computer. Set soundCommand in ${file} to a program that plays a WAV file, such as paplay or aplay.`;
    if (why === "off") return `Desktop notifications are off because notificationSystem is none in ${file}.`;
    return `No app for desktop notifications is set for this computer. If you use Ghostty or Rex, set notificationSystem to ghostty or rex in ${file}.`;
  },
  /** On the row of an event, an imported sound that was removed outside the page, and the sound that plays instead. */
  missingSound: (name: string, plays: string) => `${name} is missing (${plays} plays instead)`,
  allOff: "All notifications are off, so this event sends nothing.",
  /** In the row of an event: what happens for it, in a short list. */
  inRow: { notification: "desktop notification", bell: "terminal bell", command: "command" } satisfies Record<Exclude<EventChannel, "sound"> | "command", string>,
  /** The first time a sound plays on this computer: what it means, and where the others are heard. */
  firstSound: (sound: string, when: string) => `${sound} plays when ${when}. To hear the sound of each event or change it, open /notifier.`,
  eventTitle: (when: string) => `How should you be notified when ${when}?`,
  commandRuns: "A command from the settings file also runs for this event.",
  tone: { label: "Sound to play", help: "Which sound plays for this event. Each sound plays when you choose it." },
  toneTitle: (when: string) => `Which sound should play when ${when}?`,
  /** On a sound's row: whether this event plays it, and which others do. */
  playedBy: (mine: boolean, others: readonly string[]): string => (mine ? (others.length ? `in use (and ${others.join(", ")})` : "in use") : others.join(", ")),
  /** On the row of a group of sounds, when the sound in use is one of them. */
  soundInUse: (name: string) => `${name} in use`,
  otherSounds: {
    group: "Sounds made for other events",
    groupOfCustom: "Sounds that come with the notifier",
    help: (event: BuiltinEvent) => `The sounds made for when ${words.events[event].when}.`,
    title: (when: string, from: BuiltinEvent) => `Which sound should play when ${when}? These were made for when ${words.events[from].when}.`,
  },
  /** Choosing a sound that another event plays. */
  share: {
    title: (sound: string) => `${sound} already plays for another event. Use it here too?`,
    message: (events: readonly string[]) => `This sound already plays for ${list(events)}. If several events share one sound, you cannot tell which one happened.`,
  },
  /** The row and page that connect other extensions, through an adapter an agent writes. */
  connect: {
    label: "Connect your extensions",
    help: "Get notifications for the events of your other extensions.",
    /**
     * Of the loaded extensions: how many have no adapter, have one that is read only after /reload, have one, or were
     * marked as not needed.
     */
    count: ({ open, pending, connected, notNeeded, unusable = 0 }: { open: number; pending: number; connected: number; notNeeded: number; unusable?: number }): string => {
      const waiting = [...(open ? [`${open} not connected`] : []), ...(pending ? [`${pending} waiting for /reload`] : []), ...(unusable ? [`${unusable} cannot be used`] : [])];
      if (waiting.length) return waiting.join(", ");
      return notNeeded ? (connected ? `${connected} connected, ${notNeeded} not needed` : `${notNeeded} not needed`)
        : connected ? "all connected" : "no other extensions";
    },
    title: "Connect your extensions",
    connected: "Connected",
    notConnected: "Not connected",
    notNeeded: "Not needed",
    notNeededValue: "not needed",
    /** A file that is not an adapter: its group on the page. */
    unusable: "Cannot be used",
    /** An adapter in the user's folder that this session has not read yet. */
    pending: "waiting for /reload",
    pendingGroup: "Waiting for /reload",
    pendingHelp: (file: string) => `An adapter for this extension is in your folder. Run /reload to use it. The file is ${file}.`,
    /** Adapters whose extension is not loaded in this session. */
    notLoadedGroup: "Extension not found",
    extensionHelp: (code: string) => `An agent reads its code in ${code} and writes an adapter for it. An adapter is a file that turns its events into notifications.`,
    none: "No other extension in this session has a command or a tool.",
    /** Where Pi cannot list its extensions: how many are known to be connected, as all of them cannot be told. */
    connectedCount: (count: number) => `${count} connected`,
    /** Pi did not say which extensions it loaded. */
    unknown: "The extensions in this session cannot be listed here.",
    allConnected: "Every extension listed here is connected.",
    restNotNeeded: "Every extension listed here is connected or marked as not needed.",
    how: (name: string) => `How do you want to connect ${name}?`,
    withPi: "Put the command for Pi in the editor",
    withAgent: "Copy a prompt for another agent",
    markNotNeeded: "Mark this extension as not needed",
    markNeeded: "Move this extension back to Not connected",
    /** An adapter of the user's whose name is no loaded extension's: it can be the adapter of this one. */
    sameAs: (adapter: string) => `Use your adapter ${adapter} for this extension`,
    sameAsValue: (adapter: string) => `by your adapter ${adapter}`,
    sameAsHelp: (extension: string, adapter: string) => `Your adapter ${adapter} connects ${extension}. Press Enter to reconnect it or move it back to Not connected.`,
    /** What an agent is asked; the file's name is the adapter's. */
    request: (name: string, code: string | undefined, file: string) => `Connect the extension ${name}.${code ? ` Its code is in ${code}.` : ""} Save the adapter as ${file}.`,
    agentPrompt: (skill: string, request: string) => `Read ${skill} and follow it. ${request}`,
    inEditor: "The command is in the editor. Press Enter to send it.",
    /** The editor held text the user wrote, which is kept. */
    commandCopied: "Your text in the editor is kept, so the command is copied instead. Paste it into the editor when you are ready.",
    copied: "The prompt is copied. Paste it into your agent.",
    promptInEditor: "The prompt was not copied. It is in the editor, so that you can copy it from there.",
    /** The last resort: neither the clipboard nor the editor. */
    notCopied: (text: string) => `The text was not copied. Copy the text below.\n${text}`,
    another: "Another extension…",
    anotherHelp: "Connect an unlisted extension by its name or code path.",
    anotherTitle: "Name of the extension, or the full path of its folder or file. You can drag the folder here.",
    badName: "Type the name of the extension, or the full path of its folder or file.",
    noPath: "There is no folder or file at that path.",
    /** Told once on this computer, when an adapter of the user's first matches an event. */
    works: (name: string, event: string) => `Your adapter for ${name} works. It received the event "${event}".`,
    /** Messages of the notifier's protocol that were not used in this session: another version, or an event not declared. */
    ignored: (count: number, file: string) => `${count === 1 ? "1 message from another extension was" : `${count} messages from other extensions were`} not used. To see why, set debug to true in ${file}.`,
  },
  /** The row that sends a test notification. */
  check: {
    label: "Desktop notifications",
    help: "Sends a test notification, so that you can check that it is shown.",
    checked: "checked",
    notChecked: "not checked",
    /** Asked once on each computer for each terminal that shows notifications itself. */
    terminalTitle: (terminal: string) => `This terminal is ${terminal}. Send desktop notifications through ${terminal}?`,
    useTerminal: (terminal: string) => `Use ${terminal} (recommended)`,
    /** Rex shows no notification from the tab you are looking at, so its test waits, with a way to stop. */
    rexWait: (seconds: number) => `Go to another tab or app. Rex does not show a notification from the tab that you are looking at. The test notification is sent in ${seconds === 1 ? "1 second" : `${seconds} seconds`}.`,
    stopKey: "stop",
    keepSystem: "Keep the current app for notifications",
    testTitle: "Test notification",
    testMessage: "Notifications from Pi are shown like this.",
    seenTitle: "A test notification was sent. Did you see it?",
    yes: "Yes",
    no: "No",
    again: "Send it again",
    /** `terminal`: the notification goes to a terminal that is not started, and could not be written there. */
    notSent: (app: string, terminal = false) => (terminal
      ? `The test notification was not sent because it could not be written to ${app}.`
      : `The test notification was not sent because ${app} did not start.`),
    allow: (app: string, mac: boolean) => (mac
      ? `Allow notifications from ${app} in System Settings, under Notifications, then try again.`
      : `Allow notifications from ${app} in your system settings, then try again.`),
    // Rex is a Mac app: its settings and the system's are named as on a Mac.
    allowRex: "Open Settings in Rex, then Notifications, and turn on Terminal notifications. Allow notifications from Rex in System Settings too, then try again.",
    apps: { osascript: "Script Editor", ghostty: "Ghostty", rex: "Rex", "terminal-notifier": "terminal-notifier" },
  },
  adapters: {
    folder: "Your folder",
    folderHelp: (path: string) => `Your adapters go in this folder, one file for each extension: ${path}`,
    yours: "yours",
    shipped: "comes with the extension",
    unused: "not used",
    notHeard: "nothing heard yet",
    heard: (time: string) => `last heard ${time}`,
    /** Events of the extension came that none of the adapter's entries matched, and none since that did. */
    unmatched: (time: string) => `not recognized since ${time}`,
    notLoaded: "extension not found",
    /** Where the adapter is, whether it takes the place of the one its extension brings, and the entries that cannot be used. */
    about: (origin: "shipped" | "yours", file: string, dropped: readonly string[], replaces = false) =>
      `${origin === "yours" ? `Your adapter is ${file}.` : `This adapter comes with the extension (${file}).`}${replaces ? " It is used in place of the adapter that comes with the extension." : ""}${dropped.length ? ` ${dropped.length === 1 ? "1 entry" : `${dropped.length} entries`} cannot be used.\n${dropped.join("\n")}` : ""}`,
    unmatchedHelp: (name: string) => `Events from ${name} arrived in this session, but none of them had the fields that this adapter reads. If this continues, the extension possibly changed what it sends. Press Enter to connect it again.`,
    notLoadedHelp: (name: string, origin: "shipped" | "yours") => `No extension with a command or a tool has the name ${name} in this session, and no event from it was heard.${origin === "yours" ? ` If its extension is listed under “Not connected” with another name, choose it there and choose “${words.connect.sameAs(name)}”.` : ""}`,
    problem: (why: string, file: string, replaces = false) => `${file} cannot be used because ${why}.${replaces ? " The adapter that comes with the extension is not used in its place." : ""}`,
    issue: (issue: AdapterIssue): string => {
      switch (issue.kind) {
        case "not-json": return "it is not valid JSON";
        case "wrong-version": return 'it does not have "v": 1';
        case "bad-source": return 'its "source" is not a valid extension name (use lowercase letters, digits and single hyphens)';
        case "source-mismatch": return `its "source" does not match the file name (${issue.name})`;
        case "source-of-another": return `its "source" is not the name of the extension (${issue.name})`;
        case "bad-lists": return 'its "events" or "dialogs" field is not a list';
        case "folder-broken-link": return "it is a link to a folder that does not exist";
        case "folder-unreadable": return "the folder could not be read";
        case "too-big": return `it is not a regular file, or it is larger than ${issue.kilobytes} KB`;
        case "unreadable": return "it could not be read";
      }
    },
    droppedEntry: (entry: DroppedEntry): string => {
      if (entry.section === "dialogs") return `dialogs[${entry.at}]: each entry needs "on" and "open" (true or false), with "match" as field values`;
      switch (entry.kind) {
        case "bad-event": return `events[${entry.at}]: each entry needs "id" and "on", with "match" as field values and "title" or "message" as text`;
        case "wrong-event": return `events[${entry.at}]: not a standard event or a custom event of this extension`;
        case "missing-fields": return `events[${entry.at}]: needs "name" and "when"`;
        case "too-many": return `events[${entry.at}]: this extension already has ${entry.limit ?? 16} custom events`;
      }
    },
  },
  yourSounds: {
    label: "Your sounds",
    help: "The sounds that you imported. Play, import or remove them.",
    group: "Your sounds",
    title: "Your sounds",
    soundHelp: "A sound that you imported. Press Enter to play it.",
    pickHelp: "A sound that you imported.",
    none: "You have not imported any sounds yet.",
    unusable: (count: number) => `${count} ${count === 1 ? "file" : "files"} in the sounds folder cannot be used. Import ${count === 1 ? "the sound" : "the sounds"} again from the original ${count === 1 ? "file" : "files"}.`,
    removeTitle: (name: string) => `Remove the sound ${name}?`,
    removeMessage: (events: readonly string[]) => (events.length ? `${list(events)} then ${events.length === 1 ? "plays its" : "play their"} own sound again.` : "No event plays it."),
  },
  importing: {
    label: "Import a sound…",
    help: "Copies a sound file of yours, at most 5 seconds long, and makes it as loud as the others.",
    pathTitle: "Sound file to import",
    nameTitle: (name: string) => `Name of the sound. Enter keeps ${name}.`,
    badName: "Use lowercase letters and digits, with one - between words, at most 24 characters.",
    nameTaken: (name: string) => `A sound named ${name} already exists. Type another name.`,
    done: (name: string) => `Imported ${name}.`,
    notSaved: (folder: string) => `The sound was not saved. Check ${folder}, then try again.`,
    problem: (problem: ImportProblem): string => {
      switch (problem.kind) {
        case "missing": return "There is no file at that path.";
        case "not-a-file": return "That path is a folder, not a file.";
        case "too-big": return `The file is ${problem.megabytes} MB. Choose a file that is 20 MB or smaller.`;
        case "unreadable": return process.platform === "darwin" ? "This file cannot be read as a sound." : "This file cannot be read as a sound. Here, only WAV files can be imported.";
        case "too-long": return `The sound is ${problem.seconds} seconds long. Choose a sound that is 5 seconds or shorter.`;
        case "silent": return "The sound is silent or almost silent.";
      }
    },
  },
  /** The sounds that come with the notifier: a name, and what it sounds like. */
  sounds: {
    kalimba: { name: "Kalimba", help: "Four notes going up, on a thumb piano." },
    bloom: { name: "Synth pad", help: "A chord that opens slowly and closes again." },
    coin: { name: "Coin", help: "Two quick notes, like an old video game." },
    drops: { name: "Water drops", help: "Four drops of water, each one higher." },
    steel: { name: "Steel drum", help: "Three notes on a steel drum, the last one rolled." },
    swoosh: { name: "Whoosh and bell", help: "A rising whoosh that ends on a glass bell." },
    tick: { name: "Tick", help: "Two soft taps on wood." },
    bubble: { name: "Bubble", help: "One bubble of water." },
    pluck: { name: "Plucked strings", help: "Two plucked strings, a fifth apart." },
    sparkle: { name: "Sparkle", help: "A quick shower of high notes." },
    echo: { name: "Echo", help: "One soft note and its echo." },
    thud: { name: "Drum", help: "Two muffled drum hits, the second one lower." },
    nope: { name: "Low buzz", help: "Two low buzzes that say no." },
    trombone: { name: "Sad trombone", help: "Four notes sliding down." },
    deflate: { name: "Deflate", help: "A balloon that loses its air." },
    glitch: { name: "Glitch", help: "A short burst of broken game sounds." },
    minor: { name: "Falling strings", help: "Three plucked notes going down, in a minor key." },
    knock: { name: "Knock", help: "Three knocks on a door." },
    bell: { name: "Desk bell", help: "A desk bell, rung twice." },
    trill: { name: "Phone trill", help: "Two short rings, like a phone." },
    pulse: { name: "Pulses", help: "Three pulses, each one brighter." },
    harp: { name: "Harp", help: "A quick run of notes up a harp." },
    hum: { name: "Hum", help: "A hummed \"hm?\" that goes up." },
    piano: { name: "Electric piano", help: "Two notes, the last one bends up." },
    sonar: { name: "Sonar", help: "Two pings with an echo." },
    whistle: { name: "Whistle", help: "A short whistle, then one that slides up." },
    marimba: { name: "Marimba", help: "Three quick notes going up, on a marimba." },
    vibes: { name: "Vibraphone", help: "Two notes with a slow shimmer." },
  } satisfies Record<SoundName, { name: string; help: string }>,
  notSaved: (file: string) => `The change was not saved. Check ${file}, then try again.`,
  /** The page could not open: the status, as /notifier status says it, and how to try again. */
  pageNotOpened: (file: string) => `The notifications page did not open. Run /notifier to try again. To see why, set debug to true in ${file}.`,
  /** On the main page, above the switch: what does not work now, and how to fix it. */
  trouble: {
    config: (why: ConfigTrouble, file: string): string => ({
      unreadable: `${file} cannot be read, so the default settings are used. Make sure that the file is readable.`,
      "not-json": `${file} is not valid JSON, so the default settings are used. Fix the file to use the settings in it again.`,
      "not-object": `${file} is not a JSON object, so the default settings are used. Fix the file to use the settings in it again.`,
      "broken-link": `${file} is a link to a file that does not exist, so the default settings are used. Fix the link to use the settings again.`,
    })[why],
    ignored: (fields: readonly string[], file: string) => fields.length === 1
      ? `A value in ${file} is not valid, so the default value is used for it (${fields[0]}).`
      : `Some values in ${file} are not valid, so the default values are used for them (${fields.length > 3 ? `${fields.slice(0, 3).join(", ")} and ${fields.length - 3} more` : list(fields)}).`,
    notification: (time: string, program: string, file: string, terminal = false) => (terminal
      ? `The desktop notification at ${time} was not shown because it could not be written to ${program}. Set notificationSystem in ${file} to another app if this continues.`
      : `The desktop notification at ${time} was not shown because ${program} did not start. Make sure that ${program} is on this computer, or set notificationSystem in ${file} to another app.`),
    sound: (time: string, program: string, file: string) => `The sound at ${time} did not play because ${program} did not start. Check soundCommand in ${file}.`,
    command: (time: string, program: string, file: string) => `The command at ${time} did not start (${program}). Check command.path in ${file}.`,
    /** `terminal`: the terminal that shows desktop notifications, when the settings name one. */
    ssh: (terminal?: string) => (terminal === "Rex"
      ? "Pi runs over SSH, so sounds play on the computer that runs Pi, not on your computer. Desktop notifications go to Rex on your computer, which shows them only from a tab that you are not looking at."
      : terminal
      ? `Pi runs over SSH, so sounds play on the computer that runs Pi, not on your computer. Desktop notifications use ${terminal} and are shown on your computer.`
      : "Pi runs over SSH, so sounds and desktop notifications stay on the computer that runs Pi, not on your computer."),
  },
};

/** `a`, `a and b`, `a, b and c`. */
function list(names: readonly string[]): string {
  return names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
