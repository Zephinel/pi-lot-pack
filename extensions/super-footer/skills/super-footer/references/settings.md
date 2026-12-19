# Change what Super Footer shows

The settings are in the file the first line of `/super-footer check` names, usually
`~/.pi/agent/pi-lot-pack/super-footer.json`. The file is optional, and so is every key in it.
Super Footer reads it again when the user sends a message, when a turn ends, and at once when Sync changed it. A file it cannot use is reported once,
and the last good settings stay in use.

## Keys

The footer in use is one of four presets or Custom. Each keeps its own changes: what a key of `presets.<name>` gives
replaces that preset's own value, and only there. To change the footer the user sees, write into `presets.<use>`;
to change another preset, the user asks for it by name.

```json
{
  "use": "dashboard",
  "presets": { "dashboard": { "palette": "mist", "effects": { "shimmer": false, "breath": false } } },
  "glyphs": "nerd"
}
```

At the top of the file:

| Key | Value | Default |
|---|---|---|
| `use` | `minimal`, `balanced`, `detailed`, `dashboard` or `custom`: the footer in use. | `balanced` |
| `presets` | `{ "<name>": { ... } }`: the changes of each, with the keys of the next table. `presets.custom.from` names the preset Custom started from; without it Custom started with `*` only. | `{}` |
| `pageTheme` | The colors of the settings page in the browser, never the footer's: `candy`, `mint`, `peach`, `sky`, `rose`, `night`, `grape`, `forest`, `ocean`, `ember`, or `auto` (light or dark as Pi's theme is). Outside every preset. | `peach` |
| `sampleData` | Whether the footer on the settings page draws a module with nothing to show in the session now from sample data, drawn faded (Show sample data). `false` shows the footer as the terminal does now. Never the terminal's footer. Outside every preset. | `true` |
| `glyphs` | `auto`: on in Ghostty, WezTerm and kitty, which bring the symbols, or when a Nerd Font is installed (not counted over SSH); `nerd` or `unicode` to say so. | `auto` |
| `custom` | `{ "<name>": { "text": "...", "tone": "..." } }` or `{ "<name>": { "cmd": ["program", "arg"], "every": 60, "tone": "..." } }`. Shown as `custom.<name>` in a row. Names use `a` to `z`, `0` to `9` and `-`. `tone` is a color name of the theme, `muted` by default. | `{}` |

In `presets.<name>`:

| Key | Value |
|---|---|
| `rows` | 1 to 3 rows. Each row is `{ "left": [...], "right": [...] }`: module names from the left edge, and from the right edge; `"above": true` draws the row above the input box. The footer always draws this many rows. |
| `hide` | Names not to show. |
| `priority` | `{ "<name>": 0 to 100 }`. When a row is too narrow, the lowest gives way first. |
| `fill` | `text` (no block), `soft` (a tint of the item's color) or `solid` (its color in full). Left out, only connected modules have a block (a tint on a dark terminal, full on a light one). `default` is as left out, for a preset that comes with a fill. |
| `fillColor` | `{ "color": ..., "saturation": ..., "lightness": ... }`, each optional: the color of the blocks. `color`: `own` (default: each block in its own color), or one for all blocks: `gray`, `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple` or `pink`. `saturation` and `lightness`: whole numbers from -100 to 100, 0 (default) being the color as the color set draws it; with `own` they have no effect. Gray has no saturation, and a side on which nothing would change counts as 0. Where two blocks in the one color touch, every second one is a little lighter or darker. A module with a `color` of its own keeps it. |
| `palette` | `studio`, `mist`, `pi` (studio with the hues of Pi's theme), `catppuccin`, `tokyo-night`, `github`, `one-half`, `gruvbox`, `rose-pine`, `nord`, `dracula`, `solarized`, `kanagawa`, `neon` (strong), `ember` (warm), `graphite` (gray with one accent) or `phosphor` (one hue). Each has a dark and a light variant; the one for Pi's theme is used. |
| `effects` | `{ "<effect>": true or false }` for `rainbow`, `flow`, `shimmer`, `breath` and `border` (see below); one not named is as the preset has it. |
| `rowGap` | `true`: a blank line between two rows (left out under `/super-footer`'s own page only on a screen too short for it). |
| `padding` | 0, 1 or 2 spaces on each side of an item's text. |
| `join` | What is between two modules next to each other. Separate, with or without blocks: `space` (default: two columns between texts, one beside a block), `line` (`│`), `dashed` (`┊`), `dot` (`·`), `bullet` (`•`), `slash` (`/`), `angle` (`›`, `‹` on the right side), `bar`. Connected, their blocks touch: `flat` (a straight edge, in any font), `round`, `slant`, `arrow`, `flame`, `pixel`, `wave`, `honeycomb` (these need a Nerd Font, else separate). Only between two modules: how a block ends is `ends`. |
| `ends` | `{ "outer": ..., "inner": ... }`, each optional: the shape of each block's end toward the screen's edge (`outer`) and toward the middle (`inner`). `flat`, `round` (default), `arrow` (points away from the block), `slant-up` (longer at the top), `slant-down` (longer at the bottom), `fade` (`░▒▓` and `▓▒░`). Connected blocks have ends only at the two outer sides of their strip; separate blocks have both. Shapes need a Nerd Font and are flat without one; `fade` draws in any font. A module with no block has no ends, except where both are `round` and `join` is a connected one: a thin outline. Powerline is `"join": "arrow", "ends": { "outer": "flat", "inner": "arrow" }, "fill": "solid"`. |
| `styles` | `{ "<module>": { ... } }`, each key optional: `effect` (`none`, `rainbow`, `flow`, `shimmer`, `breath`); `color` and `text` (the pill's and the letters' color: `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`, `gray`, a tone of one of these as `<color>-deep` or `<color>-light`, a color of Pi's theme `accent`, `success`, `warning`, `error`, `muted`, `dim`, `text`, or `#rrggbb`); `bold` (`true` makes the letters bold; a colored solid block is bold already); `format` (built-in modules only: `{value}` names, `[ ]` shown only when a value in it is not empty or 0, `\` before `{ } [ ] \`); `warn` and `error` (`context`, `context.bar`: percents, 70 and 90 by default); `levels` (`thinking`: `{ "<level>": "<effect>" }` for `off` to `max`). `effects` (`thinking`: `rainbow`, `flow`; `activity`: `shimmer`, `breath`; `context`, `context.bar`, `context.left`: `breath`): the footer's effects for this module alone, each `true` or `false`; one not set follows the top-level `effects`, one set `true` is drawn whatever it says. `block` (`text`, `soft`, `solid`) is this module's own, over `fill`. `color` is the block's, so it is drawn only where the module has one; the letters stay readable on it unless `text` is set, which is drawn as given. A `color` wins over the colors of states (the counts of `git.status`, a failed check); left out, the states keep theirs. |

Any other key is reported as unknown and has no effect. A wrong value in any preset's changes, in use or not, makes
the file unusable, and the reason names the preset.

## Presets

`/super-footer preset <name>` puts a preset in use, with its changes; so does choosing it on the page of
`/super-footer`, which stays open. Its layout, modules and looks are changed on the browser page (`/super-footer web`).
Restore defaults there removes `presets.<name>`. Custom started from a preset keeps that preset's name in `from` and the
changes it started with in `start`; Restore defaults puts Custom back to those. Do not write `start` yourself. Every
preset has `speed`. Each preset's own values, before any change:

| Name | Rows | `fill` | `effects` |
|---|---|---|---|
| `minimal` | 1: `cwd`, `git.branch` · `*`, `speed`, `context`, `model` | not set | none |
| `balanced` | the default rows below | not set | `rainbow`, `border` |
| `detailed` | 3, the first above the input box: `cwd`, `git.branch`, `git.status`, `git.lines`, `pr` · `activity`, `elapsed`; `model`, `thinking`, `session` · `speed`; `context.bar`, `context`, `context.left`, `tokens`, `cache`, `cost`, `cost.rate` · `*` | `soft` | `rainbow`, `flow`, `border` |
| `dashboard` | 3, the first above the input box: `cwd`, `git.branch`, `git.status`, `git.lines`, `pr` · `activity`, `elapsed`; `model`, `thinking`, `provider`, `session` · `speed`, `turn`; `context.bar`, `context`, `context.left`, `tokens`, `cache` · `cost`, `cost.rate`, `*` | `soft` | all five |

All have `palette` `studio`, `rowGap` `true`, `padding` 1, no `hide` and no `priority`.

Balanced's rows, written as they would be in the file:

```json
{
  "presets": {
    "balanced": {
      "rows": [
        { "left": ["cwd", "git.branch", "git.status", "session"], "right": ["activity", "model", "thinking"] },
        { "left": ["context", "tokens", "cache", "cost", "speed"], "right": ["*"] }
      ]
    }
  }
}
```

## Names

| Name | Shows | Priority |
|---|---|---|
| `cwd` | The directory, with home as `~` | 60 |
| `git.branch` | The branch, or `detached` | 80 |
| `git.status` | `+` staged, `~` changed, `?` new, `!` in conflict, `⇡` to push, `⇣` to pull | 75 |
| `session` | The session name | 10 |
| `activity` | What Pi is doing now (waiting for the model, thinking, writing, compacting), including any running tools | 70 |
| `model` | The model | 90 |
| `thinking` | The thinking level, for a model that can think | 50 |
| `context` | How full the context is; yellow above 70%, red above 90% | 100 |
| `context.bar` | The same as a bar of 10 cells, green to yellow to red | 95 |
| `tokens` | Tokens sent and received in the session | 15 |
| `cache` | Prompt cache reads and writes, and how much of the latest prompt it served | 20 |
| `cost` | The cost of the session | 40 |
| `provider` | The model's provider | 35 |
| `subscription` | `sub` when the provider signs in with OAuth | 30 |
| `context.left` | Tokens left before Pi compacts by itself | 45 |
| `compactions` | How many times the session was compacted | 12 |
| `cost.rate` | The cost per hour, after the first 5 minutes | 25 |
| `speed` | Tokens per second of Pi's answer, live while it writes | 22 |
| `turn` | Messages the user sent in the session | 18 |
| `elapsed` | The time of the turn going on, then of the last one | 28 |
| `session.time` | How long the session has been open | 8 |
| `time` | The time of day | 5 |
| `session.id` | The session id, shortened | 3 |
| `messages` | The user's messages and Pi's | 6 |
| `version` | Pi's version | 2 |
| `host` | The machine's name; `ssh` before it over SSH | 32 |
| `container` | `docker` or `podman` | 31 |
| `git.lines` | Lines added and removed since the last commit | 65 |
| `git.state` | A rebase and its step, a merge, cherry-pick, revert or bisect | 85 |
| `git.worktree` | A linked worktree's name | 55 |
| `pr` | The branch's pull request and its checks, from `gh` (trusted projects only) | 58 |
| `runtime` | The project's Node, Python, Go or Rust version (trusted projects only) | 26 |
| `custom.<name>` | A text or command of the user's own, from `custom` | 30 |
| `*` | The status texts of other extensions that no row names, then the items they send that no row names | — |
| `status.<key>` | The status text another extension sets with `setStatus` under that key, such as `status.caveman`; nothing while that extension sets none | — |
| `<extension>.<name>` | One item another extension sends, such as `todo.progress` | its own, at most 55 |

Each name, and `*`, can be in one place only. A status text named in a row is drawn there and not at `*`; one in `hide`
is not drawn. Without `*` in
any row, the status texts that no row names go to the last row. Items sent through the protocol show only where `*` is
or where a row names them.

## `pr` and `runtime` run only in trusted projects

A project's own files can make `git`, `gh` and a runtime's version manager run other programs, and Super Footer runs
them in the background without a permission check. `git.status` and `git.lines` run in any repository, with git's
config programs switched off. `pr` and `runtime` run only in projects with a saved Trust decision from Pi's `/trust`
(Pi's `trust.json`; a parent folder's decision covers its subfolders). Pi also trusts a project with no `.pi` settings
on its own; that does not count. Elsewhere they show nothing, and `/super-footer check` names them.
Super Footer's settings file has no key for this, and the skill does not change Pi's trust: tell the user to run `/trust` in the project, then restart Pi.

## Looks, colors and effects

- With a `fill`, or a connected `join`, each item is filled with its role's color; an arrow sits on the next item's color. Their shapes and the
  shapes of `ends` are Nerd Font characters. `glyphs` is `auto` by default and guesses: when the user sees boxes, set `"glyphs": "unicode"`;
  when they see flat blocks though their font is a Nerd Font, set `"glyphs": "nerd"`. Without them the shaped joins keep
  the blocks separate and the shaped ends are flat; `flat` and `fade` draw in any font.
- Every palette has a dark and a light variant, chosen by Pi's theme. One module can have a pill color of its own in
  `styles` (`red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`, `gray`, each also as `<color>-deep` and `<color>-light`, a color of Pi's theme
  `accent`, `success`, `warning`, `error`, `muted`, `dim`, `text`, or any color as `#rrggbb`), drawn where
  the module has a block (`fill`, its own `block`, or a connected `join`; elsewhere use `text` for text color): the block is that color (in a soft block, or with no `fill` on a dark terminal, a tint of it with the color
  in the text), its text black or white, whichever reads, unless `text` is set. A rainbow or flowing rainbow on a module uses its own
  colors instead, while it is drawn: a solid block is then deep and shows no state; a soft one keeps its tint.
- Effects, each on or off by itself in `effects`: `rainbow`, the thinking level from `high` up in rainbow colors;
  `flow`, that rainbow flowing while Pi works in blue, violet, pink and orange, faster the higher the level (it needs `rainbow`); `shimmer`, a light over a running tool and
  over `writing`; `breath`, `waiting for the model` and `compacting` fading in and out; `border`, the lines above and
  below the input box flowing through the whole rainbow while Pi works, Pi's working status kept as it is (drawn on whatever
  input box is there, another extension's too, and again when another extension puts in its own later, while the input box
  is empty: Pi builds the box again to add it, so it never goes on over a draft). The context bar is green, yellow and red by place whatever the effects, at the lines `warn` and `error` of its style. The effects are in the letters; a
  breath fades the whole pill. Of the lights and breaths the footer gives, only one moves at a time, a light first, then a breath;
  the rainbow flows beside it. A module can have an effect of its own in `styles` (`none`, `rainbow`, `flow`, `shimmer`,
  `breath`): it is drawn whatever `effects` says, and moves alongside the others. Things move only while Pi works, in a terminal with true color; elsewhere the rainbow stands still and
  nothing else moves. With `NO_COLOR` set there are no colors at all.
- There are no other effects and no other colors. Say so when the user asks for one, and offer the closest: a color
  in `styles`, another palette, another join or other ends, or `effects`. The join and the ends are the whole footer's; one
  module cannot have its own, only its own `block`.

```json
{ "presets": { "balanced": { "join": "flat", "ends": { "outer": "fade", "inner": "fade" }, "palette": "catppuccin", "effects": { "shimmer": true, "breath": true } } }, "glyphs": "nerd" }
```

## How a narrow row gives way

First every module takes its short form. Then, from the lowest priority up, a module takes its shortest form and goes
away before the next one gives up more. Status texts of other extensions are only cut, and together they keep at least 24
columns; when several share a row, the one with the highest `priority` (0 when none is set) gets its room first.

## Examples

Hide the session name and keep the cost longer than the thinking level:

```json
{ "use": "balanced", "presets": { "balanced": { "hide": ["session"], "priority": { "cost": 55 } } } }
```

One row, with an extension's item next to the branch:

```json
{ "use": "balanced", "presets": { "balanced": { "rows": [{ "left": ["cwd", "git.branch", "todo.progress"], "right": ["model", "*"] }] } } }
```

## Commands of the user's own

A `custom` command runs as written, with no shell, every `every` seconds (5 or more), and shows its first line. It runs
without a permission check. `every` is 5 to 86400. Before you write one, tell the user in one sentence: "This command
runs every N seconds without a permission check." By default it runs only after the user allows it on the Commands
page of `/super-footer`: tell them so. Never write `super-footer-allowed.json` yourself; what runs is the user's
choice, made on that page.
