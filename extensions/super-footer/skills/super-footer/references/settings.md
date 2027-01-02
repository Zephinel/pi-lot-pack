# Change what Super Footer shows

The settings are in the file that the `Settings:` line of `/super-footer check` names, usually
`~/.pi/agent/pi-lot-pack/super-footer.json`. The file is optional, and so is every key in it.
Super Footer reads it again when the user sends a message, when a turn ends, and at once when Sync changes it. A file it cannot use is reported once,
and the last good settings stay in use. After Pi restarts, the default settings are used until the file is valid.

## Keys

The footer in use is one of four presets or Custom. Each keeps its own changes: a key in `presets.<name>` overrides only that preset's value. Write into `presets.<use>` to change the active footer, or another preset when asked by name.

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
| `presets` | `{ "<name>": { ... } }`: changes for each preset, using the keys below. `presets.custom.from` names Custom's starting preset (omitted when Custom started with `*` only). | `{}` |
| `pageTheme` | Browser settings page theme (never changes the footer): `candy`, `mint`, `peach`, `sky`, `rose`, `night`, `grape`, `forest`, `ocean`, `ember`, or `auto` (matches Pi's theme). Outside presets. | `peach` |
| `sampleData` | Controls faded sample data for empty modules on the browser page (Show sample data). `false` matches the terminal footer. Never affects the terminal footer. Outside presets. | `true` |
| `glyphs` | `auto` enables Nerd Font glyphs in Ghostty, WezTerm, kitty, or when a Nerd Font is installed (not detected over SSH). Set `nerd` or `unicode` to override. | `auto` |
| `custom` | `{ "<name>": { "text": "...", "tone": "..." } }` or `{ "<name>": { "cmd": ["program", "arg"], "every": 60, "tone": "..." } }`. Shown as `custom.<name>` in a row. Names use `a` to `z`, `0` to `9` and `-`, start with a letter or digit, and have at most 32 characters. `tone` is `text`, `muted` (default), `dim`, `accent`, `success`, `warning` or `error`. | `{}` |

In `presets.<name>`:

| Key | Value |
|---|---|
| `rows` | 1 to 3 rows. Each row is `{ "left": [...], "right": [...] }` with module names from each edge. Add `"above": true` to draw the row above the input box. The footer always draws this many rows. |
| `hide` | Names not to show. |
| `priority` | `{ "<name>": 0 to 100 }`. When a row is too narrow, the lowest gives way first. |
| `fill` | `text` (no block), `soft` (tint) or `solid` (full color). Omitted, only connected modules have a block (tint on dark terminals, solid on light). `default` behaves the same for presets with a built-in fill. |
| `fillColor` | `{ "color": ..., "saturation": ..., "lightness": ... }` (each optional). `color` is `own` (default, per-module colors) or one color for all blocks (`gray`, `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`). `saturation` and `lightness` are integers from -100 to 100 (default 0, ignored for `own`). Gray has no saturation, and directions causing no visible change count as 0. Blocks in one color that touch alternate shade. A module's own `color` overrides this. |
| `palette` | `studio`, `mist`, `pi` (studio with Pi theme hues), `catppuccin`, `tokyo-night`, `github`, `one-half`, `gruvbox`, `rose-pine`, `nord`, `dracula`, `solarized`, `kanagawa`, `neon` (strong), `ember` (warm), `graphite` (gray with one accent) or `phosphor` (one hue). Each has dark and light variants matching Pi's theme. |
| `effects` | `{ "<effect>": true or false }` for `rainbow`, `flow`, `shimmer`, `breath` and `border` (see below). Omitted keys keep the preset's default. |
| `rowGap` | `true`: a blank line between two rows (omitted under `/super-footer`'s page only on very short screens). |
| `padding` | 0, 1 or 2 spaces on each side of the text in a block. Without a block, it changes nothing. |
| `join` | Separator between adjacent modules. Separate: `space` (default: two columns between text, one beside a block), `line` (`│`), `dashed` (`┊`), `dot` (`·`), `bullet` (`•`), `slash` (`/`), `angle` (`›`, `‹` on the right), `bar`. Connected: `flat` (any font), `round`, `slant`, `arrow`, `flame`, `pixel`, `wave`, `honeycomb` (need a Nerd Font, else separate). Applies only between modules (use `ends` for outer edges). |
| `ends` | `{ "outer": ..., "inner": ... }` (each optional) for ends facing the screen edge (`outer`) and middle (`inner`): `flat`, `round` (default), `arrow` (points away from the block), `slant-up` (longer at the top), `slant-down` (longer at the bottom), `fade` (`░▒▓` / `▓▒░`). Connected strips have ends only at their outer edges, and separate blocks have both. Shapes need a Nerd Font (flat without one), while `fade` draws in any font. Blockless modules have no ends, except a thin outline when both ends are `round` with a connected join. Powerline is `"join": "arrow", "ends": { "outer": "flat", "inner": "arrow" }, "fill": "solid"`. |
| `styles` | `{ "<module>": { ... } }` (each optional). `block` sets `text`, `soft`, or `solid`. `effect` sets `none`, `rainbow`, `flow`, `shimmer`, or `breath`. `color` and `text` accept `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`, `gray`, `<color>-deep`, `<color>-light`, Pi theme colors (`accent`, `success`, `warning`, `error`, `muted`, `dim`, `text`), or `#rrggbb`. `color` sets the block background (with readable text unless `text` is set, which draws verbatim even if contrast is low) and overrides state colors. `bold` sets `true` for bold text (colored solid blocks are already bold). `format` (built-in modules only) uses `{value}`, `[ ]` when non-empty/non-zero, and `\` to escape `{ } [ ] \`. `warn` and `error` (`context`, `context.bar`) are 0 to 100 and default to 70 and 90. `warn` must be lower than `error`, so to set `warn` to 90 or more, set `error` too. `levels` (`thinking`) maps `off` through `max` to an effect. `effects` toggles per-module defaults (`thinking`: `rainbow`/`flow`, `activity`: `shimmer`/`breath`, `context`/`context.bar`/`context.left`: `breath`) as `true` or `false`. Omitted keys follow top-level `effects`, and `true` runs regardless of top-level switches, but `flow` also needs `rainbow` on, here or at the top level. |

An unknown key at the top, directly in a preset or in a row is reported and has no effect. One inside `custom`, `effects`, `ends`, `fillColor` or `styles` makes the file unusable. A wrong value in any preset's changes, in use or not, makes
the file unusable, and the reason names the preset.

## Presets

`/super-footer preset <name>` activates a preset with its saved changes, as does selecting it in `/super-footer` (which stays open). Change layout, modules and looks on the browser page (`/super-footer web`). Restore defaults removes `presets.<name>`. Custom started from a preset records that name in `from` and its initial changes in `start`, which Restore defaults restores. Do not write `start` by hand. Every preset includes `speed`. Default preset values:

| Name | Rows | `fill` | `effects` |
|---|---|---|---|
| `minimal` | 1: `cwd`, `git.branch` · `*`, `speed`, `context`, `model` | not set | none |
| `balanced` | the default rows below | not set | `rainbow`, `border` |
| `detailed` | 3 (first above input box): row 1 `cwd`, `git.branch`, `git.status`, `git.lines`, `pr` · `activity`, `elapsed`, row 2 `model`, `thinking`, `session` · `speed`, row 3 `context.bar`, `context`, `context.left`, `tokens`, `cache`, `cost`, `cost.rate` · `*` | `soft` | `rainbow`, `flow`, `border` |
| `dashboard` | 3 (first above input box): row 1 `cwd`, `git.branch`, `git.status`, `git.lines`, `pr` · `activity`, `elapsed`, row 2 `model`, `thinking`, `provider`, `session` · `speed`, `turn`, row 3 `context.bar`, `context`, `context.left`, `tokens`, `cache` · `cost`, `cost.rate`, `*` | `soft` | all five |

All have `palette` `studio`, `rowGap` `true`, `padding` 1, no `hide` and no `priority`.

Balanced's default rows in `super-footer.json`:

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
| `context` | How full the context is (yellow above 70%, red above 90%) | 100 |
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
| `session.time` | The time spent in the session. A pause of more than 30 minutes without a new message does not count, unless Pi works | 8 |
| `time` | The time of day | 5 |
| `session.id` | The session id, shortened | 3 |
| `messages` | The user's messages and Pi's | 6 |
| `version` | Pi's version | 2 |
| `host` | The machine's name (`ssh` prefix over SSH) | 32 |
| `container` | `docker` or `podman` | 31 |
| `git.lines` | Lines added and removed since the last commit | 65 |
| `git.state` | A rebase and its step, a merge, cherry-pick, revert or bisect | 85 |
| `git.worktree` | A linked worktree's name | 55 |
| `pr` | The branch's pull request and its checks, from `gh` (trusted projects only) | 58 |
| `runtime` | The project's Node, Python, Go or Rust version (trusted projects only) | 26 |
| `custom.<name>` | Static text or a command of the user's own, from `custom` | 30 |
| `*` | The status texts of other extensions that no row names, then the items they send that no row names | — |
| `status.<key>` | The status text another extension sets with `setStatus` under that key (such as `status.caveman`), hidden when unset | — |
| `<extension>.<name>` | One item another extension sends, such as `todo.progress` | its own, at most 55 |

Each name, and `*`, can appear in one place only. A status text named in a row draws there instead of at `*`, and one in `hide` is omitted. Without `*` in any row, unplaced status texts go to the last row. Protocol items appear only where `*` is or where a row names them.

## `pr` and `runtime` run only in trusted projects

A project's own files can make `git`, `gh` and a runtime's version manager run other programs, and Super Footer runs them in the background without a permission check. `git.status` and `git.lines` run in any repository with git's config programs disabled. `pr` and `runtime` run only in projects with a saved Trust decision from Pi's `/trust` (in Pi's `trust.json`, where a parent folder covers its subfolders). Pi's automatic trust for projects without `.pi` settings does not count. Elsewhere they show nothing, and `/super-footer check` names them. Super Footer has no setting for this, and the skill does not change Pi's trust: tell the user to run `/trust` in the project, then restart Pi.

## Looks, colors and effects

- With a `fill` or connected `join`, each item fills with its role color, and arrows sit on the next item's color. Join and end shapes use Nerd Font characters. `glyphs: "auto"` detects them: set `"glyphs": "unicode"` if boxes appear, or `"glyphs": "nerd"` if blocks stay flat despite having a Nerd Font.
- A module can set its own block color via `color` in `styles` (applies whenever the module has a block, otherwise use `text`). In a soft block (or with no `fill` on a dark terminal when a connected join gives it a block), the block is tinted and the text uses that color. On solid blocks, text picks black or white for contrast unless `text` is set. A rainbow or flowing rainbow uses its own colors while active: solid blocks turn deep without state colors, and soft blocks keep their own tint.
- `effects` toggles each effect independently: `rainbow` colors thinking levels `high` and above, and `flow` animates that rainbow while Pi works (faster at higher levels, requires `rainbow`). `shimmer` sweeps a highlight over running tools and `writing`, while `breath` fades `waiting for the model` and `compacting`. `border` flows a rainbow across the input box borders while Pi works (preserving Pi's working status). Super Footer adds it to the active input box, including another extension's, only while the box is empty, so drafts and undo history stay intact. It stays while the user types. The context bar uses green, yellow and red by `warn`/`error` thresholds regardless of effects, and in a solid block the whole block turns. Effects color the text, and breath fades the whole pill. Among footer lights and breaths, one moves at a time (light before breath), while rainbow flows beside it and per-module `effect` runs alongside. Animations run only while Pi works in true-color terminals. Elsewhere rainbow stands still and nothing moves. `NO_COLOR` disables all color.
- There are no other effects or colors. Say so when the user asks for one, and offer the closest option (`styles`, another palette, join, ends, or `effects`). Join and ends apply to the whole footer (individual modules can customize only `block`).

```json
{ "presets": { "balanced": { "join": "flat", "ends": { "outer": "fade", "inner": "fade" }, "palette": "catppuccin", "effects": { "shimmer": true, "breath": true } } }, "glyphs": "nerd" }
```

## How a narrow row gives way

First every module takes its short form. After that, from the lowest priority up, each module takes its shortest form and hides before the next one gives up space. Status texts of other extensions are truncated last, keeping at least 24 columns together. One with no room left is not drawn. When several share a row, the highest `priority` (default 0) gets space first.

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

A `custom` command runs as written, with no shell, every `every` seconds (5 to 86400), and shows its first line. One that fails or takes more than 3 seconds shows nothing. Before writing one, tell the user in one sentence: "This command runs every N seconds without a permission check." Tell the user that by default it runs only after they allow it in `/super-footer` (Commands page). Never write `super-footer-allowed.json` yourself because running commands is the user's choice on that page.
