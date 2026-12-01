# Configuration

Every extension of Pi-lot Pack keeps its files in one folder under Pi's agent folder, named after the package so that no other package's files share it:

```text
~/.pi/agent/pi-lot-pack/
├── permissions/                 the permission extension and tool sets (not for editing by hand)
├── super-footer.json            Super Footer's settings
├── super-footer-allowed.json    the custom commands you allowed, kept apart from the settings
├── pi-notifier.json             pi-notifier's settings
├── pi-notifier.debug.log        only with "debug": true
└── copy-shortcut.json           the copy shortcut
```

Pi's agent folder is `~/.pi/agent`, or `PI_CODING_AGENT_DIR` when it is set; every extension follows it.

| File | Written by | Edit by hand | Guide |
|---|---|---|---|
| `permissions/` | `/permissions`, `/toolset` and the questions | No: change settings on `/permissions`; `/permissions export` and `import` move rules between computers | [Files](../extensions/permissions/README.md#files) |
| `super-footer.json` | `/super-footer`, the browser page, `/skill:super-footer` | Yes; every key is optional, and a file that cannot be used is reported once while the last good settings stay in use | [Settings](../extensions/super-footer/README.md#settings), [every key](../extensions/super-footer/skills/super-footer/references/settings.md) |
| `super-footer-allowed.json` | The Commands page of `/super-footer` | No: a write to the settings alone cannot allow a command | [Modules of your own](../extensions/super-footer/README.md#modules-of-your-own) |
| `pi-notifier.json` | `/pi-notifier` | Yes | [Settings](pi-notifier/settings.md) |
| `copy-shortcut.json` | `/copy-shortcut`; the defaults at the first load | Yes | [Settings file](../extensions/copy-shortcut/README.md#settings-file) |

## Files kept in another folder

`super-footer.json`, `pi-notifier.json` and `copy-shortcut.json` may be symbolic links, for example into a folder you sync between computers: a save follows the link and changes its target, and the link stays.

## What a project cannot do

Rules that allow something are read only from these files in your agent folder. A file inside a project never grants a permission, and a project cannot change these settings.
