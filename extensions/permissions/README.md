# Permissions

**Pi asks before any tool call that no rule covers, remembers your answer for the scope you choose, blocks secret files, and can sandbox macOS commands.**

[Install](#install) · [How it decides](#how-it-decides) · [Tool sets](#tool-sets) · [The status in the footer](#the-status-in-the-footer) · [The settings page](#the-settings-page) · [Commands](#commands) · [Files](#files) · [Limits](#limits) · [Development checks](#development-checks) · [Every setting](../../docs/permissions/settings-page.md)

![A permission question for git push](images/question.png)

The question offers to allow once, for this session, or always (a command in this project, any other call everywhere), or to deny. A dangerous command can be allowed once only, and a change to protected configuration once or for this session. `tab` on **Allow once** or **Deny** lets you add a note for Pi. With **Allow once**, the call runs unchanged and Pi reads the note afterward. With **Deny**, the note is the reason. When the sandbox asks about a site, `tab` works the same on **Allow until no sandbox commands are running** and **Deny**. Pi reads the note after the command ends. `escape` denies and stops the turn. In a question about a site, it denies and pauses the sandbox until your next message.

## Install

```bash
pi install npm:pi-lot-pack-permissions
```

Run `/reload` in Pi afterward. Needs Pi 1.11.0 or later and Node.js `>=22.19.0`. An earlier Pi changes some file names before it opens them, so Permissions can judge a different file from the one that Pi opens. The sandbox needs macOS.

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## How it decides

Permissions looks at each call in this order, except in the mode You Shall Pass. The first yes decides:

![Four questions in order, and the first yes decides. 1: does the call use a file with passwords or keys, a blocked folder, or something that you deny? It is blocked. 2: is it a dangerous command? Pi asks every time. 3: does it change protected configuration, or does one of your rules say ask? Pi asks you. 4: do your rules allow all of it, or is it a file tool or a known file command in folders that Pi can use? It runs. After four times no, the permission mode decides.](images/how-it-decides.webp)

| Mode | A call that no rule covers |
|---|---|
| `strict` | is denied. A call that the diagram says Pi asks about is denied too |
| `balanced` (default) | is asked about |
| `relaxed` | is asked about, except simple, non-dangerous commands inside the folders you let Pi use, which run |
| `pass` (You Shall Pass) | runs, except what your own rules deny (including blocked folders and custom password or key patterns). Asks you to confirm once |

In every mode but You Shall Pass:

- **When several of your command or tool rules match**, deny wins over ask, and ask wins over allow. It does not matter whether a rule applies to this session, this project or all projects. For folders, `blocked` wins, then `read and change`, then `read only`.
- **An allow rule for a command or a tool has limits.** It does not open a file with passwords or keys, skip the confirmation of a dangerous command, or let Pi change protected configuration without a question.
- **Files with passwords or keys**, such as `.env` and `~/.ssh`, stay blocked unless you allow one.
- **A dangerous command**, such as a recursive removal or a force push, needs a confirmation that allows it once only (denied at `strict`).
- **Protected configuration**, such as `.git/hooks` or Pi's own settings, is asked about before it is written (denied at `strict`). To run such a file, for example a script of a skill, Pi needs your answer or a rule that names the file.
- **Pi can read its own files** without asking: its documents, settings, extensions, skills, and earlier sessions in the current folder. Pi can also list file names in the rest of its folder. A command that runs in their folders and can change them, such as `npm run build`, is asked about, even when one of your rules allows it. Files there that can hold a key, such as `models.json`, are asked about too. Pi's logins stay blocked.

Always:

- **Allow rules are read only from your own files** under Pi's agent folder. A file inside a project never grants anything.
- **When one of your allow rules matches a command and Pi still asks about it**, the question says so in one line below the reason. The page marks an allow rule that [has not let a command run](../../docs/permissions/settings-page.md#rules-for-commands).
- **Approve for me** (off by default): a model you choose answers routine questions for you, after you agree once to what is sent, with secrets hidden. It never answers about secrets or dangerous commands, and cannot change a deny.
- **The sandbox** (macOS, off by default): Pi's `bash` runs in an operating-system sandbox that limits writes and reachable sites, so ordinary commands need no question ([what it allows](../../docs/permissions/settings-page.md#sandbox)). While it is off, a question about a sandbox-eligible command offers to turn it on for the session (on other systems, it offers to allow such commands for the session). You Shall Pass does not use it unless you turn on "Use it in You Shall Pass".
- **A question about a complex command** (a loop, a here-document, inline code) offers no rule to remember because a rule for that exact line almost never matches again.

## Tool sets

Choosing which tools Pi can use is the [Toolsets](../toolsets/README.md) extension, installed with `pi-lot-pack` or on its own. Your permission rules still decide about every call that a tool set lets through. What changes with both installed: [with Permissions](../toolsets/README.md#with-permissions).

## The status in the footer

Pi's footer shows one line: the permission mode, then items needing attention such as `sandbox on`. With [Super Footer](../super-footer/README.md), each part is its own module that you can place and style: `status.permissions` (mode), `status.permissions-delegate`, `status.permissions-problems`, `status.permissions-reading` and `status.permissions-sandbox`. Where Pi cannot show a dialog, such as in RPC mode, `status.permissions-deciding` says that Approve for me is deciding. Empty parts stay hidden. The browser page of Super Footer lists `-delegate`, `-problems`, `-reading` and `-sandbox` with an example before they show, so you can place them in advance.

## The settings page

![The /permissions settings page](images/main-page.png)

`/permissions` opens the settings page. Every setting, rule and recent decision is here. Without a UI, `/permissions` prints the status. Press `enter` to open a row's page.

| Row | What it is |
|---|---|
| **Permission mode** | How strictly Pi treats commands and tools that no rule allows ([How it decides](#how-it-decides)) |
| **Sandbox** | macOS only. Pi's `bash` runs in an operating-system sandbox, so Pi asks less |
| **Approve for me** | A model that you choose answers routine permission questions for you |
| **Folders Pi can work in** | Folders where Pi can read or change files without asking, unless other rules say no. In each folder, Pi can read and change files, only read them, or nothing (blocked) |
| **Rules for commands** | Rules that allow, ask about or deny commands, by how a command starts or for one exact command |
| **Tools from extensions** | Tools that other extensions add to Pi |
| **Passwords and keys** | Files such as `.env` and SSH keys. Built-in rules block them |
| **Recent decisions** | What was allowed or blocked, and why: the latest 30 decisions |
| **Allowed for this session only** | What you allowed for this session only. A new session starts without these |
| **Permission diagnostics** | Saves details of permission decisions on this computer, so that you can find out why Pi asked. Off by default |

Every page, setting and choice: [the settings page in full](../../docs/permissions/settings-page.md).

## Commands

| Command | What it does |
|---|---|
| `/permissions` | Opens [the settings page](#the-settings-page). Without a UI, prints the status |
| `/permissions level <pass\|relaxed\|balanced\|strict> [--session] [--yes]` | Change the permission mode. `pass` asks you to confirm once |
| `/permissions pass-sandbox [on\|off] [--session]` | Run commands in the sandbox in You Shall Pass, or not. Without `on` or `off`, toggles the setting |
| `/permissions trust [path] [--read-only]` | Let Pi work in a folder (default: the current one) without asking |
| `/permissions untrust [path]` | Remove a folder that you added with trust |
| `/permissions forget` | Remove what you allowed for this session only |
| `/permissions tools` | Rules for tools that extensions add, and reading a tool's code with a model |
| `/permissions log` | Recent decisions, and a way to stop being asked about one |
| `/permissions delegate [off]` | Approve for me (`off` turns it off) |
| `/permissions diagnostics [on\|off\|status\|export\|clear]` | Permission diagnostics: turn them on (after you confirm) or off, see how much is saved, copy it to a folder, or delete it |
| `/permissions export [file]` | Save your rules to a file (default: `pi-permissions.json` in the current folder) |
| `/permissions import <file> [--yes]` | Load rules from an exported file. Looser rules are listed and confirmed first unless `--yes` is given |
| `/permissions help` | One page of help |
| `pi --approve-for-me` | When Approve for me is on, it also answers in print, JSON and RPC mode, for this run only |

The options, and the commands that take them:

- `--session` (`level`, `pass-sandbox`): the change holds only for this session and is not saved. Without it, the change is saved for every session.
- `--read-only` (`trust`): Pi can read the folder, but cannot change anything in it.
- `--yes` (`level pass`, `import`): the change is made without confirming. Where this session cannot show a question, such as in print or JSON mode, nothing changes without it.

Unknown options, or options passed to a command that does not accept them, change nothing and show a warning.

## Files

Under Pi's agent folder (`~/.pi/agent` unless Pi is configured otherwise), in `pi-lot-pack/permissions/`. Change settings in `/permissions`. These files are not for editing by hand:

| File | Holds |
|---|---|
| `settings.json` | A copy of the saved settings, for you to read. If you change it, the copy is restored and your version is kept beside it |
| `state/settings.json` | The saved settings: permission mode, rules, protected files, Approve for me and the sandbox. Every decision reads this file |
| `state/settings.backup.json` | The saved settings as of the last save, for recovery in `/permissions` |
| `state/grants.json` | Rules for one project or one session, and which projects were asked about |
| `state/investigations.json` | Looks at tools' code |
| `state/variables.json` | How often a command was allowed that was asked about only because of a variable |
| `logs/log.<date>.jsonl` | One line per decision, one file per day |
| `diagnostics/`, `state/diagnostics.json` | [Permission diagnostics](../../docs/permissions/settings-page.md#permission-diagnostics), and whether they are on. Only there once you turned them on |

<!-- pin: src/permissions/storage/layout.ts#L36-L46@e7c13d8d6f1a -->

## Limits

The extension is a guardrail against ordinary mistakes and ordinary prompt injection, not a security boundary. What it does not do is listed in [known limits](../../docs/permissions/limits.md).

## Development checks

From the repository root, with the Node.js of `.node-version`:

```bash
npm run bootstrap
npm run test:permissions
npm run check
```

The pictures on this page are drawn by the extension's own views in Pi's light theme, with sample data, and the diagrams by `scripts/readme-diagrams.mjs`. `scripts/readme-images.mjs` writes them all.

Part of [Pi-lot Pack](../../README.md). The [changelog](https://github.com/Zephinel/pi-lot-pack/blob/main/CHANGELOG.md) lists what changed in each version. Licensed under the [Apache License 2.0](https://github.com/Zephinel/pi-lot-pack/blob/main/LICENSE).
