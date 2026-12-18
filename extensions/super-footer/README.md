# Super Footer

**Replaces Pi's footer with configurable rows of built-in modules, custom text or command modules, many ways for modules to meet (pills, arrows and more), seventeen palettes, moving effects, an inter-extension status protocol, and a live browser settings page.**

[What it shows](#what-it-shows) · [Custom modules](#modules-of-your-own) · [Looks & effects](#looks-and-effects) · [Pages & presets](#the-page-and-presets) · [Commands](#commands) · [Settings](#settings) · [Protocol](#for-other-extensions) · [Limits](#limits)

![The four presets of Super Footer, while Pi works](images/presets.webp)

## Install

```bash
pi install npm:pi-lot-pack-super-footer
```

Or every extension of Pi-lot Pack at once with `pi install npm:pi-lot-pack`. Install one or the other: with both, this extension loads twice.

## What it shows

`balanced`, the default, has two rows with a blank line between them. The status texts of other extensions (such as `permissions: balanced mode`) and the items they send come at the right of the second row.

| Module | Shows |
|---|---|
| `cwd` | The directory, with your home as `~` |
| `git.branch` | The branch, or `detached` |
| `git.status` | `+` staged, `~` changed, `?` new, `!` in conflict, `⇡` to push, `⇣` to pull; nothing for a clean tree |
| `session` | The session name, when it has one |
| `activity` | The tools running, or what Pi does: waits for the model, thinks, writes, compacts |
| `model` | The model |
| `thinking` | The thinking level, for a model that can think |
| `context` | How full the context is: yellow above 70%, red above 90% |
| `context.bar` | The same as a bar of 10 cells, each filled in eighths, green to yellow to red |
| `tokens` | Tokens sent and received in the session |
| `cache` | Prompt cache reads and writes, and how much of the latest prompt it served |
| `cost` | The cost of the session; `sub` when the provider signs in with OAuth |
| `speed` | Tokens per second of Pi's answer: a guess from the characters while Pi writes (`~62 tok/s`), Pi's own count when it ends |
| `*` | The status texts of other extensions that no row places, then the items they send |
| `status.<key>` | The status text another extension sets with `setStatus` under that key, such as `status.caveman`: placed, moved and hidden as a module of its own |

Not in the default rows; add them to a row to use them:

| Module | Shows |
|---|---|
| `provider` | The model's provider |
| `subscription` | `sub` when the provider signs in with OAuth |
| `context.left` | Tokens left before Pi compacts by itself, from Pi's compaction settings |
| `compactions` | How many times the session was compacted |
| `cost.rate` | The session's cost per hour, after its first 5 minutes |
| `turn` | How many messages you sent in the session |
| `elapsed` | The time of the turn going on, then of the last one |
| `session.time` | How long the session has been open |
| `time` | The time of day |
| `session.id` | The session's id, shortened |
| `messages` | Your messages and Pi's in the session |
| `version` | Pi's version |
| `host` | The machine's name; `ssh` before it over SSH |
| `container` | `docker` or `podman` when Pi runs in one |
| `git.lines` | Lines added and removed since the last commit |
| `git.state` | A rebase with its step, a merge, cherry-pick, revert or bisect going on |
| `git.worktree` | The name of a linked worktree |
| `pr` | The pull request of the branch and its checks, from `gh`, read each minute (trusted projects only) |
| `runtime` | The project's Node, Python, Go or Rust version (trusted projects only) |
| `custom.<name>` | A text or a command of your own (below) |

The clock behind `time`, `session.time` and `cost.rate` wakes once a minute, and `elapsed` once a second while Pi works,
only when a row shows them. A provider's prompt cache lifetime is not given to extensions, so there is no cache timer.

**When a row is too narrow:**

- Every module first takes its short form. Then, from the lowest priority up, a module takes its shortest form and goes
  away before the next one gives up more.
- The status texts of other extensions do not give way to width; they are only cut. The browser page can hide each one,
  and `priority` in the settings says which gets its room first when they share a row. The permission extension's
  status says when tool calls are blocked or nothing is asked: hidden, it is not seen.
- Items sent through the protocol that do not fit are counted as `+n`.

**When git is read:**

- In the background, never while drawing: after start, a branch change, tools that change files (`write`, `edit`,
  `bash`), and a change in the repository's git folder from anywhere else, such as a `!git push` or another terminal.
  A file that changes outside git, without a commit or `git add`, is read at the end of the next turn.
- A project's own files can make `git` run other programs, so `git.status` and `git.lines` run git with fsmonitor off,
  the repository's own filters, text conversion and external diff switched off, submodules left alone and nothing
  fetched. They need git 2.44 or newer; with an older git they show nothing.
- `pr` and `runtime` run `gh` and a runtime's version manager, which have no such protection, so they run only in
  projects that you trusted with Pi's `/trust` (saved in `trust.json`; restart Pi after `/trust`). Pi also trusts a
  project with no `.pi` settings on its own; that does not count, because it says nothing about the repository.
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
- It runs without a permission check, so a new command runs only after you allow it on the Commands page of
  `/super-footer`; until then it shows `not allowed`, and you get one notice with the command. Your choices are kept in
  `super-footer-allowed.json` next to the settings, so a write to the settings alone cannot allow a command.
- On the same page, `Ask before a new command runs` off makes a new command run at once with the notice instead. Such a
  command is only noted as seen, so when you turn asking back on, it waits again.
- When a command times out or Pi stops, the command is stopped, but programs it started itself can keep running.

## Looks and effects

![Eight looks in eight color sets: plain, a line between, dots between, separate blocks with round ends and a soft fill, powerline arrows, slants, flames with fading ends, one blue for every block with slanted ends](images/looks.webp)

These are a preset's: each preset, and Custom, has its own.

| Setting | What it changes |
|---|---|
| `fill` | What stands behind the text: `text`, `soft` or `solid` |
| `fillColor` | Each block in its own color, or all in one, with its saturation and lightness |
| `join` | What is between two modules next to each other. Separate: `space` (default) or a sign (`│`, `·`, `›`, …). Connected, their blocks touch: at a `flat`, `round`, `slant`, `arrow`, `flame`, `pixel`, `wave` or `honeycomb` edge. Shapes need a Nerd Font; `glyphs` says whether there is one |
| `ends` | The shape of each block's two ends, each set alone: `outer`, toward the screen's edge, and `inner`, toward the middle. `flat`, `round` (default), `arrow`, `slant-up`, `slant-down` or `fade` (`░▒▓`). Blocks that join have ends only at the outer sides of the strip. Shapes need a Nerd Font, else flat; `fade` draws in any font |
| `palette` | 17 color sets: seven of Super Footer's own and ten published terminal schemes, each dark and light |
| `effects` | `rainbow`, `flow`, `shimmer`, `breath` and `border`, each on or off; the moving ones move only while Pi works |
| `rowGap`, `padding` | A blank line between rows; spaces around each item's text |
| `styles` | One module's own block, colors, bold, effect, format and thresholds |

We recommend [Maple Mono NF](https://github.com/subframe7536/maple-font) as your terminal font: it is made for
terminals and has the Nerd Font characters for round ends and arrows. The pictures on this page use it.

![The moving effects: a light over a running tool, the thinking level and the line under the input box flowing, a breath while Pi waits or compacts](images/effects.webp)

Every text reads at 4.5:1 at least on what it is drawn on. How each one works, and every value: [looks and effects](../../docs/super-footer/looks.md).

## The page and presets

`/super-footer` in the terminal holds only what the browser page does not, or cannot over SSH: the presets,
`minimal`, `balanced`, `detailed` and `dashboard`, and Custom, with the one in use marked (Enter puts one in use; Custom,
the first time, starts from a preset as it is then or empty with `*`), Open settings in browser, the Nerd Font switch,
your commands and the check. Layout, modules, the look, colors, effects and formats are changed in the browser. Each
preset keeps its own changes, also while another is in use. Each change is saved at once, and a preview of the footer,
drawn from sample data with the status texts and items other extensions show now, stands under the title; Show sample
data, beside it, turns the sample off to show the footer as the terminal does now.

`/super-footer preset <name>` puts a preset in use, with its changes. Every preset shows the model's speed.

![The browser settings page: a preset and how modules meet picked with a click, one color for the fill and its saturation set, how blocks end and a color set picked, a module dragged into a row from the module library, the Effects page](images/web.webp)

**In the browser**: Open settings in browser on the first page, or `/super-footer web`, opens a page that shows Pi
with its footer, drawn by the same code as in the terminal, in the terminal's columns. Drag modules between rows, pick how
modules meet, a color set or a preset with a click, and open a module for its own choices; each change is saved at once, and Undo
takes back the last one. Page theme, at the top, colors the page itself with one of ten themes (Peach by default), or
with Auto, light or dark as Pi's theme is; the footer keeps Pi's colors. The page is served on `127.0.0.1` under a
one-time token, only while it is open, and is not offered over SSH. Everything it does:
[the settings page](../../docs/super-footer/settings-page.md).

| Preset | As it comes |
|---|---|
| `minimal` | One row: the directory, branch, speed, context and model. Plain, no effects. |
| `balanced` | The defaults: two rows with the main modules. Plain; the rainbow and the moving border. |
| `detailed` | Three rows, one above the input box: the defaults with lines changed, the PR, the context bar and cost per hour. Pills; the rainbow, flowing, and the moving border. |
| `dashboard` | Three rows, one above the input box, with everything. Pills, every effect. |

## Commands

| Command | Effect |
|---|---|
| `/super-footer` | Opens the page in the terminal. Without a terminal view, it says the check in a notice |
| `/super-footer preset <name>` | Uses a preset, with the changes saved in it: `minimal`, `balanced`, `detailed` or `dashboard` |
| `/super-footer web` | Opens the settings page in the browser. Not offered over SSH |
| `/super-footer check` | Says in a notice what the footer reads and shows (see [the skill and the check](#the-skill-and-the-check)) |

## Settings

`~/.pi/agent/pi-lot-pack/super-footer.json`. Every key is optional; the full list is in
[`skills/super-footer/references/settings.md`](skills/super-footer/references/settings.md).

```json
{
  "use": "balanced",
  "presets": {
    "balanced": { "fill": "soft", "ends": { "inner": "arrow" }, "hide": ["session"], "priority": { "cost": 55 } }
  },
  "glyphs": "nerd"
}
```

The file is read again when you send a message, when Pi finishes a turn, and at once when Sync changed it. A file that cannot be used is reported once,
and the last good settings stay in use, also across `/reload` and new sessions.

## For other extensions

An extension needs nothing for Super Footer: the status text it sets with Pi's `setStatus` is the module
`status.<key>`, which you place and style in the settings like any module. An extension that wants more (a tone, a
short form, a priority of its own) sends items through Pi's event bus; there is nothing to import. The protocol, its
limits and an example to copy are in
[`skills/super-footer/references/protocol.md`](skills/super-footer/references/protocol.md); the types are in
[`protocol.ts`](protocol.ts).

Super Footer also listens to Sync's protocol, without importing Sync: when a sync changed `super-footer.json`
(`sync:changed`), it reads the file again and redraws the footer, and it tells Sync that it does so (`sync:handles`), so
that Sync does not ask for `/reload` for it. Nothing watches the file.

## The skill and the check

- `/skill:super-footer <what you want>` asks the model to show an extension's status or change the settings. It reads
  the extension's code and changes only Super Footer's settings, once you agree; the extension is not changed. The skill
  is never offered to the model on its own.
- `/super-footer check` says what the footer reads and shows: whether the settings are in use, the items other
  extensions sent and which are hidden at the current width. The Check row of `/super-footer` shows the same as a page.

## Limits

- Pi shows one footer: the extension that sets it last wins. When another extension takes the footer's place during a
  session, with its own footer or Pi's, Super Footer tells you once, and `/super-footer check` says so. It cannot say
  which extension: Pi does not tell.
- During `/reload` Pi shows its own footer for a moment.
- When Pi starts, it shows its own footer until each extension loaded before Super Footer has started. In
  `pi-lot-pack`, Super Footer is the first extension. If an extension in a package before it starts slowly, put the
  package with Super Footer before that package in `packages` in Pi's settings.
- Pi does not give extensions the routed model, the `(auto)` compaction mark or its own subscription check, so these
  differ from Pi's own footer.
- The footer exists in the terminal view only.
- The footer does not say when Pi waits for your answer. Pi tells extensions that a view opened, but not whether it
  asks a question or is a page you opened, so the footer could not say it truly.

The pictures on this page are drawn by Super Footer's own code from sample data, in Pi's light theme with Maple Mono NF
(`scripts/readme-images.mjs`); the browser page is its real page, served with the same sample.
