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
| [Copy Shortcut](extensions/copy-shortcut/README.md) | One shortcut copies Pi's last answer, including over SSH | `ctrl+alt+y`, `/copy-shortcut` |
| [Sync](extensions/sync/README.md) | Pi's settings and files stay the same on your computers, through a Git repository, a folder or a network folder. A session can continue on another computer | `/sync` |

## Install

```bash
pi install npm:pi-lot-pack
```

Run `/reload` in Pi afterward. `pi update` brings a newer version, and Pi shows what changed.

| To install | Run |
|---|---|
| One extension alone | `pi install npm:pi-lot-pack-<name>`. The names are `permissions`, `toolsets`, `super-footer`, `notifier`, `copy-shortcut` and `sync` |
| The newest code from GitHub | `pi install git:github.com/Zephinel/pi-lot-pack` |

- This page describes the newest code. The version on npm can be older. The [changelog](CHANGELOG.md) lists the changes of each version, including those that are not on npm yet. When npm does not find a package, it is not released yet. Install the newest code from GitHub instead.
- Install `pi-lot-pack` or single extensions, not both. With both, an extension loads twice. To switch off one extension of `pi-lot-pack`, use `pi config`.
- Version 0.2.0 needs Pi 1.11.0 or later and Node.js `>=22.19.0`. It is built and tested with Pi 1.12.0. An earlier Pi changes some file names before it opens them, so Permissions can judge a different file from the one that Pi opens. The sandbox needs macOS.

## How it works

Pi tells its extensions what happens, for example that it wants to use a tool. Each extension does one job with that and works without the others. Installed together, they also work together.

### Before Pi uses a tool

Toolsets and Permissions look at every file that Pi wants to open, every command and every tool from an extension, in this order. The first step that decides ends the check, so Pi asks you only about what nothing else decided. Each of the two also works alone. Without Toolsets there is no step 1. Without Permissions there is only step 1.

![What happens before Pi uses a tool, in five steps. 1, Tool set (needs Toolsets): a tool outside the set is blocked. 2, Rules: they allow the call, deny it, or neither. 3, Sandbox (off by default): a command that can run in it runs. 4, Approve for me (off by default): your model allows or blocks the call, or leaves it to you. 5, You: Pi asks you, and you allow or deny the call. Always allow is saved as a rule, so step 2 allows it the next time.](images/before-a-tool.webp)

| Step | What it is |
|---|---|
| **Tool set** | The tools and commands that Pi has now. A tool set only takes tools away. It allows nothing |
| **Rules** | What you allowed or denied before: commands, tools and folders. Built-in rules block files with passwords and keys. An allow rule comes only from your own settings, never from a project. For a call that no rule covers, the [permission mode](extensions/permissions/README.md#how-it-decides) decides. `balanced` (the default) continues to the next step, `relaxed` allows simple commands in the folders that you let Pi use, and `strict` denies the call |
| **Sandbox** | macOS only, off until you turn it on. It limits which folders a command can change and which sites it can reach, so that fewer commands need a question |
| **Approve for me** | Off until you turn it on. A model that you choose answers routine questions. It never answers about dangerous commands, protected configuration, files that can hold passwords, or what your rules say to ask about. After a no, Pi can still ask you |
| **You** | You allow the call once, for this session or always, or you deny it |

> **Permissions is a guardrail, not a security boundary.** It stops ordinary mistakes and ordinary prompt injection. It does not defend against code that already runs inside Pi. See the [known limits](docs/permissions/limits.md).

### When Pi asks you

When you choose **Always allow in this project**, Pi does not ask about that command there again:

![The first time, Pi wants to run npm test and no rule covers it. Permissions asks you, and Notifier, if installed, sends a notification. You choose Always allow in this project, Permissions saves it as a rule, and npm test runs. Later in the same project, your rule allows npm test, and it runs without a question.](images/asked-once.webp)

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
