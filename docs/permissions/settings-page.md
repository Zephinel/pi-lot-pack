# Permissions: the settings page

What the [Permissions README](../../extensions/permissions/README.md#the-settings-page) sums up, in full.

[Permission mode](#permission-mode) · [Sandbox](#sandbox) · [Approve for me](#approve-for-me) · [Folders Pi can work in](#folders-pi-can-work-in) · [Rules for commands](#rules-for-commands) · [Tools from extensions](#tools-from-extensions) · [Passwords and keys](#passwords-and-keys) · [Recent decisions](#recent-decisions) · [Allowed for this session only](#allowed-for-this-session-only) · [Permission diagnostics](#permission-diagnostics)

![The /permissions settings page](../../extensions/permissions/images/main-page.png)

`/permissions` opens the page. Each row opens a page of its own. On every page, the line under the list says what the row under the cursor is, and the line at the bottom names the keys that work there. In a list of rules, folders or tools, you can select several rows and change or remove them together. A change is saved at once, for every session, unless the page says that it holds for this session only.

Every rule and folder says where it applies:

| Where | Meaning |
|---|---|
| `this session` | Until this session ends. A new session starts without it |
| `this project` | In the project where it was saved |
| `all projects` | Everywhere |
| `built in` | Part of the extension. It cannot be removed |

## Permission mode

![The Permission mode page: the four modes, with the one in use marked](../../extensions/permissions/images/mode.png)

How strictly Pi treats commands and tools that no rule allows. The page lists You Shall Pass, Relaxed, Balanced (recommended) and Strict, with the one in use marked. What each does, and what holds in every mode: [how it decides](../../extensions/permissions/README.md#how-it-decides). To change the mode for this session only, use `/permissions level <mode> --session`.

## Sandbox

![The Sandbox page: its seven settings, and Run setup again](../../extensions/permissions/images/sandbox.png)

macOS only. Pi's `bash` runs in an operating-system sandbox. Most commands then run without asking because the sandbox limits the folders that commands can change and the sites that they can reach. The model is told these folders and sites.

The first time you turn it on, a short setup asks only what applies to your project. It asks whether commands can download from the sites for your project's languages, and which secret environment variables commands can see. After that, it lists what the sandbox allows and asks you to turn it on. **Run setup again** on the page starts it again.

| Setting | What it does |
|---|---|
| **Sandbox** | On or off |
| **Cache folders it can change** | Folders where package tools keep downloaded files, such as `~/.npm`, so that installs can use files that are already downloaded. Besides these, commands can change the folders that you let Pi read and change, and `/tmp` |
| **Sites it can download from** | Package sites by default, such as npm, PyPI, crates.io and GitHub. Pi asks you about other sites. A site that you allow always is listed here and can be removed. **All recommended sites** adds sites such as cloud providers and Linux package sources, after a question. A command can also send data to a site that it reaches |
| **Password and key variables it can see** | Environment variables that can hold passwords or keys. Commands in the sandbox cannot see them unless you allow them here. A variable that is hidden only because its value looks random is not listed |
| **Use your SSH agent** | Commands can ask your SSH agent to use its keys, for example to sign a commit. They still cannot read the key files or connect over SSH |
| **Use it in You Shall Pass** | Commands run in the sandbox in You Shall Pass too, and nothing is asked. Sites that are not on the list are denied. Pi can still run a command outside the sandbox when it needs to |
| **Commands that run outside the sandbox** | Commands that always run with your full access, such as `docker compose`. Your normal permission settings apply to them |

While the permission mode is You Shall Pass and **Use it in You Shall Pass** is off, commands do not run in the sandbox. The settings apply again when you choose another mode.

## Approve for me

![The Approve for me page: what it did in this session, then its four settings](../../extensions/permissions/images/approve-for-me.png)

A model that you choose answers routine permission questions for you. If the model does not allow a step, Pi can ask you. The page says whether it is on and with which model, and what it did in this session: requests to the model, answers reused, questions not answered, and the cost.

| Setting | What it does |
|---|---|
| **Approve for me** | On or off. It never decides about dangerous commands, password and key files, files that control what runs later, or your own rules |
| **Confidence needed** | `high`, `medium` or `low`: how confident the model must be before it allows a step |
| **Show while it decides** | When the model takes over 2 seconds, a box shows what it is deciding. `escape` lets you answer the question yourself |
| **Model** | The model that answers. When you choose another model, you are asked to agree again |

Before it is turned on, and when you choose another model, one question lists what is sent for each question:

- your latest message, and for a command, the whole command, each up to a length limit
- for a tool from an extension, where it comes from, its description (shortened) and its inputs, each up to a length limit
- the paths of the files and folders that the step uses, never the file contents
- the name of the tool, whether the step uses the network, why Pi asks, and how strict your permission settings are

Your home and project folders, user name and computer name are replaced. Values that look like passwords and keys are hidden. The rest of the conversation and your rules are not sent. If the model fails or takes over 4 seconds, Pi asks you. In subagents, in RPC mode and in sessions that cannot show a question, nothing is sent. If you start Pi with `--approve-for-me`, Approve for me also answers in print, JSON and RPC mode for that run, but never in subagents. The service possibly charges for each question. Each answer is listed under **Recent decisions**.

## Folders Pi can work in

![The page of folders: one that Pi can read and change, one that it can only read, and one that is blocked](../../extensions/permissions/images/folders.png)

Folders where Pi can read or change files without asking, unless other rules say no. Each row says what Pi can do there, the path, and where the rule applies:

- **read and change**: Pi can read and change files, and so can commands in the sandbox.
- **read only**: Pi can read files, but not change them.
- **blocked**: Pi cannot read or change anything here, even inside a folder that it can use.

**Add a folder** asks for the folder, then whether Pi can read and change files there or only read them. A folder that is too broad, such as your home folder, or that holds passwords and keys, cannot be added: choose a folder inside it. A folder's own page shows the whole path and lets you change what Pi can do there, or remove it. `/permissions trust` and `/permissions untrust` do the same from the command line.

In Relaxed mode, simple commands that name only these folders run without asking.

Pi can also read its own files without a rule: its documents, settings, extensions and skills, and earlier sessions in the current folder. In the rest of its folder, `~/.pi/agent`, it can list the file names. These are not in the list. To block one of them, add it under [Passwords and keys](#passwords-and-keys).

## Rules for commands

![The page of command rules: each command, its decision and where the rule applies](../../extensions/permissions/images/commands.png)

Rules that allow, ask about or deny a command. Each row shows how the command starts (`npm run`), or `exactly:` and one whole command, then the decision and where the rule applies.

**Add a rule** asks how the command starts, then for **Allow**, **Ask** or **Deny**. The rule applies in this project. **Change where it applies** switches it to all projects. A rule's own page changes its decision or removes it.

An allow rule cannot let a dangerous command run without asking, nor one that is too complex to tell what it does. For such commands, the page offers only **Ask** and **Deny**. An allow rule that has not let a command run is marked:

- `allow (no effect)`: the rule can never have an effect, for example one for `git push --force`.
- `allow (asked every time it matched)`: in the log, Pi asked about every command that the rule matched. The rule's page says how many commands it let run and how many Pi still asked about, and the last one.

**Environment variables a command can start with** lists names such as `CI` in `CI=1 npm test`. These variables do not trigger a question on their own. Other variable names still do. A variable that can change how programs run cannot be added here.

## Tools from extensions

![The page of tools from extensions: each tool and what applies to it](../../extensions/permissions/images/tools.png)

Tools that other extensions add to Pi. Each row shows the tool and what applies to it: allow, ask, deny, or not set (Pi asks). A tool that you allowed before it changed shows as `not set · asks again because the tool changed`. Press `f` to filter the list by state (Not set, Allow, Ask or Deny). A tool's page shows its name, the first sentence of its description, and its current setting, with **Not set** (removes the saved rule), **Allow**, **Ask** and **Deny**.

**Let a model read its code** lets a model read the tool's source files after one confirmation question. That question names the model, the folders it can read, and what is hidden. The model reports which inputs are file paths, and whether to allow the tool or ask each time. Nothing changes until you choose **Accept the suggestion** (or **Use the suggestion** on the tool's page). A tool that changes after it was read must be read again. Select several tools to change them together, or to have a model read their code after one question.

## Passwords and keys

![The Passwords and keys page: a file that Pi must never open, a file that it can open anyway, and the actions](../../extensions/permissions/images/passwords.png)

Files such as `.env` and SSH keys. Each row says **Never open** or **Open anyway**, the file or pattern, and where it applies.

- **See the built-in rules** lists the rules that apply by default. They cannot be removed.
- **Add files Pi must never open** takes a file name or a pattern, such as `**/*.pem` (every `.pem` file) or `~/secrets/**` (everything in `~/secrets`).
- **Let Pi open some of these anyway** takes a file that Pi can open even though a rule blocks it, such as `**/.env.test`, after a question. On its page, you can set, change or remove an end date: after that day, Pi does not open the files.

## Recent decisions

![The page of recent decisions: the time, allowed or blocked, who decided, and the call](../../extensions/permissions/images/decisions.png)

The row on the main page counts decisions from the last 7 days. The page lists the latest 30 decisions, newest first: the time, allowed or blocked, who decided (you, your rules, the default settings, Approve for me, the sandbox), and the call. A decision's page says why, and how the call ran. From there, **Always allow** saves a rule so that Pi stops asking about it (for a command, in this project). For a password or key file that was blocked, **Let Pi open … anyway** adds an exception, after the same question as on its page.

## Allowed for this session only

![The page of what you allowed for this session only: a folder and a command](../../extensions/permissions/images/session.png)

What you allowed for this session only: commands, tools, folders and files, a permission mode chosen for this session, and the sandbox turned on for this session. A new session starts without these. Remove one, or **Remove all of these**. The mode's row asks whether to return to your saved permission mode. `/permissions forget` removes all of them.

## Permission diagnostics

![The page of permission diagnostics: off, what they are for, the switch that turns them on, Statistics and Open the folder](../../extensions/permissions/images/diagnostics.png)

Off by default. When they are on, details of permission decisions are saved on this computer. They help you find out why a call was asked about, allowed or denied. The details are the call, the rules at that time, your latest messages, what Approve for me received and answered, your answer, and how the call ended. Nothing is uploaded, and no decision changes.

- **Permission diagnostics** turns them on or off. Turning them on shows what is saved and asks you to confirm, each time. This works only in Pi's terminal. They stay on in every Pi window and new session until you turn them off.
- **Statistics** counts what is saved, on four tabs. Files: how much is saved, since when, and how many records were not saved and why. Decisions: who allowed or blocked the calls, what Approve for me did, and how the calls ended. Completeness: whether something is missing from the saved details, and why. Tools: which kinds of tools were used. The page shows no command, message or path from the records. The files are read when you open it.
- **Open the folder** shows the files in Finder, or in the file manager of your computer.
- **Export the saved diagnostics…** copies everything that is saved to a new folder in `~/Downloads`, or in your home folder if there is none, after a question. `/permissions diagnostics export` asks the same question. It works only in Pi's terminal, even when diagnostics are off. The folder has the records, a `manifest.json` with the size and checksum of each file, and a `README.md` that [explains them](../../extensions/permissions/diagnostics-export.md). With it, you can look at the diagnostics of several computers together. Passwords and keys are looked for once more. Records that this changes are marked as no longer complete. So are records that refer to rules, tools or messages that are not in the files. The page says whether the export is complete and, if it is not, why. The saved files stay as they are, and nothing is uploaded.
- **Delete the saved diagnostics…** deletes them after a question, and says so when some could not be deleted. Your rules and the recent decisions stay. While the setting for diagnostics cannot be read, collecting is paused and nothing is deleted. To delete the files in that case, turn diagnostics off first. Turning them off deletes no saved files.

Messages that you wrote before you turned diagnostics on, or before you deleted what was saved, are not saved.

Passwords, keys and email user names are replaced where they are recognized. Some can remain, so treat the files as private. At 1 GB, collecting pauses, and nothing is deleted. What is not hidden, and what Pi can open in You Shall Pass, is in [known limits](limits.md#permission-diagnostics).
