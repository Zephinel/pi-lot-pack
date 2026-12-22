# Notifier: settings

What the [Notifier README](../../extensions/notifier/README.md#files) sums up, in full. The file is `~/.pi/agent/pi-lot-pack/notifier.json`, and every key is optional.

[Settings for everything](#settings-for-everything) · [Settings for one event](#settings-for-one-event-eventsevent) · [Template variables](#template-variables) · [Sounds and the command hook](#sounds-and-the-command-hook)

## Settings for everything

The defaults are in [`notifier-config.ts`](../../extensions/notifier/notifier-config.ts).

| Setting | Type | Default | What it does |
|---|---|---|---|
| `enabled` | boolean | `true` | Everything on or off. When `false`, there is no notification, sound, bell or command hook, while `/notifier` still works |
| `sound` | boolean | `true` | Play the sound of an event by default |
| `notification` | boolean | `true` | Send a desktop notification by default |
| `bell` | boolean | `false` | Ring the terminal bell by default |
| `notificationSystem` | string | `"auto"` | How desktop notifications are sent: `"ghostty"` or `"rex"` (OSC 777, even over SSH or in tmux. Rex notifies only unfocused tabs when Settings → Notifications → Terminal notifications is on), `"terminal-notifier"`, `"osascript"`, `"auto"` (`osascript` on macOS), or `"none"` |
| `whenInFront` | object | `{ sound: true, notification: false }` | Controls sounds and desktop notifications while Pi is focused. Supported in Ghostty only (`CSI ? 1004 h`, not in tmux or other terminals). Rex reports focus only for its own tabs and panes, not other apps. Bells and command hooks are never suppressed. In non-fullscreen Pi (`tuiMode` not `fullscreen`), focus reports stay on when Pi suspends or hands the terminal to an editor, so those can receive them |
| `minDuration` | number | `0` | How many milliseconds Pi must run before a notification is sent |
| `soundCommand` | string | not set | Your own sound player (`~/` and `$HOME/` are expanded). The sound file is passed as the first argument |
| `command` | object | `{ enabled: false, path: "", args: [], minDuration: 0 }` | The command hook |
| `titles` / `messages` | object | the [Events table](../../extensions/notifier/README.md#events) of the guide | Titles or messages replacing the defaults, by event |
| `events` | object | the table below | Channels, sound, title and message per event (`complete`, `error`, `question`, `permission`, `subagent_complete`, or `<extension>.<name>`). Unknown keys are ignored |
| `showProjectName` / `showSessionTitle` | boolean | `false` | Kept for older settings files |
| `debug` | boolean | `false` | Write `~/.pi/agent/pi-lot-pack/notifier.debug.log` (never to the terminal) |

## Settings for one event (`events.<event>`)

A custom event (`<extension>.<name>`) is written here by the notifier the first time its extension, or the adapter of its extension, declares it: its `name`, its `when` and its `tone`. Choosing on the `/notifier` page writes the rest.

| Setting | Type | Default | What it does |
|---|---|---|---|
| `sound` | boolean | `true` | Play a sound for this event |
| `tone` | string | `complete`: `kalimba`, `subagent_complete`: `bubble`, `error`: `trombone`, `permission`: `trill`, `question`: `hum` (custom events: see [Sounds](#sounds-and-the-command-hook)) | Sound played for this event: any built-in sound name (including one made for another event), or `imported:<name>` for an imported sound |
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
| `{title}` / `{message}` | What the event says (in `command.args`, the final title and message): what another extension sent. Without a title, as for Pi's own events, `{title}` is the event's name. Pi's own messages are always `Ready for input`, `Pi stopped because of an error` and `Pi asked a question` ([why](reference.md#when-each-event-is-sent)) |
| `{prompt}` | The user's prompt, when known |
| `{promptSuffix}` | ` - {prompt}`, or nothing when `{prompt}` is empty (so that no ` - ` is left over) |
| `{projectName}` / `{sessionTitle}` | The project / the session title, when known |
| `{provider}` / `{model}` / `{modelLabel}` | The provider / the model / both as `provider · model` |
| `{modelSuffix}` | ` · {modelLabel}`, or nothing when the model is not known |
| `{cwd}` | The working directory |
| `{durationMs}` | How long the turn ran, in milliseconds |
| `{timestamp}` / `{timestampSuffix}` | A local ISO time (such as `2026-11-21T02:00:00-05:00`) / ` · {timestamp}` |

## Sounds and the command hook

- **Sounds**: 28 sounds come with the notifier in [`extensions/notifier/sounds/<name>.wav`](../../extensions/notifier/sounds), grouped by event. Set `events.<event>.tone` or use `Sound to play` on an event's page to choose one. The names, by the event they were made for:

  | Made for | Sounds |
  |---|---|
  | `complete` | `kalimba`, `bloom`, `coin`, `drops`, `steel`, `swoosh` |
  | `subagent_complete` | `tick`, `bubble`, `pluck`, `sparkle`, `echo` |
  | `error` | `thud`, `nope`, `trombone`, `deflate`, `glitch`, `minor` |
  | `permission` | `knock`, `bell`, `trill`, `pulse`, `harp` |
  | `question` | `hum`, `piano`, `sonar`, `whistle`, `marimba`, `vibes` |

  When a custom event is declared for the first time, it takes the first unused sound in this table, then your imported sounds, falling back to `kalimba`.

  They are generated from sine waves, noise and a plucked-string model by [`scripts/notifier-sounds.mjs`](../../scripts/notifier-sounds.mjs), under this repository's license. The player is `soundCommand`, else `PI_NOTIFY_SOUND_CMD`, else `afplay` on macOS. On systems without a player, `/notifier` marks Sound as `not available`. Event sounds play one after another in each Pi window, separated by half a second, waiting at most 5 seconds per player process. Two Pi windows can still play simultaneously. Previewing a sound on the page plays immediately.
- **Imported sounds**: `Import a sound` lets you browse from Downloads (or use `Type a path`, where dragging a file inserts its path) and choose a name (lowercase letters and digits separated by single `-`, up to 24 characters, defaulting to the filename). On macOS, any format `afconvert` reads is accepted (WAV, AIFF, MP3, M4A, CAF, FLAC). Elsewhere, only WAV is accepted. Files must be at most 20 MB, at most 5 seconds long, and not silent. Each sound is normalized and saved as a 32 kHz, 16-bit, mono WAV in `~/.pi/agent/pi-lot-pack/notifier-sounds/<name>.wav`. The source file is not read again. Use `Your sounds` to play or remove imported sounds. Removing a sound restores each event's default (or the first unused sound for custom events). Hand-placed files appear only if they match that WAV format.
- **Command hook**: runs only with `command.enabled: true`, a `command.path`, and `events.<event>.command: true` for the event (after `command.minDuration`). `~/` and `$HOME/` are expanded in `command.path`, and template variables in each item of `command.args`. A command that fails to start is ignored without a notice and logged to the debug log.
