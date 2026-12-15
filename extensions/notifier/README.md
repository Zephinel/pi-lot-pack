# Notifier

**Sends a desktop notification, plays a sound, rings the terminal bell or runs a command of yours when Pi finishes, an error stops Pi or Pi asks you something. Any other extension's events can be notifications too: `/skill:notifier` has Pi, or another agent such as Claude Code or Codex, read the extension's code and write the adapter that connects it.**

[Install](#install) · [Events](#events) · [Other extensions](#events-of-other-extensions) · [Commands](#commands-and-the-settings-page) · [Settings](#settings-file) · [Debugging](#debug-log) · [Events, other extensions and the page in full](../../docs/notifier/reference.md) · [Every setting](../../docs/notifier/settings.md)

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

To connect an extension, open `Connect your extensions` on the `/notifier` page and choose it. Then `Put the command for Pi in the editor` puts `/skill:notifier` there, or `Copy a prompt for another agent` copies a prompt for Claude Code or Codex. The agent reads the extension's code, proposes an adapter, and saves it once you agree. The extension is not changed. Run `/reload` to use it.

What the page says about each adapter, the protocol an extension can use itself, and the limits on events: [events of other extensions](../../docs/notifier/reference.md#events-of-other-extensions).

## Commands and the settings page

![The /notifier settings page](images/settings.png)

- `/notifier` (with a UI): opens the settings page in the terminal. It switches all notifications, connects other extensions, sends a test desktop notification, sets each event's sound, desktop notification and terminal bell, says whether they play while the Pi window is in front, and imports sounds of your own. Above the switch, it says what does not work now and how to fix it. Every row: [the settings page](../../docs/notifier/reference.md#the-settings-page).
- `/notifier` (without a UI) or `/notifier status`: says whether notifications are on (`"Notifications are enabled."` / `"Notifications are disabled."`).
- `/notifier enable` (alias `on`), `/notifier disable` (alias `off`), `/notifier toggle`: change `enabled` at the top of the settings file, and nothing about single events and channels.

## Settings file

The file (it may be a symbolic link, into a folder you sync for example; a save follows the link and updates its target):

```txt
~/.pi/agent/pi-lot-pack/notifier.json
```

A usual file for Ghostty:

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

What is true of this computer only is kept beside it in `notifier-local.json`, not in the settings file: whether you saw the test notification, in which terminals the question about sending through them was answered, the extensions you marked as not needed or connected by an adapter with another name, the adapters already said to work, and whether the first sound was explained. The templates of the sync extension do not name it.

## Debug log

With `"debug": true`, the log goes only to `~/.pi/agent/pi-lot-pack/notifier.debug.log` (at 5 MB it becomes `.old-<timestamp>-<pid>`; about 15 MB of old logs are kept in all):

```bash
tail -n 120 ~/.pi/agent/pi-lot-pack/notifier.debug.log
```

What to look for when a notification does not come, or comes twice: [troubleshooting](../../docs/notifier/reference.md#troubleshooting). What it cannot do: [limits](../../docs/notifier/reference.md#limits). How the code is laid out: [the code](../../docs/notifier/reference.md#the-code).

## Credits

Notifier started from [opencode-notifier](https://github.com/mohak34/opencode-notifier) by Mohak S (MIT); its licence is in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md). The sounds are not from there: they are made in this repository by [`scripts/notifier-sounds.mjs`](../../scripts/notifier-sounds.mjs).

## Development checks

From the repository root (with the Node.js of `.node-version`):

```bash
npm run bootstrap
node --no-warnings --import ./test/support/own-agent-dir.mjs --test extensions/notifier/test/*.test.mjs
npm run typecheck
npm run check
```
