# Sync

**Keeps Pi's settings and files in sync across your computers via a Git repository, local or cloud-synced folder, or network folder. Single-sided changes propagate automatically, and conflicts let you choose. Pi's sessions can sync too so you can continue where you stopped on another computer.**

[Install](#install) · [Start](#start) · [How a sync decides](#how-a-sync-decides) · [Pi sessions](#pi-sessions) · [The settings page](#the-settings-page) · [Commands](#commands) · [Files](#files) · [For other extensions](#for-other-extensions) · [Limits](#limits) · [Development checks](#development-checks) · [Every step and limit](../../docs/sync/reference.md)

`sync` is a separate extension of Pi-lot Pack and depends on no other extension. It reads and writes only the items you turn on, inside Pi's agent folder (`~/.pi/agent`, `--agent-dir`, or `PI_CODING_AGENT_DIR`) or elsewhere in your home folder.

## Install

```bash
pi install npm:pi-lot-pack-sync
```

Run `/reload` in Pi afterward. Needs Pi 1.11.0 or later and Node.js `>=22.19.0`.

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## Start

1. Open `/sync` and choose where Pi's settings are kept:
   - **A Git repository**: use a private one because anyone who can read it can read your synced files. Sync detects credentials this computer can already use (your Git sign-in, SSH, and entries in `~/.ssh/config`). When none works, it helps you add a token or a repository-only key.
   - **A folder on this computer**, such as one in iCloud Drive, Dropbox or OneDrive.
   - **A network folder**: a connected share, or an SMB server found on this network.
2. Open the location, and in its `Configurations` tab choose `Add from a template` or `Add a file or folder`. There are templates for Pi's settings, for agents and extensions, and for the settings of Pi-lot Pack's extensions: [what each holds](../../docs/sync/reference.md#items).

   No template has the settings and rules of Permissions. You can add the folder `pi-lot-pack/permissions/` yourself. Its rules then decide what Pi can do on each computer where the item is on, and every computer that syncs can write to the location. Sync reminds you of this when you add the item, and a computer that joins the location keeps it off until you turn it on. To move only your rules, use `/permissions export` and `/permissions import`. Before Permissions imports a rule that lets Pi do more, it asks you.

3. On another computer, add the same location. Its items are turned on there, except items that run as code, items outside the Pi folder and the rules of Permissions, which stay off until you turn them on.
4. Check what the first sync changes with `Preview changes`, then choose `Sync now`. When the sync changes local files, run `/reload` if the result says it is needed. Super Footer reloads its settings automatically.

`Sync when Pi starts` (on by default) syncs in the background when Pi starts with a UI. To bring a change to another computer at once, run `/sync now` on the computer with the change, then on the other one.

Each kind of location, signing in, and what adding an item does: [every step](../../docs/sync/reference.md#sync-locations).

## How a sync decides

For a file that is on both sides, a sync looks at which side changed it since the last sync:

![What a sync does with a file. The same on both sides: nothing to copy. Changed only here: it is copied to the location. Changed only on the location: it is copied here, and the old file goes to the trash. Changed on both sides: you choose which copy to keep, but Pi's settings.json is combined, and Sync asks only about a field that both sides changed differently.](images/how-a-sync-decides.webp)

- A file changed on one side is copied to the other. A file changed on both sides is a question: keep the copy here, or use the one on the location. On the first sync, a file that differs counts as changed on both sides. Pi's `settings.json` from the `Pi` template is combined by field instead, and its packages one by one. Sync asks only about a field that both sides changed differently.
- A file removed on one side is removed on the other. When more than half of the synced files are gone from one side, Sync asks before removing any.
- What the sync removes or replaces on this computer goes first to the trash, `pi-lot-pack/sync/trash/`, for 30 days.
- What cannot be read is never taken as removed, and `Preview changes` writes nothing.

The order of packages, links, and the rest: [how a sync decides](../../docs/sync/reference.md#how-a-sync-decides).

## Pi sessions

Work in a project on one computer, then run `/sync continue` in Pi in the same project on another, and continue where you stopped. Sessions sync through a Git repository or a network folder.

![On computer A, Sync sends the session to the location after each turn. On computer B, /sync continue lists the sessions, and you choose one and continue. Sync on computer B then sends the session after each turn. Back on computer A, ctrl+alt+c opens the session once a sync finds the new messages.](images/two-computers.webp)

![The Sessions tab of a location: this project first, with one of its two sessions chosen](images/sessions.png)

1. On each computer, open the location in `/sync` and switch to `Sessions`. It lists local and remote sessions by project, with your current project first. Nothing syncs until you select it: check a project, open it to select individual sessions, or enable `Sync all Pi sessions` (including future projects). The row `Selected: …` below the list opens the selected sessions of all projects in one list, where you can remove some from the selection and save. Anyone who can read the location can read your sessions.
2. While Pi runs, a chosen session is sent after each turn, and once more when Pi quits.
3. On another computer, `/sync continue` fetches the project's sessions newest first, including remote sessions not yet synced here. Choose one to open it in Pi. A session that was only on the location also syncs from then on. When a sync finds newer messages from another computer, a line under the input box says so, and `ctrl+alt+c` opens that session directly.
4. `/sync session`, or `ctrl+alt+s`, adds the session you are in to the chosen ones and sends it at once. When no location syncs sessions yet, it asks once which location to use.

When both computers continued one session, both keep their messages, as two branches of the session. The details, and what does not sync: [Pi sessions](../../docs/sync/reference.md#pi-sessions).

## The settings page

![The /sync settings page, with a Git repository and a folder](images/main-page.png)

`/sync` opens it. With no location yet, it starts with adding one.

| Row | What it is |
|---|---|
| **Sync when Pi starts** | Syncs with every location in the background when Pi starts. Questions wait for `/sync` |
| **Sync locations** | One row for each location. Open it to choose what syncs with it |
| **Sync now** | Syncs with every location now |
| **Preview changes** | Shows what a sync changes in the configurations. Nothing is written, and Pi sessions are not included |
| **Add a sync location** | Adds a Git repository, a folder on this computer or a network folder |

A location has its own page, in tabs (`` ` `` goes to the next one). A tab that does not apply is not shown: only a Git repository has `Branch`, and a folder on this computer has no `Sessions`, so its page is one list.

![The Configurations tab of a Git location in /sync](images/location-page.png)

| Tab | What it has |
|---|---|
| **Branch** | Git only. Lists the repository's branches, and marks this computer's branch and the default. Press Enter to select a branch for the actions below the list. **`Sync with <branch>`** switches only this computer, from the next sync. **`New branch from <branch>…`** creates a branch and switches this computer to it. In an empty repository the row reads **`New branch…`**, and the next sync creates the branch. **`Delete <branch>…`** deletes it for every computer, but never this computer's branch or the default |
| **Configurations** | Each item (such as **settings.json**) on the location. Turn it on to sync locally, or press `d` to remove it from the location's list for every computer (files stay). Below: **Add from a template** (Pi, agents and extensions, or Pi-lot Pack) and **Add a file or folder** (in your home or Pi folder) |
| **Sessions** | A Git repository or a network folder. Which of Pi's sessions sync ([Pi sessions](#pi-sessions)) |

Under every tab:

| Row | What it is |
|---|---|
| **Sync now**, **Preview changes** | The same as on the first page, for this location only |
| **Sign in again** | For a Git repository on a server. Adds a new token or key, or uses a name from your SSH config, for example when a token expires |
| **Remove this location** | This computer stops syncing with it. The files stay |

## Commands

| Command | What it does |
|---|---|
| `/sync` | Opens [the settings page](#the-settings-page). Without a UI, says which locations this computer syncs with |
| `/sync now` | Syncs with every location, and the Pi sessions you chose, and says the result. Questions wait for `/sync` |
| `/sync session`, `ctrl+alt+s` | Adds the session you are in to the sessions chosen with each location that syncs Pi sessions, sends it now, and says the result. A session already chosen is only sent. When no location syncs Pi sessions yet, asks once which one to use |
| `/sync continue`, `ctrl+alt+c` | Fetches and lists this project's Pi sessions to continue here, including unsynced remote sessions (opening one enables syncing for it). The shortcut opens the session named below the input box, or the list when none is shown. Draft input stays intact |

## Files

Under Pi's agent folder (`~/.pi/agent` unless Pi is configured otherwise):

| File | Holds |
|---|---|
| `pi-lot-pack/sync.json` | This computer's sync settings: `Sync when Pi starts`, the locations, the items turned on here, and which of Pi's sessions sync with each location. It never syncs because how a location is reached differs from computer to computer |
| `pi-lot-pack/sync/` | The state of the last sync with each location, the trash and the Git cache. It never syncs |
| `pi-lot-pack/sync/targets/<location>/secrets/` | The token or key for that location, if you gave one. It never syncs ([sign-in](../../docs/sync/reference.md#sign-in)) |
| `pi-lot-pack/sync/sessions.json`, `pi-lot-pack/sync/arrived/` | What the last sync of sessions saw, and the session of each project that another computer continued. They never sync |
| `_sync/items.json` on the location | The list of items, shared by every computer that syncs with it |
| `_sync/sessions/` on the location | Pi's sessions, from every computer that syncs sessions with it |

## For other extensions

After each sync that changes local files (at Pi start, `/sync now`, or in `/sync`), Sync emits the changed paths on Pi's event bus with nothing to import. An extension that reloads its own files can declare them so Sync skips asking for `/reload`:

```ts
const MINE = "my-ext/settings.json"; // relative to Pi's agent folder; outside it, ~/…
const handles = () => pi.events.emit("sync:handles", { v: 1, source: "my-ext", paths: [MINE] });
pi.events.on("sync:hello", handles); // Sync says hello when it loads
handles(); // and you say it at yours: whichever loads first, the other hears
pi.events.on("sync:changed", (data) => {
  if (data?.v === 1 && Array.isArray(data.paths) && data.paths.includes(MINE)) readAgain();
});
```

`sync:changed` sends `{ v: 1, paths }` with each written or removed file listed once. A new `sync:handles` from the same `source` (lowercase letters, digits and `-`, starting with a letter or digit, up to 32 characters) replaces the previous one. Limits: up to 32 paths per extension and up to 32 extensions. Because the bus does not identify senders, this is a convenience, not a security boundary. See [`protocol.ts`](protocol.ts) for types.

Sync's status texts (`status.sync` and `status.sync-sessions` in [Super Footer](../super-footer/README.md)) show only when something needs you. Sync names them in advance on the same bus, without importing Super Footer, so you can place them before they show.

## Limits

Tested on macOS, with folders, local Git repositories, and a remote Git repository between two computers. The limits of [sync locations](../../docs/sync/reference.md#sync-locations), [Pi sessions](../../docs/sync/reference.md#pi-sessions) and [everything else](../../docs/sync/reference.md#limits).

## Development checks

From the repository root, with the Node.js of `.node-version`:

```bash
npm run bootstrap
node --no-warnings --import ./test/support/own-agent-dir.mjs --test extensions/sync/test/*.test.mjs
npm run check
```

The pictures on this page are drawn by the extension's own views in Pi's light theme, with sample data, and the diagrams by `scripts/readme-diagrams.mjs`. `scripts/readme-images.mjs` writes them all.

Part of [Pi-lot Pack](../../README.md). The [changelog](https://github.com/Zephinel/pi-lot-pack/blob/main/CHANGELOG.md) lists what changed in each version. Licensed under the [Apache License 2.0](https://github.com/Zephinel/pi-lot-pack/blob/main/LICENSE).
