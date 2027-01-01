# Changelog

## 0.2.0

### What you need to do

These steps are for an update from 0.1.0. The files are in the folder `pi-lot-pack/` of Pi's agent folder, which is `~/.pi/agent` unless you set `PI_CODING_AGENT_DIR`.

Close Pi, then do what applies to you:

- **Update Pi to 1.11.0 or later.** An earlier Pi changes some file names, such as `@types/global.d.ts`, before it opens them. The file that is judged is then not the file that Pi opens.
- **If you use tool sets and installed `pi-lot-pack-permissions` alone,** install `pi-lot-pack-toolsets` too. If you listed single extensions of `pi-lot-pack` in Pi's settings, add `extensions/toolsets/index.ts` to the list. Tool sets are now an extension of their own. Without it, no tool set limits Pi, even in a session that had one.
- **If you changed or made tool sets,** move `permissions/state/toolsets.json` to `toolsets.json`. If one of them is named `pure-pi`, rename it in the file, and use the new name in each command or script that starts Pi with `--toolset pure-pi`. Pi does not find the old name and starts without the limits of your set. `/toolset pure-pi` now restarts Pi without extensions.
- **If you changed settings of pi-notifier,** rename `pi-notifier.json` to `notifier.json`. Until then, the default settings apply.
- **If your Pi settings name Notifier by a path,** change `extensions/pi-notifier/` to `extensions/notifier/`.

Start Pi again, then do what applies to you:

- **If a session was in a limited tool set during the update,** its other tools stay off, even in `normal`. Start a new session to use them.
- **If you used Approve for me,** open `/permissions` and turn it on again. It sends more to the model now, so it is off until you agree.
- **If you set `suppressWhenFocused`,** open `/notifier` and choose under `When Pi is in front`. This setting is for sounds and desktop notifications, and works only in Ghostty outside tmux. The terminal bell and your own command now run even while Pi is in front.
- **If you installed Notifier and Permissions as single packages,** open `/notifier` and connect Permissions under `Connect your extensions`. Until then, permission questions send no notification.
- **If you set `trusted` for Super Footer** to show `pr` or `runtime`, run Pi's `/trust` in each project that you trust, then restart Pi.

### New extension: sync

- `sync` (`/sync`, package `pi-lot-pack-sync`) keeps Pi's settings and files the same on your computers, through a Git repository, a folder or a network folder. It does nothing until you add a location. In Pi's `settings.json`, package order is combined too: when one computer changes the order, both computers use it.
- A location's page is in tabs: `Branch` (a Git repository), `Configurations` and `Sessions`. On `Branch`, this computer switches branches, creates a new one, or deletes one from the repository. A branch deleted on another computer is never recreated by this one.
- Pi's sessions can sync through a Git repository or a network folder. Choose them in the `Sessions` tab on each computer: all sessions, chosen projects or single sessions (the current project is first). A row below the list counts what you selected and opens it in one list, where you can change it. Sync sends a chosen session after each turn while Pi runs. `/sync continue` on another computer fetches the project's sessions and opens the one you choose, including unsynced remote sessions. When a sync finds newer messages from another computer, a hint under the input box says so, and `ctrl+alt+c` opens that session. `/sync session` (`ctrl+alt+s`) adds the current session to chosen ones and sends it immediately, asking which location to use if none syncs sessions yet. See [Pi sessions](extensions/sync/README.md#pi-sessions) for requirements and limits.
- After a sync changes local files, other extensions hear which paths changed on Pi's event bus (`sync:changed`). An extension that reloads its own files declares them with `sync:handles`, so Sync asks for `/reload` only for the rest. Super Footer does this for its settings and updates immediately. See [For other extensions](extensions/sync/README.md#for-other-extensions).

### Tool sets

- Tool sets (`/toolset`) are now a separate extension (`toolsets`, package `pi-lot-pack-toolsets`). `pi-lot-pack` still includes everything. Tool sets are saved in `~/.pi/agent/pi-lot-pack/toolsets.json`, and the old `permissions/state/toolsets.json` is not read.
- `pi --toolset` applies to every session this Pi opens, including earlier sessions that had another set, until you switch there. Its set resumes when the session is reopened without the flag.
- A tool set no longer turns tools off in Pi. The model does not see tools outside the set, and calls to them are refused, so none go missing after a resume, `/tree`, or switching back to `normal`. `grep`, `find` and `ls` turned on by `read-only` stay on in that session.
- `/toolset pi-only` is now `/toolset pure-pi`, and its sessions are saved in `~/.pi/agent/pure-pi-sessions/`. Earlier ones stay in `pi-only-sessions/`.

### Notifier

- pi-notifier is now Notifier, named `notifier` everywhere: command `/notifier`, skill `/skill:notifier`, events `notifier:hello`, `notifier:declare`, `notifier:notify` and `notifier:dialog`, and files `notifier.json`, `notifier-local.json`, `notifier-adapters/`, `notifier-sounds/` and `notifier.debug.log` in `~/.pi/agent/pi-lot-pack/`. The old names are not read.
- Any extension's events can trigger notifications through an adapter JSON file written by `/skill:notifier`. `Connect your extensions` in `/notifier` lists unconnected extensions. Notifier no longer hardcodes the permission extension or subagents: `workflow-permission:*`, `permissions:ui_prompt`, `permissions:decision` and `permissionRequestSource` are no longer read, and subagent completion fires only via an adapter or the extension itself. Only `pi-lot-pack` comes with the adapter of Permissions.
- `whenInFront` replaces `suppressWhenFocused`, `playWhenFocused` and `PI_FOCUSED`, which are not read. It says whether a sound plays and a desktop notification is shown while the Pi window is in front, and works in Ghostty.
- The variables `{toolName}`, `{toolNameSuffix}`, `{toolSummary}`, `{permissionScope}`, `{permissionResult}`, `{scopeSuffix}` and `{error}` are empty now, in titles, messages and the arguments of your command. A notification no longer shows the text of a command or an error, which can hold a key. Use `{message}` for what happened.
- Import sounds of your own, hear an event's sound with `p`, and send notifications through Rex. Sounds play one after another, and the page says what does not work and how to fix it.
- A session without a UI, such as `pi -p` or a background subagent, sends nothing.

### Permissions

- `/permissions diagnostics` saves details of permission decisions on your computer, so that you can find out why a call was asked about, allowed or denied. It is off by default. Turning it on shows what is saved and asks you to confirm. Nothing is uploaded, and no decision changes. Passwords and keys are replaced where they are recognized, but some can remain ([known limits](docs/permissions/limits.md#permission-diagnostics)). The page also counts what is saved, opens the folder, and exports a copy with checksums that you can read on another computer.
- Where Super Footer draws the footer, the permission status splits into separate modules (`status.permissions`, `status.permissions-delegate`, `status.permissions-problems`, `status.permissions-reading` and `status.permissions-sandbox`) that you place and style independently. "approve for me is deciding" is now `status.permissions-deciding`. A style or position on `status.permissions` applies only to the mode, so apply the same to the others to keep them together. Without Super Footer, the status stays one line.
- A permission question can be answered with a note for Pi. `tab` on **Allow once** or **Deny** opens a text box. With **Allow once**, the call runs unchanged and Pi reads the note afterward. Before, `tab` denied whatever was chosen.
- When the sandbox asks about a site, `tab` on **Allow until no sandbox commands are running** or **Deny** adds a note too. Pi reads it once the command has run.
- The `Tools from extensions` row of `/permissions` now counts the same tools as its page. It shows how many tools there are, how many are set and how many are not set. A tool that you allowed before it changed counts as not set, as on its page. Earlier versions counted only the tools that had a saved rule.
- `f` on the `Tools from extensions` page shows only the tools that are not set, then only those set to allow, ask or deny. A line above the list says how many there are of each.
- A tool that you allowed before it changed now reads `not set · asks again because the tool changed` in the list, to match the count on the `/permissions` page.
- The sandbox can be used in You Shall Pass: `Use it in You Shall Pass` on the sandbox page, or `/permissions pass-sandbox`.
- A question about a sandbox-eligible command offers to turn the sandbox on for the session (or allow commands naming only allowed folders where no sandbox runs). A complex command no longer offers an exact rule that almost never matches again.
- The macOS sandbox lets Apple's command line tools, such as `/usr/bin/git`, keep their cache in your temporary folder. Nothing else in that folder becomes writable. Before, they printed "couldn't create cache file … Operation not permitted" on every call.
- In the sandbox, Git over SSH fails at once instead of asking about a site it cannot reach anyway.
- A `/permissions` command with an unknown option changes nothing and says so.
- Several `/permissions` commands pasted at once change nothing, and the notice asks for one command at a time. Before, several lines of `/permissions trust` were saved as one folder. If you have such a folder, remove it under `Folders Pi can work in`. A rules file that holds one is not imported.
- `bash +c '…'` is judged like `bash -c '…'`. Before, `relaxed` ran it without a question.
- A wrapper such as `time`, `nohup` or `timeout 5` with no command after it runs without a question, as it runs nothing. `env` alone still asks because it shows the environment. A wildcard among a wrapper's own words, as in `timeout -s * 5 ls`, now asks.
- Command rules typed under `Rules for commands` are parsed like the shell: quoted words stay together, and compound commands, redirections or variables are rejected. Where an allow rule has no effect (such as `git push --force`, `sudo` or `eval`), the page offers only Ask and Deny and explains why. Existing rules of that kind are marked `allow (no effect)`.
- When one of your allow rules matches a command and Pi still asks, the question states it below the reason (such as `Your rule for commands starting with "git push" is set to allow. Pi still asks you to confirm this command.`). This line is omitted when another rule of yours triggered the question. Calls refused without a question (such as in Strict) give Pi the same explanation.
- `Rules for commands` marks an allow rule `allow (asked every time it matched)` when log entries show it matched at least once yet never ran unasked. The rule's page shows allowed and asked counts plus the last command asked about.
- Builtins that only print, such as `whence` and `umask`, run without a question. In `relaxed`, more ways of giving a path to an unknown program are recognized, so more of those commands trigger a question.
- A question that ends because Pi stopped the call no longer pauses the sandbox.
- A file whose name starts with `@` or holds a Unicode space, such as `@types/global.d.ts`, now opens with `read`, `edit` and the other file tools, as in Pi 1.11.0. Before, the path was changed to the spelling earlier Pi used: such a file was not found, and `write` wrote to the other name. The file that is judged is still the file that Pi opens.
- `git push -uf`, other groups of short options with `f`, and `git push --mirror` are dangerous commands now, as `git push --force` is. They need a confirmation each time, even when a rule allows `git push`. Before, Approve for me could allow them.
- A question about a push that names its branch, such as `git push origin main`, offers a rule for that push alone instead of for every `git push`. An allow rule of this form, including one that you saved before, covers only those words. With one more word (`--delete`, `--tags`, another branch), Pi asks.
- Approve for me sends more context: up to 16,000 characters of a command (before 2,000). It also sends up to 8,000 characters of your latest message (before 1,000) and of each extension tool input (before 200).
- Approve for me no longer answers for a command that is too long to send in full. Nothing is sent, and you are asked. Before, the model got only the first part.
- Running a script no longer asks to allow changes to it, for example when Pi runs a script that comes with a skill. A rule that allows `python3` now also lets it run a script in a folder where Pi can only read. With the sandbox on, a command that only possibly changes a protected file, such as `git add .agents/skills/x/SKILL.md`, still asks, but it stays in the sandbox, which blocks such a change. Before, it ran outside the sandbox. **Always allow in this project** ends the question for that file.
- A question no longer says more than is known. When it is not clear what a program or a tool does with a file, the question says that the file is possibly changed. Before, it said that the file is changed, even when the program only reads it. `ls` outside the folders that you let Pi use is said to read file names. Commands such as `curl` and `npm install` are said to be able to use the network.
- A command that runs scripts from two folders offers one answer for both, **Always allow scripts from these folders in this project**, and saves both. Before, the answer was listed twice and saved the first folder only.
- When you choose to let a model read a tool's code, the question about that comes next. Before, other questions that were waiting came first. The question also closes when Pi stops.
- `touch -r FILE` counts FILE as read, not as changed, so a hook or a file in a folder where Pi can only read no longer asks. `touch --reference=FILE` is now checked the same way. Before, that file was not checked.
- For a script outside the folders that Pi can change, **Always allow** now saves the script and lets Pi read the folder. Before, it also let Pi change files in the folder. Another script in that folder is asked about separately, including at `relaxed`.
- Pi now asks before it runs a hook or a script of a skill that is named without a path, such as `cd .git/hooks && bash pre-commit`. Before, the `relaxed` level and the sandbox let it run.
- The sandbox now also protects a folder that is protected itself, such as `/work/tool/.pi`, when a rule lets Pi change files there.
- With the sandbox on, **Allow changes to this file for this session** now works each time for files in `.agents/skills` and `.pi`. Before, the first change worked, and later changes failed. A command that only possibly changes the file, such as `git add`, runs in the sandbox without a question.
- **Allow once** runs only the tool call shown. If Pi asks to run the same call twice, you can allow or deny each one. A rule you save still applies to later calls it covers. Approve for me checks again when the call, its tool, its resolved paths, or where it runs changes. The temporary site option now says how long other sandbox commands can use the same site.
- If a rule decides a call while Pi is waiting to ask you, Pi is told to make the call again, or why the call is blocked. Allowing two identical calls once each lets Pi retry both. A question that Pi stops or cannot show keeps your earlier answer. If you deny a call or close its question, your earlier answers that allowed it and were not used no longer count.
- In a read-only tool set with the sandbox on, a question about running a command outside the sandbox now states that it stays in the sandbox and cannot change your files. Before, the question said that it runs outside, but it did not.
- When you allow a blocked command that must run outside the sandbox, Pi can make the call again with its reason worded differently. Before, you were asked a second time.
- When a model reads a tool's code, a file that is missing from the folders you confirmed is reported as missing instead of refused. A name in another spelling, such as a straight apostrophe for a curly one, is found as with Pi's own `read`.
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
- On the browser settings page, a module's Block and Color are now one choice, Fill. It works like the footer's Fill, with a tile for each option and color settings behind the tile button. A module's fill applies over the footer's, and "Same as footer" follows it. Choosing a color under a fill also activates that fill. The settings file is unchanged (`block` and `color` in `styles`). A module's effects are also called "Same as footer" when they follow the footer's. Before, that choice was called "default".
- On the browser settings page, you can click, drag or remove modules and rows in the footer right after you move a color slider with the arrow keys. Before, that did nothing for half a second.
- Right-side flame, pixel, wave and honeycomb joins now render full shapes across blocks like left-side ones, instead of hiding inside a mirrored flat edge. The browser page renders all four shapes two columns wide from Nerd Font outlines, and section notes use plain page typography.
- On the browser settings page, a faded module (drawn from sample data or being dragged) no longer leaves a dark band where it meets another module without space. The join now fades with both modules.
- The browser settings page lists status texts that show only now and then, such as `status.toolset` while the tool set is `normal`. They are drawn from an example, faded, so you can place and style them before they show. Toolsets, Permissions and Sync name theirs in advance, and any extension can (`super-footer:status`, see [the protocol](extensions/super-footer/skills/super-footer/references/protocol.md#a-status-that-shows-only-now-and-then)). The footer in the terminal still shows them only when there is something to say.
- On the browser settings page, the tooltip of a module in a row with nothing to show says so. Before, it said that there was no room for it at this width.
- `/super-footer web` says that it cannot show the page in print and JSON mode. Before, it opened a page that closed with Pi at once.
- When a settings change makes your chosen text color hard to read on its background, the page asks whether to adjust or keep it. The settings of that module offer the same adjustment later.

### Every page and command

- In print and JSON mode (`pi -p`, `pi --mode json`), a command says its result, or why it changed nothing, on stderr. Before, it said nothing: `pi -p "/permissions"` showed no status, and `/permissions level pass` without `--yes` changed nothing without a word.
- In a list, `/` starts a search, `→` opens a row that ends in `›`, `←` returns one page and Escape returns to the first page. Before, typing searched and Escape returned one page.
- When the sandbox setup asks which variables commands can see, `Continue` moves to the next step. If you leave the list before that, what you selected is kept and the question is asked again.
- The pages of `/permissions` and `/toolset` open and return faster, and Pi no longer pauses after you answer a permission question when the log is large.
- Folders and files are chosen by browsing instead of typing a path, and `New folder…` creates one.
- The sandbox runtime is 0.0.84 and `unbash` 6.0.6. `node-forge` 1.5.0, which the sandbox runtime uses for its certificates, is a security release.
- Built and tested with Pi 1.12.0.

## 0.1.0

First public release: the permissions, super-footer, pi-notifier and copy-shortcut extensions, on npm as `pi-lot-pack` and as one package for each extension. pi-notifier comes with 28 sounds of its own, and each event's sound can be chosen on its settings page.
