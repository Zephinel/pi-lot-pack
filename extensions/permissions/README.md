# Permissions

**Pi asks before a tool call that no rule covers, remembers your answer for the scope you choose, keeps files with passwords and keys closed, and can run macOS commands in a sandbox so that fewer questions come.**

[How it decides](#how-it-decides) · [The settings page](#the-settings-page) · [Commands](#commands) · [Tool sets](#tool-sets) · [Files](#files) · [Every setting](../../docs/permissions/settings-page.md) · [Known limits](../../docs/permissions/limits.md)

![A permission question for git push](images/question.png)

The question offers to allow once, for this session, or always (a command in this project, any other call everywhere), or to deny. A dangerous command can be allowed once only; a change to protected configuration once or for this session. `tab` on **Allow once** or **Deny** lets you add a note for Pi. With **Allow once**, the call runs unchanged and Pi reads the note afterward. With **Deny**, the note is the reason. When the sandbox asks about a site, `tab` works the same on **Allow while this command runs** and **Deny**. Pi reads the note after the command ends. `escape` denies and stops the turn.

## Install

```bash
pi install npm:pi-lot-pack-permissions
```

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## How it decides

| Mode | A call that no rule covers |
|---|---|
| `strict` | is denied |
| `balanced` (default) | is asked about |
| `relaxed` | is asked about, except simple, non-dangerous commands inside the folders you let Pi use, which run |
| `pass` (You Shall Pass) | runs, except what your rules deny; asks you to confirm once |

In every mode but You Shall Pass:

- **Files with passwords or keys**, such as `.env` and `~/.ssh`, stay closed unless you allow one.
- **A dangerous command**, such as a recursive removal or a force push, needs a confirmation that allows it once only (denied at `strict`).
- **Protected configuration**, such as `.git/hooks` or Pi's own settings, is asked about before it is written (denied at `strict`).

Always:

- **Your rules come first.** Allow rules are read only from your own files under Pi's agent folder; a file inside a project never grants anything.
- **An allow rule that has not let a command run is marked.** Under `Rules for commands`, a rule that cannot have an effect, such as one for `git push --force`, reads `allow (no effect)`. A rule that, in the log, never let a command run without asking reads `allow (asked every time it matched)`. When one of your allow rules matches a command and Pi still asks about it, the question says so in one line below the reason.
- **Approve for me** (off by default): a model you choose answers routine questions for you, after you agree once to what is sent, with secrets hidden. It never answers about secrets or dangerous commands, and cannot change a deny.
- **The sandbox** (macOS, off by default): Pi's `bash` runs in an operating-system sandbox that limits where commands write and which sites they reach, so that ordinary commands need no question. Commands in it can change only the folders that you let Pi read and change (`/permissions trust`), `/tmp`, and the cache folders on the sandbox page; Pi tells the model these folders and the sites. While it is off, a question about a command it could run offers to turn it on for the session; on other systems, the same question offers to allow such commands for the session. You Shall Pass does not use it, unless you turn on "Use it in You Shall Pass": then commands still run in it without asking, and Pi can run one outside when it needs to.
- **A question about a complex command** (a loop, a here-document, inline code) offers no rule to remember, because a rule for the exact line would almost never match again.

The extension is a guardrail against ordinary mistakes and ordinary prompt injection, not a security boundary. What it does not do is listed in [known limits](../../docs/permissions/limits.md).

## The settings page

![The /permissions settings page](images/main-page.png)

`/permissions` opens it. Every setting, rule and recent decision is here; without a UI, `/permissions` prints the status. `enter` opens the page of a row.

| Row | What it is |
|---|---|
| **Permission mode** | How strictly Pi treats commands and tools that no rule allows ([How it decides](#how-it-decides)) |
| **Sandbox** | macOS only. Pi's `bash` runs in an operating-system sandbox, so Pi asks less |
| **Approve for me** | A model that you choose answers routine permission questions for you |
| **Folders Pi can work in** | Folders where Pi can read or change files without asking, unless other rules say no. In each folder, Pi can read and change files, only read them, or nothing (blocked) |
| **Rules for commands** | Rules that allow, ask about or deny commands, by how a command starts or for one exact command |
| **Tools from extensions** | Tools that other extensions add to Pi |
| **Passwords and keys** | Files such as `.env` and SSH keys. Built-in rules block them |
| **Recent decisions** | What was allowed or blocked in the last 7 days, and why |
| **Allowed for this session only** | What you allowed for this session only. A new session starts without these |

Every page, setting and choice: [the settings page in full](../../docs/permissions/settings-page.md).

## Commands

| Command | Effect |
|---|---|
| `/permissions level <pass\|relaxed\|balanced\|strict> [--session] [--yes]` | Change the permission mode; `pass` asks you to confirm once |
| `/permissions pass-sandbox [on\|off] [--session]` | Run commands in the sandbox in You Shall Pass, or not; without `on` or `off`, change to the other one |
| `/permissions trust [path] [--read-only]` | Let Pi work in a folder (default: the current one) without asking |
| `/permissions untrust [path]` | Remove a folder that you added with trust |
| `/permissions forget` | Remove what you allowed for this session only |
| `/permissions tools` | Rules for tools that extensions add; looking at a tool's code with a model |
| `/permissions log` | Recent decisions, and a way to stop being asked about one |
| `/permissions delegate [off]` | Approve for me. `off` turns it off; `pi --approve-for-me` also lets it answer in print, JSON and RPC mode for that run |
| `/permissions export [file]` | Save your rules to a file (default: `pi-permissions.json` in the current folder) |
| `/permissions import <file> [--yes]` | Load the rules from such a file; rules that let Pi do more than now are listed and asked about first, unless you give `--yes` |
| `/permissions help` | One page of help |

The options, and the commands that take them:

- `--session` (`level`, `pass-sandbox`): The change holds only for this session and is not saved. Without it, the change is saved for every session.
- `--read-only` (`trust`): Pi can read the folder, but cannot change anything in it.
- `--yes` (`level pass`, `import`): The change is made without confirming. Where this session cannot show a question, such as in print or JSON mode, nothing changes without it.

Another option, or one given to another command, changes nothing and says so.

## Tool sets

Choosing which tools Pi can use is the [toolsets](../toolsets/README.md) extension, installed with `pi-lot-pack` or on its own. With both installed, a read-only tool set runs commands in this extension's sandbox, a call outside the set is refused before any question, and a set's page shows what reading a tool's code found here. Tool sets only take tools away: your permission rules still decide about every call.

## The status in the footer

Pi's footer shows one line: the permission mode, then what needs your attention, such as `sandbox on`. With [Super Footer](../super-footer/README.md), each part is a module of its own, which you place and style like any other: `status.permissions` (the mode), `status.permissions-delegate`, `status.permissions-problems`, `status.permissions-reading` and `status.permissions-sandbox`; `status.permissions-deciding` shows while Approve for me takes long and no box can show it. A part with nothing to say is not shown.

## Files

Under Pi's agent folder (`~/.pi/agent` unless Pi is configured otherwise), in `pi-lot-pack/permissions/`. Change settings on `/permissions`; the files are not for editing by hand:

| File | Holds |
|---|---|
| `settings.json` | A copy of the saved settings to read. If it is changed, it is put aside and made again |
| `state/settings.json` | The saved settings: permission mode, rules, protected files, Approve for me and the sandbox. Every decision reads this file |
| `state/settings.backup.json` | The saved settings as of the last save, for recovery on `/permissions` |
| `state/grants.json` | Rules for one project or one session, and which projects were asked about |
| `state/investigations.json` | Looks at tools' code |
| `state/variables.json` | How often a command was allowed that was asked about only because of a variable |
| `logs/log.<date>.jsonl` | One line per decision, one file per day |

The pictures on this page are drawn by the extension's own views in Pi's light theme, with sample data (`scripts/readme-images.mjs`).
