# Configuration

Every extension of Pi-lot Pack keeps its files in one folder under Pi's agent folder, named after the package so that no other package's files share it:

```text
~/.pi/agent/pi-lot-pack/
├── permissions/                 the permission extension (not for editing by hand)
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
└── sync/                        the state of the last syncs, the trash, the Git cache, sessions fetched for Pi's next start and the shell's script
```

Pi's agent folder is `~/.pi/agent`, or `PI_CODING_AGENT_DIR` when it is set; every extension follows it.

| File | Written by | Edit by hand | Guide |
|---|---|---|---|
| `permissions/` | `/permissions` and the questions | No: change settings on `/permissions`; `/permissions export` and `import` move rules between computers | [Files](../extensions/permissions/README.md#files) |
| `toolsets.json` | `/toolset` | No: change tool sets on the `/toolset` page. A file that cannot be read is never written over | [Files](../extensions/toolsets/README.md#files) |
| `super-footer.json` | `/super-footer`, the browser page, `/skill:super-footer` | Yes; every key is optional, and a file that cannot be used is reported once while the last good settings stay in use | [Settings](../extensions/super-footer/README.md#settings), [every key](../extensions/super-footer/skills/super-footer/references/settings.md) |
| `super-footer-allowed.json` | The Commands page of `/super-footer` | No: a write to the settings alone cannot allow a command | [Modules of your own](../extensions/super-footer/README.md#modules-of-your-own) |
| `notifier.json` | `/notifier` | Yes | [Settings](notifier/settings.md) |
| `notifier-local.json` | `/notifier` | No: whether you saw the test notification, the extensions you marked as not needed, whether the first sound was explained, and the like. It belongs to this computer, so do not sync it | [Events of other extensions](../extensions/notifier/README.md#events-of-other-extensions) |
| `notifier-adapters/` | `/skill:notifier`, once you agree | Yes: one JSON file for each extension, read at each start and `/reload` | [Events of other extensions](../extensions/notifier/README.md#events-of-other-extensions) |
| `notifier-sounds/` | `Import a sound…` on `/notifier` | No: import and remove sounds on `/notifier`, which converts them | [Commands and the settings page](../extensions/notifier/README.md#commands-and-the-settings-page) |
| `copy-shortcut.json` | `/copy-shortcut`; the defaults at the first load | Yes | [Settings file](../extensions/copy-shortcut/README.md#settings-file) |
| `sync.json`, `sync/` | `/sync` and each sync | No: add and remove locations and items on `/sync`. They never sync | [Files](../extensions/sync/README.md#files) |

## Files kept in another folder

To keep these files the same on your computers, use the [sync extension](../extensions/sync/README.md) and its Pi-lot Pack template. `toolsets.json`, `super-footer.json`, `notifier.json` and `copy-shortcut.json` may also be symbolic links, for example into a folder you sync between computers: a save follows the link and changes its target, and the link stays. The folder `notifier-adapters/` may be a link too: the notifier only reads it.

## What a project cannot do

Rules that allow something are read only from these files in your agent folder. A file inside a project never grants a permission, and a project cannot change these settings.
