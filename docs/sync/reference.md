# Sync: every step and limit

What the [Sync README](../../extensions/sync/README.md) sums up, in full: location types, adding items, conflict rules, Pi sessions, saved sign-in, and known limits.

[Sync locations](#sync-locations) · [Branches](#branches) · [Items](#items) · [How a sync decides](#how-a-sync-decides) · [Pi sessions](#pi-sessions) · [Sign-in](#sign-in) · [Limits](#limits)

## Sync locations

![Add a sync location: a Git repository, a folder on this computer, or a network folder](../../extensions/sync/images/add-location.png)

Open `/sync`. With no location yet, it starts with `Where should Pi's settings be kept?` (later, `Add a sync location` on its page). Each step keeps what you gave it: `←` returns one step, and Escape returns to the first page of `/sync`.

- **A Git repository** (use a private one because anyone with read access can read your synced files): enter `your-name/pi-settings` (GitHub), a GitHub URL, `git@host:path`, `ssh://…`, `https://…`, or a folder path. You can change the name and branch (default branch, or the branch from a GitHub `/tree/<branch>` URL) on the same step. `Add this location` tests existing access methods: your Git credentials, SSH, GitHub SSH on port 443, and matching hosts in `~/.ssh/config` (including `ssh.github.com` aliases). A method succeeds when reading works and `git push --dry-run` is not refused. Unknown dry-run refusals (servers without dry-run support) still allow adding the location, and the first sync reports any problem. Protected branches are also detected at the first sync (choose another branch in the `Branch` tab). The working method is saved and shown on the location's page.
  - **Names in `~/.ssh/config`**: only that file is read (not included files), and only concrete host names of at least two characters without wildcards like `*`. Each alias adds one check when earlier ones fail, with a 10-second SSH timeout (unless you configured a custom SSH command). A location using an alias requires that entry to remain in `~/.ssh/config`.
  - **When no method works**, the next step explains why (no access or not found, read-only, unknown host key, or no network) and offers sign-in options. You can use **a token** or **a key for this repository only**. For a token on GitHub, the token creation page opens, prefilled for repository write access. Two-step sign-in happens on that page because GitHub rejects account passwords for Git. A key is created locally and copied to your clipboard, and GitHub's deploy-key page opens when applicable. If `~/.ssh/config` has other host aliases, **a name from your SSH config** is also offered to use its settings without copying keys. Tokens work for SSH addresses too when the server has a host name (such as `git@gitlab.com:…`). Sign-in is verified before adding the location. An unverified key stays until you leave its page (leaving removes it locally, so remove it from the repository too), and a rejected token is discarded.
- **A folder on this computer**: browse to the folder (iCloud Drive, Dropbox and OneDrive shortcuts appear under `Go to`) or enter a path under `Type a path`. Missing folders are created on the first sync. `New folder` creates a folder immediately, including on network shares, and keeps it if you cancel. Folders on network shares behave as network folders. Drives under `/Volumes/<name>` (Linux: `/media/<user>/<name>` or `/run/media/<user>/<name>`) are verified as mounted before each sync.
- **A network folder**: lists connected network shares (SMB, NFS, AFP, WebDAV) and Bonjour SMB servers on your network, then lets you pick a subfolder. On macOS, selecting a server lists its shared folders and mounts the one you choose, as Finder does. If macOS is already signed in to that server, no password is requested. Otherwise, you enter a user name and password (masked as dots, passed to macOS without appearing in process lists, and never saved). Connected shares refresh each time the page opens. Typed paths under `/Volumes/<name>` (or Linux mount roots) with nothing mounted are rejected.
  - The folder must be connected during each sync. When disconnected (such as after a restart), Sync reports it unreachable and reads or writes nothing. Sync does not reconnect shares automatically: reconnect in Finder, or via `/sync` → `Add a sync location` → `A network folder`.
  - Only Bonjour-announced SMB servers are discovered. Listing shares or mounting times out after 30 seconds, and Esc cancels sooner.
  - On Linux and Windows, servers are discovered, but their shares are not listed or mounted. Mount the share in your file manager, then choose it under `A folder on this computer`. Firewalls blocking Bonjour hide servers. Windows network shares are not listed automatically (enter the drive letter or path), are not checked for connectivity before sync, and cannot hold Pi sessions.

A location's page uses tabs, switched with `` ` ``: `Branch` (Git repositories), `Configurations` (items) and `Sessions` (Git repositories or network folders, [Pi sessions](#pi-sessions)). Tabs that do not apply are hidden, so a local folder shows one flat list of items. Below every tab are `Sync now`, `Preview changes`, `Sign in again` (remote Git repositories) and `Remove this location`. While a sync runs, `Syncing…` takes the place of `Sync now`. The result is shown above the keys until you press a key. The title shows the location's name and address or folder.

## Branches

![The Branch tab of a Git location: its branches, this computer's and the default marked, and the actions for the one selected](../../extensions/sync/images/branches.png)

Each branch of a Git repository holds its own configurations and Pi sessions. A Git location opens on `Branch` (except right after adding it, when it opens on `Configurations`). Branches load on open and after changes, marking this computer's branch and the repository default. Press Enter to select a branch for the actions below:

- **`Sync with <branch>`** switches only this computer starting on its next sync, leaving other computers on their branches. Switching syncs nothing by itself. The next sync, or the next push of a selected session, uses the new branch. Its first sync compares both sides fresh, asking about differing files instead of overwriting them.
- **`New branch from <branch>…`** turns into an inline text field (Enter creates the branch, Esc cancels). It creates the branch at `<branch>`'s commit and switches this computer to it. Names already taken or conflicting with Git ref paths (`a` vs `a/b`) are rejected. In an empty repository or on an uncreated branch, the row reads **`New branch…`**. It switches this computer to the new name, and the next sync creates the branch from local files. The same naming rules apply. Re-creating a previously deleted branch works as requested, even if saving the setting later fails.
- **`Delete <branch>…`** deletes the branch from the repository for every computer after confirmation. This computer's branch and the default branch cannot be deleted. If another computer pushed to the branch after the list loaded, deletion is aborted and the list reloads.

If another computer deletes this computer's branch, `Branch` says so and selects the default. Sync and post-turn session pushes also report it and write nothing so the branch is not recreated. Branches whose names contain unsupported characters are hidden, with a count shown on the tab.

## Items

![The Configurations tab of a location: its items with on or off, then its actions](../../extensions/sync/images/location-page.png)

Open the location's `Configurations` tab and choose `Add from a template` or `Add a file or folder` (browsing starts in the Pi folder). Items outside the Pi folder are stored relative to your home folder (such as `~/.config/git/config`) so every computer resolves the same path. If another computer changes that path, the item stays off here until you re-enable it. Neither the home folder itself nor any folder containing the Pi folder can be added. An item waits locally without joining the location's list if another item there shares its name, overlaps its path, or defines different settings for it. The location's page explains why until you remove it locally. Additions stay local until the next sync, so adding is instant and offline. After adding an item, the template or folder view stays open for adding more (`←` returns to the location, Esc returns to `/sync`). Pending items show `to add`, and `Sync now (adds 3 items)` publishes them and syncs their files in one Git commit. Press `d` on a pending item to remove it locally. Any sync publishes pending items, including startup sync. The templates:

![Add from a template: Pi, Agents and extensions, and Pi-lot Pack](../../extensions/sync/images/templates.png)

| Template | Items |
|---|---|
| Pi | `settings.json` (excluding computer-specific keys such as device id, local paths and local packages), `keybindings.json`, `APPEND_SYSTEM.md`. `externalEditor` and `shellCommandPrefix` sync too, even though they can differ across computers |
| Agents and extensions | `agents/` (`.md` files), `extensions/` (every extension in it, with the code and settings in its own folder). Hidden files and `node_modules` folders do not sync, so run `npm install` on the other computer for an extension that needs packages. Extensions run as code on every syncing computer, so they are unchecked by default |
| Pi-lot Pack | Settings for Super Footer, Notifier and Copy Shortcut, your tool sets, and your Notifier adapters |

On another computer, add the same location (and same branch for Git). The item list lives on the location. Existing items turn on automatically, except three kinds that stay off until you enable them. Those are code items (`extensions/`, `.ts`, `.js`, `.sh` and `.py` files, and folders that can hold such files, including any from `Add a file or folder`), items outside the Pi folder (such as `~/.zshrc`), and the rules of Permissions. Items added later by another computer also stay off until enabled. A symlinked item list is treated as empty. The page says which items on the list are not used, and why. To fix them, edit `_sync/items.json`.

On the location's page, check what the first sync changes with `Preview changes`, then choose `Sync now`. Files changed on both sides prompt a question, except `settings.json` in the Pi template, which merges by field (see [How a sync decides](#how-a-sync-decides)). When files change locally, the summary states whether `/reload` is needed. Extensions that reload their own files, such as Super Footer, notify Sync via its protocol (see [For other extensions](../../extensions/sync/README.md#for-other-extensions)).

To bring a change to another computer at once, run `/sync now` on the computer with the change, then on the other one.

`Sync when Pi starts` (on by default) syncs in the background when Pi starts with a UI, not on resume, new sessions, or sessions without a UI. Pending questions wait and appear in the status line (`sync: 1 question (/sync)`). After local file changes, the status line shows `sync: files changed (/reload)`, unless every changed file is reloaded automatically by its extension.

## How a sync decides

![A question of a sync: keep the copy on this computer, use the copy on the location, or decide later](../../extensions/sync/images/question.png)

- A file changed on one side is copied to the other. A file changed on both sides asks whether to keep the local copy or use the remote copy. Pi's `settings.json` merges by field, asking only about fields changed differently on both sides. Packages and their order merge individually: if one computer reordered them, both adopt that order. If both reordered them, the chosen conflict side wins (or the syncing computer if there was no conflict).
- A file removed on one side is removed on the other. A file removed on one side and edited on the other prompts a question. `Decide later` leaves that file unchanged and asks again next sync. Esc (or `←` when started from the page) defers the current and remaining questions while applying earlier answers. When over half of synced files disappear on one side, Sync confirms before deleting them. Removing JSON fields does not prompt, even when many are removed.
- Files removed or replaced locally go to `pi-lot-pack/sync/trash/` for 30 days. The trash never syncs.
- Symbolic links are followed, matching Pi. A symlink inside an item syncs its target, writing remote updates to the target, even outside the home folder, while preserving the link. A link whose target is missing, such as on a drive that is not connected, is reported and skipped. If the remote deletes a symlinked file, only the local symlink is removed. Files already covered by the same item are not synced twice via links. If two separate items reach the same file via links, each syncs its own copy (turn one off).
- Sync checks real resolved paths through symlinks. Sync's own files never sync, Pi's `settings.json` syncs only as the `settings.json` item, and items outside the Pi folder never reach into or contain the Pi folder. macOS `.DS_Store` and `._*` files never sync.
- Unreadable paths are never treated as deleted: unreadable files or folders, broken symlinks, cross-platform invalid names, or missing item lists (such as disconnected drives) are reported and skipped.
- `Preview changes` shows what a sync changes in the configurations, without writing anything. It does not include Pi sessions. Esc stops a sync, keeping what was already written.
- Only one Pi window syncs at a time. Another window reports that a sync is in progress.
- Git pushes are never forced. If another computer writes during sync, Sync re-reads and retries once, then asks you to sync again if it changed again. Concurrent writes to the same file in a folder location can overwrite each other because the folder is checked before writing.

## Pi sessions

![The Sessions tab of a location: this project first, with one of its two sessions chosen, then Sync all Pi sessions](../../extensions/sync/images/sessions.png)

Work in a project on one computer, then run `/sync continue` in the same project on another to continue where you stopped. Sessions sync through a Git repository or network folder (local, removable and cloud-drive folders cannot hold sessions).

1. On each computer, open the location in `/sync` and switch to `Sessions`. Nothing is selected initially, and templates or adding a location never enable sessions automatically. The tab warns that anyone who can read the location can read your sessions, including any passwords, keys or tokens in them.
2. `/sync continue` fetches this project's sessions from every location and lists them newest first, including sessions not yet synced to this computer. Choosing an unsynced session enables syncing for it, copies it locally, and opens it. If copying fails, it stays unselected and the list explains why. `(new messages)` marks sessions with new messages from another computer, as well as the session named below the input box. Choosing a session opens it like `/resume` while keeping your draft in the input box. Unreadable locations or sessions explain why and offer `Try again`, while local sessions remain openable. Nothing opens while Pi is busy (run it again when Pi finishes).
3. While Pi runs, selected sessions push after each turn and again on exit (Pi waits up to 3 seconds).
4. `Sessions` loads the location on first view and groups local and remote sessions by project (this project first, then newest first). Each project shows `all`, `1 of 2` or `none`, with `[x]`, `[-]` or `[ ]`. Space toggles syncing all sessions of a project (including future ones) or none. Enter or `→` opens a project, showing `All sessions of this project` (including future ones) and checkboxes per session. `Sync all Pi sessions` syncs every project, including future ones. Unchecking one project turns that off while keeping the other projects selected. Sessions display their title or first message, marking `(this project)` and `(this session)`. Only `Sync all Pi sessions` and `All sessions of this project` include future sessions. Selecting individual sessions excludes new ones. If the location is unreadable, only local sessions appear and you can choose all or none (use `Try again` once reachable or connected). Unselected sessions stay untouched remotely and are neither sent nor fetched. Selecting none stops session sync for that location. When some sessions are selected, a row below the list counts them (such as `Selected: 3 sessions in 2 projects`). It opens a list of the selected sessions of all projects, where you turn off the ones to stop syncing. `Save` applies the changes, and `Cancel` or `←` leaves the selection as it was. Sessions selected in another Pi window meanwhile stay selected. `Save` changes nothing and says so when that window selected a whole project or all sessions, or reduced a whole project to some of its sessions. It does the same when the location now has another repository or branch.
5. `/sync session` (`ctrl+alt+s`) enables and immediately sends the current session across every location that syncs sessions (leaving other sessions in the project unchanged), and fetches newer messages for this project. If no location syncs sessions yet, it asks which location to use with the password warning (canceling chooses nothing). An already-selected session keeps its current scope and only pushes. An unsaved session (before its first message) pushes after the next turn. If another sync is running, the push retries afterward, and the status line reports waiting or failed pushes.

When a sync brings new messages from another computer for this project and no local session is newer, a hint below the input box names that session. Press `ctrl+alt+c` to open it directly. After your first message, the hint clears and the status line shows `sync: newer session from another computer (/sync continue)` until you open it. Neither appears when `Sync when Pi starts` is off. Nothing opens without your action.

New messages append to Pi's session file even while Pi has it open, preserving anything Pi writes concurrently. Open windows show appended messages when reopening the session. `pi -c` and `/resume` see already-synced messages, but do not fetch first.

When a session push cannot complete, the status line shows `sync: session not synced yet` (retrying after another sync) or `sync: session not synced (/sync now)` (run `/sync now` to see why and retry, or let Pi retry on exit).

- **Both computers continued one session**, sequentially or concurrently (this is a handover, not live sync). Both keep their messages as separate branches. Pi continues the branch with the latest message, and the other stays in `/tree`. Merely opening a session or changing its model or thinking level does not count as continuing. When needed, Sync appends a branch-marker entry (never sent to a model). Clock skew or simultaneous local writes can pick the other branch until the next sync corrects it.
- **A session you delete** locally is not fetched again here. It remains on the location and other computers because this version does not delete remote sessions.
- **A session you unselect** stays in Pi's sessions folder and stops syncing.
- **Choosing none** stops session sync with that location. Existing copies remain on the location and in Git history.
- On the location, sessions live under `_sync/sessions/` matching Pi's folder layout. They are separate from `_sync/items.json`.

What sessions do not do:

- The project must have the same path on both computers. Pi maps paths differing only in `-` vs `/` (`/work/a-b/c` and `/work/a/b-c`) to the same folder, so each lists the other's sessions.
- If two copies of a session have conflicting content for the same entry (which Pi never produces in normal use), Sync skips merging. Both copies stay untouched, and `/sync now` reports the conflict. This version offers no conflict choice for sessions.
- If the disk fills up while appending messages, a session file can end mid-line. The next sync completes it. If Pi writes before that, the corrupted line cannot be read and `/sync now` reports a sync failure.
- If Pi's sessions folder itself sits on a network share, concurrent writes by Pi and Sync can overwrite each other.
- Two local Pi windows with the same session open do not see each other's messages and diverge into separate branches, just as without Sync.
- If a computer sleeps right after a turn before pushing completes, another computer receives the previous turn.
- Only sessions directly inside each project folder sync (matching `pi -c`). Nested extension sessions such as `pi-subagents` runs do not sync.
- Only Pi's default sessions folder syncs. Sessions stored elsewhere or disabled via `sessionDir`, `--session-dir`, `--no-session` or `PI_CODING_AGENT_SESSION_DIR` do not sync, even with `/sync session`. Only version-3 Pi sessions sync, and symlinked session folders or files are skipped.
- A remote session's timestamp derives from its latest entry, so rare edge cases (such as Pi fixing a missing newline) can make `pi -c` pick different sessions across computers.
- On a network folder, change detection checks size, mtime and inode. Rewriting a file in place with identical size, mtime and inode is missed.
- Project files (committed or uncommitted), `auth.json`, external extension data, and truncated bash output do not sync.
- Each push to a Git location stores the full session blob in this computer's Git cache (`pi-lot-pack/sync/targets/<location>/`) until Git packs it.

### How two copies of a session are merged

Pi only adds lines to a session file, so Sync compares the copy on this computer with the copy on the location line by line:

1. If neither copy changed since they last had the same lines, Sync skips the session.
2. If only one side has the session, Sync copies it to the other side, unless you deleted it on this computer.
3. If one copy has lines that the other lacks, the merged session has every line of both. Each entry comes after the entry it follows, and otherwise the earlier one comes first. The same lines always give the same file on the location, whichever computer syncs.
4. The location gets the merged file. On this computer, Sync only adds the missing lines at the end of Pi's file, so the order of the lines can differ from the location.
5. If another computer changed the location in the meantime, Sync reads both sides again and tries once more. If that also fails, the next sync continues.

## Sign-in

![Sign in again: use a token, use a key for this repository only, or try again](../../extensions/sync/images/sign-in.png)

`pi-lot-pack/sync/targets/<location>/secrets/` stores the token or key for that location (readable only by your user, never synced, shown or logged, and deleted when the location is removed). Each location keeps one credential scoped to its exact URL. Tokens pass to Git via a URL-specific credential helper so they never appear on the command line and do not invoke your other credential helpers. Keys apply to that location only. Other access to the same repository uses your terminal's normal credentials. `Sign in again` generates a new key each time. Choosing `Try again` or an SSH config alias removes the saved credential once it succeeds. Your Git config and keychain are never modified.

## Limits

What belongs to one part is stated there. These apply everywhere:

- Pressing Esc during a Git fetch or push stops `git`, but not child processes such as `ssh`. A leftover lock file in the Git cache makes the location unusable. Remove it in `/sync` and add it again.
- Two Pi windows adding a location at the same moment can lose one of them.
- Git repositories using SHA-256 object hashes are not supported yet.
- Tested on macOS with local folders, local Git repositories, and a remote Git repository between two computers. Linux, Windows and syncing over a network share were not tested.
