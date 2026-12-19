# Notifier

**Sends a desktop notification, plays a sound, rings the terminal bell or runs a command of yours when Pi finishes, an error stops Pi or Pi asks you something. Any other extension's events can be notifications too: `/skill:notifier` has Pi, or another agent such as Claude Code or Codex, read the extension's code and write the adapter that connects it.**

[Install](#install) · [Events](#events) · [Events of other extensions](#events-of-other-extensions) · [The settings page](#the-settings-page) · [Commands](#commands) · [Files](#files) · [For other extensions](#for-other-extensions) · [Limits](#limits) · [Development checks](#development-checks) · [Events and the page in full](../../docs/notifier/reference.md) · [Every setting](../../docs/notifier/settings.md)

Notifier is a separate extension of Pi-lot Pack and depends on no other extension, nor does any depend on it, the permission extension included: each says its own events on Pi's event bus, and an adapter tells the notifier which are notifications. Turning notifications off, or a failure to send one, changes no question, allow or refusal of the permission extension (`extensions/permissions/`).

## Install

```bash
pi install npm:pi-lot-pack-notifier
```

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## Events

| Event | When | Default sound | Default title | Default message |
|---|---|---|---|---|
| `complete` | Pi finished and waits for input | Kalimba | `Done{promptSuffix}` | `{message}{modelSuffix}{timestampSuffix}` |
| `error` | An error stopped Pi | Sad trombone | `Pi error{promptSuffix}` | `{message}{modelSuffix}{timestampSuffix}` |
| `question` | A dialog waits for your answer while the model runs | Hum | `Question{promptSuffix}` | `{message}{modelSuffix}{timestampSuffix}` |
| `permission` | An extension asks whether to allow a command or tool | Phone trill | `{title}` | `{message}{timestampSuffix}` |
| `subagent_complete` | A subagent of an extension finished | Bubble | `{title}` | `{message}{timestampSuffix}` |
| `<extension>.<name>` | An event another extension declared | The first sound that no event plays | `{title}` | `{message}{timestampSuffix}` |

The first time a sound plays on a computer when Pi finishes or stops because of an error, the chat says which sound it was and what it means. It also says that `/notifier` plays the sound of each event and changes it. It is said once on each computer. The sound of a question or a permission question is not explained, because its dialog can cover the chat.

`complete` and `error` are sent when Pi's run is over, and a session without a UI sends nothing. When each event is sent, and what its text leaves out: [when each event is sent](../../docs/notifier/reference.md#when-each-event-is-sent).

## Events of other extensions

Extensions emit events of their own on Pi's event bus. An **adapter**, a JSON file for each extension, says which of them are which notifications. Pi-lot Pack comes with the adapters of its own extensions; yours are in `~/.pi/agent/pi-lot-pack/notifier-adapters/<extension>.json`.

To connect an extension, choose it under `Connect your extensions` on the `/notifier` page, and have Pi or another agent write its adapter. Run `/reload` to use it.

The steps, what the page says about each adapter, the protocol an extension can use itself, and the limits on events: [events of other extensions](../../docs/notifier/reference.md#events-of-other-extensions).

## The settings page

![The /notifier settings page](images/settings.png)

`/notifier` opens it. Each change is saved at once. Above the rows, the page says what does not work now and how to fix it.

| Row | What it is |
|---|---|
| **All notifications** | Turns sounds, desktop notifications, the bell and commands on or off |
| **Connect your extensions** | Other extensions, and whether Notifier knows their events ([Events of other extensions](#events-of-other-extensions)) |
| **Desktop notifications** | Sends a test notification and asks whether you saw it |
| **Preset events** | One row for each event that Pi or an extension sends. Open it to turn its sound, desktop notification and terminal bell on or off, and to choose the sound. `p` plays the sound |
| **Events from other extensions** | One row for each extension that sends events. Open it to set each event |
| **When Pi is in front** | Whether a sound plays and a desktop notification is shown while you look at Pi. Ghostty only |
| **Your sounds** | Sounds that you imported. Import, play and remove them here |

Every row in full: [the settings page](../../docs/notifier/reference.md#the-settings-page).

## Commands

| Command | What it does |
|---|---|
| `/notifier` | Opens [the settings page](#the-settings-page). Without a UI, the same as `/notifier status` |
| `/notifier status` | Says whether notifications are on (`Notifications are on.` / `Notifications are off.`) |
| `/notifier enable` (alias `on`), `/notifier disable` (alias `off`), `/notifier toggle` | Change `enabled` at the top of the settings file, and nothing about single events and channels |
| `/skill:notifier` | Has Pi write the adapter that connects an extension ([Events of other extensions](#events-of-other-extensions)) |

## Files

Under Pi's agent folder (`~/.pi/agent` unless Pi is configured otherwise):

| File | Holds |
|---|---|
| `pi-lot-pack/notifier.json` | The settings. It may be a symbolic link, into a folder you sync for example; a save follows the link and updates its target |
| `pi-lot-pack/notifier-local.json` | What is true of this computer only. Do not sync it |
| `pi-lot-pack/notifier-adapters/` | Your adapters, one JSON file for each extension |
| `pi-lot-pack/notifier-sounds/` | The sounds you imported. Import and remove them on `/notifier` |
| `pi-lot-pack/notifier.debug.log` | The debug log, with `"debug": true` in the settings |

A usual `notifier.json` for Ghostty:

```json
{
  "enabled": true,
  "sound": true,
  "notification": true,
  "bell": false,
  "notificationSystem": "ghostty",
  "whenInFront": { "sound": true, "notification": false },
  "minDuration": 0,
  "titles": {
    "complete": "Done{promptSuffix}",
    "question": "Question{promptSuffix}",
    "error": "Pi error{promptSuffix}"
  }
}
```

Every setting, the template variables of titles and messages, sounds and the command hook: [settings](../../docs/notifier/settings.md).

`notifier-local.json` holds what is true of this computer only: whether you saw the test notification, in which terminals the question about sending through them was answered, the extensions you marked as not needed or connected by an adapter with another name, the adapters already said to work, and whether the first sound was explained. The templates of the sync extension do not name it; a sync item of your own that holds the whole `pi-lot-pack` folder takes it to the other computer.

With `"debug": true`, the log goes only to `~/.pi/agent/pi-lot-pack/notifier.debug.log` (at 5 MB it becomes `.old-<timestamp>-<pid>`; about 15 MB of old logs are kept in all):

```bash
tail -n 120 ~/.pi/agent/pi-lot-pack/notifier.debug.log
```

What to look for when a notification does not come, or comes twice: [troubleshooting](../../docs/notifier/reference.md#troubleshooting).

## For other extensions

An extension can also declare and send its events itself, with no adapter, through Notifier's protocol on Pi's event bus: [events of other extensions](../../docs/notifier/reference.md#events-of-other-extensions). The types are in [`protocol.ts`](protocol.ts).

## Limits

What it cannot do: [limits](../../docs/notifier/reference.md#limits).

## Development checks

From the repository root, with the Node.js of `.node-version`:

```bash
npm run bootstrap
node --no-warnings --import ./test/support/own-agent-dir.mjs --test extensions/notifier/test/*.test.mjs
npm run check
```

How the code is laid out: [the code](../../docs/notifier/reference.md#the-code). The pictures on this page are drawn by the extension's own views in Pi's light theme, with sample data (`scripts/readme-images.mjs`).
