# Pi-lot Pack

[![CI](https://github.com/Zephinel/pi-lot-pack/actions/workflows/ci.yml/badge.svg)](https://github.com/Zephinel/pi-lot-pack/actions/workflows/ci.yml) [![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE) [![Node >=22.19.0](https://img.shields.io/badge/node-%3E%3D22.19.0-339933.svg)](package.json) [![Pi package](https://img.shields.io/badge/pi-package-7c3aed.svg)](https://github.com/earendil-works/pi)

**Permission guardrails, tool sets, a status footer you can lay out in the browser, notifications for Pi and for any extension, a copy shortcut, and settings kept the same on your computers, for [Pi](https://github.com/earendil-works/pi), the coding agent.**

[Install](#install) · [Extensions](#extensions) · [Configuration](#configuration) · [Documentation](#documentation) · [Development](#development) · [License](#license)

![The six extensions of Pi-lot Pack in 30 seconds](images/demo.webp)

## Install

```bash
pi install npm:pi-lot-pack
```

Then `/reload` in Pi. `pi update` brings a newer version, and Pi shows what changed. From GitHub instead of npm: `pi install git:github.com/Zephinel/pi-lot-pack`. From a local checkout, `pi install /path/to/pi-lot-pack`; to try a checkout without installing it, start Pi with its entries: `pi -ne -e /path/to/pi-lot-pack/extensions/permissions/index.ts` (one `-e` per extension).

Each extension is also a package of its own, for when you want only some: `pi-lot-pack-permissions`, `pi-lot-pack-toolsets`, `pi-lot-pack-super-footer`, `pi-lot-pack-notifier`, `pi-lot-pack-copy-shortcut`, `pi-lot-pack-sync` (`pi install npm:pi-lot-pack-super-footer`). Install either `pi-lot-pack` or single ones: with both, an extension loads twice. With `pi-lot-pack` installed, `pi config` also switches each extension off and on.

Requirements: the Node.js that Pi itself needs (`>=22.19.0`). Pi provides `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui`; the package declares them as peers. Only the latest Pi is supported: the extensions are built and tested against it, and an older Pi may not load them. The sandbox is macOS only.

## Extensions

| Extension | Commands & keys | What it does |
|---|---|---|
| [`permissions`](extensions/permissions/README.md) | `/permissions` | Asks before a tool call that no rule covers, remembers your answer by scope, blocks secret files, can run macOS `bash` in a sandbox, and can let a model answer routine questions for you |
| [`toolsets`](extensions/toolsets/README.md) | `/toolset`, `ctrl+alt+t`, `pi --toolset <name>` | Chooses which tools and commands Pi can use: normal, read only, chat only or a set of your own; with the permission extension, read-only commands run in its sandbox |
| [`super-footer`](extensions/super-footer/README.md) | `/super-footer`, `/super-footer web`, `/super-footer preset <name>`, `/super-footer check`, `/skill:super-footer` | Replaces Pi's footer with rows of built-in and custom modules, many ways for modules to meet (pills, arrows and more), 17 palettes, moving effects, a status protocol for other extensions, and a live settings page in the browser |
| [`notifier`](extensions/notifier/README.md) | `/notifier`, `/notifier status\|enable\|disable\|toggle` | Desktop notifications (OSC 777 in Ghostty and Rex, `terminal-notifier`, `osascript`), sounds, terminal bells or command hooks when Pi finishes, fails, asks a question or waits on a permission question; any other extension's events become notifications through an adapter that `/skill:notifier` writes with Pi or another agent |
| [`copy-shortcut`](extensions/copy-shortcut/README.md) | `ctrl+alt+y` (default), `/copy-shortcut [shortcut]` | Copies the last assistant message, with OSC 52 over SSH and Mosh |
| [`sync`](extensions/sync/README.md) | `/sync`, `/sync now`, `/sync session`, `ctrl+alt+s` | Keeps Pi's settings and files the same on your computers through a folder or a Git repository; changes on both sides are combined or asked about, and what it removes goes to a trash for 30 days. With Pi's sessions on, `pi -c` on another computer continues where you stopped |

The extensions are independent: turning one off does not change the others. The permission extension says on Pi's event bus when it asks a question. An adapter that comes with Pi-lot Pack makes that a notification, and `/skill:notifier` writes one for any other extension.

The permission extension is a guardrail against ordinary mistakes and ordinary prompt injection, not a security boundary: it does not defend against code that already runs inside Pi's process. Its [known limits](docs/permissions/limits.md) are listed.

## Configuration

Every extension keeps its files in one folder, `~/.pi/agent/pi-lot-pack/`. Rules that allow something are read only from there, never from a project. Which file is whose, and which ones you may edit by hand: [configuration](docs/configuration.md). The `sync` extension keeps them the same on your computers.

## Documentation

| Document | What it covers |
|---|---|
| [Permissions](extensions/permissions/README.md) | Permission modes, the settings page, commands, files |
| [Toolsets](extensions/toolsets/README.md) | Presets, tool sets of your own, read-only commands, how it works with the permission extension |
| [Known limits of the permissions](docs/permissions/limits.md) | What the permission extension, the sandbox and tool sets do not do |
| [Super Footer](extensions/super-footer/README.md) | Modules, presets, custom modules, settings, the protocol for other extensions |
| [Super Footer: looks and effects](docs/super-footer/looks.md) | Every join, end, fill, color set, effect and module style |
| [Super Footer: the settings page](docs/super-footer/settings-page.md) | The page in the browser |
| [Notifier](extensions/notifier/README.md), [in full](docs/notifier/reference.md) and [its settings](docs/notifier/settings.md) | Events, other extensions, the settings page, channels, templates, sounds and the command hook |
| [Copy Shortcut](extensions/copy-shortcut/README.md) | What is copied, shortcuts, clipboard programs |
| [Sync](extensions/sync/README.md) and [every step and limit](docs/sync/reference.md) | Sync locations, signing in, templates, how a sync decides, Pi sessions, the trash, limits |
| [Configuration](docs/configuration.md) | Where each extension keeps its files |

## Development

Use the Node.js version in [`.node-version`](.node-version) for local checks; `scripts/check_node_version.mjs` checks it before the tests.

```bash
npm run bootstrap         # checks Node, runs npm ci, checks runtime dependencies
npm test                  # all tests
npm run test:permissions  # permission tests only, tool sets with the permission extension included
npm run test:dialogs      # every dialog of /permissions against changes made by another window (slow)
npm run typecheck         # TypeScript check
npm run check             # runtime dependencies, tests, typecheck, git diff --check
npm run mutation:changed  # Stryker mutation check on the changed lines of the safety core
npm run mutation          # incremental mutation run across the decision core (hours)
node scripts/readme-images.mjs  # draws the README pictures again (needs Google Chrome, img2webp and Maple Mono NF)
node scripts/packages.mjs dist  # builds the npm packages into dist/ and checks them
```

```text
extensions/        one folder per extension; shared/ holds what they share: the terminal views and the session's slots
src/permissions/   permission evaluation, rules, sandbox and storage
src/toolsets/      tool-set presets, storage and model
src/investigation/ store and folder scope for reading a tool's code
src/redact/        hides secrets in text sent to a model and in the log
test/              tests; test/permissions/corpus/ holds the expected decisions
scripts/           bootstrap, Node and dependency checks, offline evaluations, mutation testing, README pictures, npm packages
docs/              documents for users: configuration, known limits, references too long for a guide
images/            the demo at the top of this page
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request, [SECURITY.md](SECURITY.md) to report a way around the guardrails, and [CHANGELOG.md](CHANGELOG.md) for releases.

## License

Copyright 2026 Zephinel. Licensed under the [Apache License 2.0](LICENSE). The color schemes of Super Footer have their own licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
