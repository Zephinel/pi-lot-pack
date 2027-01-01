# Toolsets

**Chooses which tools and commands Pi can use: normal, read only, chat only, or a tool set of your own, switched with `/toolset` or a shortcut.**

[Install](#install) · [What Pi can use](#what-pi-can-use) · [Read-only commands](#read-only-commands) · [With Permissions](#with-permissions) · [Subagents](#subagents) · [The settings page](#the-settings-page) · [Commands](#commands) · [Files](#files) · [Limits](#limits) · [Development checks](#development-checks)

A tool set only takes tools away. It allows nothing, and any permission rules still decide about every call it lets through. A call to a tool outside the set, including one that another tool makes, is refused at once, and the model is told why. The model sees only the tools of the set, and each request tells it which set is in use.

## Install

```bash
pi install npm:pi-lot-pack-toolsets
```

Run `/reload` in Pi afterward. Needs Pi 1.11.0 or later and Node.js `>=22.19.0`.

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## What Pi can use

![What each tool set leaves Pi. normal: all tools and all commands. read-only: the four tools read, grep, find and ls, and read-only commands. chat-only: no tools and no commands. A command in read-only has two ways. With the sandbox on, which needs Permissions on macOS, it runs in the sandbox and can write only to its own temporary folder. Without the sandbox, a command known to be read-only runs, and any other is blocked. A tool set only takes tools away, and any permission rules still apply.](images/what-pi-can-use.webp)

A tool set of your own has the tools and commands that you choose.

## Read-only commands

- With [Permissions](../permissions/README.md) and its sandbox on (macOS), a read-only set runs commands in a sandbox that blocks every write outside a temporary folder of its own, whatever the command is. Commands that can only fail there are not asked about. No command runs outside this sandbox, even when Pi asks for it or you listed the command as one that runs outside. A question about such a command says so.
- Without that sandbox, only commands known to be read-only can run, from a built-in table of programs and options. Anything else is refused. The status line says that this is not fully read-only, and commands cannot reach the internet.

## With Permissions

The two extensions work together in the same session when both are installed, in either order:

- A call outside the set is refused before Permissions asks about it, and changing the set while a question is open still refuses the answer.
- Read-only commands run in the sandbox of Permissions ([above](#read-only-commands)).
- The tool that Permissions adds for Pi to ask you, `request_approval`, works in every set.
- What a model found when it read a tool's code is the same on a set's page and in `/permissions`.

## Subagents

With [pi-subagents](https://www.npmjs.com/package/pi-subagents), a subagent that starts from a copy of the conversation (`context: "fork"`) keeps the tool set in use, including one chosen with `--toolset`. One that starts empty has no tool set.

## The settings page

![The /toolset page, with the tool set normal in use](images/main-page.png)

`/toolset` opens it. Choose a tool set to switch to it.

| Row | What it is |
|---|---|
| **normal** | Does not limit tools or commands |
| **read-only** | Pi can only read: 4 tools and [read-only commands](#read-only-commands) |
| **chat-only** | Pi can only reply in the chat: no tools and no commands |
| Each tool set you made, such as **review** | The number of its tools, and which commands Pi can run with it. `d` removes it |
| **pure-pi** | Restarts Pi without extensions, skills or permission checks |
| **Change a tool set** | Opens a set's own page. You can change `read-only` and `chat-only` too |
| **New tool set** | Makes one, empty or based on a preset. Its name can have letters, numbers, `-` and `_` |

A tool set has its own page:

![The page of a tool set in /toolset](images/set-page.png)

| Row | What it is |
|---|---|
| Each tool, grouped by where it comes from | A selected tool is in the set. Beside it, with Permissions: what reading its code found, such as `only reads`, `makes changes, sends data to the network` or `code not read` |
| **Commands Pi can run** | `all`, `read-only` or `none`. Enter goes to the next |
| **Internet for read-only commands** | Shown for read-only commands where Permissions has its sandbox (macOS). When on, commands can download from the sandbox's list of sites, and Pi asks about other sites. Uploads and git pushes are blocked. It works only while the sandbox is on |
| **All tools** | Every tool, including tools added later. Commands have their own row |
| **Read the code of a tool** | With Permissions: a model reads a tool's code and says whether it makes changes or sends data to the network |
| **Shortcut** | A key combination, such as `ctrl+alt+r`, that switches to the set. It applies after `/reload` |
| **Instructions for Pi** | Text that Pi reads while the set is in use |
| **Restore the preset**, or **Restore** and a preset's name for a set based on one | Shown after a change. Removes your changes to the tools and commands. The shortcut and the instructions stay |
| **Remove this tool set** | Only for a set you made. If it is in use, `normal` applies |

## Commands

| Command | What it does |
|---|---|
| `/toolset [name]` | Switch, or open [the settings page](#the-settings-page). `ctrl+alt+t` cycles through the sets, and a set can have its own shortcut |
| `/toolset normal` | No limit |
| `/toolset read-only` | `read`, `grep`, `find` and `ls`, and commands that only read. In the sandbox of [Permissions](../permissions/README.md), commands can also download from the internet unless the set turns that off |
| `/toolset chat-only` | No tools |
| `/toolset pure-pi` | Restarts as plain Pi in a new session: no extensions, skills or project files, and **no permission checks**. Run `/quit`, then `pi -c`, to return. Terminal view only. `ctrl+alt+t` never reaches it |
| `pi --toolset <name>` | Start with a set. It applies to every session this Pi opens, including one that had another set, until you switch there |

A set that limits tools or commands appears on the status line, and resumes with the session. `normal` shows nothing there. The browser page of [Super Footer](../super-footer/README.md) lists the status (`status.toolset`) even then, so you can place it in advance. After a set that uses `grep`, `find` or `ls`, those tools stay on in that session, even in `normal`. A new shortcut applies after `/reload`.

## Files

Under Pi's agent folder (`~/.pi/agent` unless Pi is configured otherwise):

| File | Holds |
|---|---|
| `pi-lot-pack/toolsets.json` | Tool sets you changed or made. Change them on the `/toolset` page. If the file cannot be read, the presets apply and nothing overwrites it. A symbolic link (into a folder you sync, for example) stays a link |
| `pure-pi-sessions/` | The sessions of `pure-pi` |

## Limits

What a tool set does not do, or does only in part: [known limits](../../docs/permissions/limits.md#tool-sets).

## Development checks

From the repository root, with the Node.js of `.node-version`:

```bash
npm run bootstrap
node --no-warnings --import ./test/support/own-agent-dir.mjs --test extensions/toolsets/test/*.test.mjs
npm run check
```

The pictures on this page are drawn by the extension's own views in Pi's light theme, with sample data, and the diagram by `scripts/readme-diagrams.mjs`. `scripts/readme-images.mjs` writes them all.

Part of [Pi-lot Pack](../../README.md). The [changelog](https://github.com/Zephinel/pi-lot-pack/blob/main/CHANGELOG.md) lists what changed in each version. Licensed under the [Apache License 2.0](https://github.com/Zephinel/pi-lot-pack/blob/main/LICENSE).
