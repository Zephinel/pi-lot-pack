# Changelog

## 0.2.1

### What changed

#### Permissions

- A command that Pi does not know now asks when one of its words is the name of a folder that you refused, such as `tar cf a.tar vault`. This also applies when a rule allows the program.
- Text for Approve for me now also hides a secret that `echo` or `printf` writes inside `$(…)`, such as `TOKEN=$(echo …)`.

#### Sync

- The template item `extensions/` now syncs all the code of each extension, without hidden files and `node_modules`. An item that you added before keeps its old file list. To change it, remove the item and add it again from the template.
- When you add the folder of Permissions, Sync says what its rules do on your other computers. A computer that joins the location keeps that item off until you turn it on.
- `All sessions of this project` now has a checkbox, as the sessions below it do.
- In a remote session, the page of the public key now says when only the remote computer has the copied key.

#### Notifier

- Each extension now brings its own adapter. Notifier and Permissions installed as single packages work together, and you do not connect them.
- `sound`, `notification` and `bell` now apply to the five built-in events too. An event with its own value keeps it. If you have `"sound": false` or `"notification": false`, these events follow it now. `"bell": true` now rings for them.
- `minDuration` does not hold back an event that another extension sends while Pi is idle.
- When the file of your own sound is missing, the first explanation of a sound now names the sound that played instead.

#### Super Footer

- With `Solid`, `context.bar` now turns to the warning or error color at the same levels as `context`.
- With `Soft`, a block keeps its own color when its text has the rainbow effect.
- `session.time` leaves out pauses of more than 30 minutes, and `cost.rate` uses this time.
- An unknown key in a row of `super-footer.json` is now reported.
- When `/skill:super-footer` asks first, Pi now says that the settings are in use after it changes them.
- The browser page shows `Space around the text` only when a block is drawn.

#### Copy Shortcut

- In a remote session, the notice now says when only the remote computer has the copied message, and why.

#### Toolsets

- `Internet for read-only commands` is no longer shown on a computer that has no sandbox.

## 0.2.0

### To update from 0.1.0

#### Permissions

- **Update Pi to 1.11.0 or later.** An earlier Pi changes some file names before it opens them, so Permissions can judge a different file from the one that Pi opens.
- **If you used Approve for me,** open `/permissions` and turn it on again. It sends more to the model now, so it is off until you agree.
- **If you ever pasted several lines of `/permissions trust` at once,** open `Folders Pi can work in` and remove the folder that holds them all. Rules with such a folder cannot be imported.

#### Permissions, Toolsets

- **If you use tool sets and installed `pi-lot-pack-permissions` alone,** install `pi-lot-pack-toolsets` too. If you list single extensions of `pi-lot-pack` in Pi's settings, add `extensions/toolsets/index.ts` to the list. Until then, no tool set limits Pi, even in a session that had one.
- **If you changed or made tool sets,** close Pi, then move `permissions/state/toolsets.json` to `toolsets.json`. Both are in `~/.pi/agent/pi-lot-pack/`, or in `pi-lot-pack/` of the folder that `PI_CODING_AGENT_DIR` sets.
- **If a tool set of yours is named `pure-pi`,** rename it in that file and in each command that starts Pi with it. With the old name, Pi starts without the limits of your set. `/toolset pure-pi` now restarts Pi without extensions.
- **If a session was in a limited tool set during the update,** start a new session to use its other tools. They stay off in the earlier one, even in `normal`.

#### Notifier

- **If you changed settings of pi-notifier,** close Pi, then rename `pi-notifier.json` to `notifier.json`. It is in `~/.pi/agent/pi-lot-pack/`, or in `pi-lot-pack/` of the folder that `PI_CODING_AGENT_DIR` sets. Until then, the default settings apply.
- **If your Pi settings name it by a path,** change `extensions/pi-notifier/` to `extensions/notifier/`.
- **If you set `suppressWhenFocused` or `playWhenFocused`,** open `/notifier` and choose under `When Pi is in front`. This works only in Ghostty outside tmux. The terminal bell and your own command now run even while Pi is in front.
- **If your titles, messages or command use `{toolName}`, `{toolNameSuffix}`, `{toolSummary}`, `{permissionScope}`, `{permissionResult}`, `{scopeSuffix}` or `{error}`,** use `{message}` instead. The others are empty now.
- **If you installed Notifier and Permissions as single packages,** open `/notifier` and connect Permissions under `Connect your extensions`. Until then, permission questions send no notification.

#### Super Footer

- **If you set `trusted`** to show `pr` or `runtime`, run Pi's `/trust` in each project that you trust, then restart Pi.

### What changed

- In a list, `/` starts a search, `→` opens a row that ends in `›`, `←` returns one page and Escape returns to the first page.
- In print and JSON mode (`pi -p`, `pi --mode json`), a command says its result, or why it changed nothing, on stderr.
- Needs Pi 1.11.0 or later. Built and tested with Pi 1.12.0.

#### Sync

- This extension is new. `/sync` keeps Pi's settings and files the same on your computers, through a Git repository, a folder or a network folder. It does nothing until you add a location.
- Pi's sessions can sync too, through a Git repository or a network folder. `/sync continue` opens a session from another computer, and `/sync session` adds the current one. See [Pi sessions](extensions/sync/README.md#pi-sessions).
- Other extensions can hear which files a sync changed. See [For other extensions](extensions/sync/README.md#for-other-extensions).

#### Toolsets

- Tool sets (`/toolset`) are now an extension of their own. `pi-lot-pack` still includes them.
- A tool set no longer turns tools off in Pi. The model does not see the tools outside the set, and calls to them are refused. No tool is missing after a resume, `/tree` or a return to `normal`.
- `pi --toolset` applies to every session that this Pi opens, until you choose another set there.
- `/toolset pi-only` is now `/toolset pure-pi`. Its sessions are in `~/.pi/agent/pure-pi-sessions/`, and earlier ones stay in `pi-only-sessions/`.

#### Permissions

- `/permissions diagnostics` saves details of permission decisions on your computer, to show why a call was asked about, allowed or denied. It is off by default, and nothing is uploaded. Some passwords and keys can remain in what is saved ([known limits](docs/permissions/limits.md#permission-diagnostics)).
- Approve for me sends up to 16,000 characters of a command (before 2,000). It sends up to 8,000 characters of your latest message (before 1,000) and of each extension tool input (before 200). It no longer answers for a command that is too long to send in full.
- `tab` on **Allow once** or **Deny** adds a note for Pi. With **Allow once**, the call still runs. Before, `tab` denied it.
- **Allow once** allows only the call that is shown. The same call made twice is asked about twice.
- `git push --mirror` and short forms of a forced push, such as `git push -uf`, need a confirmation each time, as `git push --force` does.
- A rule that allows `git push origin main` covers only those words, including a rule that you saved before. With one more word, Pi asks.
- Pi asks about more commands, such as `bash +c '…'`, and a hook or a skill's script that is named without a path. In `relaxed`, it asks about more commands that give a path to an unknown program.
- Pi reads its own documents, settings, extensions, skills and earlier sessions in the current folder without asking, in every permission mode. Changes to them still ask, and so do files that can hold a key.
- Running a script no longer asks to allow changes to that script.
- **Always allow** saves less. For a script outside your folders, it no longer lets Pi change the folder. For a file such as `~/.pi/agent/models.json`, it offers that file alone. A rule that you saved for the whole folder still applies until you remove it under `Folders Pi can work in`.
- The logins of Pi's MCP servers (`mcp-auth.json`) are blocked. A folder that `PI_CODING_AGENT_DIR` sets is protected like `~/.pi/agent`.
- The sandbox can be used in You Shall Pass, and a question about a command can offer to turn it on for the session. It uses sandbox-runtime 0.0.84, with a security release of `node-forge`.
- In the sandbox, Git over SSH fails at once instead of asking about a site, and Apple's command line tools no longer print cache errors.
- `Rules for commands` marks an allow rule that has no effect. When Pi asks although one of your rules allows the command, the question says so.
- `Tools from extensions` shows how many tools are set and not set, and `f` filters the list.
- Files such as `@types/global.d.ts`, or with a Unicode space in the name, now open with Pi's file tools.
- With Super Footer, each part of the permission status is a module that you place and style. What you set for `status.permissions` now applies only to the permission mode.
- Folders are chosen by browsing instead of typing a path. Pages open faster, and Pi no longer pauses after an answer when the log is large.

#### Notifier

- pi-notifier is now Notifier, and `notifier` is its name everywhere: `/notifier`, `/skill:notifier` and its files. The old names are not read.
- Events of any extension can send notifications. `/skill:notifier` connects an extension, and `Connect your extensions` in `/notifier` lists those that are not connected. A finished subagent sends a notification only after you connect its extension.
- A notification no longer shows the text of a command or an error, which can hold a key.
- You can import sounds, hear the sound of an event with `p`, and send notifications through Rex.
- A session without a UI, such as `pi -p` or a background subagent, sends nothing.

#### Super Footer

- Choose how modules meet (`join`), the shape of the ends (`ends`) and one color for all blocks (`fillColor`). See [looks and effects](docs/super-footer/looks.md).
- These settings replace the looks. Settings files with `capsule` or `powerline` still work, and `bracket` has no replacement. Blocks now have round ends unless you set `ends`.
- The browser settings page has a new layout, with a library of all modules, a fill for each module and themes for the page. It also lists status texts that show only now and then. See [the settings page](docs/super-footer/settings-page.md).
- When your text color is hard to read on its background, the browser page offers to adjust it.
- `git.status` and `git.lines` run in every repository, with the programs that the repository configures for git turned off. `pr` and `runtime` run only in projects that you trust with `/trust`.
- Git status is read again as soon as the repository's git folder changes, for example after `!git push`.
- The permission status can be hidden, moved and ordered as any other.
- The context bar fills in steps of 1.25%, and the moving border goes through the whole rainbow.

## 0.1.0

First public release: the permissions, super-footer, pi-notifier and copy-shortcut extensions, on npm as `pi-lot-pack` and as one package for each extension. pi-notifier comes with 28 sounds of its own, and each event's sound can be chosen on its settings page.
