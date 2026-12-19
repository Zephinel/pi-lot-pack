# Changelog

## Unreleased

### New extension: sync

- `sync` (`/sync`, package `pi-lot-pack-sync`) keeps Pi's settings and files the same on your computers, through a Git repository, a folder or a network folder. It does nothing until you add a location. In Pi's `settings.json`, package order is combined too: when one computer changes the order, both computers use it.
- Pi's sessions can sync through a Git repository or a network folder: turn on `Pi sessions` on the location's page, on each computer. A running Pi sends its session after each turn, and `pi -c` or `pi -r` on another computer first fetches the project's sessions, then continues. For this, the page adds a `pi` function to your zsh or bash settings, or shows the lines to add yourself. Once on, `Pi sessions` opens a list by project so you can sync all sessions, chosen projects or single sessions (the current project and session are marked). `/sync session`, or `ctrl+alt+s`, adds the current session to the chosen ones and sends it at once. See [Pi sessions](extensions/sync/README.md#pi-sessions) for what it needs and its limits.
- After a sync that changed files on this computer, other extensions hear which ones on Pi's event bus (`sync:changed`), and an extension that reads its files again by itself says so (`sync:handles`): Sync asks for `/reload` only for the others. Super Footer does this for its settings and shows them at once. See [For other extensions](extensions/sync/README.md#for-other-extensions).

### Tool sets

- Tool sets (`/toolset`) are now an extension of their own, `toolsets`, with its own package `pi-lot-pack-toolsets`. `pi-lot-pack` still has everything; if you installed only `pi-lot-pack-permissions`, install `pi-lot-pack-toolsets` too to keep `/toolset`. Tool sets are saved in `~/.pi/agent/pi-lot-pack/toolsets.json`; the old file `permissions/state/toolsets.json` in the same folder is not read. To keep your tool sets, move it there before you start Pi again.
- `pi --toolset` applies to every session this Pi opens, also an earlier one that had another set, until you switch there. Its set comes back when the session is resumed without it.
- A tool set no longer turns tools off in Pi. The model is not shown the tools outside the set, and a call to one is refused, so none can be missing after a resume, `/tree` or a switch back to `normal`. `grep`, `find` and `ls`, which `read-only` turns on, stay on in that session. If a session is still in a limited set when you update, switch it to `normal` and send a message first; otherwise its tools stay off.
- `/toolset pi-only` is now `/toolset pure-pi`, and its sessions are saved in `~/.pi/agent/pure-pi-sessions/`. Earlier ones stay in `pi-only-sessions/`.

### Notifier

- pi-notifier is now Notifier, named `notifier` everywhere: the command `/notifier`, the skill `/skill:notifier`, the events `notifier:hello`, `notifier:declare`, `notifier:notify` and `notifier:dialog`, and the files `notifier.json`, `notifier-local.json`, `notifier-adapters/`, `notifier-sounds/` and `notifier.debug.log` in `~/.pi/agent/pi-lot-pack/`. The old names are not read: an extension that sends `pi-notifier:*` events must send the new names. Until your files are renamed, notifications use the default settings and your adapters are not read: rename them right after the update, before you start Pi again, by taking `pi-` off each name. If your Pi settings turn this package's extensions on or off by path, write `extensions/notifier/` for `extensions/pi-notifier/`.
- Any extension's events can be notifications, through an adapter: a JSON file that `/skill:notifier` writes with Pi or another agent. `Connect your extensions` on the `/notifier` page lists the extensions not connected. Notifier no longer knows the permission extension or subagents by name: the events `workflow-permission:*`, `permissions:ui_prompt` and `permissions:decision` and the setting `permissionRequestSource` are not read, and a subagent's end is told only when an adapter or the extension itself sends it. If you installed Notifier and the permission extension as single packages, connect the permission extension there too: only `pi-lot-pack` comes with its adapter.
- `whenInFront` replaces `suppressWhenFocused`, `playWhenFocused` and `PI_FOCUSED`, which are not read. It says whether a sound plays and a desktop notification is shown while the Pi window is in front, and works in Ghostty.
- The variables `{toolSummary}`, `{toolNameSuffix}`, `{scopeSuffix}` and `{error}` are empty now: a notification no longer shows the text of a command or an error, which can hold a key. Use `{message}`.
- Import sounds of your own, hear an event's sound with `p`, and send notifications through Rex. Sounds play one after another, and the page says what does not work and how to fix it.
- A session without a UI, such as `pi -p` or a background subagent, sends nothing.

### Permissions

- Where Super Footer draws the footer, the permission status is several modules, each placed and styled on its own and joined as you chose in Between modules: `status.permissions` (the permission mode), `status.permissions-delegate`, `status.permissions-problems`, `status.permissions-reading` and `status.permissions-sandbox`. "approve for me is deciding" is now the status `permissions-deciding`. A style or place you gave `status.permissions` now applies to the mode only; give the same to the others to keep them together. Without Super Footer, the status is one line as before.
- A permission question can be answered with a note for Pi. `tab` on **Allow once** or **Deny** opens a text box. With **Allow once**, the call runs unchanged and Pi reads the note afterward. Before, `tab` denied whatever was chosen.
- When the sandbox asks about a site, `tab` on **Allow while this command runs** or **Deny** adds a note too. Pi reads it once the command has run.
- The `Tools from extensions` row of `/permissions` now counts the same tools as its page. It shows how many tools there are, how many are set and how many are not set. A tool that you allowed before it changed counts as not set, as on its page. Earlier versions counted only the tools that had a saved rule.
- `f` on the `Tools from extensions` page shows only the tools that are not set, then only those set to allow, ask or deny. A line above the list says how many there are of each.
- A tool that you allowed before it changed now reads `not set · asks again because the tool changed` in the list, to match the count on the `/permissions` page.
- The sandbox can be used in You Shall Pass: `Use it in You Shall Pass` on the sandbox page, or `/permissions pass-sandbox`.
- A question about a command the sandbox could run offers to turn the sandbox on for the session; where there is no sandbox, it offers to allow commands that name only the folders Pi can use, for the session. A question about a complex command no longer offers a rule that would almost never match again.
- In the sandbox, Git over SSH fails at once instead of asking about a site it cannot reach anyway.
- A `/permissions` command with an unknown option changes nothing and says so.
- Several `/permissions` commands pasted at once change nothing, and Pi asks for one command at a time. Before, several lines of `/permissions trust` were saved as one folder. If you have such a folder, remove it under `Folders Pi can work in`. A rules file that holds one is not imported.
- `bash +c '…'` is judged like `bash -c '…'`. Before, `relaxed` ran it without a question.
- A wrapper such as `time`, `nohup` or `timeout 5` with no command after it runs without a question, as it runs nothing. `env` alone still asks, because it shows the environment. A wildcard among a wrapper's own words, as in `timeout -s * 5 ls`, now asks.
- A rule for commands that you type under `Rules for commands` is read as the shell reads it: quoted words stay together, and several commands, redirections or variables are not saved. Where an allow rule would have no effect, such as for `git push --force`, `sudo` or `eval`, the page offers only Ask and Deny and says why. A rule of that kind saved before is marked `allow (no effect)`.
- When one of your allow rules for commands matches a command and Pi still asks about it, the question says so in one line, such as `Your rule for commands starting with "git push" is set to allow. Pi still asks you to confirm this command.` The reason line above it says why. The line is not shown when the reason is one of your own rules. When a call is refused without a question, for example in Strict, Pi reads the same.
- `Rules for commands` marks an allow rule `allow (asked every time it matched)` when, in the log, it never let a command run without asking and Pi asked about a command it matched at least once. The rule's page shows how many commands it let run and how many Pi still asked about, and the last command asked about.
- Builtins that only print, such as `whence` and `umask`, run without a question. In `relaxed`, more ways of giving a path to a program that Pi-lot Pack does not know are read, so more of those commands are asked about.
- A question that ends because Pi stopped the call no longer pauses the sandbox.

### Super Footer

- The looks are gone: modules are always drawn as `plain` was. Settings written in an earlier format are read as the current ones, with nothing to run after an update: `capsule` as `"join": "space", "fill": "soft"`, `powerline` as `"join": "arrow", "ends": { "outer": "flat", "inner": "arrow" }, "fill": "solid"`; `bracket` has no replacement. Reading never rewrites the file: it is written in the current format when you change a setting, so a synced copy changes only then.
- The setting `trusted` is gone. `git.status` and `git.lines` run in every repository, with the programs a repository can configure switched off; `pr` and `runtime` run only in projects you trusted with Pi's `/trust`.
- Git status is read again as soon as the repository's git folder changes, for example after `!git push`.
- The permission extension's status can be hidden, moved and ordered as any other, and Super Footer says once when another extension takes the footer's place.
- The moving border goes through the whole rainbow.
- Super Footer takes the place of Pi's footer sooner when Pi starts: it is the first extension of `pi-lot-pack`, so the others in the package no longer delay it.
- How modules next to each other meet can be chosen (`join`, Between modules on the browser page, each shown with its name and a sample): Separate, with a space or a sign such as `│` or `›`, with or without blocks; or Connected, as blocks that touch at a flat, round, slanted, arrow, flame, pixel, wave or honeycomb edge.
- All blocks can have one color (`fillColor`), whatever is between the modules: a button on the Soft and the Solid tile of the browser page opens it, with each block in its own color or all in one of nine, and sliders for saturation and lightness. Where two blocks of that color touch, every second one is a shade lighter or darker. The footer follows a slider while you move it, and the value is saved when you let go.
- The shape of a block's two ends, or of the two ends of blocks that join, is a setting of its own, `ends`: Outer ends and Inner ends on the browser page, under Between modules. Outer is the end toward the screen's edge, inner the one toward the middle, each set alone, as in `"ends": { "outer": "flat", "inner": "fade" }`: flat, round (the default), arrow, slanted or fade (`░▒▓`). Blocks now have round ends unless you set `ends`, also a text with a fill; write `"ends": { "outer": "flat", "inner": "flat" }` for straight ends.
- Show sample data, beside the footer on the browser page, says whether a module with nothing to show in this session is drawn from sample data. Turned off, the page's footer is drawn as your terminal draws it now (`sampleData`, on by default; it changes only the page).
- A background at the edge of the terminal (the context bar's track, a block) keeps one column clear, as many terminals stretch it over their margin.
- The context bar fills each of its 10 cells in eighths, so it moves every 1.25%. It stands on a track of its own; in a block, empty cells are a faint `░`; in a solid block, filled cells are the block's own color a step darker or lighter, in a soft block they keep the green, yellow and red of their places.
- The browser settings page has a new look, in the Peach theme. Page theme, at the top of the page, chooses one of ten themes for the page, or Auto, light or dark as Pi's theme is; the footer keeps its own colors. Tips on the page no longer touch what they are about, and go when the page scrolls. While Pi works, the page no longer builds the input box's border and the module library again for each new frame of the footer. A module dropped into a row, or a row removed, is not saved when that row changed in another window or in the terminal first; the page says so. Restore this module, or clearing a module's last own setting, no longer leaves an empty `styles` or preset entry in the settings file. On a touch screen, a module or a chip is dragged after you hold it for a moment, and a swipe that starts on one scrolls the page.
- The browser settings page draws the footer cell by cell, as a terminal does: blocks meet without a thin line or a step between them, joins and ends lie level with their blocks, round joins keep their curve, and the context bar's empty cells in a block are dots.
- The browser settings page is laid out anew. Not shown is now the module library: it holds every module, and those in the footer already are faded there, their shape kept; drag one from there to move it. The effects, the blank line between rows and the space around the text are under Effects in the side panel, beside Style. On a wide window the bar and the footer stay where they are, and the library and the side panel each scroll in their own frame; in a short window, and on a narrow one, the page scrolls, with the footer and its title held under the top bar while it fits, and comes back into view when you start a drag. A footer narrower than the window stands in the middle of its frame, not at the left. A module that shows sample data is faded instead of outlined with dashes. Round ends are half circles, no longer flat at their outer side. What a choice does is said in a box under it. A click on the choice the footer shows no longer shows the settings before it for a moment, and a list scrolled under a still pointer no longer shows the choices that pass under it.
- Flame, pixel, wave and honeycomb joins on the right side of a row show the whole shape: the first block's shape on the next one, as on the left. Before, the right side used a mirror whose flat side fell in the next block, whose color hid most of it. The browser settings page draws these four shapes as your terminal does, from the Nerd Font's own outlines, two columns wide, and its notes under each title are plain text in the page's font.
- On the browser settings page, where two modules meet with no space, a faded module (drawn from sample data, or being dragged) no longer leaves a dark band at the join: the join fades with the modules it joins.
- When a change on the settings page makes a text color that you picked hard to read on its background, the page asks whether to adjust the color or keep it. The settings of that module offer the same adjustment later.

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
