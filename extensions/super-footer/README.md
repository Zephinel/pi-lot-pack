# Super Footer

**Replaces Pi's footer with configurable rows of built-in and custom modules, flexible joins (pills, arrows and more), 17 color sets, animations, an extension status protocol, and a live browser settings page.**

[Install](#install) · [What it shows](#what-it-shows) · [Modules of your own](#modules-of-your-own) · [Looks and effects](#looks-and-effects) · [The settings page](#the-settings-page) · [Commands](#commands) · [Files](#files) · [For other extensions](#for-other-extensions) · [Limits](#limits) · [Development checks](#development-checks) · [Looks in full](../../docs/super-footer/looks.md) · [The browser page in full](../../docs/super-footer/settings-page.md)

![The four presets of Super Footer, while Pi works](images/presets.webp)

## Install

```bash
pi install npm:pi-lot-pack-super-footer
```

Run `/reload` in Pi afterward. Needs Pi 1.11.0 or later and Node.js `>=22.19.0`.

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## What it shows

`balanced`, the default, has two rows with a blank line between them. The status texts of other extensions (such as `permissions: balanced mode`) and the items they send come at the right of the second row.

| Module | Shows |
|---|---|
| `cwd` | The directory, with your home as `~` |
| `git.branch` | The branch, or `detached` |
| `git.status` | `+` staged, `~` changed, `?` new, `!` in conflict, `⇡` to push, `⇣` to pull (empty when clean) |
| `session` | The session name, when it has one |
| `activity` | The tools running, or what Pi does: waits for the model, thinks, writes, compacts |
| `model` | The model |
| `thinking` | The thinking level, for a model that can think |
| `context` | How full the context is: yellow above 70%, red above 90% |
| `tokens` | Tokens sent and received in the session |
| `cache` | Prompt cache reads and writes, and how much of the latest prompt it served |
| `cost` | The cost of the session (`sub` when signed in with OAuth) |
| `speed` | Tokens per second of Pi's answer: a guess from the characters while Pi writes (`~62 tok/s`), Pi's own count when it ends |
| `*` | The status texts of other extensions that no row places, then the items they send |
| `status.<key>` | The status text another extension sets with `setStatus` under that key, such as `status.caveman`: placed, moved and hidden as a module of its own |

Not in the default rows (add them to a row to use them):

| Module | Shows |
|---|---|
| `provider` | The model's provider |
| `subscription` | `sub` when the provider signs in with OAuth |
| `context.bar` | The context fill as a bar of 10 cells, each filled in eighths, green to yellow to red. In a solid block, the whole block turns |
| `context.left` | Tokens left before Pi compacts by itself, from Pi's compaction settings |
| `compactions` | How many times the session was compacted |
| `cost.rate` | The session's cost per hour of `session.time`, after its first 5 minutes |
| `turn` | How many messages you sent in the session |
| `elapsed` | The time of the turn going on, then of the last one |
| `session.time` | The time spent in the session. A pause of more than 30 minutes without a new message does not count, unless Pi works |
| `time` | The time of day |
| `session.id` | The session's id, shortened |
| `messages` | Your messages and Pi's in the session |
| `version` | Pi's version |
| `host` | The machine's name (`ssh` prefix over SSH) |
| `container` | `docker` or `podman` when Pi runs in one |
| `git.lines` | Lines added and removed since the last commit |
| `git.state` | A rebase with its step, a merge, cherry-pick, revert or bisect going on |
| `git.worktree` | The name of a linked worktree |
| `pr` | The pull request of the branch and its checks, from `gh`, read each minute (trusted projects only) |
| `runtime` | The project's Node, Python, Go or Rust version (trusted projects only) |
| `custom.<name>` | Static text or a command of your own (below) |

The clock behind `time`, `session.time` and `cost.rate` wakes once a minute, and `elapsed` once a second while Pi works,
only when a row shows them. A provider's prompt cache lifetime is not given to extensions, so there is no cache timer.

**When a row is too narrow:**

- Every module first takes its short form. After that, from the lowest priority up, each module takes its shortest form and hides before the next one gives up more.
- The status texts of other extensions are truncated after the other modules give way. Texts with no room left are not drawn, and `/super-footer check` says so. The browser page can hide each one, and `priority` controls which gets room first when they share a row. Because the status of Permissions reports when calls are blocked or unasked, hiding it hides those alerts too.
- Items sent through the protocol that do not fit are counted as `+n`.

**When git is read:**

- In the background, never while drawing: after start, a branch change, tools that change files (`write`, `edit`,
  `bash`), and a change in the repository's git folder from anywhere else, such as a `!git push` or another terminal.
  A file that changes outside git, without a commit or `git add`, is read at the end of the next turn.
- A project's own files can make `git` run other programs, so `git.status` and `git.lines` run git with fsmonitor off,
  the repository's own filters, text conversion and external diff switched off, submodules left alone and nothing
  fetched. They need git 2.44 or newer (with an older git they show nothing).
- `pr` and `runtime` run `gh` and a runtime's version manager, which have no such protection. They run only in projects trusted with Pi's `/trust` (saved in `trust.json`, restart Pi after `/trust`). Pi's automatic trust for projects without `.pi` settings does not count because it says nothing about the repository.
- `/super-footer check` says whether they run here, and names those in your rows that do not. On the browser page, a
  module that shows sample data is drawn faded, and its tip says why.

## Modules of your own

```json
{
  "custom": {
    "note": { "text": "prod", "tone": "warning" },
    "k8s": { "cmd": ["kubectl", "config", "current-context"], "every": 30 }
  },
  "use": "custom",
  "presets": { "custom": { "rows": [{ "left": ["cwd", "custom.k8s"], "right": ["custom.note", "*"] }] } }
}
```

- A command runs as written, with no shell, every `every` seconds (5 to 86400, 60 by default), and shows its first
  line. Only commands a row shows run.
- It runs without a permission check, so a new command runs only after you allow it in `/super-footer` (Commands page). Until then it shows `not allowed` and sends one notice with the command. Your choices live in `super-footer-allowed.json` next to the settings, so editing the settings file alone cannot allow a command.
- On the same page, `Ask before a new command runs` off makes a new command run at once with the notice instead. Such a
  command is only noted as seen, so when you turn asking back on, it waits again.
- A command that fails or takes more than 3 seconds shows nothing.
- When a command times out or Pi stops, the command is stopped, but programs it started itself can keep running.

## Looks and effects

![Eight looks in eight color sets: plain, a line between, dots between, separate blocks with round ends and a soft fill, powerline arrows, slants, flames with fading ends, one blue for every block with slanted ends](images/looks.webp)

These are a preset's: each preset, and Custom, has its own.

| Setting | What it changes |
|---|---|
| `fill` | What stands behind the text: `text`, `soft` or `solid` |
| `fillColor` | Each block in its own color, or all in one, with its saturation and lightness |
| `join` | What is between two modules next to each other. Separate: `space` (default) or a sign (`│`, `·`, `›`, …). Connected, their blocks touch: at a `flat`, `round`, `slant`, `arrow`, `flame`, `pixel`, `wave` or `honeycomb` edge |
| `ends` | The shape of each block's two ends, each set alone: `outer`, toward the screen's edge, and `inner`, toward the middle. `flat`, `round` (default), `arrow`, `slant-up`, `slant-down` or `fade` (`░▒▓`) |
| `palette` | 17 color sets: seven of Super Footer's own and ten published terminal schemes, each dark and light |
| `effects` | `rainbow`, `flow`, `shimmer`, `breath` and `border`, each on or off. Moving effects run only while Pi works |
| `rowGap`, `padding` | A blank line between rows, and spaces around the text of each block |
| `styles` | One module's own block, colors, bold, effect, format and thresholds |

The shapes of `join` and `ends` need a Nerd Font, controlled by `glyphs`. We recommend [Maple Mono NF](https://github.com/subframe7536/maple-font) as your terminal font because it includes the Nerd Font characters for round ends and arrows (used in the pictures on this page).

![The moving effects: a light over a running tool, the thinking level and the line under the input box flowing, a breath while Pi waits or compacts](images/effects.webp)

Text reads at 4.5:1 or higher at rest and 3:1 or higher while an effect moves, except in a text color that you choose yourself. How each one works, and every value: [looks and effects](../../docs/super-footer/looks.md).

## The settings page

![The /super-footer page in the terminal, with the balanced preset in use](images/main-page.png)

`/super-footer` opens it in the terminal, with a preview of the footer, drawn from sample data and what other extensions show now, under the title. Each change is saved at once.

| Row | What it is |
|---|---|
| **Minimal** | One row: the directory, branch, speed, context and model. Plain, no effects |
| **Balanced** | The default: two rows with the main modules. Plain, with rainbow and moving border |
| **Detailed** | Three rows, one above the input box: Balanced plus lines changed, PR, context bar and cost per hour. Pills, with rainbow, flow and moving border |
| **Dashboard** | Three rows, one above the input box, with everything. Pills, every effect |
| **Custom** | Your own footer. The first time, it starts from a preset as it is then, or empty with only the items of other extensions (`*`) |
| **Open settings in browser** | Everything else: layout, modules, looks, colors, effects and formats. Not offered over SSH |
| **Nerd Font** | Whether your terminal has the characters for round ends and arrows: `auto`, `on` or `off` |
| **Commands** | Shown when a [module of your own](#modules-of-your-own) runs a command: which of these commands can run |
| **Check** | What the footer reads and shows, and why an item is not shown |

Each preset keeps its own changes, even while another is in use.

The settings page in the browser, from that row or `/super-footer web`:

![The browser settings page in use: choosing a preset and how modules meet, giving all blocks one color, shaping their ends, picking a color set, dragging a module from the library into a row, and opening the Effects page](images/web.webp)

| Part | What it is |
|---|---|
| **Presets** | At the top: put one in use with a click |
| **Layout** | Pi with its footer. Drag a module to another place, or click it for its own choices: fill, text color, effect and format |
| **Module library** | Every module. Drag one into a row to show it, or back here to remove it |
| **Style** | The fill, how modules meet, how blocks end, and the color set |
| **Effects** | The moving effects, the blank line between rows and the space around the text |
| **Undo**, **Restore defaults** | Revert the last change, or restore every default of the preset |

The page is served on this computer only, while it is open. Everything it does: [the settings page](../../docs/super-footer/settings-page.md).

## Commands

| Command | What it does |
|---|---|
| `/super-footer` | Opens the page in the terminal. Without a terminal view, it says the check in a notice |
| `/super-footer preset <name>` | Uses a preset, with the changes saved in it: `minimal`, `balanced`, `detailed` or `dashboard` |
| `/super-footer web` | Opens the settings page in the browser. Not offered over SSH, or in print and JSON mode, where Pi ends at once |
| `/super-footer check` | Says in a notice what the footer reads and shows: whether the settings are in use, the items other extensions sent and which are hidden at the current width. The Check row of `/super-footer` shows the same as a page |
| `/skill:super-footer <what you want>` | Asks the model to show an extension's status or change settings. It reads the extension's code and edits only Super Footer's settings once you agree, leaving the extension unchanged. Never offered automatically |

## Files

Under Pi's agent folder (`~/.pi/agent` unless Pi is configured otherwise):

| File | Holds |
|---|---|
| `pi-lot-pack/super-footer.json` | The settings. Every key is optional ([every key](skills/super-footer/references/settings.md)) |
| `pi-lot-pack/super-footer-allowed.json` | Which of your commands can run ([modules of your own](#modules-of-your-own)). Change it in `/super-footer`, not by hand |

An example of `super-footer.json`:

```json
{
  "use": "balanced",
  "presets": {
    "balanced": { "fill": "soft", "ends": { "inner": "arrow" }, "hide": ["session"], "priority": { "cost": 55 } }
  },
  "glyphs": "nerd"
}
```

The file is read again when you send a message, when Pi finishes a turn, and at once when Sync changes it. An invalid file is reported once, and the last good settings stay in use, including across `/reload` and new sessions. After Pi restarts, the default settings are used until the file is valid.

## For other extensions

An extension needs nothing for Super Footer: the status text it sets with Pi's `setStatus` becomes the module `status.<key>`, which you place and style like any module. If that text shows only now and then, the extension can name it in advance with an example (`super-footer:status`), and the browser page lists it before it shows. An extension that wants more (a tone, a short form, or a priority) sends items through Pi's event bus with nothing to import. See [`skills/super-footer/references/protocol.md`](skills/super-footer/references/protocol.md) for the protocol, limits and an example, and [`protocol.ts`](protocol.ts) for the types.

Super Footer also listens to Sync's protocol, without importing Sync: when a sync changed `super-footer.json`
(`sync:changed`), it reads the file again and redraws the footer, and it tells Sync that it does so (`sync:handles`), so
that Sync does not ask for `/reload` for it. Nothing watches the file.

## Limits

- Pi shows one footer: the extension that sets it last wins. When another extension takes the footer's place during a
  session, with its own footer or Pi's, Super Footer tells you once, and `/super-footer check` says so. It cannot say
  which extension because Pi does not tell.
- During `/reload` Pi shows its own footer for a moment.
- When Pi starts, it shows its own footer until each extension loaded before Super Footer has started. In
  `pi-lot-pack`, Super Footer is the first extension. If an extension in a package before it starts slowly, put the
  package with Super Footer before that package in `packages` in Pi's settings.
- Pi does not give extensions the routed model, the `(auto)` compaction mark or its own subscription check, so these
  differ from Pi's own footer.
- Pi's session file says when a compaction or a command you ran with `!` ended, not when it started. After a pause, the
  time they took counts as part of the pause, so `session.time` leaves it out when the two are more than 30 minutes together.
- The footer exists in the terminal view only.
- The footer does not say when Pi waits for your answer. Pi tells extensions that a view opened, but not whether it
  asks a question or is a page you opened, so the footer could not say it truly.

## Development checks

From the repository root, with the Node.js of `.node-version`:

```bash
npm run bootstrap
node --no-warnings --import ./test/support/own-agent-dir.mjs --test extensions/super-footer/test/*.test.mjs
npm run check
```

The pictures on this page are drawn by Super Footer's own code from sample data, in Pi's light theme with Maple Mono NF (`scripts/readme-images.mjs`). The browser page picture uses the real page served with the same sample.

Part of [Pi-lot Pack](../../README.md). The [changelog](https://github.com/Zephinel/pi-lot-pack/blob/main/CHANGELOG.md) lists what changed in each version. Licensed under the [Apache License 2.0](https://github.com/Zephinel/pi-lot-pack/blob/main/LICENSE).
