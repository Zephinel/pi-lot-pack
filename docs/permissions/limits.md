# Permissions: known limits

What the [Permissions](../../extensions/permissions/README.md#limits) and [Toolsets](../../extensions/toolsets/README.md#limits) READMEs sum up, in full.

What Permissions and tool sets do not do, or do only in part, today. Permissions is a guardrail, not a security boundary: it does not defend against code that already runs inside Pi's process. "Not tested" marks what was read in code but not run.

[Secrets and what is sent](#secrets-and-what-is-sent) · [How a call is judged](#how-a-call-is-judged) · [The sandbox](#the-sandbox) · [Tool sets](#tool-sets) · [Reading a tool's code](#reading-a-tools-code) · [Several Pi windows](#several-pi-windows)

## Secrets and what is sent

### Values the working model sees

Before a secret enters the conversation it is replaced by a placeholder (`pi_hidden_…`), and put back before the tool runs.

- Only exact known formats, and the whole value (8 characters or more) of an environment variable whose name says secret, are found. `password: hunter22` and formats not seen before are sent as they are.
- A model can carry a value out through a file. Nothing stops that.
- A value with characters the shell reads cannot go into a command. The model must use it through a file.
- Not hidden: text after `/compact`, an older session's thinking, the `signature` field of a tool's `details` in the session file, and values in sandbox site questions (screen only).
- An extension loaded after this one sees the real values in `tool_call`.
- A value is not recognized when, at session start, it names a file on disk or is part of the path of the home folder or the current folder. A file made after the session started with the same name can be reached through its placeholder.
- After a restart, old placeholders no longer work. The model reads the value again.
- Idle `sendMessage` text and your own `!` commands are hidden in requests and summaries, but stay in the session file. Tool output shows real values live and placeholders when a session is opened again.
- Compaction and branch summaries are hidden by modifying the object Pi hands to `session_before_compact` and `session_before_tree`. A change in Pi's implementation breaks the tests.

### Commands that read secrets (macOS, default mode)

Commands run by Pi's `bash` cannot read files on the secrets list, blocked by the kernel.

- macOS only, and only Pi's `bash`. The `read` tool and your own `!` commands are not subject to this.
- A process already running outside (launchd, an open tmux, the terminal app) can read for a command. Not tested.
- Files are listed by name: a secret file whose name does not look like one is not blocked. Home patterns with wildcards (`~/keys/*.key`) and relative patterns (`src/**/key`) are held only by the rules, not the kernel. A `.env` that is a link to a file of another name is not blocked.
- Files tracked in git can be read through git (`git archive`, `git log -p`). The keychain is not blocked. `~/.npmrc` is not blocked, so scripts and install scripts can read its token.
- Some programs can access their own secrets (for example `ssh`, `gh`). Access is granted per program, not per subcommand. `gh auth token` and `git credential fill` through `gh`'s helper can expose a token (both trigger a question). `ssh -F <file>` echoes lines of a file in its errors. Only `ssh` and `gh` were tested. A program that is a script or a version manager's shim is not granted access and must run outside the sandbox.
- Variables that look secret are removed only from what Pi starts. One set in `.zshenv` still reaches the command.
- A program that starts its own sandbox (Chrome) cannot run inside. It must run outside.
- Ordinary work that touches `.env` can fail with a clear error: `rm -rf`, `git stash -u`, and `git add .` with an unignored `.env.local`. `git diff` and `git commit -am` fail when a tracked `.env` changed, and `git checkout other` keeps the old `.env`. An install script that copies `.env.example` to `.env` and appends to it fails partway and must run outside.
- When a program treats an unreadable file as missing (zsh's `source .env`), the model only has a line of the system prompt to go by. A command that was blocked but still exits 0 (`cat .env | head`, `|| true`) gets no hint.

### Hiding secrets in what is sent to a model

Approve for me and reading a tool's code send text to a model with secrets hidden. The standard is "common forms do not leak".

- Not hidden: `$'…'`, `base64 <<<` text, literals in brace words, values in escaped quotes inside unreadable scripts, JavaScript object keys, and one-line JSON in commands. Multi-line YAML values, `mysql -p…`, `redis-cli -a …`, `curl -b …`, run-together `MYAPIKEY`, and header or option values in unparseable lines are also not hidden.
- Hidden too much: format strings such as `printf '%s:%s'`, the second word of `-u root:root`, a whole `password=…&next=1`, commit IDs in addresses, and a long word right after the first line of a private key.
- In a parseable command, a `NAME=value` whose value holds `; & | < > ( )` is not matched a second time. What follows it runs and is sent, such as a comment's `# TOKEN=ab3&xZ9q71`.
- The last pass before sending also reads the command as key-value lines, so what runs after an empty value is hidden (`TOKEN=|cat .env` becomes `TOKEN=****** .env`). Approve for me then sees less, which only makes it allow less. The permission decision always sees the real command.
- An expansion in backquotes that is the whole value is hidden (``--token `hostname` `` is sent as `--token ******`). One written as `$(…)` stays in view, and only what `echo` or `printf` prints in it is hidden (`TOKEN=$(echo ******)`). A secret that another program is given there is sent (`TOKEN=$(./decode ab3xZ9q71)`). Outside a shell assignment (such as `--token=…`, `env`, or a double-quoted script), only expansions right after `=` are read. An expansion after other text is sent (`ssh host "TOKEN=$A-$(echo ab3xZ9q71) …"`). Inside backquotes with escapes, positions can be counted wrong and a piece of a secret sent.
- The confirmation question for Approve for me says that other forms are sent.

### Permission diagnostics

Off unless you turn them on. They save details of permission decisions on your computer.

- Hiding is not complete. Not hidden: a random name in a file path, a random value shorter than 20 characters or in a message, and fewer than one in a hundred longer random values. Passwords not hidden: one with no name beside it (`login("bob", "…")`), a value built from pieces, and one in ordinary words without a digit or a sign. A user or computer name shorter than 5 characters is replaced only in the path of the home folder. Names of files, folders and projects are saved as they are.
- A value recognized in one call is replaced in everything saved about that call, but not in what was saved before.
- Some ordinary values look like a key and are hidden too, such as a commit ID after `make`, or a file with a random name. The record then says that something is hidden. A full commit ID stays only where git takes one and nothing else.
- A command, a file or a message longer than 256 KB keeps only its length. One longer than 128 KB keeps its beginning and its end.
- Pi's tools and Approve for me cannot open the files, the switch or its key in Relaxed, Balanced and Strict, even with an exception that you saved. On macOS, commands cannot either, unless they run outside this protection because you allowed it. On Linux and Windows, a script can open them when the path is only inside the script.
- **In You Shall Pass, Pi can read and change them, and can turn diagnostics on.** Built-in rules do not apply there. Commands are blocked from them only when they run in the sandbox.
- Other programs of the same user can always read them. Only file permissions protect them.
- A record says what the permission check knew. It does not know which sites a command reaches, what a script on the disk contains, or what a command changes.
- A list decides which written files are kept with their content (scripts, and files that decide what runs). A file that it does not know keeps only its length.
- Messages from before you turned diagnostics on, or from before you deleted what was saved, are not saved. A record says that they are missing. Only the times are compared. After the computer's clock was changed, a message can be taken for an earlier or a later one.
- While the setting for diagnostics cannot be read, calls are not saved and not counted, and the saved files cannot be deleted. Collecting continues when the setting is readable again. To delete the files before that, turn diagnostics off first.
- When you turn diagnostics off and the setting can be neither saved nor removed, they are off only in that window. A message says so. Other windows, and Pi after a restart, can still collect.
- When another extension changed a message or the session so that it is not plain data, the diagnostics do not read that part. The text of such a message is not saved, and a record says that it is missing. This includes the text that Approve for me got. Records that an earlier version saved are not corrected, and an export can contain part of such a message: nothing in them says reliably which message the text came from. The same applies to every message before the changed part when it hides the way back through the session.
- Who sent a message is known after Pi starts again only when diagnostics were on and saw it sent with the same words and pictures. After a restart, the author is unknown for a skill or template that Pi expanded, a message with a resized or converted image, or a message changed by another extension. Any message in a forked session or a copy with a new session ID also has an unknown author. The last message also has an unknown author if Pi ends suddenly, as do messages sent by you and an extension or another program at the same time. A copy of the session file with the same ID counts as the same session. Prompts in print and JSON mode always have an unknown author. A program that can read the key of the diagnostics and write their files can make a false author. A subagent without pi-subagents' mark, in a process of its own, is not told apart from another session without a screen.
- 9 of 10 ordinary calls that are allowed automatically are only counted. If Pi ends suddenly, about the last half second is lost.
- The statistics count what is saved. Calls that were only counted have no result and no completeness, and calls that were not saved are not in them.
- An exported folder is an ordinary folder of yours. The protection of the saved files does not apply to it. Pi can read it where your permission settings allow it, and Sync copies it if you add it. Deleting the saved diagnostics does not delete it.
- An export looks for secrets with the forms that are known now, in each record and in what comes later of the same call. It is not complete either, and it is not anonymous: names of files, folders and projects are in it.
- An export has what was saved when it began. If the files are deleted meanwhile, it stops and leaves nothing.
- The statistics and the export do not read a diagnostics folder that is itself a link. Collecting still writes into it, but who sent a message is then not known after Pi starts again. A link above it, such as a linked `~/.pi`, works.
- An export stops when its folder is moved or replaced while it is made. An incomplete copy can then stay in the folder that was moved, and at most an empty file in the folder that took its place.

## How a call is judged

- **Pi's file tools:** the paths Pi opens are computed by a copy of Pi's own path functions. A test compares them against every installed Pi version. That catches drift, but it is not a guarantee.
- **Pi before 1.11.0** removes a leading `@` from a file tool's path and makes its Unicode spaces plain, but the copy follows Pi 1.11.0 and keeps both as part of the name. With an earlier Pi, `read @.env` is judged as `@.env` but opens `.env`. Similarly, a `write` into a folder with a full-width space (U+3000) is judged as a new folder but writes into the folder with a plain space. Update Pi together with this package.
- **A file removed between the check and the open:** Pi's file tools other than `write` look the name up again when they run. If another call in the same turn removes the checked file before that, Pi can open an unchecked alternate spelling. Alternate spellings include a curly apostrophe, a decomposed accent, or a narrow or plain space.
- **Who sent a message:** your queued messages are counted, not identified. When an extension's message arrives first, a stop can end early, asking once more at most. Messages are recognized by text and time. One changed on the way, or after a restart, is not recognized.
- **Pi's own folder:** the parts that Pi can read without asking can hold a key. Examples include another extension's `config.json`, a proxy password in `settings.json`, or a key pasted into an earlier session in this folder. Two folders whose paths differ only in `/` and `-` (`a/b-c` and `a/b/c`) share one sessions folder in Pi. A sessions folder of your own (`sessionDir`) is not opened. In the rest of Pi's folder, the file names can be listed: the names in `sessions` show the paths of your other projects. A recursive search that follows links (`rg -L`, `grep -R`) also reads what the links lead to.
- **Refused folders:** on Linux, commands can still read them. For an unknown program, a word matching the folder's name (`tar cf a.tar vault`) is asked about, even when it names something else such as a script. A folder above it (`tar cf a.tar .`) is not asked about for what is in it. On macOS, the system still keeps the folder closed. On macOS, programs that bring their own sandbox (browsers, Codex CLI) cannot start while one is blocked. `ls` shows the refused folder's own name, `rg` exits with 2, and `git status` prints a warning. Pi's grep lists the folder again before it runs, about 28 ms per search in a project (measured once).
- **A wider deny rule saved while a question waits:** answering "Always allow" saves a rule narrower than the deny. This call runs, the next one is still refused, and nothing suggests replacing the deny.
- **`pi -p --approve-for-me "x"`:** Pi reads the word after the flag as its value. Write `pi --approve-for-me -p "x"`.
- **Approve for me and long inputs:** nothing is sent about a command longer than 16,000 characters, and you are asked. The inputs of a tool from an extension are shortened to 8,000 characters each, and your latest message to its first 8,000. The model answers without the rest, for example a "do not push yet" at the end of a longer message. A model with a small context possibly gives no answer for a long command. Pi then asks you.
- **A rule that allows `git push`** also covers a push that deletes branches on the remote (`--delete`, `--prune` or `:branch`). A question about a push that names its branch offers a rule for that push alone.
- **Runners** (`npx`, `uv run` and the like): the inner command owns its words. Whether it reads or writes still comes from the table of programs. `npx cat` possibly runs a package called `cat`, and `python x.py` is known only when it runs. A remembered runner rule stops at the first option: `uv run python3 /tmp/x.py --target staging` is remembered as `uv run python3 /tmp/x.py`.
- **A rule for a script** matches the command's text: once `python3 scripts/check.py` is saved, a rewritten file or other arguments are not asked about.
- If a path recorded for a call points somewhere else before the answer is used, the call is checked again. A scripts answer also checks the script folders the question named. The executable behind a command such as `.venv/bin/python`, programs found through `PATH`, a runner's inner target, and changes to a file's contents are not tracked. Files and links can also change between the check and execution.
- **Whole folders written into protected configuration:** writing into a folder on the way to built-in protected paths (`.git`, `.agents`, `~/.config/fish`) is asked about once. Not seen: protected files deep inside a copied folder (`cp -R repo vendor/` brings `.git/hooks`), archive contents, `.git/modules/<name>`. Asked too often: `rsync -a .git/ /tmp/x/`, `mkdir .agents`. `tar`, `rsync` and `unzip` landings are left to the sandbox.
- **macOS and GNU options:** `ls` and `cp` are read both ways. A word listed only in one reading counts as a guess. GNU readings are never dropped, `POSIXLY_CORRECT` is not modeled, `mv` and other commands are read one way, and GNU `cp --parents` is asked about as unreadable.
- **Quoted `~`:** for a program the extension does not model, `"~/x"` is still taken as a path under home because the program can expand `~` itself (more questions, not fewer). The same applies to redirection targets, wildcard words (`"~"/*`), and paths followed as folders or scripts (`cd "~/x"`, `git -C "~/x"`, `bash "~/x.sh"`).
- **Certain and guessed paths:** provisional. A protected file name guessed in a command's arguments is still refused. Wrapped commands' arguments count as guesses, and git is read by its own syntax.
- **Non-path values starting with `/`** in loosely named inputs are asked about as paths. For a value such as `/api/v1`, the option to remember allows the folder `/api`, not the input of the tool. For `/login` there is no option to remember.
- **Replaced file tools:** a built-in file tool replaced by another extension is judged as Pi's own when its parameters are exactly the same. Otherwise it is asked about once, as any tool.
- **Pi's own MCP tools** are treated as ordinary tools. No real MCP server was connected to check.
- **Aliases and functions** from your shell files are not seen. A command is judged by its name.
- **Secrets by a relative or `~` path in a line that cannot be read** are asked about every time. An exact rule does not waive it.
- **A deny suggestion** can name the run folder or an untrusted current folder.
- **codemode scripts:** each tool call inside is checked. `models.classify` and `models.generateImages` are not tool calls and are not seen. A `timeout_ms` the model sets also counts the time you take to answer.
- **Privilege tools** (`sudo`, `runuser`, `systemd-run`, `nsenter`, `osascript … with administrator privileges`) are matched by name, including as an unknown program's argument (`make sudo`). `chroot`, `unshare` and others are only asked about. Code passed to `python3 -c` or `node -e` is checked only for a list of dangerous forms.
- **Secrets through their real location:** a path is judged as written and as resolved. Either one being a secret refuses it. Reading the real location directly (`dotfiles/ssh/id_rsa` when `~/.ssh` links there) is not stopped because editing dotfiles is ordinary work. The sandbox blocks the resolved path.
- **Pi's grep of a folder:** secret files are listed first and left out. A glob that picks one is refused. A secret made between the listing and the search is read. Other extensions' search tools are judged only by their path argument. More than 200 files to leave out, more than a second or 100,000 files: asked.
- **Nested inputs:** a string at any depth is asked about only for secrets and refused folders. A nested path outside the project (a subagent's `cwd: "/etc"`) is not asked about when an allow rule covers the tool.
- **Values attached to options of unknown programs:** only `name=value` and a path-looking value after a short option are taken. Still allowed at relaxed: short options run together before a path from the root (`tar -czf/work/x.tgz`, which looks like `-Iinclude/x`), and a lone `/` after a short option. `make PREFIX=/usr/local` is asked about at relaxed.
- **Unreadable options of read-only commands** (`grep --fil=x`) make the line unreadable. An exact allow rule then cannot see whether it points to a secret.
- **An ask rule inside a runner** under an exact allow of the whole line: allowed without asking.
- **`git checkout a.txt`** is not confirmed because it cannot be distinguished from switching branches. `git checkout -- a.txt`, `git checkout .` and `git restore` are confirmed.
- **`/tmp`:** overwriting a file in `/tmp` is not asked about. A writable folder inside a read-only folder under `/tmp` cannot be opened, and removals inside a script run in the sandbox are not seen. Writable folders holding `/tmp` or the system temp folder (`/private`, `/private/var/folders`) protect only their top-level `.git/hooks` and similar paths, not nested repositories.
- **Reading a file while it is swapped for a link**, between the check and the open, and hard links inside a package being read, are not handled.

## The sandbox

- Your own `!commands` do not run in it.
- macOS only. On Linux the sandbox is not offered because the package skips wildcard read patterns and wildcard write protections there.
- Off macOS, "Allow commands that name only the folders that you let Pi use, for this session" allows the same commands without a sandbox. Only the paths a command names are checked: a build script, inline code or a program can change files anywhere and reach any site. Commands known to use the network are not included. A write to a remote is caught only where it is written out (`git push`, `npm publish`).
- A complex command that names only the readable parts of Pi's own folder runs in the sandbox without a question. Its text is checked, not what it opens. It can still read a file beside them (`models.json`) when it computes the path itself (such as with `dirname` or `.parent`). It cannot change anything there, and Pi's logins stay blocked.
- When a program that the extension does not know is given a protected file, such as `prettier --write .git/hooks/x`, Pi asks, and the command then runs in the sandbox. If the program does write there, that write fails. The command can already have changed other files. Pi can then ask to run it outside the sandbox. After **Allow changes to this file for this session**, Pi no longer asks about such a command, but it still runs in the sandbox. Only a command that shows the change, such as `cp` or `chmod`, runs outside the sandbox.
- Pi asks before it runs a protected file, such as a script of a skill. With the sandbox on, Pi also asks when a command gets a protected file and does not show what it does with it, such as `git add .agents/skills/x/SKILL.md`. The sandbox stops a change of the file, but it does not stop the command from running it. An allow rule counts for such a file only if the rule names the file. A rule for `python3` alone does not count. The rule holds for the words of the command: in another project, the same words name the file of that project. A command that does not name the file is not asked about for it. For example, `git commit` runs the hooks, and a project script can run a skill script.
- A folder that is protected itself, such as `/work/tool/.pi`, stays closed in the sandbox. A rule that lets Pi change files there does not open it for the sandbox. A build that writes in it fails. Pi can then ask to run it outside the sandbox.
- Three session choices end with `/reload`: the sandbox turned on for the session, "Allow commands that name only the folders that you let Pi use", and a session site allowance. Other answers for the session stay until the session ends.
- In You Shall Pass with "Use it in You Shall Pass" on, the sandbox stops mistakes, not the model. A command that the model asks to run outside, or one listed to run outside, runs outside without a question and is logged. On macOS, blocked folders stay blocked for a command that the model asks to run outside, but not for one that you listed. Nothing else leaves the sandbox. A push, or a write to protected configuration or outside the allowed folders, fails in the sandbox, so the model must ask to run it outside. This also applies to calls marked to run outside before switching to You Shall Pass, or approved through `request_approval` in You Shall Pass. The command fails in the sandbox, and the model runs it again with `outsideSandbox`. While the sandbox is not running, commands run outside as usual in You Shall Pass. A `--session` choice in one window holds until the session ends, `/reload`, `/permissions forget`, or a save in that window. A save in another window does not end it.
  <!-- pin: src/permissions/verdict-start.ts#L201-L219@3d9da445991d -->
- The list of allowed sites is shared by the whole process. A temporary site allowance covers that host for any command using the same sandbox, including commands that start later. It ends when the last running command finishes.
- `git init` and `git clone` cannot write `.git/config` and `.git/hooks` inside it.
- SSH does not work in the sandbox because the network allows only reads and cannot inspect SSH connections. Git commands over SSH (`git@host:` or `ssh://`), such as `git fetch`, `pull`, `clone`, `ls-remote` or `submodule update`, fail immediately, often with "Could not resolve hostname". The model then asks to run the command outside the sandbox, and you are asked as usual (in You Shall Pass, it is only logged). A push is not run in the sandbox, except in You Shall Pass with "Use it in You Shall Pass" on, where it fails the same way. A command listed to run outside is judged by your normal permission settings and can still trigger a question. Read-only tool sets cannot run these commands.
- "Use your SSH agent" lets commands use the agent's keys, for example to sign a commit when `user.signingkey` holds the public key itself. A key named by a file in `~/.ssh` cannot be read.
- A command can still trigger an unanswerable site question: non-HTTPS proxy connections (`curl --proxytunnel`, `nc -X connect`, `socat PROXY:`, plain gRPC) are asked about and then refused. The same happens when `core.sshCommand` or `GIT_SSH` sends ssh through the HTTP proxy, or when Pi's `shellCommandPrefix` resets `GIT_SSH_COMMAND`.
- When saved settings cannot be used, tool calls are blocked and a running sandbox keeps its state. Answers given partway through the first-run guide are not kept after `/reload`. `gh` and `terraform` cannot reach HTTPS from inside.
- Secret files stay blocked: `psql` and `git` cannot use passwords stored in `~/.pgpass` or `~/.git-credentials`.
- When the owning session turns the sandbox off while commands still run and another window turns it on, a session started meanwhile waits for those commands.
- When the owning process restarts, a subagent that arrives as it closes can become the owner and close the parent's sandbox when it ends.
- A request with a side effect sent by GET is not asked about once the network is allowed: the network layer sees only the method.

## Tool sets

- Without the sandbox, or without Permissions, read-only commands cannot use the network. Turn on the sandbox, or select a tool such as `web_search`. Without the sandbox, only the program table applies, so `date -s`, `sort -T` and `git diff --textconv` pass.
- When two windows change the same item of the same tool set, the later save wins. Other items stay, unless both save in the same instant, in which case one save can be lost.
- After `d` fails to delete, the cursor still moves to the next row. Turning the network off while a command runs takes effect from the next command. While another session in the same process (such as a subagent) runs a command with network access, a network request from a no-network command fails as if offline, without explaining why.
- With `tool_search` or `codemode` selected, the model can see other tools' descriptions. Calls to them are still refused.
- A tool outside the set is hidden from the model by a helper tool, while Pi still counts it as active (so other extensions see it). If Pi starts with `--tools` or `--exclude-tools` omitting that helper tool, excluded tools stay in the prompt and declarations, and calls to them are still refused. Switching sets changes the tools and system prompt on the next request, so the provider's prompt cache starts over. Turning on a tool during a limited session, such as `request_approval`, does the same. An extension that replaces the whole system prompt also removes the tool-set note. Calls outside the set are still refused.
- With `codemode` active and `codemode.mode` set to `only`, the model sees no tools in a set without `codemode`. Select it to expose tools. Not tested.
- `pi -p --toolset` with an unknown name runs without a limit and says nothing.
- In a read-only tool set, a read without a path in an unreadable line is not asked about.
- An accepted result cannot be removed on its own, only replaced by reading again. How accurate the read and write descriptions are has not been measured.

## Reading a tool's code

- The decision window opens one at a time and can cover the selection window. The selection window reappears afterward, and nothing is lost.
- When another window accepts the results, the hint under the input box stays until the next change. Pressing `ctrl+shift+w` then shows nothing and clears the hint.
- Trying one tool again from the failed view starts a new round. The other failures leave the view.
- Six minutes without session events count as no answer: a model that only keeps the connection alive, or a compaction longer than that, fails and can be tried again.

## Several Pi windows

- When several processes take over an abandoned lock at the same moment, one save can be lost while the page reports success.
- System failures are shown in plain words. Recognizing them relies on error codes and text, which is not a proof.
