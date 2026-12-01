# Permissions: known limits

What the permission extension and tool sets do not do, or do only in part, today. The extension is a guardrail, not a security boundary: it does not defend against code that already runs inside Pi's process. "Not tested" marks what was read in code but not run.

[Secrets and what is sent](#secrets-and-what-is-sent) · [How a call is judged](#how-a-call-is-judged) · [The sandbox](#the-sandbox) · [Tool sets](#tool-sets) · [Reading a tool's code](#reading-a-tools-code) · [Several Pi windows](#several-pi-windows)

## Secrets and what is sent

### Values the working model sees

Before a secret enters the conversation it is replaced by a placeholder (`pi_hidden_…`), and put back before the tool runs.

- Only exact known formats, and the whole value of an environment variable whose name says secret, are found. `password: hunter22` and formats not seen before are sent as they are.
- A model can carry a value out through a file; nothing stops that.
- A value with characters the shell reads cannot go into a command; the model has to use it through a file.
- Not hidden: the text after `/compact`, an older session's thinking, the `signature` field of a tool's `details` in the session file, and a value in the site question of the sandbox (on your screen only).
- An extension loaded after this one sees the real values in `tool_call`.
- A value is not recognised when, at session start, it names a file on disk or appears in a path under the home or current folder. A file made after the session started with the same name can be reached through its placeholder.
- After a restart, old placeholders no longer work; the model reads the value again.
- Idle `sendMessage` text and your own `!` commands are hidden in requests and summaries, but stay in the session file. Tool output shows real values live and placeholders when a session is opened again.
- Compaction and branch summaries are hidden by changing the object Pi hands to `session_before_compact` and `session_before_tree`; a change in Pi's implementation would make the tests fail.

### Commands that read secrets (macOS, default mode)

Commands run by Pi's `bash` cannot read files on the secrets list, closed by the kernel.

- macOS only, and only Pi's `bash`: the `read` tool and your own `!` commands do not go through this.
- A process already running outside (launchd, an open tmux, the terminal app) can read for a command. Not tested.
- Files are listed by name: a secret file whose name does not look like one is not closed. Home patterns with wildcards (`~/keys/*.key`) and relative patterns (`src/**/key`) are held only by the rules, not the kernel. A `.env` that is a link to a file of another name is not closed.
- Files tracked in git can be read through git (`git archive`, `git log -p`). The keychain is not closed. `~/.npmrc` is not closed, so scripts and install scripts can read its token.
- Some programs are let through to their own secrets (for example `ssh`, `gh`). What is allowed is the program, not the use: `gh auth token` or `git credential fill` through `gh`'s helper can hand a token out (both are asked about); `ssh -F <file>` echoes lines of a file into its errors. Only `ssh` and `gh` were tested. A program that is a script or a version manager's shim is not let through and has to run outside the sandbox.
- Variables that look secret are taken away only from what Pi starts: one set in `.zshenv` still reaches the command.
- A program that starts its own sandbox (Chrome) cannot run inside; it has to run outside.
- Ordinary work that touches `.env` can fail with a clear error: `rm -rf`, `git stash -u`, `git add .` with an `.env.local` that is not ignored; `git diff` and `git commit -am` when a tracked `.env` changed; `git checkout other` keeps the old `.env`. An install script that copies `.env.example` to `.env` and then appends to it fails half way, and has to run outside.
- When a program treats an unreadable file as missing (zsh's `source .env`), the model only has a line of the system prompt to go by. A command that was blocked but still exits 0 (`cat .env | head`, `|| true`) gets no hint.

### Hiding secrets in what is sent to a model

Approve for me and reading a tool's code send text to a model with secrets hidden. The standard is "common forms do not leak".

- Not hidden: `$'…'` (except in `echo` and `printf`), `base64 <<<` text, literal defaults in `${VAR:-…}` and brace words, values in escaped quotes inside scripts that cannot be read again, JavaScript object keys and one-line JSON in a command, multi-line YAML values, `mysql -p…`, a run-together `MYAPIKEY`, and the values after headers and options in a line the shell parser cannot read.
- Hidden too much: format strings such as `printf '%s:%s'`, the second word of `-u root:root`, a whole `password=…&next=1`, commit ids in addresses, a long word right after the first line of a private key.
- In a command the parser can read, a `NAME=value` whose value holds `; & | < > ( )` is not found a second time; what follows it runs and is sent: a comment's `# TOKEN=ab3&xZ9q71`, for example.
- The last pass before sending reads the command as lines of settings too, so what runs after an empty value is hidden: `TOKEN=|cat .env` is sent as `TOKEN=****** .env`. Approve for me then sees less, which only makes it allow less; the permission decision always sees the real command.
- An expansion that is the whole value is hidden (``--token `hostname` `` is sent as `--token ******`). Inside backquotes with escapes, positions can be counted wrong and a piece of a secret sent.
- The consent question for Approve for me says that other forms are sent.

## How a call is judged

- **Pi's file tools:** the paths Pi opens are worked out by a copy of Pi's own path functions; a test compares them with every installed Pi version. That catches drift; it is not a guarantee.
- **Who sent a message:** your queued messages are counted, not identified. When an extension's message arrives first, a stop can end early, asking once more at most. Messages are recognised by text and time; one changed on the way, or after a restart, is not.
- **Refused folders:** on Linux, commands can still read them. On macOS, programs that bring their own sandbox (browsers, Codex CLI) cannot start while one is closed; `ls` shows the refused folder's own name; `rg` exits with 2 and `git status` prints a warning. Pi's grep lists the folder again before it runs, about 28 ms per search in a project (measured once).
- **A wider deny rule saved while a question waits:** answering "Always allow" saves a rule narrower than the deny; this call runs, the next one is still refused, and nothing suggests replacing the deny.
- **`pi -p --approve-for-me "x"`:** Pi reads the word after the flag as its value; write `pi --approve-for-me -p "x"`.
- **Runners** (`npx`, `uv run` and the like): the inner command owns its words. Whether it reads or writes still comes from the table of programs: `npx cat` may run a package called `cat`; `python x.py` is known only when it runs. A remembered runner rule stops at the first option: `uv run python3 /tmp/x.py --target staging` is remembered as `uv run python3 /tmp/x.py`.
- **A rule for a script** matches the command's text: once `python3 scripts/check.py` is saved, a rewritten file or other arguments are not asked about.
- **A link changed while a question is open** for a runner's inner target: the answer is used without asking again.
- **Whole folders written into protected configuration:** writing into a folder on the way to built-in protected paths (`.git`, `.agents`, `~/.config/fish`) is asked about once. Not seen: protected files deep inside a copied folder (`cp -R repo vendor/` brings `.git/hooks`), archive contents, `.git/modules/<name>`. Asked too often: `rsync -a .git/ /tmp/x/`, `mkdir .agents`. `tar`, `rsync` and `unzip` landings are left to the sandbox.
- **macOS and GNU options:** `ls` and `cp` are read both ways; a word listed only in one reading counts as a guess. GNU readings are never dropped; `POSIXLY_CORRECT` is not modelled; `mv` and other commands are read one way; GNU `cp --parents` is asked about as unreadable.
- **Quoted `~`:** `"~/x"` is taken as a path under home, though bash does not expand it: more questions, not fewer.
- **Certain and guessed paths:** provisional. A protected file name guessed in a command's arguments is still refused; wrapped commands' arguments count as guesses; git is read by its own syntax.
- **Non-path values starting with `/`** in loosely named inputs are asked about as paths, with no option to remember.
- **Replaced file tools:** a built-in file tool replaced by another extension is asked about once, as any tool.
- **Pi's own MCP tools** are treated as ordinary tools. No real MCP server was connected to check.
- **Aliases and functions** from your shell files are not seen; a command is judged by its name.
- **Secrets by a relative or `~` path in a line that cannot be read** are asked about every time; an exact rule does not waive it.
- **A deny suggestion** can name the run folder or an untrusted current folder.
- **codemode scripts:** each tool call inside is checked; `models.classify` and `models.generateImages` are not tool calls and are not seen. A `timeout_ms` the model sets also counts the time you take to answer.
- **Privilege tools** (`sudo`, `runuser`, `systemd-run`, `nsenter`, `osascript … with administrator privileges`) are found by name, also as an unknown program's argument (`make sudo`). `chroot`, `unshare` and others are only asked about. Code passed to `python3 -c` or `node -e` is checked only for a list of dangerous forms.
- **Secrets through their real location:** a path is judged as written and as resolved; either one being a secret refuses it. Reading the real location directly (`dotfiles/ssh/id_rsa` when `~/.ssh` links there) is not stopped: editing your dotfiles is ordinary work. The sandbox closes the resolved path.
- **Pi's grep of a folder:** secret files are listed first and left out; a glob that picks one is refused. A secret made between the listing and the search is read. Other extensions' search tools are judged only by their path argument. More than 200 files to leave out, more than a second or 100,000 files: asked.
- **Nested inputs:** a string at any depth is asked about only for secrets and refused folders; a nested path outside the project (a subagent's `cwd: "/etc"`) is not asked about when an allow rule covers the tool.
- **Some read-only builtins** (`whence`, `where`, `jobs`, `times`, `:`, `umask`, `ulimit -n`, `help`) are still asked about at balanced.
- **Values attached to options of unknown programs:** only `name=value` and a path-looking value after a short option are taken. Still allowed at relaxed: `--from-file=cfg=/etc/hosts`, short options run together before a path (`tar -czf/work/x.tgz`), `-i.env`, a lone `/` after a short option. `make PREFIX=/usr/local` is asked about at relaxed.
- **Unreadable options of read-only commands** (`grep --fil=x`) make the line unreadable; an exact allow rule then cannot see whether it points to a secret.
- **An ask rule inside a runner** under an exact allow of the whole line: allowed without asking.
- **`git checkout a.txt`** is not confirmed: it cannot be told from switching to a branch. `git checkout -- a.txt`, `git checkout .` and `git restore` are.
- **`/tmp`:** overwriting a file in `/tmp` is not asked about; a writable folder inside a read-only folder under `/tmp` cannot be opened; removals inside a script run in the sandbox are not seen. Writable folders that hold `/tmp` or the system's temporary folder (`/private`, `/private/var/folders`) protect only their top-level `.git/hooks` and the like, not nested repositories.
- **Reading a file while it is swapped for a link**, between the check and the open, and hard links inside a package being read, are not handled.

## The sandbox

- Your own `!commands` do not run in it.
- macOS only. On Linux the sandbox mode is not offered: the package skips wildcard read patterns and wildcard write protections there.
- The list of allowed sites is shared by the whole process; "allow while the command runs" holds for every command running at the time.
- `git init` and `git clone` cannot write `.git/config` and `.git/hooks` inside it.
- When saved settings cannot be used, tool calls pause and a running sandbox keeps its state. Answers given half way through the first-run guide are not kept after `/reload`. `gh` and `terraform` cannot reach HTTPS from inside.
- Secret files stay closed: `psql` and `git` cannot use passwords stored in `~/.pgpass` or `~/.git-credentials`.
- When the owning session turns the sandbox off while commands still run and another window turns it on, a session started meanwhile waits for those commands.
- When the owning process restarts, a subagent that arrives as it closes can become the owner and close the parent's sandbox when it ends.
- A request with a side effect sent by GET is not asked about once the network is allowed: the network layer sees only the method.

## Tool sets

- Without the sandbox mode, Read only commands cannot use the network; turn on the sandbox mode, or tick a tool such as `web_search`. Without the sandbox only the table of programs holds: `date -s`, `sort -T`, `git diff --textconv` get through.
- Two windows changing the same item of the same tool set: the later save wins; other items stay.
- After `d` fails to delete, the cursor still moves to the next row. Turning the network off while a command runs takes effect from the next command.
- With `tool_search` or `codemode` ticked, the model can see other tools' descriptions; calls are still refused. Subagents do not inherit the tool set.
- With OpenAI's `gpt-6` models, a removed tool's definition stays in the request with a line asking not to call it, to keep the prompt cache.
- In a Read only set, a read without a path in a line that cannot be read is not asked about.
- An accepted result cannot be removed on its own, only replaced by reading again. How accurate the read and write descriptions are has not been measured. With Anthropic, the note at the end of each request moves the last cache point; providers with automatic prefix caching are not affected.

## Reading a tool's code

- The window that decides opens one at a time and can cover the ticking window; that window comes back afterwards, nothing is lost.
- When another window accepts the results, the hint under the input box stays until the next change; `ctrl+shift+w` then shows nothing and the hint goes.
- Trying one tool again from the failed view starts a new round; the other failures leave the view.
- Six minutes without session events count as no answer: a model that only keeps the connection alive, or a compaction longer than that, fails and can be tried again.

## Several Pi windows

- When several processes take over an abandoned lock at the same moment, one save can be lost while the page reports success.
- A failure the system reports is shown in plain words; recognising it goes by error code and text, which is not a proof.
