# Notifier

**Sends a desktop notification, plays a sound, rings the terminal bell or runs a command of yours when Pi finishes, an error stops Pi or Pi asks you something. Any other extension's events can be notifications too: `/skill:notifier` has Pi, or another agent such as Claude Code or Codex, read the extension's code and write the adapter that connects it.**

[Install](#install) · [Events](#events) · [Other extensions](#events-of-other-extensions) · [Commands](#commands-and-the-settings-page) · [Settings](#settings-file) · [Every setting](../../docs/notifier/settings.md) · [Debugging](#debug-log-and-troubleshooting) · [Limits](#limits)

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

- `complete` and `error` are sent when Pi's run is over (`agent_settled`): no retry, compaction or queued message follows. The last answer says whether an error stopped it; an error Pi retried with success is not told. The error's text is not sent: a provider's error can hold an address with a key, so the message only says that an error stopped Pi. A run stopped with Escape sends nothing, as you are at the screen.
- `question` comes from Pi's `ui_prompt_start`, sent when any extension opens a dialog. Only one opened while the model runs counts, and not one the extension says is its own, through the protocol (`notifier:dialog`) or an event its adapter names, such as a page you opened with a command: the extensions of Pi-lot Pack say so (`<extension>:dialog`); a page of another extension that does not is told as a question when you open it while the model runs. The dialog's title is not sent, as an extension may put a whole command in it; the message says that Pi asks a question.
- A session without a UI sends nothing: one started with `-p` or `--mode json`, or a session that another extension runs in the background, such as a background subagent. Nobody waits on it, and each would sound as if Pi had finished.
- `permission`, `subagent_complete` and the events of other extensions are sent by other extensions. `{title}` is the title they sent, or the event's name. The permission extension of Pi-lot Pack says only the program, tool or site a question is about (`Pi wants to run npm`), never the command: a notification is not hidden, and a command can hold a key.

## Events of other extensions

Extensions emit events of their own on Pi's event bus, `pi.events`. An **adapter**, a JSON file for each extension, says which of them are which notifications, the fields each must match, the text (only the fields it names are shown), and which say that a dialog of the extension is open, so that the same dialog is not told again as a question. Loaded, an adapter is as if the extension had declared its events and sent them through the notifier's protocol (`notifier:declare`, `notifier:notify`, `notifier:dialog`), which an extension can also use itself.

- Pi-lot Pack comes with the adapters of its own extensions (`adapters/`): the permission extension's questions (`permissions:question`) and the dialogs of each extension's page (`<extension>:dialog`). A package with the notifier alone has none.
- Your adapters are in `~/.pi/agent/pi-lot-pack/notifier-adapters/<extension>.json` (or under the folder `--agent-dir` or `PI_CODING_AGENT_DIR` names: `Connect your extensions`, `Your folder` on the `/notifier` page shows the one in use), read at each start and `/reload`. One with the name of an adapter that comes with the pack takes its place.
- **To connect an extension**, open `Connect your extensions` on the `/notifier` page. It lists the extensions this session loaded that have no adapter; `Another extension…` takes one by its name, or by the path of its folder or file, typed or dragged into the terminal. Then choose:
  - `Put the command for Pi in the editor`: the command `/skill:notifier`, with the extension's name, code folder and adapter file, goes in the editor when the page closes. When you wrote text there, the text is kept and the command is copied instead.
  - `Copy a prompt for another agent`: a prompt with the same and the skill's path is copied, for Claude Code or Codex. When it cannot be copied, it goes in the editor.
  - `Mark this extension as not needed`: it moves out of the list.

  The agent reads the extension's code and documentation, proposes an adapter, and saves it once you agree. The extension is not changed.
- **What the page says**: the main page's row counts the extensions not connected, the adapters waiting for `/reload` and the files that cannot be used. An adapter saved in your folder is read after `/reload`; until then it is listed under `Waiting for /reload`. A file that is not an adapter is listed under `Cannot be used`, with why, and its extension stays not connected; a file of yours that takes the place of an adapter that comes with the pack says so. An adapter whose extension was not found in this session (no extension with a command or a tool has its name, and none of its events was heard) is listed under `Extension not found`, and the events it would send say `its extension was not found`. An extension of the pack installed alone, named after its package, counts as the one its adapter is for. When an adapter of yours has another name than the extension it is for, choose `Use your adapter …` on that extension; this is kept on this computer.
- The first time on this computer that an adapter of yours matches an event, a notice says that it works.
- `Connect your extensions` lists each adapter under `Connected`, with when its extension was last heard. An event heard without the fields that the adapter's entries read (the extension changed what it sends) makes the row say `not recognized since …`; Enter on it has the adapter written again. An extension that keeps its fields but changes their values is not told apart.
- A standard event (`permission`, `subagent_complete`) has the notifier's name, meaning and default sound. On the `/notifier` page it is under `Preset events`, marked `extension` (the events of Pi itself are marked `Pi`), and its row says `no extension sends it` while neither an extension nor an adapter declared it, or `its extension was not found` while only the adapter of an extension that is not loaded did.
- An extension declares up to 16 events of its own, named `<extension>.<name>`; the first time one is declared it gets the first sound no other event plays.
- Under `Events of other extensions`, each extension that sends events has one row, the permission extension of Pi-lot Pack too. The row says what its events are set to when they are all set the same, else how many there are. Enter opens its page, with each event: the standard ones it sends, which have the same setting as under `Preset events`, and its own. While the extension is not loaded, its row and its events say so and their settings are kept. `d` removes, at once and without asking, an event that neither the extension nor its adapter declares in this session, and on the extension's row all of them when none is declared; an extension that sends a standard event cannot be removed.

## Commands and the settings page

![The /notifier settings page](images/settings.png)

- `/notifier` (with a UI): opens the settings page in the terminal (loaded only then). `Space` or `Enter` saves at once and keeps the other fields; a channel that cannot be used shows `not available` and why (`off` when the settings turn desktop notifications off). Above the switch, the page says what does not work now and how to fix it: a settings file that cannot be read, values in it that are not valid (their defaults are used), a channel that no program on this computer can send through while an event uses it, the last desktop notification, sound or command that did not start (until one starts again), and, over SSH, where sounds and notifications happen.
  - `All notifications` switches everything.
  - `Connect your extensions` connects other extensions (see [Events of other extensions](#events-of-other-extensions)).
  - `Desktop notifications` sends a test notification and asks whether you saw it. In Ghostty or Rex, it first offers, once on this computer for each, to send notifications through that terminal; not when they already go through one of the two, as both show the same sequence. In Rex, Rex shows no notification from the tab you are looking at, so the test is sent after 5 seconds, for you to go to another tab or app; Esc stops it. When you did not see it, it says where to allow them (in Rex: Settings → Notifications → Terminal notifications). With all notifications off, this row and the one above still work.
  - Each event's row names its sound when the sound is on, and `p` plays it (an extension's row only when all its events play the same sound); so does `p` on `Sound to play`. Each event's page switches `Sound`, `Desktop notification` and `Terminal bell`. `Sound to play` chooses one of the 28 sounds that come with the notifier, or one you imported, each played as you choose it; `p` plays the sound under the cursor without choosing it. Each sound shows the events that play it, and choosing one that another event plays asks first.
  - `When Pi is in front`: whether a sound plays (on by default) and whether a desktop notification is shown (off by default) while the Pi window is in front. Only Ghostty says when another app is in front, so this works in Ghostty only; in other terminals they are never held back. Rex says it for its tabs and panes only, not for other apps.
  - `Import a sound…` copies a file of yours (on macOS any sound file, elsewhere a WAV file; at most 5 seconds and 20 MB) and makes it as loud as the others. You choose the file by going through your folders, starting in Downloads, or type its path; `Your sounds` plays and removes them.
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

## Files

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
├── adapters/                # the adapters of Pi-lot Pack's own extensions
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
├── images/                  # the picture on this page, drawn by scripts/readme-images.mjs
└── sounds/                  # the 28 sounds, made by scripts/notifier-sounds.mjs
```

## Debug log and troubleshooting

With `"debug": true`, the log goes only to `~/.pi/agent/pi-lot-pack/notifier.debug.log` (at 5 MB it becomes `.old-<timestamp>-<pid>`; about 15 MB of old logs are kept in all):

```bash
tail -n 120 ~/.pi/agent/pi-lot-pack/notifier.debug.log
```

Common cases:
- **The notification comes from macOS Script Editor**: with `"auto"` or `"osascript"`, macOS uses AppleScript. In Ghostty, set `"notificationSystem": "ghostty"`; in Rex, `"rex"`.
- **A permission question, but no notification**: look whether `/notifier status` says enabled, and whether the row `Permission question` says `no extension sends it` (no adapter for the permission extension is used: the notifier comes from a package without the permission extension, or an adapter of yours named `permissions` takes its place). Then search the debug log for `not sent: the window is in front`, `skipped by minDuration` or `notification ignored`.
- **An extension's event is not notified**: on the page, `Connect your extensions` says whether its adapter is used, whether its extension is loaded, when the extension was last heard, and which entries of the adapter cannot be used. Messages of other extensions that were not used are counted there. The debug log says `adapter … not used` for a file that is not an adapter, `adapter …: dropped` for an entry that breaks a rule, `notification ignored` for an event not declared in this session, and `declaration: dropped` for a declaration that broke a rule.
- **A question is notified twice, or a dialog of an extension rings as a question**: no adapter of the extension says when its dialog is open (`dialogs`), or the extension does not send `notifier:dialog` around it (`/skill:notifier`).

## Limits

- An extension with neither a command nor a tool is not listed under `Connect your extensions`. `Another extension…` takes it by name or path.
- Two extensions whose names are the same once made into an adapter's name (`@a/pi-todo` and `@b/pi-todo`, or two names alike in their first 32 characters) are listed once.
- A path typed in `Another extension…` is read as a path when it starts with `/`, `~` or `.`, or is quoted. A Windows path such as `C:\x` is read as a name.
- When the clipboard does not work and the editor holds your text, the prompt for another agent is shown in a notice, to copy by hand.
- `notifier-local.json` is not in the sync extension's templates. A sync item of your own that holds the whole `pi-lot-pack` folder takes it to the other computer.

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
