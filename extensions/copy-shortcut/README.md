# Copy Shortcut

**Copies the last assistant message to the clipboard with a shortcut (`ctrl+alt+y` by default). `/copy-shortcut` changes the shortcut and refuses one that Pi keeps for itself.**

[Install](#install) · [What it copies](#what-it-copies) · [Supported shortcuts](#supported-shortcuts) · [Clipboard programs and remote sessions](#clipboard-programs-and-remote-sessions) · [Commands](#commands) · [Files](#files) · [Limits](#limits) · [Development checks](#development-checks)

`copy-shortcut` is a separate extension of Pi-lot Pack, not part of [Permissions](../permissions/README.md). It only registers the shortcut and copies. Turning it off, or a failure in it, never affects permission decisions.

## Install

```bash
pi install npm:pi-lot-pack-copy-shortcut
```

Run `/reload` in Pi afterward. Needs Pi 1.11.0 or later and Node.js `>=22.19.0`.

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## What it copies

- **Text first**: much like Pi's own `/copy`, it copies the text blocks of the latest assistant message on the current branch that has text. Later messages with only thinking or tool calls are passed over.
- **Without text**: when no assistant message on the branch has text, it copies `thinking` and `[Tool: <name> <json-args>]` of the latest one that has them.

## Supported shortcuts

- **Form**: one or more modifiers (`ctrl`, `alt`, `shift`, `super`, with aliases `control`, `option`, `cmd`, `command` normalized to `ctrl+alt+shift+super+<key>`) and one key.
- **Character keys**: letters, digits and ASCII punctuation except `"` and `+` (such as `ctrl+alt+y`).
- **Special keys**: `enter`, `return`, `space`, `tab`, `backspace`, `delete`, `insert`, `clear` (only `ctrl+clear` or `shift+clear`), `up`, `down`, `left`, `right`, `home`, `end`, `pageup`, `pagedown`.
- **Refused**:
  - Function keys (`f1`–`f12`), `meta`, and `escape` with modifiers.
  - A shortcut that Pi keeps for itself (`PI_RESERVED`, such as `app.interrupt`, `app.clear`, `tui.select.confirm`): the notice says it is already one of Pi's keys and nothing changed. Pi does not load such a shortcut.

## Clipboard programs and remote sessions

| Where | Tried in this order |
|---|---|
| macOS | `pbcopy` |
| Windows | `clip` |
| Linux / Android | `termux-clipboard-set` (Termux) → `wl-copy` (Wayland) → `xclip -selection clipboard` → `xsel --clipboard --input` |
| A remote session (`SSH_CONNECTION` / `SSH_CLIENT` / `MOSH_CONNECTION`), or when the local programs fail | The OSC 52 terminal clipboard sequence, in addition or instead (at most 100,000 bytes encoded) |

One copy can take up to 5,000 ms in total, and each program gets the remaining time. A new copy, or the end of the session (`session_shutdown`), stops the copy before it at once.

## Commands

| Command | What it does |
|---|---|
| `/copy-shortcut` | Opens an input that names the current shortcut. Without a UI, says the shortcut in use |
| `/copy-shortcut <shortcut>` (such as `/copy-shortcut ctrl+shift+k`) | Checks and saves it directly, with no input |

A new shortcut applies after `/reload`.

## Files

Under Pi's agent folder (`~/.pi/agent` unless Pi is configured otherwise):

| File | Holds |
|---|---|
| `pi-lot-pack/copy-shortcut.json` | The shortcut, and what the notices say |

When the file is not there at the first load, and is not a dangling symbolic link, the defaults are written. When it is a symbolic link (into a folder you sync, for example), a change of the shortcut updates the target and keeps the link.

The defaults:

```json
{
  "shortcut": "ctrl+alt+y",
  "successMessage": "Copied Pi's last message to the clipboard.",
  "emptyMessage": "No messages from Pi to copy yet."
}
```

When the file has a shortcut that is not supported, the start says `"The saved copy shortcut is not supported, so ctrl+alt+y is used instead."` and `ctrl+alt+y` is used.

## Limits

- When neither a clipboard program nor the terminal's own clipboard (OSC 52) can copy, the notice is always `"Pi's last message was not copied to the clipboard."`: no cause is guessed, and no command or system error is shown. A terminal that does not support OSC 52 does not say so, and the notice then says that the message was copied.
- The terminal's own clipboard (OSC 52) takes at most 100,000 bytes encoded (about 75,000 bytes of text). A longer text is not sent to it. In a remote session where only a clipboard program of the remote computer took the message, the notice says `"Copied on the remote computer only."` and the reason.
- Function keys and the keys that Pi keeps for itself cannot be the shortcut ([supported shortcuts](#supported-shortcuts)).

## Development checks

From the repository root, with the Node.js of `.node-version`:

```bash
npm run bootstrap
node --no-warnings --import ./test/support/own-agent-dir.mjs --test extensions/copy-shortcut/test/*.test.mjs test/copy-shortcut-key-contract.test.mjs
npm run check
```

Part of [Pi-lot Pack](../../README.md). The [changelog](https://github.com/Zephinel/pi-lot-pack/blob/main/CHANGELOG.md) lists what changed in each version. Licensed under the [Apache License 2.0](https://github.com/Zephinel/pi-lot-pack/blob/main/LICENSE).
