# Sync

**Keeps Pi's settings and files the same on your computers, through a Git repository, a folder on this computer (for example, one that a cloud drive syncs) or a network folder. A change on one side goes to the other; a change on both sides is your choice. Pi's sessions can sync too, so that `pi -c` on another computer continues where you stopped.**

[Install](#install) · [Start](#start) · [How a sync decides](#how-a-sync-decides) · [Pi sessions](#pi-sessions) · [Commands](#commands) · [Files](#files) · [Every step and limit](../../docs/sync/reference.md)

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
2. Open the location and choose `Add from a template…` or `Add a file or folder…`. The templates:

   | Template | Items |
   |---|---|
   | Pi | `settings.json` (without the settings that belong to one computer), `keybindings.json`, `APPEND_SYSTEM.md` |
   | Agents and extensions | `agents/`, `extensions/`. Extensions run as code on every computer that syncs them, so they are not selected for you |
   | Pi-lot Pack | The settings of Super Footer, Notifier and Copy Shortcut, your tool sets, and your Notifier adapters |

   No template has the settings and rules of Permissions. Permissions saves and checks them itself and does not use a copy that a sync writes. Also, every computer that syncs can write to a sync location, and a rule from there could let Pi do more on this computer. To move your rules to another computer, use `/permissions export` and `/permissions import`. Before Permissions adds a rule that lets Pi do more, it asks you.

3. On another computer, add the same location. Its items are turned on there, except items that run as code and items outside the Pi folder, which stay off until you turn them on.
4. See what the first sync would change with `Preview changes…`, then choose `Sync now`. When the sync changed files here, run `/reload`; the result says when it is needed. Super Footer reads its settings again by itself.

`Sync when Pi starts` (on by default) syncs in the background when Pi starts with a screen. To bring a change to another computer at once, run `/sync now` on the computer with the change, then on the other one.

Each kind of location, signing in, and what adding an item does: [every step](../../docs/sync/reference.md#sync-locations).

## How a sync decides

- A file changed on one side is copied to the other. A file changed on both sides is a question: keep the copy here, or use the one on the location. Pi's `settings.json` is combined by field instead; only a field changed differently on both sides is a question. Packages are combined one by one, and so is their order: when one computer changed the order, both computers use it. When both changed it, the order is that of the side you chose if the file had a question, otherwise that of the computer that syncs.
- A file removed on one side is removed on the other. When more than half of the synced files are gone from one side, the sync asks before it removes any.
- What the sync removes or replaces on this computer goes first to the trash, `pi-lot-pack/sync/trash/`, for 30 days.
- What cannot be read is never taken as removed, and `Preview changes…` writes nothing.

Links, where a file really is, and the rest: [how a sync decides](../../docs/sync/reference.md#how-a-sync-decides).

## Pi sessions

Work in a project on one computer, then run `pi -c` in the same project on another, and Pi continues where you stopped. The sessions go through a Git repository or a network folder.

1. On each computer, open the location in `/sync` and turn on `Pi sessions` (off by default). Anyone who can read the location can read what is in your sessions.
2. The same page adds a `pi` function to your zsh or bash settings: with `-c` or `-r`, it first fetches the sessions of the folder you are in. Open a new terminal before you use it.
3. While Pi runs, the session is sent after each turn, and once more when Pi quits.
4. The `Pi sessions` row then opens the list of sessions, on this computer and on the location, by project. All of them sync at first, also those of projects you start later. Choose some projects, or single sessions in a project, instead; your current project and session are marked. A session not chosen is neither sent nor fetched.
5. `/sync session`, or `ctrl+alt+s`, adds the session you are in to the chosen ones and sends it at once.

When both computers continued one session, both keep their messages, as two branches of the session. The details, and what does not sync: [Pi sessions](../../docs/sync/reference.md#pi-sessions).

## Commands

- `/sync` (with a UI): opens the page: `Sync when Pi starts`, the sync locations and `Add a sync location…`; with a location, also `Sync now` and `Preview changes…`. In a location: its items, `Sync now` and `Preview changes…` (once it has an item), `Add from a template…`, `Add a file or folder…`, `Pi sessions` (for a Git repository or a network folder) and `Remove this location…` (this computer stops syncing with it; the files stay). A Git location also shows its repository, its `Branch` (changed there; the first sync with another branch compares both sides again) and `Sign in again…` (a new token or key, or a name from your SSH config, for example when a token expires). With no location, `/sync` starts with adding one.
- `/sync` (without a UI): says which locations this computer syncs with.
- `/sync now`: syncs with every location, and Pi's sessions where you turned them on, and says the result. Questions wait for `/sync`.
- `/sync session` (key `ctrl+alt+s`): adds the session you are in to the sessions chosen with each location that syncs Pi sessions, sends it now, and says the result. A session already chosen is only sent.

## Files

| File | Holds |
|---|---|
| `pi-lot-pack/sync.json` | This computer's sync settings: `Sync when Pi starts`, the locations, the items turned on here, and which of Pi's sessions sync with each location. It never syncs, because how a location is reached differs from computer to computer |
| `pi-lot-pack/sync/` | The state of the last sync with each location, the trash and the Git cache. It never syncs |
| `pi-lot-pack/sync/targets/<location>/secrets/` | The token or key that this computer signs in to that location with, if you gave one: readable by your user only, never synced, shown or logged, and removed with the location ([sign-in](../../docs/sync/reference.md#sign-in)) |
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

- A Git push is never forced. A network folder must be connected at each sync; a sync does not connect it again.
- Tested on macOS, with folders and local Git repositories. Linux, Windows, network shares and remote Git servers were not tested.

Every limit, Pi sessions' too: [limits](../../docs/sync/reference.md#limits).

## Development checks

From the repository root (with the Node.js of `.node-version`):

```bash
npm run bootstrap
node --no-warnings --import ./test/support/own-agent-dir.mjs --test extensions/sync/test/*.test.mjs
npm run check
```
