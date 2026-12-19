# Sync

**Keeps Pi's settings and files the same on your computers, through a Git repository, a folder on this computer (for example, one that a cloud drive syncs) or a network folder. A change on one side goes to the other; a change on both sides is your choice. Pi's sessions can sync too, so that `pi -c` on another computer continues where you stopped.**

[Install](#install) · [Start](#start) · [How a sync decides](#how-a-sync-decides) · [Pi sessions](#pi-sessions) · [The settings page](#the-settings-page) · [Commands](#commands) · [Files](#files) · [For other extensions](#for-other-extensions) · [Limits](#limits) · [Development checks](#development-checks) · [Every step and limit](../../docs/sync/reference.md)

`sync` is a separate extension of Pi-lot Pack and depends on no other extension. It reads and writes only the items you turn on: files and folders in Pi's agent folder (`~/.pi/agent`, or the folder `--agent-dir` or `PI_CODING_AGENT_DIR` names), or anywhere else in your home folder.

## Install

```bash
pi install npm:pi-lot-pack-sync
```

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## Start

1. Open `/sync` and choose where Pi's settings are kept:
   - **A Git repository**: use a private one, as anyone who can read it can read the files you sync. Pi finds a way to it that this computer can already use (your Git sign-in, SSH, the names in `~/.ssh/config`); when none works, it helps you add a token or a key for this repository only.
   - **A folder on this computer**, such as one in iCloud Drive, Dropbox or OneDrive.
   - **A network folder**: a connected share, or an SMB server found on this network.
2. Open the location and choose `Add from a template` or `Add a file or folder`. There are templates for Pi's settings, for agents and extensions, and for the settings of Pi-lot Pack's extensions: [what each holds](../../docs/sync/reference.md#items).

   No template has the settings and rules of Permissions. Permissions saves and checks them itself and does not use a copy that a sync writes. Also, every computer that syncs can write to a sync location, and a rule from there could let Pi do more on this computer. To move your rules to another computer, use `/permissions export` and `/permissions import`. Before Permissions adds a rule that lets Pi do more, it asks you.

3. On another computer, add the same location. Its items are turned on there, except items that run as code and items outside the Pi folder, which stay off until you turn them on.
4. See what the first sync would change with `Preview changes`, then choose `Sync now`. When the sync changed files here, run `/reload`; the result says when it is needed. Super Footer reads its settings again by itself.

`Sync when Pi starts` (on by default) syncs in the background when Pi starts with a screen. To bring a change to another computer at once, run `/sync now` on the computer with the change, then on the other one.

Each kind of location, signing in, and what adding an item does: [every step](../../docs/sync/reference.md#sync-locations).

## How a sync decides

- A file changed on one side is copied to the other. A file changed on both sides is a question: keep the copy here, or use the one on the location. Pi's `settings.json` is combined by field instead, and its packages one by one.
- A file removed on one side is removed on the other. When more than half of the synced files are gone from one side, the sync asks before it removes any.
- What the sync removes or replaces on this computer goes first to the trash, `pi-lot-pack/sync/trash/`, for 30 days.
- What cannot be read is never taken as removed, and `Preview changes` writes nothing.

The order of packages, links, and the rest: [how a sync decides](../../docs/sync/reference.md#how-a-sync-decides).

## Pi sessions

Work in a project on one computer, then run `pi -c` in the same project on another, and Pi continues where you stopped. The sessions go through a Git repository or a network folder.

1. On each computer, open the location in `/sync` and turn on `Pi sessions` (off by default). Anyone who can read the location can read what is in your sessions.
2. The same page adds a `pi` function to your zsh or bash settings: with `-c` or `-r`, it first fetches the sessions of the folder you are in. Open a new terminal before you use it.
3. While Pi runs, the session is sent after each turn, and once more when Pi quits.
4. The `Pi sessions` row then opens the list of sessions, on this computer and on the location, by project. All of them sync at first, also those of projects you start later. Choose some projects, or single sessions in a project, instead; your current project and session are marked. A session not chosen is neither sent nor fetched.
5. `/sync session`, or `ctrl+alt+s`, adds the session you are in to the chosen ones and sends it at once.

When both computers continued one session, both keep their messages, as two branches of the session. The details, and what does not sync: [Pi sessions](../../docs/sync/reference.md#pi-sessions).

## The settings page

![The /sync settings page, with a Git repository and a folder](images/main-page.png)

`/sync` opens it. With no location yet, it starts with adding one.

| Row | What it is |
|---|---|
| **Sync when Pi starts** | Syncs with every location in the background when Pi starts. Questions wait for `/sync` |
| **Sync locations** | One row for each location. Open it to choose what syncs with it |
| **Sync now** | Syncs with every location now |
| **Preview changes** | Shows what a sync changes. Nothing is written |
| **Add a sync location** | Adds a Git repository, a folder on this computer or a network folder |

A location has its own page:

![The page of a Git location in /sync](images/location-page.png)

| Row | What it is |
|---|---|
| **Branch** | Git only. The branch to sync with. The first sync with another branch compares both sides again |
| Each item, such as **settings.json** | A file or folder on the location. When it is on, it syncs on this computer. `d` removes it from the location's list, for every computer; the files stay |
| **Pi sessions** | For a Git repository or a network folder. Which of Pi's sessions sync ([Pi sessions](#pi-sessions)) |
| **Sync now**, **Preview changes** | The same as on the first page, for this location only. Shown once it has an item |
| **Add from a template** | Adds items for Pi's settings, for agents and extensions, or for Pi-lot Pack |
| **Add a file or folder** | Adds any file or folder in your home folder or in the Pi folder |
| **Sign in again** | For a Git repository on a server. Adds a new token or key, or uses a name from your SSH config, for example when a token expires |
| **Remove this location** | This computer stops syncing with it. The files stay |

## Commands

| Command | What it does |
|---|---|
| `/sync` | Opens [the settings page](#the-settings-page). Without a UI, says which locations this computer syncs with |
| `/sync now` | Syncs with every location, and Pi's sessions where you turned them on, and says the result. Questions wait for `/sync` |
| `/sync session`, `ctrl+alt+s` | Adds the session you are in to the sessions chosen with each location that syncs Pi sessions, sends it now, and says the result. A session already chosen is only sent |

## Files

Under Pi's agent folder (`~/.pi/agent` unless Pi is configured otherwise):

| File | Holds |
|---|---|
| `pi-lot-pack/sync.json` | This computer's sync settings: `Sync when Pi starts`, the locations, the items turned on here, and which of Pi's sessions sync with each location. It never syncs, because how a location is reached differs from computer to computer |
| `pi-lot-pack/sync/` | The state of the last sync with each location, the trash and the Git cache. It never syncs |
| `pi-lot-pack/sync/targets/<location>/secrets/` | The token or key for that location, if you gave one. It never syncs ([sign-in](../../docs/sync/reference.md#sign-in)) |
| `pi-lot-pack/sync/sessions.json`, `pi-lot-pack/sync/staging/` | What the last sync of sessions saw, and the sessions fetched for Pi's next start. They never sync |
| `pi-lot-pack/sync/bin/pi-sessions` | The script that the shell's `pi` runs before Pi starts, written when Pi starts while a location syncs sessions. It never syncs |
| `_sync/items.json` on the location | The list of items, shared by every computer that syncs with it |
| `_sync/sessions/` on the location | Pi's sessions, from every computer that syncs sessions with it |

## For other extensions

After each sync that changed files here, at Pi's start, with `/sync now` or on the `/sync` page, Sync says which ones
on Pi's event bus; there is nothing to import. An extension whose files Sync writes can read them again at once, and say
so, so that Sync does not ask for `/reload` for them:

```ts
const MINE = "my-ext/settings.json"; // relative to Pi's agent folder; outside it, ~/…
const handles = () => pi.events.emit("sync:handles", { v: 1, source: "my-ext", paths: [MINE] });
pi.events.on("sync:hello", handles); // Sync says hello when it loads
handles(); // and you say it at yours: whichever loads first, the other hears
pi.events.on("sync:changed", (data) => {
  if (data?.v === 1 && Array.isArray(data.paths) && data.paths.includes(MINE)) readAgain();
});
```

`sync:changed` is `{ v: 1, paths }`: each file written or removed on this computer, once. A new `sync:handles` from the
same `source` (lowercase letters, digits and `-`, starting with a letter or digit, at most 32 characters) takes the
place of the last; up to 32 paths each, from up to 32 extensions. The bus does not say who sent a message: this is a convenience, not a security boundary. The types are in
[`protocol.ts`](protocol.ts).

## Limits

Tested on macOS, with folders and local Git repositories only. The limits of [sync locations](../../docs/sync/reference.md#sync-locations), [Pi sessions](../../docs/sync/reference.md#pi-sessions) and [everything else](../../docs/sync/reference.md#limits).

## Development checks

From the repository root, with the Node.js of `.node-version`:

```bash
npm run bootstrap
node --no-warnings --import ./test/support/own-agent-dir.mjs --test extensions/sync/test/*.test.mjs
npm run check
```

The pictures on this page are drawn by the extension's own views in Pi's light theme, with sample data (`scripts/readme-images.mjs`).
