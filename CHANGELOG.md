# Changelog

## Unreleased

### New extension: sync

- `sync` (`/sync`, package `pi-lot-pack-sync`) keeps Pi's settings and files the same on your computers, through a Git repository, a folder or a network folder. It does nothing until you add a location.

### Tool sets

- Tool sets (`/toolset`) are now an extension of their own, `toolsets`, with its own package `pi-lot-pack-toolsets`. `pi-lot-pack` still has everything; if you installed only `pi-lot-pack-permissions`, install `pi-lot-pack-toolsets` too to keep `/toolset`. Tool sets are saved in `~/.pi/agent/pi-lot-pack/toolsets.json`; the old file `permissions/state/toolsets.json` in the same folder is not read. To keep your tool sets, move it there before you start Pi again.
- `pi --toolset` applies to every session this Pi opens, also an earlier one that had another set, until you switch there. Its set comes back when the session is resumed without it.
- A tool set no longer turns tools off in Pi. The model is not shown the tools outside the set, and a call to one is refused, so none can be missing after a resume, `/tree` or a switch back to `normal`. `grep`, `find` and `ls`, which `read-only` turns on, stay on in that session. If a session is still in a limited set when you update, switch it to `normal` and send a message first; otherwise its tools stay off.
- `/toolset pi-only` is now `/toolset pure-pi`, and its sessions are saved in `~/.pi/agent/pure-pi-sessions/`. Earlier ones stay in `pi-only-sessions/`.

### Notifier

- pi-notifier is now Notifier, named `notifier` everywhere: the command `/notifier`, the skill `/skill:notifier`, the events `notifier:hello`, `notifier:declare`, `notifier:notify` and `notifier:dialog`, and the files `notifier.json`, `notifier-local.json`, `notifier-adapters/`, `notifier-sounds/` and `notifier.debug.log` in `~/.pi/agent/pi-lot-pack/`. The old names are not read: an extension that sends `pi-notifier:*` events must send the new names. Until your files are renamed, notifications use the default settings and your adapters are not read: rename them right after the update, before you start Pi again, by taking `pi-` off each name (or with `node scripts/migrate-notifier-name.mjs` from the repository). If your Pi settings turn this package's extensions on or off by path, write `extensions/notifier/` for `extensions/pi-notifier/`.
- Any extension's events can be notifications, through an adapter: a JSON file that `/skill:notifier` writes with Pi or another agent. `Connect your extensions` on the `/notifier` page lists the extensions not connected. Notifier no longer knows the permission extension or subagents by name: the events `workflow-permission:*`, `permissions:ui_prompt` and `permissions:decision` and the setting `permissionRequestSource` are not read, and a subagent's end is told only when an adapter or the extension itself sends it. If you installed Notifier and the permission extension as single packages, connect the permission extension there too: only `pi-lot-pack` comes with its adapter.
- `whenInFront` replaces `suppressWhenFocused`, `playWhenFocused` and `PI_FOCUSED`, which are not read. It says whether a sound plays and a desktop notification is shown while the Pi window is in front, and works in Ghostty.
- The variables `{toolSummary}`, `{toolNameSuffix}`, `{scopeSuffix}` and `{error}` are empty now: a notification no longer shows the text of a command or an error, which can hold a key. Use `{message}`.
- Import sounds of your own, hear an event's sound with `p`, and send notifications through Rex. Sounds play one after another, and the page says what does not work and how to fix it.
- A session without a UI, such as `pi -p` or a background subagent, sends nothing.

### Permissions

- A permission question can be answered with a note for Pi. `tab` on **Allow once** or **Deny** opens a text box. With **Allow once**, the call runs unchanged and Pi reads the note afterward. Before, `tab` denied whatever was chosen.
- The sandbox can be used in You Shall Pass: `Use it in You Shall Pass` on the sandbox page, or `/permissions pass-sandbox`.
- A question about a command the sandbox could run offers to turn the sandbox on for the session; where there is no sandbox, it offers to allow commands that name only the folders Pi can use, for the session. A question about a complex command no longer offers a rule that would almost never match again.
- In the sandbox, Git over SSH fails at once instead of asking about a site it cannot reach anyway.
- A `/permissions` command with an unknown option changes nothing and says so.
- Builtins that only print, such as `whence` and `umask`, run without a question. In `relaxed`, more ways of giving a path to a program that Pi-lot Pack does not know are read, so more of those commands are asked about.
- A question that ends because Pi stopped the call no longer pauses the sandbox.

### Super Footer

- The setting `trusted` is gone. `git.status` and `git.lines` run in every repository, with the programs a repository can configure switched off; `pr` and `runtime` run only in projects you trusted with Pi's `/trust`.
- Git status is read again as soon as the repository's git folder changes, for example after `!git push`.
- The permission extension's status can be hidden, moved and ordered as any other, and Super Footer says once when another extension takes the footer's place.
- The moving border goes through the whole rainbow.
- The browser settings page has a new look, light or dark as Pi's theme is.

### Every page

- In a list, `/` starts a search, `b` goes back one page and Escape goes to the first page. Before, typing searched and Escape went back one page.
- Folders and files are chosen by going through them instead of typing a path; `New folder…` makes one.
- Built and tested with Pi 1.8.0.

## 0.1.1

- The macOS sandbox lets Apple's command line tools, such as `/usr/bin/git`, keep their cache in your temporary folder. They printed "couldn't create cache file … Operation not permitted" on every call before; nothing else in that folder can be written.
- The sandbox runtime is 0.0.83 and `unbash` 6.0.5; `node-forge` 1.4.4, which the sandbox runtime uses, fixes a security issue.
- Tested with Pi 1.7.0.

## 0.1.0

First public release: the permissions, super-footer, pi-notifier and copy-shortcut extensions, on npm as `pi-lot-pack` and as one package for each extension. pi-notifier comes with 28 sounds of its own, and each event's sound can be chosen on its settings page.
