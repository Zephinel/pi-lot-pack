# Changelog

## Unreleased

### New extension: sync

- `sync` (`/sync`, package `pi-lot-pack-sync`) keeps Pi's settings and files the same on your computers, through a Git repository, a folder or a network folder. It does nothing until you add a location. In Pi's `settings.json`, package order is combined too: when one computer changes the order, both computers use it.
- A location's page is in tabs: `Branch` (a Git repository), `Configurations` and `Sessions`. On `Branch`, this computer switches branches, creates a new one, or deletes one from the repository. A branch deleted on another computer is never recreated by this one.
- Pi's sessions can sync through a Git repository or a network folder. Choose them in the `Sessions` tab on each computer: all sessions, chosen projects or single sessions (the current project is first). A running Pi sends its session after each turn. `/sync continue` on another computer fetches the project's sessions and opens the one you choose, including unsynced remote sessions. When a sync finds newer messages from another computer, a hint under the input box says so, and `ctrl+alt+c` opens that session. `/sync session` (`ctrl+alt+s`) adds the current session to chosen ones and sends it immediately, asking which location to use if none syncs sessions yet. See [Pi sessions](extensions/sync/README.md#pi-sessions) for requirements and limits.
- After a sync changes local files, other extensions hear which paths changed on Pi's event bus (`sync:changed`). An extension that reloads its own files declares them with `sync:handles`, so Sync asks for `/reload` only for the rest. Super Footer does this for its settings and updates immediately. See [For other extensions](extensions/sync/README.md#for-other-extensions).

### Tool sets

- Tool sets (`/toolset`) are now a separate extension (`toolsets`, package `pi-lot-pack-toolsets`). `pi-lot-pack` still includes everything. If you installed only `pi-lot-pack-permissions`, install `pi-lot-pack-toolsets` too to keep `/toolset`. Tool sets are saved in `~/.pi/agent/pi-lot-pack/toolsets.json`, and the old `permissions/state/toolsets.json` is not read. Move it there before starting Pi again to keep your tool sets.
- `pi --toolset` applies to every session this Pi opens, including earlier sessions that had another set, until you switch there. Its set resumes when the session is reopened without the flag.
- A tool set no longer turns tools off in Pi. The model does not see tools outside the set, and calls to them are refused, so none go missing after a resume, `/tree`, or switching back to `normal`. `grep`, `find` and `ls` turned on by `read-only` stay on in that session. If a session is still in a limited set when you update, switch it to `normal` and send a message first, or its tools stay off.
- `/toolset pi-only` is now `/toolset pure-pi`, and its sessions are saved in `~/.pi/agent/pure-pi-sessions/`. Earlier ones stay in `pi-only-sessions/`.

### Notifier

- pi-notifier is now Notifier, named `notifier` everywhere: command `/notifier`, skill `/skill:notifier`, events `notifier:hello`, `notifier:declare`, `notifier:notify` and `notifier:dialog`, and files `notifier.json`, `notifier-local.json`, `notifier-adapters/`, `notifier-sounds/` and `notifier.debug.log` in `~/.pi/agent/pi-lot-pack/`. The old names are not read, so extensions emitting `pi-notifier:*` must update. Until you rename your files by dropping `pi-`, notifications use defaults and your adapters are not read. If your Pi settings reference this package by path, change `extensions/pi-notifier/` to `extensions/notifier/`.
- Any extension's events can trigger notifications through an adapter JSON file written by `/skill:notifier`. `Connect your extensions` in `/notifier` lists unconnected extensions. Notifier no longer hardcodes the permission extension or subagents: `workflow-permission:*`, `permissions:ui_prompt`, `permissions:decision` and `permissionRequestSource` are no longer read, and subagent completion fires only via an adapter or the extension itself. If you installed Notifier and Permissions as separate packages, connect Permissions there too because only `pi-lot-pack` ships its adapter.
- `whenInFront` replaces `suppressWhenFocused`, `playWhenFocused` and `PI_FOCUSED`, which are not read. It says whether a sound plays and a desktop notification is shown while the Pi window is in front, and works in Ghostty.
- The variables `{toolSummary}`, `{toolNameSuffix}`, `{scopeSuffix}` and `{error}` are empty now: a notification no longer shows the text of a command or an error, which can hold a key. Use `{message}`.
- Import sounds of your own, hear an event's sound with `p`, and send notifications through Rex. Sounds play one after another, and the page says what does not work and how to fix it.
- A session without a UI, such as `pi -p` or a background subagent, sends nothing.

### Permissions

- Where Super Footer draws the footer, the permission status splits into separate modules (`status.permissions`, `status.permissions-delegate`, `status.permissions-problems`, `status.permissions-reading` and `status.permissions-sandbox`) that you place and style independently. "approve for me is deciding" is now `permissions-deciding`. A style or position on `status.permissions` applies only to the mode, so apply the same to the others to keep them together. Without Super Footer, the status stays one line.
- A permission question can be answered with a note for Pi. `tab` on **Allow once** or **Deny** opens a text box. With **Allow once**, the call runs unchanged and Pi reads the note afterward. Before, `tab` denied whatever was chosen.
- When the sandbox asks about a site, `tab` on **Allow while this command runs** or **Deny** adds a note too. Pi reads it once the command has run.
- The `Tools from extensions` row of `/permissions` now counts the same tools as its page. It shows how many tools there are, how many are set and how many are not set. A tool that you allowed before it changed counts as not set, as on its page. Earlier versions counted only the tools that had a saved rule.
- `f` on the `Tools from extensions` page shows only the tools that are not set, then only those set to allow, ask or deny. A line above the list says how many there are of each.
- A tool that you allowed before it changed now reads `not set · asks again because the tool changed` in the list, to match the count on the `/permissions` page.
- The sandbox can be used in You Shall Pass: `Use it in You Shall Pass` on the sandbox page, or `/permissions pass-sandbox`.
- A question about a sandbox-eligible command offers to turn the sandbox on for the session (or allow commands naming only allowed folders where no sandbox runs). A complex command no longer offers an exact rule that almost never matches again.
- In the sandbox, Git over SSH fails at once instead of asking about a site it cannot reach anyway.
- A `/permissions` command with an unknown option changes nothing and says so.
- Several `/permissions` commands pasted at once change nothing, and Pi asks for one command at a time. Before, several lines of `/permissions trust` were saved as one folder. If you have such a folder, remove it under `Folders Pi can work in`. A rules file that holds one is not imported.
- `bash +c '…'` is judged like `bash -c '…'`. Before, `relaxed` ran it without a question.
- A wrapper such as `time`, `nohup` or `timeout 5` with no command after it runs without a question, as it runs nothing. `env` alone still asks because it shows the environment. A wildcard among a wrapper's own words, as in `timeout -s * 5 ls`, now asks.
- Command rules typed under `Rules for commands` are parsed like the shell: quoted words stay together, and compound commands, redirections or variables are rejected. Where an allow rule has no effect (such as `git push --force`, `sudo` or `eval`), the page offers only Ask and Deny and explains why. Existing rules of that kind are marked `allow (no effect)`.
- When one of your allow rules matches a command and Pi still asks, the question states it below the reason (such as `Your rule for commands starting with "git push" is set to allow. Pi still asks you to confirm this command.`). This line is omitted when another rule of yours triggered the question. Calls refused without a question (such as in Strict) give Pi the same explanation.
- `Rules for commands` marks an allow rule `allow (asked every time it matched)` when log entries show it matched at least once yet never ran unasked. The rule's page shows allowed and asked counts plus the last command asked about.
- Builtins that only print, such as `whence` and `umask`, run without a question. In `relaxed`, more ways of giving a path to an unknown program are recognized, so more of those commands trigger a question.
- A question that ends because Pi stopped the call no longer pauses the sandbox.
- A file whose name starts with `@` or holds a Unicode space, such as `@types/global.d.ts`, now opens with `read`, `edit` and the other file tools, as in Pi 1.11.0. Before, the path was changed to the spelling earlier Pi used: such a file was not found, and `write` wrote to the other name. The file that is judged is still the file that Pi opens. Update Pi to 1.11.0 together with this package: earlier Pi changes such paths, and they are then judged as other files.
- `git push -uf`, other groups of short options with `f`, and `git push --mirror` are dangerous commands now, as `git push --force` is. They need a confirmation each time, even when a rule allows `git push`. Before, Approve for me could allow them.
- A question about a push that names its branch, such as `git push origin main`, offers a rule for that push alone instead of for every `git push`. An allow rule of this form, including one that you saved before, covers only those words. With one more word (`--delete`, `--tags`, another branch), Pi asks.
- Approve for me sends more of what it decides about: up to 16,000 characters of a command (before 2,000), and up to 8,000 of your latest message (before 1,000) and of each input of a tool from an extension (before 200). Because more is sent, Approve for me is off after the update until you agree again. Open `/permissions` and turn on `Approve for me`.
- Approve for me no longer answers for a command that is too long to send in full. Nothing is sent, and you are asked. Before, the model got only the first part.
- When you allow a blocked command that must run outside the sandbox, Pi can make the call again with its reason worded differently. Before, you were asked a second time.
- When a model reads a tool's code, a file that is not there in the folders you confirmed is reported as missing instead of refused, and a name written with another spelling, such as a straight apostrophe for a curly one, is found as with Pi's own `read`.
- Pi reads its own files without asking, in every permission mode: its documents, settings, extensions and skills, and earlier sessions in the current folder. It can also list the file names in the rest of its folder, as `ls ~/.pi/agent` does. Changing the files still asks, and so does a command that can change them, such as `npm run build` in an extension's folder. Files there that can hold a key (`models.json`, `mcp.json`), other projects' sessions and the permission log ask as before. In the macOS sandbox, a complex command that names only these files runs without a question too.
- The logins of Pi's MCP servers (`mcp-auth.json`) are blocked like `auth.json`. Before, a command could read them.
- When `PI_CODING_AGENT_DIR` sets another folder for Pi, its logins and settings there are protected like those in `~/.pi/agent`. Before, they were treated as ordinary files.
- **Always allow** on a file such as `~/.pi/agent/models.json` now offers that file alone. Before, it offered all of `~/.pi/agent`. A rule that you saved for the whole folder still applies. To remove it, open `Folders Pi can work in`.

### Super Footer

- Legacy looks are removed and modules render like `plain`. Earlier settings files load automatically without migration: `capsule` maps to `"join": "space", "fill": "soft"`, `powerline` maps to `"join": "arrow", "ends": { "outer": "flat", "inner": "arrow" }, "fill": "solid"`, and `bracket` has no replacement. Reading never rewrites the file. Saving a setting writes the current format, so synced copies change only then.
- The setting `trusted` is gone. `git.status` and `git.lines` run in every repository with repository-configured `fsmonitor`, filters, `textconv` and external diff disabled. `pr` and `runtime` run only in projects trusted with Pi's `/trust`.
- Git status is read again as soon as the repository's git folder changes, for example after `!git push`.
- The permission extension's status can be hidden, moved and ordered as any other, and Super Footer says once when another extension takes the footer's place.
- The moving border goes through the whole rainbow.
- Super Footer takes the place of Pi's footer sooner when Pi starts: it is the first extension of `pi-lot-pack`, so the others in the package no longer delay it.
- Choose how adjacent modules meet with `join` (Between modules on the browser page, with live samples). Separate options use space or signs (`│`, `›`, and more), with or without blocks. Connected options join blocks with `flat`, `round`, `slant`, `arrow`, `flame`, `pixel`, `wave` or `honeycomb` edges.
- All blocks can share one color (`fillColor`) regardless of join. A button on the Soft and Solid tiles opens fill color controls with per-module or shared colors plus saturation and lightness sliders. Adjacent blocks in one color alternate shade. Dragging a slider updates the footer live and releasing saves once.
- Block end shapes have their own setting, `ends` (Outer ends and Inner ends under Between modules). `outer` faces the screen edge and `inner` faces the middle (`flat`, `round` default, `arrow`, slanted, or `fade` `░▒▓`). Blocks now use round ends by default unless `ends` is set, including filled text blocks. Set `"ends": { "outer": "flat", "inner": "flat" }` for straight ends.
- Show sample data, beside the footer on the browser page, controls whether empty modules show faded sample data. Turning it off matches your terminal footer (`sampleData`, default `true`, page only).
- A background at the edge of the terminal (the context bar's track, a block) keeps one column clear, as many terminals stretch it over their margin.
- The context bar fills each of its 10 cells in eighths (1.25% steps) on its own track. Inside blocks, empty cells show faint `░`. On solid blocks, filled cells shift darker or lighter from the block color. On soft blocks, they keep green, yellow and red.
- The browser settings page has a refreshed Peach theme and a Page theme selector (ten themes or Auto matching Pi, without changing footer colors). Tooltips stay clear of targets and close on scroll. While Pi works, animations no longer rebuild the input border or module library on every frame. Stale row drops or removals are rejected if the row changed elsewhere. Clearing a module's settings no longer leaves empty `styles` or preset entries. On touch screens, hold briefly to drag a module or chip, while swiping scrolls.
- The browser settings page draws the footer cell by cell, matching terminals. Blocks meet cleanly without seams or steps, joins and ends align with blocks, round joins stay curved, and empty context-bar cells in blocks draw as dots.
- The browser settings page layout is redesigned. "Not shown" is now the module library listing all modules, with placed ones faded (drag them to move). Effects, blank line between rows, and padding moved under Effects beside Style. On wide windows, the bar and footer stay fixed while the library and side panel scroll independently. On short or narrow windows, the page scrolls while pinning the footer below the top bar and bringing it back into view on drag. Narrow footers center inside their frame. Sample-data modules fade instead of showing dashed outlines. Round ends are full semicircles. Help text sits in a box under each option. Clicking the active option no longer flashes previous settings. Choices change the footer or the page theme only when you click them. Before, moving the pointer over choices also changed the footer.
- On the browser settings page, a module's Block and Color are now one choice, Fill, chosen as the footer's Fill is: a tile for each, with the color settings behind the button on the tile. A module's fill applies over the footer's, and "Same as footer" follows it. Choosing a color under a fill also activates that fill. The settings file is unchanged (`block` and `color` in `styles`). A module's effects are also called "Same as footer" when they follow the footer's. Before, that choice was called "default".
- On the browser settings page, you can click, drag or remove modules and rows in the footer right after you move a color slider with the arrow keys. Before, that did nothing for half a second.
- Right-side flame, pixel, wave and honeycomb joins now render full shapes across blocks like left-side ones, instead of hiding inside a mirrored flat edge. The browser page renders all four shapes two columns wide from Nerd Font outlines, and section notes use plain page typography.
- On the browser settings page, where two modules meet with no space, a faded module (drawn from sample data, or being dragged) no longer leaves a dark band at the join: the join fades with the modules it joins.
- `/super-footer web` says that it cannot show the page in print and JSON mode. Before, it opened a page that closed with Pi at once.
- When a change on the settings page makes a text color that you picked hard to read on its background, the page asks whether to adjust the color or keep it. The settings of that module offer the same adjustment later.

### Every page and command

- In print and JSON mode (`pi -p`, `pi --mode json`), a command says its result, or why it changed nothing, on stderr. Before, it said nothing: `pi -p "/permissions"` showed no status, and `/permissions level pass` without `--yes` changed nothing without a word.
- In a list, `/` starts a search, `→` opens a row that ends in `›`, `←` goes back one page and Escape goes to the first page. Before, typing searched and Escape went back one page.
- When the sandbox setup asks which variables commands can see, `Continue` goes on to the next step. If you leave the list before that, what you selected is kept and the question is asked again.
- The pages of `/permissions` and `/toolset` open and go back faster, and Pi no longer pauses after you answer a permission question when the log is large.
- Folders and files are chosen by browsing instead of typing a path, and `New folder…` creates one.
- The sandbox runtime is 0.0.84 and `unbash` 6.0.6.
- Built and tested with Pi 1.11.0.

## 0.1.1

- The macOS sandbox lets Apple's command line tools, such as `/usr/bin/git`, keep their cache in your temporary folder. They printed "couldn't create cache file … Operation not permitted" on every call before, and nothing else in that folder can be written.
- The sandbox runtime is 0.0.83 and `unbash` 6.0.5. `node-forge` 1.4.4, which the sandbox runtime uses, fixes a security issue.
- Tested with Pi 1.7.0.

## 0.1.0

First public release: the permissions, super-footer, pi-notifier and copy-shortcut extensions, on npm as `pi-lot-pack` and as one package for each extension. pi-notifier comes with 28 sounds of its own, and each event's sound can be chosen on its settings page.
