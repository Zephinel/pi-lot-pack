# Notifier: settings

The file is `~/.pi/agent/pi-lot-pack/notifier.json`; every key is optional. What each event is, and the commands, are in the [guide](../../extensions/notifier/README.md).

## Settings for everything (defaults: [`notifier-config.ts`](../../extensions/notifier/notifier-config.ts))

| Setting | Type | Default | What it does |
|---|---|---|---|
| `enabled` | boolean | `true` | Everything on or off; when `false`, there is no notification, sound, bell or command hook, but `/notifier` still works |
| `sound` | boolean | `true` | Play the sound of an event by default |
| `notification` | boolean | `true` | Send a desktop notification by default |
| `bell` | boolean | `false` | Ring the terminal bell by default |
| `notificationSystem` | string | `"auto"` | How a desktop notification is sent: `"ghostty"` or `"rex"` (an OSC 777 sequence that the terminal of that name shows; sent also where Pi cannot tell the terminal, such as over SSH or in tmux; Rex shows it only from a tab you are not looking at, with Settings → Notifications → Terminal notifications on), `"terminal-notifier"`, `"osascript"`, `"auto"` (`osascript` on macOS), `"none"` |
| `whenInFront` | object | `{ sound: true, notification: false }` | Whether a sound plays and a desktop notification is shown while the Pi window is in front. Read in Ghostty only, which reports when another app or another tab is in front (focus reporting, `CSI ? 1004 h`); not in tmux, nor in other terminals, where nothing is held back. The bell and the command hook are not held back. In Pi's regular mode (`tuiMode` not `fullscreen`) the reports stay on while Pi is suspended or hands the terminal to an editor, so those can receive them |
| `minDuration` | number | `0` | How many milliseconds Pi must have run before a notification is sent |
| `soundCommand` | string | not set | Your own sound player (`~/` and `$HOME/` are expanded); the sound file is its first argument |
| `command` | object | `{ enabled: false, path: "", args: [], minDuration: 0 }` | The command hook |
| `titles` / `messages` | object | the [Events table](../../extensions/notifier/README.md#events) of the guide | Titles or messages in place of the defaults, by event |
| `events` | object | the table below | Channels, sound, title and message, by event: `complete`, `error`, `question`, `permission`, `subagent_complete`, or another extension's `<extension>.<name>`; another key is ignored |
| `showProjectName` / `showSessionTitle` | boolean | `false` | Kept for older settings files |
| `debug` | boolean | `false` | Write `~/.pi/agent/pi-lot-pack/notifier.debug.log` (never to the terminal) |

## Settings for one event (`events.<event>`)

A custom event (`<extension>.<name>`) is written here by the notifier the first time its extension, or the adapter of its extension, declares it: its `name`, its `when` and its `tone`. Choosing on the `/notifier` page writes the rest.

| Setting | Type | Default | What it does |
|---|---|---|---|
| `sound` | boolean | `true` | Play a sound for this event |
| `tone` | string | `complete`: `kalimba`, `subagent_complete`: `bubble`, `error`: `trombone`, `permission`: `trill`, `question`: `hum`; a custom event: the first sound no other event played when it was first declared (see [Sounds](#sounds-and-the-command-hook)) | Which sound this event plays: the name of any sound that comes with the notifier, also one made for another event, or `imported:<name>` for one you imported |
| `notification` | boolean | `true` | Send a desktop notification for this event |
| `bell` | boolean | `false` | Ring the terminal bell for this event |
| `command` | boolean | `false` | Run the command hook for this event (`command.enabled` must be `true` too) |
| `title` / `message` | string | `titles.<event>` / `messages.<event>` | The title or message of this event only |
| `name` / `when` | string | what the extension declared | A custom event's name, and the end of "Which sound should play when …?": the page shows them while the extension is not loaded |

## Template variables

`titles`, `messages`, `events.*.title`, `events.*.message` and `command.args` can use:

| Variable | What it is |
|---|---|
| `{event}` | The event (`complete`, `error`, `question`, `permission`, `subagent_complete`, or `<extension>.<name>`) |
| `{name}` | The event's name on the `/notifier` page |
| `{title}` / `{message}` | What the event says (in `command.args`, the final title and message): what another extension sent. Without a title, as for Pi's own events, `{title}` is the event's name. Pi's own messages are always `Ready for input`, `Pi stopped because of an error` and `Pi asked a question`: the text of the error or question is not shown, because it can hold a key |
| `{prompt}` | The user's prompt, when known |
| `{promptSuffix}` | ` - {prompt}`, or nothing when `{prompt}` is empty (so that no ` - ` is left over) |
| `{projectName}` / `{sessionTitle}` | The project / the session title, when known |
| `{provider}` / `{model}` / `{modelLabel}` | The provider / the model / both as `provider · model` |
| `{modelSuffix}` | ` · {modelLabel}`, or nothing when the model is not known |
| `{cwd}` | The working directory |
| `{durationMs}` | How long the turn ran, in milliseconds |
| `{timestamp}` / `{timestampSuffix}` | A local ISO time (such as `2026-11-21T02:00:00-05:00`) / ` · {timestamp}` |

## Sounds and the command hook

- **Sounds**: 28 sounds come with the notifier, in [`extensions/notifier/sounds/<name>.wav`](../../extensions/notifier/sounds), several made for each event; `events.<event>.tone` chooses one, and on the `/notifier` page `Sound to play` in an event's page does the same and plays each sound as you choose it. The defaults: `kalimba` when Pi finishes, `bubble` when a subagent finishes, `trombone` for an error, `trill` for a permission question, `hum` for a question from Pi. The names, by the event they were made for:

  | Made for | Sounds |
  |---|---|
  | `complete` | `kalimba`, `bloom`, `coin`, `drops`, `steel`, `swoosh` |
  | `subagent_complete` | `tick`, `bubble`, `pluck`, `sparkle`, `echo` |
  | `error` | `thud`, `nope`, `trombone`, `deflate`, `glitch`, `minor` |
  | `permission` | `knock`, `bell`, `trill`, `pulse`, `harp` |
  | `question` | `hum`, `piano`, `sonar`, `whistle`, `marimba`, `vibes` |

  On the page each sound shows the events that play it, and choosing one that another event plays asks first. A custom event gets, the first time it is declared, the first sound in the order of this table, then your imported sounds, that no event plays; with every one taken, `kalimba`.

  They are made from sine waves, noise and a plucked-string model by [`scripts/notifier-sounds.mjs`](../../scripts/notifier-sounds.mjs), in this repository and under its licence. The player is the `soundCommand` setting, else the `PI_NOTIFY_SOUND_CMD` environment variable, else `afplay` on macOS. On another system with no player set, the `/notifier` page shows the sound as `not available`. The sounds of events play one after another in each Pi window: each starts half a second after the one before it ends. A player that does not end is waited for 5 seconds at most. Two Pi windows can still play at the same time. A sound chosen on the page plays at once.
- **Imported sounds**: `Import a sound…` on the page asks for a file, chosen by going through the folders from Downloads (or typed under `Type a path…`, where dragging the file into the terminal gives its path), then for a name: words of lowercase letters and digits, joined by one `-` each, at most 24 characters, the file's name by default. On macOS any file `afconvert` reads is taken (WAV, AIFF, MP3, M4A, CAF, FLAC); elsewhere a WAV file only. It must be at most 20 MB and 5 seconds long, and not silent. It is saved as a 32 kHz, 16-bit, one-channel WAV, as loud as the sounds that come with the notifier, in `~/.pi/agent/pi-lot-pack/notifier-sounds/<name>.wav`; the file it came from is not read again. `Your sounds` on the page plays and removes them; an event that played a removed sound plays its own again (a custom event: the first sound no event plays). A file put into that folder by hand is listed only when it is such a WAV.
- **Command hook**: runs only with `command.enabled: true`, a `command.path`, and `events.<event>.command: true` for the event (and after `command.minDuration`). `~/` and `$HOME/` are expanded in `command.path`, and template variables in each of `command.args`. A command that does not start is ignored without a notice and written to the debug log.
