# pi-notifier: settings

The file is `~/.pi/agent/pi-lot-pack/pi-notifier.json`; every key is optional. What each event is, and the commands, are in the [guide](../../extensions/pi-notifier/README.md).

## Settings for everything (defaults: [`notifier-config.ts`](../../extensions/pi-notifier/notifier-config.ts))

| Setting | Type | Default | What it does |
|---|---|---|---|
| `enabled` | boolean | `true` | Everything on or off; when `false`, there is no notification, sound, bell or command hook, but `/pi-notifier` still works |
| `sound` | boolean | `true` | Play the sound of an event by default |
| `notification` | boolean | `true` | Send a desktop notification by default |
| `bell` | boolean | `false` | Ring the terminal bell by default |
| `notificationSystem` | string | `"auto"` | How a desktop notification is sent: `"ghostty"` (an OSC 777 sequence, best in Ghostty), `"terminal-notifier"`, `"osascript"`, `"auto"` (`osascript` on macOS), `"none"` |
| `suppressWhenFocused` | boolean | `false` | No notification when `PI_FOCUSED=1` and the event has no `playWhenFocused: true` (focus is not guessed from Ghostty's environment variables) |
| `minDuration` | number | `0` | How many milliseconds Pi must have run before a notification is sent |
| `permissionRequestSource` | string | `"event"` | `"event"` (default: the `workflow-permission:*` and legacy events), `"prediction"` (predicted from `tool_call`), `"both"` (both, each request once; only for looking into a migration) |
| `permissionFallbackNotify` | boolean | `true` | Only with `prediction` / `both`: notify when no rule matches |
| `permissionConfigPath` | string | not set | Optional: the old permission rules file that `prediction` reads |
| `soundCommand` | string | not set | Your own sound player (`~/` and `$HOME/` are expanded); the sound file is its first argument |
| `command` | object | `{ enabled: false, path: "", args: [], minDuration: 0 }` | The command hook |
| `titles` / `messages` | object | the table above | Titles or messages in place of the defaults, by event |
| `events` | object | the table below | Channels, focus rule, title and message, by event |
| `showProjectName` / `showSessionTitle` | boolean | `false` | Kept for older settings files |
| `debug` | boolean | `false` | Write `~/.pi/agent/pi-lot-pack/pi-notifier.debug.log` (never to the terminal) |

## Settings for one event (`events.<event>`)

| Setting | Type | Default | What it does |
|---|---|---|---|
| `sound` | boolean | `true` | Play a sound for this event |
| `tone` | string | `complete`: `kalimba`, `subagent_complete`: `bubble`, `error`: `trombone`, `permission`: `trill`, `question`: `hum` (see [Sounds](#sounds-and-the-command-hook)) | Which sound this event plays: the name of any sound that comes with the notifier, also one made for another event |
| `notification` | boolean | `true` | Send a desktop notification for this event |
| `bell` | boolean | `false` | Ring the terminal bell for this event |
| `command` | boolean | `false` | Run the command hook for this event (`command.enabled` must be `true` too) |
| `playWhenFocused` | boolean | `true` for `permission` and `question`, `false` for the others | Notify even with `suppressWhenFocused: true` and the window in focus |
| `title` / `message` | string | `titles.<event>` / `messages.<event>` | The title or message of this event only |

## Template variables

`titles`, `messages`, `events.*.title`, `events.*.message` and `command.args` can use:

| Variable | What it is |
|---|---|
| `{event}` | The event (`complete`, `subagent_complete`, `error`, `permission`, `question`) |
| `{title}` / `{message}` | The title / message given with the event (in `command.args`, the final ones) |
| `{prompt}` | The user's prompt, when known |
| `{promptSuffix}` | ` - {prompt}`, or nothing when `{prompt}` is empty (so that no ` - ` is left over) |
| `{toolName}` | The tool, such as `bash` |
| `{toolNameSuffix}` | ` · {toolName}`, or nothing when `{toolName}` is empty (so that no ` · ` is left over) |
| `{toolSummary}` | A summary of the tool, the command, the path, the question or the target (also the usual fields inside `input` / `args`, and a fallback text of the event) |
| `{projectName}` / `{sessionTitle}` | The project / the session title, when known |
| `{provider}` / `{model}` / `{modelLabel}` | The provider / the model / both as `provider · model` |
| `{modelSuffix}` | ` · {modelLabel}`, or nothing when the model is not known |
| `{cwd}` | The working directory |
| `{durationMs}` | How long the turn ran, in milliseconds |
| `{error}` | The error of an `error` event |
| `{permissionScope}` / `{permissionResult}` | The scope / the result of a permission decision, when known |
| `{scopeSuffix}` | ` · {permissionScope}`, or nothing when there is no `permissionScope` |
| `{timestamp}` / `{timestampSuffix}` | A local ISO time (such as `2026-11-21T02:00:00-05:00`) / ` · {timestamp}` |

## Sounds and the command hook

- **Sounds**: 28 sounds come with the notifier, in [`extensions/pi-notifier/sounds/<name>.wav`](../../extensions/pi-notifier/sounds), several made for each event; `events.<event>.tone` chooses one, and on the `/pi-notifier` page `Sound to play` in an event's page does the same and plays each sound as you choose it. The defaults: `kalimba` when Pi finishes, `bubble` when a subagent finishes, `trombone` for an error, `trill` for a permission question, `hum` for a question from Pi. The names, by the event they were made for:

  | Made for | Sounds |
  |---|---|
  | `complete` | `kalimba`, `bloom`, `coin`, `drops`, `steel`, `swoosh` |
  | `subagent_complete` | `tick`, `bubble`, `pluck`, `sparkle`, `echo` |
  | `error` | `thud`, `nope`, `trombone`, `deflate`, `glitch`, `minor` |
  | `permission` | `knock`, `bell`, `trill`, `pulse`, `harp` |
  | `question` | `hum`, `piano`, `sonar`, `whistle`, `marimba`, `vibes` |

  They are made from sine waves, noise and a plucked-string model by [`scripts/notifier-sounds.mjs`](../../scripts/notifier-sounds.mjs), in this repository and under its licence. The player is the `soundCommand` setting, else the `PI_NOTIFY_SOUND_CMD` environment variable, else `afplay` on macOS. On another system with no player set, the `/pi-notifier` page shows the sound as `not available`.
- **Command hook**: runs only with `command.enabled: true`, a `command.path`, and `events.<event>.command: true` for the event (and after `command.minDuration`). `~/` and `$HOME/` are expanded in `command.path`, and template variables in each of `command.args`. A command that does not start is ignored without a notice and written to the debug log.
