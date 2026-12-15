# Toolsets

**Chooses which tools and commands Pi can use: normal, read only, chat only, or a tool set of your own, switched with `/toolset` or a shortcut.**

[Install](#install) · [Commands](#commands) · [Read-only commands](#read-only-commands) · [With the permission extension](#with-the-permission-extension) · [Subagents](#subagents) · [Files](#files) · [Known limits](../../docs/permissions/limits.md#tool-sets)

A tool set only takes tools away. It allows nothing: any permission rules still decide about every call it lets through. A call to a tool outside the set, also one that another tool makes, is refused at once, and the model is told why. The model sees only the tools of the set, and each request tells it which set is in use.

## Install

```bash
pi install npm:pi-lot-pack-toolsets
```

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## Commands

| Command | What it does |
|---|---|
| `/toolset [name]` | Switch, or open the page. `ctrl+alt+t` cycles through the sets, and a set can have its own shortcut. On the page, `d` removes a tool set you made. A new set starts empty or from a preset, and one based on a preset can restore it |
| `/toolset normal` | No limit |
| `/toolset read-only` | The read tools you chose, and commands that only read. In the [permission extension](../permissions/README.md)'s sandbox, commands can also download from the internet unless the set turns that off |
| `/toolset chat-only` | No tools |
| `/toolset pure-pi` | Restarts as plain Pi in a new session: no extensions, skills or project files, and **no permission checks**. `/quit`, then `pi -c`, to return. Only in the terminal view; `ctrl+alt+t` never reaches it |
| `pi --toolset <name>` | Start with a set. It applies to every session this Pi opens, also one that had another set, until you switch there |

On a set's page, `Instructions for Pi` adds text that Pi reads while the set is in use, such as "Only describe changes. Do not make them."

The set in use is shown on the status line and comes back when the session is resumed. After a set that uses `grep`, `find` or `ls`, those tools stay on in that session, also in `normal`. A new shortcut applies after `/reload`.

## Read-only commands

- With the [permission extension](../permissions/README.md) and its sandbox mode on (macOS), a read-only set runs commands in a sandbox that blocks every write outside a temporary folder of its own, whatever the command is. Commands that can only fail there are not asked about.
- Without that sandbox, only commands known to be read-only can run, from a built-in table of programs and options; anything else is refused. The status line says that this is not fully read-only, and commands cannot reach the internet.

## With the permission extension

The two extensions work together in the same session when both are installed, in either order:

- A call outside the set is refused before the permission extension would ask about it, and a set changed while a question is open still refuses the answer.
- Read-only commands run in the permission extension's sandbox, as above.
- The permission extension's own way to ask you, `request_approval`, works in every set.
- On a set's page, `Read the code of a tool…` has a model read a tool's code, and each tool shows what was found: whether it makes changes and whether it sends data to the network. The results are the same as on `/permissions`. Without the permission extension the page does not offer this.

## Subagents

With [pi-subagents](https://www.npmjs.com/package/pi-subagents), a subagent that starts from a copy of the conversation (`context: "fork"`) keeps the tool set in use. One that starts empty has no tool set.

## Files

Under Pi's agent folder (`~/.pi/agent` unless Pi is configured otherwise):

| File | Holds |
|---|---|
| `pi-lot-pack/toolsets.json` | Tool sets you changed or made. Change them on the `/toolset` page. If the file cannot be read, the presets apply and nothing is written over it. A symbolic link (into a folder you sync, for example) stays a link |
| `pure-pi-sessions/` | The sessions of `pure-pi` |
