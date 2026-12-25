# Pi-lot Pack

[![npm](https://img.shields.io/npm/v/pi-lot-pack?label=npm)](https://www.npmjs.com/package/pi-lot-pack) [![CI](https://github.com/Zephinel/pi-lot-pack/actions/workflows/ci.yml/badge.svg)](https://github.com/Zephinel/pi-lot-pack/actions/workflows/ci.yml) [![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE) [![Node >=22.19.0](https://img.shields.io/badge/node-%3E%3D22.19.0-339933.svg)](package.json)

**Six extensions for [Pi](https://github.com/earendil-works/pi), the coding agent for your terminal: permission questions that remember your answer, tool sets, a footer of your own, notifications, a copy shortcut, and sync between your computers.**

[Extensions](#extensions) · [Install](#install) · [How it works](#how-it-works) · [Configuration](#configuration) · [More](#more) · [License](#license)

![The six extensions of Pi-lot Pack in 30 seconds](images/demo.webp)

## Extensions

Each name links to the extension's guide, which has every command and setting.

| Extension | What it does | Use it with |
|---|---|---|
| [Permissions](extensions/permissions/README.md) | Pi asks before a tool call that no rule covers, and your answer is remembered. Files with passwords and keys stay blocked | `/permissions` |
| [Toolsets](extensions/toolsets/README.md) | You choose which tools and commands Pi can use: normal, read only, chat only, or a set of your own | `/toolset`, `ctrl+alt+t` |
| [Super Footer](extensions/super-footer/README.md) | Pi's footer becomes rows of modules that you arrange, with color sets and animations, in Pi or in the browser | `/super-footer` |
| [Notifier](extensions/notifier/README.md) | A desktop notification, a sound or a terminal bell tells you when Pi finishes, stops with an error or asks you something | `/notifier` |
| [Copy Shortcut](extensions/copy-shortcut/README.md) | One shortcut copies Pi's last answer, including over SSH | `ctrl+alt+y` |
| [Sync](extensions/sync/README.md) | Pi's settings and files stay the same on your computers, through a Git repository or a folder. A session can continue on another computer | `/sync` |

## Install

```bash
pi install npm:pi-lot-pack
```

Then run `/reload` in Pi. `pi update` brings a newer version, and Pi shows what changed.

| To install | Run |
|---|---|
| One extension alone | `pi install npm:pi-lot-pack-<name>`. The names are `permissions`, `toolsets`, `super-footer`, `notifier`, `copy-shortcut` and `sync` |
| The newest code from GitHub | `pi install git:github.com/Zephinel/pi-lot-pack` |

- This page describes the newest code. The version on npm can be older. The [changelog](CHANGELOG.md) lists what npm does not have yet under Unreleased. When npm does not find a package, it is not released yet. Install the newest code from GitHub instead.
- Install `pi-lot-pack` or single extensions, not both. With both, an extension loads twice. To switch off one extension of `pi-lot-pack`, use `pi config`.
- You need the latest Pi and the Node.js that Pi itself needs (`>=22.19.0`). Older Pi releases possibly fail to load the extensions. The sandbox needs macOS.

## How it works

Pi tells its extensions what happens, for example that it wants to use a tool. Each extension does one job with that and works without the others. Installed together, they also work together.

### Before Pi uses a tool

Toolsets and Permissions look at every file that Pi wants to open, every command and every tool from an extension, in this order. The first step that decides ends the check, so Pi asks you only about what nothing else decided.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 380}}}%%
flowchart TD
    accTitle: What happens before Pi uses a tool
    call(["Pi wants to use a tool"]) --> set["<b>Tool set</b><br>Is the tool in it?"]
    set -- yes --> rules["<b>Rules</b><br>Do they allow or deny it?"]
    set -- no --> blocked(["Blocked. Pi is told why"])
    rules -- allow --> runs(["The tool runs"])
    rules -- deny --> blocked
    rules -- neither --> box["<b>Sandbox</b><br>Can the command run in it?"]
    box -- yes --> runs
    box -- no --> model["<b>Approve for me</b><br>Does your model allow it?"]
    model -- yes --> runs
    model -- no --> blocked
    model -- "off, or no answer" --> you["<b>You</b><br>Pi asks you"]
    you -- allow --> runs
    you -- deny --> blocked
    you -. "remembered as a rule" .-> rules
```

| Step | What it is |
|---|---|
| **Tool set** | The tools and commands that Pi has now. A tool set only takes tools away. It allows nothing |
| **Rules** | What you allowed or denied before: commands, tools and folders. Built-in rules block files with passwords and keys. An allow rule comes only from your own settings, never from a project. For a call that no rule covers, the [permission mode](extensions/permissions/README.md#how-it-decides) decides: `balanced`, the default, goes on to the next step, `relaxed` also allows simple commands in your folders, and `strict` denies the call |
| **Sandbox** | macOS only, off until you turn it on. It limits which folders a command can change and which sites it can reach, so that fewer commands need a question |
| **Approve for me** | Off until you turn it on. A model that you choose answers routine questions. It never answers about dangerous commands, protected configuration, files that can hold passwords, or what your rules say to ask about. After a no, Pi can still ask you |
| **You** | You allow the call once, for this session or always, or you deny it |

> **Permissions is a guardrail, not a security boundary.** It stops ordinary mistakes and ordinary prompt injection. It does not defend against code that already runs inside Pi. See the [known limits](docs/permissions/limits.md).

### When Pi asks you

When you choose **Always allow in this project**, Pi does not ask about that command there again:

```mermaid
%%{init: {"sequence": {"mirrorActors": false}}}%%
sequenceDiagram
    accTitle: Pi asks you once, and not the next time
    actor You
    participant Notifier
    participant Permissions
    participant Pi
    Pi->>Permissions: npm test
    Note over Permissions: No rule covers it
    Permissions-)Notifier: A question waits
    Notifier-)You: Sound and notification
    Permissions->>You: Pi wants to run npm test
    You->>Permissions: Always allow in this project
    Note over Permissions: Saves the rule
    Permissions->>Pi: Allowed
    Note over You,Pi: Later, in the same project
    Pi->>Permissions: npm test
    Permissions->>Pi: Allowed, without a question
```

The extensions do not depend on each other. Permissions says on Pi's event bus that a question waits. Notifier has a small file for each extension, an **adapter**, that says which of its events are which notifications. `/skill:notifier` writes an adapter for any other extension. In the same way, Super Footer shows the status of other extensions, and reads its settings again after Sync changed them.

### Between your computers

Sync compares each file on this computer, on the sync location, and as the last sync left it. A change on one side is copied to the other. When both sides changed, you choose. The guide shows [how a sync decides](extensions/sync/README.md#how-a-sync-decides) and [how a session continues on another computer](extensions/sync/README.md#pi-sessions).

## Configuration

Every extension keeps its files in `~/.pi/agent/pi-lot-pack/`. [Configuration](docs/configuration.md) says which file belongs to which extension, and which ones you can edit.

In print and JSON mode (`pi -p`, `pi --mode json`), a command writes what it says to stderr. stdout holds only the model's answer or the JSON lines.

## More

- [CHANGELOG.md](CHANGELOG.md): what changed in each version.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to run a checkout, where the code is, and the checks for a pull request.
- [SECURITY.md](SECURITY.md): how to report a way around the guardrails.

## License

Copyright 2026 Zephinel. Licensed under the [Apache License 2.0](LICENSE). The color schemes of Super Footer have their own licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
