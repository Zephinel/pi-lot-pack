# Configuration

Every extension of Pi-lot Pack keeps its files in one folder under Pi's agent folder, named after the package so that no other package's files share it:

```text
~/.pi/agent/pi-lot-pack/
├── permissions/                 Permissions (not for editing by hand)
├── toolsets.json                tool sets you changed or made
├── super-footer.json            Super Footer's settings
├── super-footer-allowed.json    the custom commands you allowed, kept apart from the settings
├── notifier.json                Notifier's settings
├── notifier-local.json          what Notifier knows of this computer only
├── notifier-adapters/           your adapters: which events of other extensions are notifications
├── notifier-sounds/             the sounds you imported
├── notifier.debug.log           only with "debug": true
├── copy-shortcut.json           Copy Shortcut's settings
├── sync.json                    this computer's sync locations and items
└── sync/                        the state of the last syncs, the trash, the Git cache, the token or key of a location if you gave one, and which Pi sessions came from another computer
```

One folder is beside it: `~/.pi/agent/pure-pi-sessions/`, the sessions of `/toolset pure-pi`.

Pi's agent folder is `~/.pi/agent`, or `PI_CODING_AGENT_DIR` when set. Every extension follows it.

| File | Written by | Edit by hand | Guide |
|---|---|---|---|
| `permissions/` | `/permissions` and the questions | No. Change settings in `/permissions`. Use `/permissions export` and `import` to move rules between computers | [Files](../extensions/permissions/README.md#files) |
| `toolsets.json` | `/toolset` | No. Change tool sets in `/toolset`. A file that cannot be read is never overwritten | [Files](../extensions/toolsets/README.md#files) |
| `super-footer.json` | `/super-footer`, the browser page, `/skill:super-footer` | Yes | [Files](../extensions/super-footer/README.md#files), [every key](../extensions/super-footer/skills/super-footer/references/settings.md) |
| `super-footer-allowed.json` | The Commands page of `/super-footer` | No. While `Ask before a new command runs` is on, a write to the settings alone cannot make a new command run | [Modules of your own](../extensions/super-footer/README.md#modules-of-your-own) |
| `notifier.json` | `/notifier`, and Notifier when an extension declares a new event | Yes | [Settings](notifier/settings.md) |
| `notifier-local.json` | `/notifier`, and Notifier itself | No. It belongs to this computer, so do not sync it | [Files](../extensions/notifier/README.md#files) |
| `notifier-adapters/` | `/skill:notifier`, once you agree | Yes. One JSON file per extension, read at each start and `/reload` | [Events of other extensions](../extensions/notifier/README.md#events-of-other-extensions) |
| `notifier-sounds/` | `Import a sound` in `/notifier` | No. Import and remove sounds in `/notifier`, which converts them | [The settings page](../extensions/notifier/README.md#the-settings-page) |
| `copy-shortcut.json` | `/copy-shortcut` (defaults written at first load) | Yes | [Files](../extensions/copy-shortcut/README.md#files) |
| `sync.json`, `sync/` | `/sync` and each sync | No. Add and remove locations and items in `/sync`. They never sync. Do not share `sync/`: it can hold a token or key | [Files](../extensions/sync/README.md#files) |

## Files kept in another folder

To keep these files the same on your computers, use [Sync](../extensions/sync/README.md) and its Pi-lot Pack template. `toolsets.json`, `super-footer.json`, `notifier.json` and `copy-shortcut.json` can also be symbolic links, for example into a synced folder. Saving follows the link, updates its target, and keeps the link. The folder `notifier-adapters/` can be a link too because Notifier only reads it.

## What a project cannot do

Rules that allow something are read only from these files in your agent folder. A file inside a project never grants a permission, and a project cannot change these settings.
