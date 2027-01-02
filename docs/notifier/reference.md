# Notifier: events, other extensions and the page

What the [Notifier README](../../extensions/notifier/README.md) sums up, in full. Every setting of the file is in [settings](settings.md).

[When each event is sent](#when-each-event-is-sent) · [Events of other extensions](#events-of-other-extensions) · [The settings page](#the-settings-page) · [Troubleshooting](#troubleshooting) · [Limits](#limits) · [The code](#the-code)

## When each event is sent

- `complete` and `error` fire when Pi's run finishes (`agent_settled`), with no retry, compaction or queued message following. The last answer indicates whether an error stopped it. Errors that Pi retried successfully are not reported. Error text is omitted because a provider error can hold a URL with a key, so the message only says that an error stopped Pi. Stopping a run with Escape sends nothing because you are at the screen.
- `question` comes from Pi's `ui_prompt_start`, sent when any extension opens a dialog. Only dialogs opened while the model runs count. Dialogs declared by an extension via `notifier:dialog` or an adapter (such as `<extension>:dialog` in Pi-lot Pack) are excluded. A page from another extension that does not declare its dialogs fires as `question` if opened while the model runs. The dialog title is omitted because an extension can put a whole command in it, so the message only says that Pi asks a question.
- A session without a UI sends nothing, including `-p`, `--mode json`, and background sessions such as background subagents. Nobody waits on them, and they sound like Pi finished otherwise.
- `permission`, `subagent_complete` and custom events come from other extensions. `{title}` is the title they send, or the event's name. Permissions sends only the program, tool or site (`Pi wants to run npm`), never the full command (notifications are not redacted and commands can contain keys).

## Events of other extensions

Extensions emit their own events on Pi's event bus (`pi.events`). An **adapter** is a JSON file per extension that maps bus events to notifications with matching fields and message templates (showing only named fields). It also identifies open dialogs so they do not fire as `question`. Once loaded, an adapter behaves identically to an extension calling `notifier:declare`, `notifier:notify` and `notifier:dialog` directly.

Connect your extensions on the `/notifier` page, then the page of one that is not connected:

![Connect your extensions: the extensions with an adapter, those without one, and the adapters whose extension was not found](../../extensions/notifier/images/connect.png)

![The page of an extension that is not connected: put the command for Pi in the editor, copy a prompt for another agent, or mark it as not needed](../../extensions/notifier/images/connect-one.png)

- An extension can bring its own adapter, `notifier-adapter.json` beside its entry file. Notifier finds it in the extensions that Pi loaded, whichever package they came from. The extensions of Pi-lot Pack do this: Permissions for its questions (`permissions:question`), and each extension for the dialogs of its page (`<extension>:dialog`). [The format](../../extensions/notifier/skills/notifier/references/adapters.md) is the same as for your own.
- Your adapters live in `~/.pi/agent/pi-lot-pack/notifier-adapters/<extension>.json` (or under `--agent-dir` / `PI_CODING_AGENT_DIR`, shown under `Connect your extensions` → `Your folder`). They load at start and `/reload`. A user adapter for the same extension takes the place of the one that the extension brings.
- **To connect an extension**, open `Connect your extensions` in `/notifier`. It lists loaded extensions without an adapter. Use `Another extension` to specify one by name or path (typed or dragged into the terminal), and choose an action:
  - `Put the command for Pi in the editor`: puts `/skill:notifier` with the extension name, code folder and adapter path into the editor when the page closes. If you already typed text in the editor, your text stays and the command is copied instead.
  - `Copy a prompt for another agent`: copies a prompt with the same details and the skill path for Claude Code or Codex. If copying fails, it goes into the editor.
  - `Mark this extension as not needed`: moves it under `Not needed`. Choose it there to move it back to `Not connected`.

  The agent reads the extension's code and documentation, proposes an adapter, and saves it once you agree. The extension itself is not modified.
- **What the page says**: the main row counts unconnected extensions, adapters waiting for `/reload`, and unusable files. A newly saved adapter appears under `Waiting for /reload` until `/reload` runs. Unusable files appear under `Cannot be used` with reasons, leaving their extension unconnected. A user file that takes the place of an adapter that an extension brings says so. An adapter whose extension is absent in this session (no matching command/tool extension and no events heard) appears under `Extension not found`, and its events say `its extension was not found`. When your adapter has a different name from its extension, choose `Use your adapter …` on that extension (stored locally on this computer).
- The first time on this computer that an adapter of yours matches an event, a notice confirms that it works.
- `Connect your extensions` lists each adapter under `Connected` with when its extension was last heard. If events arrive without the fields the adapter reads (the extension changed its payload), the row says `not recognized since …`. Press Enter on it to regenerate the adapter. Value-only changes with the same field names are not detected.
- Standard events (`permission`, `subagent_complete`) use Notifier's name, meaning and default sound. In `/notifier`, they appear under `Preset events` marked `extension` (Pi's own events are marked `Pi`). Their row says `no extension sends it` when nothing declares them, or `its extension was not found` when only an absent extension's adapter declares them.
- An extension can declare up to 16 custom events named `<extension>.<name>`. On first declaration, each gets an unused sound ([which one](settings.md#sounds-and-the-command-hook)).
- Under `Events from other extensions`, each sending extension has one row (including Permissions). The row summarizes settings when all events match, or shows the event count. Press Enter to configure its standard events (shared with `Preset events`) and custom events. When an extension is not loaded, its row and events say so and keep their settings. Press `d` to remove an undeclared event immediately without confirmation, or on the row of an extension that declares none of its events now, to remove them all. Extensions sending a standard event cannot be removed.

## The settings page

![The first page of /notifier](../../extensions/notifier/images/settings.png)

`/notifier` opens the settings page in the terminal (loaded on demand). `Space` or `Enter` saves immediately and preserves other fields. Unavailable channels show `not available` and why (`off` when desktop notifications are disabled in settings). Above the switch, the page reports current issues and fixes. These include unreadable settings files, invalid values (using defaults), missing channel programs, the last failed delivery (until one succeeds), and SSH routing.

- `All notifications` switches everything on or off.
- `Connect your extensions` connects other extensions (see [Events of other extensions](#events-of-other-extensions)).
- `Desktop notifications` sends a test notification and asks whether you saw it (`Send it again` retries). In Ghostty or Rex, it offers once per computer to send notifications through that terminal (skipped if already set to either, since both use OSC 777). Because Rex suppresses notifications from the focused tab, its test waits 5 seconds so you can switch tabs or apps (Esc cancels). If you did not see the test, it shows where to enable permissions (in Rex: Settings → Notifications → Terminal notifications). This row and the one above still work when all notifications are off.
- `When Pi is in front`: controls sounds and desktop notifications while Pi is focused. Works in Ghostty only (`whenInFront` in [settings](settings.md)).

### An event's page

![The page of an event: Sound, Sound to play, Desktop notification and Terminal bell](../../extensions/notifier/images/event.png)

![Sound to play: the sounds made for this event, your own, and those made for other events](../../extensions/notifier/images/sounds.png)

- Each event row names its sound when enabled, and `p` previews it (on an extension row, only when all its events share one sound). Pressing `p` on `Sound to play` on an event's page also previews its current sound. Each event page toggles `Sound`, `Desktop notification` and `Terminal bell`. `Sound to play` picks from the 28 built-in sounds or your imported sounds, playing each on selection (`p` previews without selecting). Each sound lists which events use it, and choosing one already in use asks first.

### Your sounds

![Your sounds: a sound that you imported, and Import a sound](../../extensions/notifier/images/your-sounds.png)

- `Import a sound` copies a sound file under a name you choose, and `Your sounds` plays and removes imported sounds ([which files, and how](settings.md#sounds-and-the-command-hook)).

## Troubleshooting

- **The notification comes from macOS Script Editor**: with `"auto"` or `"osascript"`, macOS uses AppleScript. Set `"notificationSystem": "ghostty"` in Ghostty, or `"rex"` in Rex.
- **A permission question, but no notification**: check that `/notifier status` says `Notifications are on.` and `Permission question` does not say `no extension sends it`. That appears when Permissions is not loaded, or when your own `permissions` adapter omits that event. After that, search the debug log for `not sent: the window is in front`, `skipped by minDuration` or `notification ignored`.
- **An extension's event is not notified**: open `Connect your extensions` to check adapter status, whether the extension is loaded, last-heard time, dropped entries, and ignored messages. In the debug log, look for `adapter … not used` (invalid file), `adapter …: dropped` (invalid entry), `notification ignored` (undeclared event), and `declaration: dropped` (invalid declaration).
- **A question is notified twice, or an extension dialog rings as a question**: no adapter marks its dialogs (`dialogs`), or the extension does not emit `notifier:dialog` around them (`/skill:notifier`).

## Limits

- An extension with neither a command nor a tool is not listed under `Connect your extensions`. `Another extension` takes it by name or path. An adapter that such an extension brings is not read.
- An event that an extension sends before the first session starts is not heard through an adapter that the extension brings.
- Two extensions whose names are the same once made into an adapter's name (`@a/pi-todo` and `@b/pi-todo`, or two names alike in their first 32 characters) are listed once.
- A path typed in `Another extension` is read as a path when it starts with `/`, `~` or `.`, quoted or not. A Windows path such as `C:\x` is read as a name.
- When the clipboard does not work and the editor holds your text, the prompt for another agent is shown in a notice, to copy by hand.

## The code

```text
extensions/notifier/
├── index.ts                 # entry: the /notifier command and the event listeners
├── pages.ts                 # the /notifier settings page
├── copy.ts                  # words of the page, default titles and fallback texts
├── command-surface.ts       # subcommand completion and usage
├── notifier-config.ts       # reads, checks and saves the settings; rotates the debug log
├── notifier-types.ts        # types of channels and settings
├── events.ts                # Pi's events, the standard events, custom events and what a session declared
├── protocol.ts              # the protocol other extensions use, and how its messages are read
├── adapters.ts              # adapters: read, matched and filled into the protocol's messages
├── connect.ts               # the extensions a session loaded, the request to an agent, this computer's state
├── sounds.ts                # the names of the sounds, by event, and each event's default
├── imported.ts              # imported sounds: checked, converted, saved, listed
├── wave.ts                  # loudness, reading and writing WAV (also used by scripts/notifier-sounds.mjs)
├── notifier-utils.ts        # helpers, such as the local ISO time
├── template-config.ts       # template variables of titles and messages
├── dispatch.ts              # shortest duration, what is held back in front, channels
├── focus.ts                 # whether the Pi window is in front, as Ghostty says
├── delivery-adapters.ts     # OSC 777 for Ghostty and Rex, terminal-notifier, osascript, sound, bell, command
├── README.md
├── skills/notifier/         # /skill:notifier: writes an adapter for another extension
├── test/                    # unit tests, the protocol, and walks of the settings page
├── images/                  # the pictures in the README and here, drawn by scripts/readme-images.mjs
└── sounds/                  # the 28 sounds, made by scripts/notifier-sounds.mjs
```
