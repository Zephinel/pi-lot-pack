# Sync: every step and limit

What the [Sync README](../../extensions/sync/README.md) sums up, in full: each kind of sync location and how it is added, how items are added, how a sync decides, Pi's sessions, the saved sign-in, and every known limit.

[Sync locations](#sync-locations) · [Items](#items) · [How a sync decides](#how-a-sync-decides) · [Pi sessions](#pi-sessions) · [Sign-in](#sign-in) · [Limits](#limits)

## Sync locations

Open `/sync`. With no location yet, it starts with `Where should Pi's settings be kept?` (later, `Add a sync location…` on its page). Each step keeps what you gave it, and Escape goes back one step.

- **A Git repository** (use a private one: anyone who can read it can read the files you sync): type or paste its address (`your-name/pi-settings` for GitHub, a GitHub link, `git@host:path`, `ssh://…`, `https://…`, or a folder's path). The name and the branch (the repository's default branch, or the one a GitHub `/tree/<branch>` link names) can be changed on the same step. `Add this location` then finds a way to the repository that this computer can already use, and checks it: the URL as typed, with your own Git sign-in (SSH keys, a saved credential); SSH; for GitHub, SSH on port 443; and each name in `~/.ssh/config` for that server (for GitHub, also the names for `ssh.github.com`). A way is taken when it reads the repository and a write check (a `git push --dry-run` that writes nothing) is not refused. The way that works is saved, and shown on the location's page.
- When no way works, the next step says why (no access or not found, read but not write, an unknown server key, no network) and how to sign in: **a token** (for GitHub, its page to make a token opens, filled in for the repository's owner with the right to write its files; GitHub does not accept your account password for Git, and two-step sign-in happens on GitHub's page) or **a key for this repository only** (made on this computer and copied, for you to add to the repository with write access; on GitHub its page opens). When `~/.ssh/config` has a name other than the one in the repository's address, **a name from your SSH config** is also offered: choose one to connect with everything that `~/.ssh/config` sets for that name (such as its key, without copying the key). A token works for an SSH address too, when its server has a name (such as `git@gitlab.com:…`). Your chosen sign-in is checked before the location is added; a key that is not accepted yet stays until you leave its page, and a token that is not accepted is not kept.
- **A folder on this computer**: go through your folders to it (iCloud Drive, Dropbox and OneDrive folders are under `Go to`), or type its path under `Type a path…`, and a folder that is not there yet is made at the first sync. `New folder…` makes one at once in the folder that is shown, also on a network share; it stays when you leave without adding the location. A folder on a network share is handled as a network folder. A folder on a drive under `/Volumes/<name>` (Linux: `/media/<user>/<name>`) is checked to be connected before each sync, as a network folder is.
- **A network folder**: the network shares connected to this computer (SMB, NFS, AFP, WebDAV), and the SMB file servers found on this network; then a folder on a share. On a Mac, choose a server to see its shared folders, and one of them to connect it, as the Finder does. When this computer is signed in to the server already (for example, the Finder connected another of its shares), no password is asked. Otherwise the next step asks for the user name and password; the password is shown as dots, is given to macOS without appearing in the list of processes, and is not saved. The list of connected shares is read again each time it is shown. A typed path under `/Volumes/<name>` (Linux: `/media/<user>/<name>`) where nothing is connected is not taken.

## Items

Open the location and choose `Add from a template…` or `Add a file or folder…` (chosen by going through the folders, starting in the Pi folder). An item outside the Pi folder is kept by its path in the home folder, such as `~/.config/git/config`, so that every computer finds it in the same place. The home folder itself, and a folder that holds the Pi folder, cannot be items. What you add is kept on this computer until the next sync, so adding is quick and needs no network. After each one is added, the templates, or the folder where it was, are shown again so that you can add more; `b` goes back to the location, and Esc to the first page of `/sync`. On the location's page, the items to add show `to add`, and `Sync now (adds 3 items)` is right below `Add a file or folder…`: it puts them on the location's list and syncs their files, in one commit in a Git repository. `d` on an item to add removes it from this computer. Any sync adds them, also the one when Pi starts. The templates:

| Template | Items |
|---|---|
| Pi | `settings.json` (without the settings that belong to one computer, such as its id, its paths and packages installed from a local path), `keybindings.json`, `APPEND_SYSTEM.md` |
| Agents and extensions | `agents/` (`.md` files), `extensions/` (`.ts` and `.js` files and each extension's `config.json`). Extensions run as code on every computer that syncs them, so they are not selected for you |
| Pi-lot Pack | The settings of Super Footer, Notifier and Copy Shortcut, your tool sets, and your Notifier adapters |

On another computer, add the same location (for a Git repository, use the same branch). The list of items is kept on the location. The items already on it are turned on for this computer when you add it, except items that run as code (such as Pi's `extensions/` folder or `.ts`, `.js`, `.sh` and `.py` files) and items outside the Pi folder (any file in the home folder can be one that runs, such as `~/.zshrc`), which stay off until you turn them on. An item that another computer adds later does nothing here until you turn it on.

On the location's page, see what the first sync would change with `Preview changes…`, then choose `Sync now`. A file that differs on both sides is a question (except `settings.json` in the Pi template, which is combined by field; see [How a sync decides](#how-a-sync-decides)). When the sync changed files here, run `/reload`.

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

## Pi sessions

Work in a project on one computer, then run `pi -c` in the same project on another, and Pi continues where you stopped. The sessions go through a Git repository or a network folder; a folder on this computer, on a drive or in a cloud drive folder cannot hold them.

1. On each computer, open the location in `/sync` and turn on `Pi sessions` (off by default, on each computer by itself, and never turned on by a template or by adding a location). The page says how many sessions this computer has, their size, the largest one, and where they are copied. Anyone who can read the location can read what is in them, including a password, key or token that you or a tool wrote in a session.
2. The same page adds a few lines to your shell settings: `${ZDOTDIR:-$HOME}/.zshrc` for zsh, `~/.bashrc` for bash (and, when the file a login shell reads does not read `~/.bashrc`, a line there that does). Between the lines `# >>> pi-lot-pack sync >>>` and `# <<< pi-lot-pack sync <<<` is a `pi` function. With `-c`, `--continue`, `-r` or `--resume`, it first fetches the sessions of the folder you are in from each location, and waits at most about 10 seconds. Then it puts what it fetched into Pi's sessions folder and starts Pi with your arguments as they were. Without those options, it uses no network: it puts in only what was fetched before, and starts Pi. When your shell already has a `pi` function or alias, or is not zsh or bash, nothing is written: the page shows the lines to add yourself, with `Copy the lines`. Open a new terminal before you use them.
3. While Pi runs, the session is sent after each turn, and once more when Pi quits (Pi waits at most 3 seconds for it).

A running Pi never changes its sessions folder. What it gets from another computer waits until Pi next starts from your shell, and the status line says `sync: newer session from another computer (next pi -c)` when it is a session of this project. When a session cannot be sent, the status line says `sync: session not synced yet` (another sync is running; it is tried again) or `sync: session not synced (/sync now)` (`/sync now` says why, and sends it again; so does Pi when it quits).

- **Both computers continued one session.** Both keep their messages, as two branches of the session. The branch with the latest entry is the one Pi continues, and the other is in `/tree`.
- **A session you delete** on this computer is not fetched again here. It stays on the location and on the other computers.
- **Turning it off** stops the sync of sessions with that location. When no other location syncs sessions, the lines are removed from your shell settings. The sessions already on the location stay there.
- On the location, the sessions are in `_sync/sessions/`, in the same folders as in Pi's sessions folder. They are not items, and are never on its list of items.

## Sign-in

`pi-lot-pack/sync/targets/<location>/secrets/` holds the token or key that this computer signs in to that location with, if you gave one: readable by your user only, never synced, shown or logged, and removed with the location. A location has one sign-in, for the one URL it was given for: a token reaches Git there through a credential helper that answers for that URL only, so it is never in a command line, and your other Git credential helpers are not used for it; a key is used there alone. Another way to the same repository signs in as your terminal does. `Sign in again…` makes a new key each time, and `Try again` (which checks as your terminal does) or choosing a name from your SSH config removes the saved sign-in when it works. Your Git settings and keychain are not changed |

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

### Pi sessions

- Only `pi -c`, `pi -r` and their long forms, run from zsh or bash with the lines in place, fetch first. A session from another computer that a running Pi gets is used only at Pi's next start from the shell. Pi gives extensions no way to change the session before it opens one.
- The project must have the same path on both computers. Pi gives two paths that differ only in where `-` and `/` are (`/work/a-b/c` and `/work/a/b-c`) one folder of sessions, so `pi -c` in one can continue a session of the other; a session from the other computer can do the same.
- The lines use files inside Pi that Pi does not publish as an interface. When a new version of Pi moves them, `pi -c` starts Pi without fetching until this extension catches up. A Pi built as one file has no such files, and nothing is fetched.
- This is a handover, not a live sync. A session open on two computers at once becomes two branches. When the clocks of the two computers differ, Pi can continue the other branch (it is in `/tree`).
- When the two copies of a session have one entry with different contents (Pi does not write that in ordinary use), the session is not combined: `/sync now` says so, and neither copy changes. This version offers no choice between them.
- Another Pi window on this computer that has the same session open conflicts with the newer copy put in at start. Pi itself does not support two windows that write one session.
- When a computer sleeps right after a turn, before the session was sent, the other computer gets the turn before.
- Only the sessions directly in a project's folder of Pi's sessions folder sync, as `pi -c` reads only those. Sessions that other extensions keep in deeper folders do not sync, such as the runs of `pi-subagents`.
- Only Pi's own sessions folder syncs. When `sessionDir`, `--session-dir`, `--no-session` or `PI_CODING_AGENT_SESSION_DIR` is set, Pi keeps its session elsewhere or in no file: `pi -c` fetches nothing first, and that session is not sent. Only sessions in Pi's current format (version 3) are combined. A session folder or file that is a link is left alone.
- The time of a session file on the other computer comes from the latest entry in it, so in rare cases (for example, after Pi added a missing line end) `pi -c` on the two computers picks different sessions.
- On a network folder, a session counts as changed when its size, time or file id changes. Another program that rewrites one in place, with the same size, time and file id, is not seen.
- Project files and changes not committed, `auth.json`, data that other extensions keep outside the session, and the full output of a bash command that Pi cut short do not sync.
- A session that was in a Git location stays in its history. Turning the sync off stops only what is sent later. A session deleted here is not deleted on the location; this version cannot remove sessions there.
- Each send to a Git location stores the whole session once more in this computer's Git cache (`pi-lot-pack/sync/targets/<location>/`), until Git packs it.
