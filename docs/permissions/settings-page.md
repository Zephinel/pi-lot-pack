# Permissions: the settings page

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

How strictly Pi treats commands and tools that no rule allows. The four modes are listed with what each does, and the one in use is marked:

- **You Shall Pass**: run everything without asking, except what your rules deny. Pi asks you to confirm this mode once.
- **Relaxed**: run simple commands in the folders that you allow, and ask about the rest.
- **Balanced** (recommended): ask before running commands that no rule allows.
- **Strict**: deny commands and tools that no rule allows.

In Relaxed and Balanced, Pi asks before a dangerous command, such as deleting a whole folder, unless a rule denies it; in Strict, Pi denies it. In every mode except You Shall Pass, files with passwords or keys stay blocked unless you allow one. In You Shall Pass, only your own deny rules (including folders you blocked and password or key patterns you added) block them. To change the mode for this session only, use `/permissions level <mode> --session`.

## Sandbox

macOS only. Pi's `bash` runs in an operating-system sandbox. Most commands then run without asking, because the sandbox limits the folders that commands can change and the sites that they can reach.

The first time you turn it on, a short setup asks only what applies to your project: whether commands can download from the sites for the languages that the project uses, and which environment variables that can hold passwords or keys commands can see. Then it says what the sandbox allows and asks you to turn it on. **Run setup again…** on the page starts it again.

| Setting | What it does |
|---|---|
| **Sandbox** | On or off |
| **Cache folders it can change** | Folders where package tools keep downloaded files, such as `~/.npm`, so that installs can use files that are already downloaded. Besides these, commands can change the folders that you let Pi read and change, and `/tmp` |
| **Sites it can download from** | Package sites by default, such as npm, PyPI, crates.io and GitHub. Pi asks you about other sites. A site that you allow always is listed here and can be removed. **All recommended sites…** adds sites such as cloud providers and Linux package sources, after a question. A command can also send data to a site that it reaches |
| **Password and key variables it can see** | Environment variables that can hold passwords or keys. Commands in the sandbox cannot see them unless you allow them here |
| **Use your SSH agent** | Commands can ask your SSH agent to use its keys, for example to sign a commit. They still cannot read the key files or connect over SSH |
| **Use it in You Shall Pass** | Commands run in the sandbox in You Shall Pass too, and nothing is asked. Sites that are not on the list are denied. Pi can still run a command outside the sandbox when it needs to |
| **Commands that run outside the sandbox** | Commands that always run with your full access, such as `docker compose`. Your normal permission settings apply to them |

While the permission mode is You Shall Pass and **Use it in You Shall Pass** is off, commands do not run in the sandbox. The settings apply again when you choose another mode.

## Approve for me

A model that you choose answers routine permission questions for you. If the model does not allow a step, Pi can ask you. The page says whether it is on and with which model, and what it did in this session: requests to the model, answers reused, questions not answered, and the cost.

| Setting | What it does |
|---|---|
| **Approve for me** | On or off. It never decides about dangerous commands, password and key files, files that control what runs later, or your own rules |
| **Confidence needed** | `high`, `medium` or `low`: how confident the model must be before it allows a step |
| **Model** | The model that answers. When you choose another model, you are asked to agree again |
| **Show while it decides** | When the model takes over 2 seconds, a box shows what it is deciding. `escape` lets you answer the question yourself |

Before it is turned on, and when you choose another model, one question lists what is sent for each question:

- your latest message, and for a command, the whole command, each up to a length limit;
- for a tool from an extension, where it comes from, its description and its inputs, shortened;
- the paths of the files and folders that the step uses, never the file contents;
- the name of the tool, whether the step uses the network, why Pi asks, and how strict your permission settings are.

Your home and project folders, user name and computer name are replaced. Values that look like passwords and keys are hidden. The rest of the conversation and your rules are not sent. If the model fails or takes over 4 seconds, Pi asks you. In subagents, in RPC mode and in sessions that cannot show a question, nothing is sent, unless you start Pi with `--approve-for-me`: then it also answers in print, JSON and RPC mode for that run, but never in subagents. The service can charge for each question. Each answer is listed under **Recent decisions**.

## Folders Pi can work in

Folders where Pi can read or change files without asking, unless other rules say no. Each row says what Pi can do there, the path, and where the rule applies:

- **read and change**: Pi can read and change files. With the sandbox on, commands can change files here too.
- **read only**: Pi can read files, but not change them.
- **blocked**: Pi cannot read or change anything here, even inside a folder that it can use.

**Add a folder…** asks for the folder, then whether Pi can read and change files there or only read them. A folder that is too broad, such as your home folder, or that holds passwords and keys, cannot be added: choose a folder inside it. A folder's own page shows the whole path and lets you change what Pi can do there, or remove it. `/permissions trust` and `/permissions untrust` do the same from the command line.

In Relaxed mode, simple commands that name only these folders run without asking.

## Rules for commands

Rules that allow, ask about or deny a command. Each row shows how the command starts (`npm run`), or `exactly:` and one whole command, then the decision and where the rule applies.

**Add a rule…** asks how the command starts, then for **Allow**, **Ask** or **Deny**. The rule applies in this project; **Change where it applies** switches it to all projects. A rule's own page changes its decision or removes it.

An allow rule cannot let a dangerous command run without asking, nor one that is too complex to tell what it does. For such commands, the page offers only **Ask** and **Deny**. An allow rule that has not let a command run is marked:

- `allow (no effect)`: the rule can never have an effect, for example one for `git push --force`.
- `allow (asked every time it matched)`: in the log, Pi asked about every command that the rule matched. The rule's page says how many commands it let run and how many Pi still asked about, and the last one.

**Environment variables a command can start with** lists names such as `CI` in `CI=1 npm test`. These variables do not trigger a question on their own. Other variable names still do. A variable that can change how programs run cannot be added here.

## Tools from extensions

Tools that other extensions add to Pi. Each row shows the tool and what applies to it: allow, ask, deny, or not set (Pi asks). A tool that you allowed before it changed shows as `not set · asks again because the tool changed`. Press `f` to filter the list by state (Not set, Allow, Ask or Deny). A tool's page shows its name, the first sentence of what it says it does, and what applies now, with **Not set** (removes the saved rule), **Allow**, **Ask** and **Deny**.

**Let a model read its code** lets a model read the files of the tool's source that it asks for, after one question that names the model, the folders it can read, and what is hidden. The model says which inputs of the tool are file paths, and whether to allow the tool or ask each time. Nothing changes until you choose **Use the suggestion**. A tool that changes after it was read must be read again. Select several tools to change them together, or to have a model read each of their code after one question.

## Passwords and keys

Files such as `.env` and SSH keys. Each row says **Never open** or **Open anyway**, the file or pattern, and where it applies.

- **See the built-in rules…** lists the rules that apply by default. They cannot be removed.
- **Add files Pi must never open…** takes a file name or a pattern, such as `**/*.pem` (every `.pem` file) or `~/secrets/**` (everything in `~/secrets`).
- **Let Pi open some of these anyway…** takes a file that Pi can open even though a rule blocks it, such as `**/.env.test`, after a question. On its page, you can set, change or remove an end date: after that day, Pi does not open the files.

## Recent decisions

The row on the main page counts decisions from the last 7 days; the page lists the latest 30 decisions, newest first: the time, allowed or blocked, who decided (you, your rules, the default settings, Approve for me, the sandbox), and the call. A decision's page says why, and how the call ran. From there, **Always allow…** saves a rule so that Pi stops asking about it (for a command, in this project). For a password or key file that was blocked, **Let Pi open … anyway…** adds an exception, after the same question as on its page.

## Allowed for this session only

What you allowed for this session only: commands, tools, folders and files, a permission mode chosen for this session, and the sandbox turned on for this session. A new session starts without these. Remove one, or **Remove all of these**. The mode's row asks whether to return to your saved permission mode. `/permissions forget` removes all of them.
