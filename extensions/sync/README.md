# Sync

**Keeps Pi's settings and files the same on your computers, through a sync location: a Git repository, a folder on this computer (for example, one that a cloud drive syncs) or a network folder. Each file is compared with the last sync: a change on one side goes to the other, and a change on both sides is your choice.**

[Install](#install) · [Start](#start) · [How a sync decides](#how-a-sync-decides) · [Commands](#commands) · [Files](#files) · [Limits](#limits)

`sync` is a separate extension of Pi-lot Pack and depends on no other extension. It reads and writes only the items you turn on: files and folders in Pi's agent folder (`~/.pi/agent`, or the folder `--agent-dir` or `PI_CODING_AGENT_DIR` names), or anywhere else in your home folder.

## Install

```bash
pi install npm:pi-lot-pack-sync
```

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## Start

1. Open `/sync`. With no location yet, it starts with `Where should Pi's settings be kept?` (later, `Add a sync location…` on its page). Each step keeps what you gave it, and Escape goes back one step.
   - **A Git repository** (use a private one: anyone who can read it can read the files you sync): type or paste its address (`your-name/pi-settings` for GitHub, a GitHub link, `git@host:path`, `ssh://…`, `https://…`, or a folder's path). The name and the branch (the repository's default branch, or the one a GitHub `/tree/<branch>` link names) can be changed on the same step. `Add this location` then finds a way to the repository that this computer can already use, and checks it: the URL as typed, with your own Git sign-in (SSH keys, a saved credential); SSH; for GitHub, SSH on port 443; and each name in `~/.ssh/config` for that server (for GitHub, also the names for `ssh.github.com`). A way is taken when it reads the repository and a write check (a `git push --dry-run` that writes nothing) is not refused. The way that works is saved, and shown on the location's page.
   - When no way works, the next step says why (no access or not found, read but not write, an unknown server key, no network) and how to sign in: **a token** (for GitHub, its page to make a token opens, filled in for the repository's owner with the right to write its files; GitHub does not accept your account password for Git, and two-step sign-in happens on GitHub's page) or **a key for this repository only** (made on this computer and copied, for you to add to the repository with write access; on GitHub its page opens). When `~/.ssh/config` has a name other than the one in the repository's address, **a name from your SSH config** is also offered: choose one to connect with everything that `~/.ssh/config` sets for that name (such as its key, without copying the key). A token works for an SSH address too, when its server has a name (such as `git@gitlab.com:…`). Your chosen sign-in is checked before the location is added; a key that is not accepted yet stays until you leave its page, and a token that is not accepted is not kept.
   - **A folder on this computer**: go through your folders to it (iCloud Drive, Dropbox and OneDrive folders are under `Go to`), or type its path under `Type a path…`, and a folder that is not there yet is made at the first sync. `New folder…` makes one at once in the folder that is shown, also on a network share; it stays when you leave without adding the location. A folder on a network share is handled as a network folder. A folder on a drive under `/Volumes/<name>` (Linux: `/media/<user>/<name>`) is checked to be connected before each sync, as a network folder is.
   - **A network folder**: the network shares connected to this computer (SMB, NFS, AFP, WebDAV), and the SMB file servers found on this network; then a folder on a share. On a Mac, choose a server to see its shared folders, and one of them to connect it, as the Finder does. When this computer is signed in to the server already (for example, the Finder connected another of its shares), no password is asked. Otherwise the next step asks for the user name and password; the password is shown as dots, is given to macOS without appearing in the list of processes, and is not saved. The list of connected shares is read again each time it is shown. A typed path under `/Volumes/<name>` (Linux: `/media/<user>/<name>`) where nothing is connected is not taken.
2. Open the location and choose `Add from a template…` or `Add a file or folder…` (chosen by going through the folders, starting in the Pi folder). An item outside the Pi folder is kept by its path in the home folder, such as `~/.config/git/config`, so that every computer finds it in the same place. The home folder itself, and a folder that holds the Pi folder, cannot be items. What you add is kept on this computer until the next sync, so adding is quick and needs no network. After each one is added, the templates, or the folder where it was, are shown again so that you can add more; `b` goes back to the location, and Esc to the first page of `/sync`. On the location's page, the items to add show `to add`, and `Sync now (adds 3 items)` is right below `Add a file or folder…`: it puts them on the location's list and syncs their files, in one commit in a Git repository. `d` on an item to add removes it from this computer. Any sync adds them, also the one when Pi starts. The templates:

   | Template | Items |
   |---|---|
   | Pi | `settings.json` (without the settings that belong to one computer, such as its id, its paths and packages installed from a local path), `keybindings.json`, `APPEND_SYSTEM.md` |
   | Agents and extensions | `agents/` (`.md` files), `extensions/` (`.ts` and `.js` files and each extension's `config.json`). Extensions run as code on every computer that syncs them, so they are not selected for you |
   | Pi-lot Pack | The settings of Super Footer, Notifier and Copy Shortcut, your tool sets, and your Notifier adapters |

3. On another computer, add the same location (for a Git repository, use the same branch). The list of items is kept on the location. The items already on it are turned on for this computer when you add it, except items that run as code (such as Pi's `extensions/` folder or `.ts`, `.js`, `.sh` and `.py` files) and items outside the Pi folder (any file in the home folder can be one that runs, such as `~/.zshrc`), which stay off until you turn them on. An item that another computer adds later does nothing here until you turn it on.
4. On the location's page, see what the first sync would change with `Preview changes…`, then choose `Sync now`. A file that differs on both sides is a question (except `settings.json` in the Pi template, which is combined by field; see [How a sync decides](#how-a-sync-decides)). When the sync changed files here, run `/reload`.

To bring a change to another computer at once, run `/sync now` on the computer with the change, then on the other one.

`Sync when Pi starts` (on by default) syncs in the background when Pi starts with a screen, not when a session is resumed or a new one begins, and not in a session without a UI. A question waits, and the status line says so (`sync: 1 question (/sync)`). After a sync that changed files here, the status line says `sync: files changed (/reload)`.

## How a sync decides

- A file changed on one side is copied to the other. A file changed on both sides is a question: keep the copy here, or use the one on the location. Pi's settings (`settings.json` in the Pi template) are combined by field instead; only a field changed differently on both sides is a question.
- A file removed on one side is removed on the other. A file removed on one side and changed on the other is a question. When more than half of the synced files are gone from one side, the sync asks before it removes any.
- What the sync removes or replaces on this computer goes first to the trash, `pi-lot-pack/sync/trash/`, for 30 days. The trash never syncs.
- Links are followed, as Pi follows them. A link in an item syncs what it leads to. A change from the location is written there, and the link stays a link. When the location removes a file that is itself a link here, the link is removed, not what it leads to. A file or folder that the item already syncs is not synced again through a link.
- Where a file really is decides what syncs, for each file and through links. The sync's own files never sync. Pi's settings file syncs only as `settings.json`. An item outside the Pi folder never reaches into the Pi folder or holds it.
- What cannot be read is never taken as removed: a file or folder that cannot be read, a link to nothing, a name not usable on every computer, or a location whose list of items is gone (for example, a drive that is not connected). The sync says so, and leaves those paths alone this time.
- `Preview changes…` shows what a sync would change, and writes nothing. Escape stops a sync; what was written before stays.
- One Pi window syncs at a time; another says that a sync is going on.

## Commands

- `/sync` (with a UI): opens the page: `Sync when Pi starts`, the sync locations and `Add a sync location…`; with a location, also `Sync now` and `Preview changes…`. In a location: its items, `Sync now` and `Preview changes…` (once it has an item), `Add from a template…`, `Add a file or folder…` and `Remove this location…` (this computer stops syncing with it; the files stay). A Git location also shows its repository, its `Branch` (changed there; the first sync with another branch compares both sides again) and `Sign in again…` (a new token or key, or a name from your SSH config, for example when a token expires). With no location, `/sync` starts with adding one.
- `/sync` (without a UI): says which locations this computer syncs with.
- `/sync now`: syncs with every location and says the result. Questions wait for `/sync`.

## Files

| File | Holds |
|---|---|
| `pi-lot-pack/sync.json` | This computer's sync settings: `Sync when Pi starts`, the locations and the items turned on here. It never syncs, because how a location is reached differs from computer to computer |
| `pi-lot-pack/sync/` | The state of the last sync with each location, the trash and the Git cache. It never syncs |
| `pi-lot-pack/sync/targets/<location>/secrets/` | The token or key that this computer signs in to that location with, if you gave one: readable by your user only, never synced, shown or logged, and removed with the location. A location has one sign-in, for the one URL it was given for: a token reaches Git there through a credential helper that answers for that URL only, so it is never in a command line, and your other Git credential helpers are not used for it; a key is used there alone. Another way to the same repository signs in as your terminal does. `Sign in again…` makes a new key each time, and `Try again` (which checks as your terminal does) or choosing a name from your SSH config removes the saved sign-in when it works. Your Git settings and keychain are not changed |
| `_sync/items.json` on the location | The list of items, shared by every computer that syncs with it |

## Limits

- There are two kinds of location: a folder (on this computer or on a network share) and a Git repository. A Git push is never forced. When the location changed on another computer during the sync, the sync reads it again and tries once more; when it changed again, it says to sync again.
- Escape during a Git fetch or push stops `git`, but not a program it started, such as `ssh`. A lock file it leaves in the Git cache makes the location unusable: remove it on `/sync` and add it again.
- Two Pi windows that add a location at the same moment can lose one of the two.
- A link in an item can lead anywhere, also out of the home folder or to a drive that is not connected: a change from the location is written where it leads. An item outside the Pi folder is kept by its path: when another computer changes that path, the item is off here until you turn it on again.
- Two items that reach the same file through a link each sync it, as two files on the location. Turn one of them off.
- A list of items that is a link is shown as empty. An item that the list leaves out has no row on the page: change it in `_sync/items.json`.
- Removing fields from a JSON file does not ask first, even when many are removed.
- The Pi template syncs `externalEditor` and `shellCommandPrefix`, which can differ between computers.
- Two computers that write the same file in a folder location at the same moment can overwrite each other: the folder is checked, then written.
- The write check of a Git location is a dry run. A refusal it does not know (a server that does not take a dry run) does not stop the location from being added: its first sync says what is wrong. A branch that takes no writes (a protected branch) is found only at the first sync, which says so; change the branch on the location's page.
- Only `~/.ssh/config` itself is read for names of a server, not the files it includes. Each name is one more connection when the ones before it do not work; a check gives up on an SSH server after 10 seconds (unless you set an SSH command of your own).
- A location that uses a name from your SSH config needs that name to stay in `~/.ssh/config` on this computer. Only names that can be read as a server's name are listed (no patterns such as `*`, and at least two characters).
- A key that you leave unchecked is removed from this computer, but not from the repository: remove it there too.
- A network folder must be connected at each sync. When it is not (for example, after a restart), the sync says that the location could not be reached, and nothing is read or written there. A sync does not connect it again: connect it in the Finder, or in `/sync` under `Add a sync location…`, `A network folder`.
- Only SMB servers that announce themselves with Bonjour are found. Reading a server's shared folders or connecting one is given up after 30 seconds when the server does not answer; Esc stops the wait sooner.
- On Linux and Windows, servers are found, but their shared folders are not listed or connected: connect one in your file manager, then choose it under `A folder on this computer`. A firewall that blocks the answers hides the servers.
- Windows' network shares are not listed: choose one under `A folder on this computer`, by its drive letter or path. Its connection is not checked before a sync.
- `.DS_Store` and the `._` files a Mac makes on drives and shares are never synced.
- A repository whose objects use SHA-256 cannot be used yet.
- Tested on macOS, with folders and local Git repositories. Linux, Windows, network shares and remote Git servers were not tested.

## Development checks

From the repository root (with the Node.js of `.node-version`):

```bash
npm run bootstrap
node --no-warnings --import ./test/support/own-agent-dir.mjs --test extensions/sync/test/*.test.mjs
npm run check
```
