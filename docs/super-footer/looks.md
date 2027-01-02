# Super Footer: looks and effects

What the [Super Footer README](../../extensions/super-footer/README.md#looks-and-effects) sums up, in full.

[Blocks and colors](#blocks-and-colors) · [Between modules and at the ends](#between-modules-and-at-the-ends) · [Color sets](#color-sets) · [Space](#space) · [Effects](#effects) · [One module's own settings](#one-modules-own-settings)

![Eight looks in eight color sets: plain, a line between, dots between, separate blocks with round ends and a soft fill, powerline arrows, slants, flames with fading ends, one blue for every block with slanted ends](../../extensions/super-footer/images/looks.webp)

These are a preset's: each preset, and Custom, has its own (see [presets](../../extensions/super-footer/README.md#the-settings-page)).

## Blocks and colors

- `glyphs`: join and end shapes need Nerd Font characters, or blocks stay separate and ends stay flat. This setting is outside presets and defaults to `auto`. Auto turns Nerd Fonts on in Ghostty, WezTerm and kitty (which ship the symbols), or when a Nerd Font is installed (not detected over SSH). Set `nerd` or `unicode` when the guess is wrong.
- `fill`: what stands behind the text: `text` (nothing), `soft` (a tint) or `solid` (the full color). When omitted, only connected modules have a block (a tint on a dark terminal, solid on a light one). `default` behaves the same for presets that ship with a fill. With `text`, an item among connected ones keeps thin round ends in a Nerd Font when both `ends` are `round` (none with other ends) and does not join. A module can set its own block via `block` in `styles`. A background at the terminal's left or right edge (a block or the context bar's track) leaves one column clear because many terminals stretch it over their margin. Tint text stays readable on any terminal. How much the tint stands out from the background is an estimate because Pi does not expose that color.
- Each module has a color role: directory, version control, activity, model, cost, cache, success, warning, error, or none. Red is only for errors. Adjacent blocks that have their own colors never share one: the second takes another shade, and no item blends into the background.
- `fillColor`: the blocks' color for any join, `{ "color": "blue", "saturation": -20, "lightness": 10 }` (each field optional). `color` is `own` (default, each block in its own color) or one of the nine colors from the active color set. `saturation` and `lightness` adjust only that shared color, from -100 to 100. Lightness moves up to 60% toward black or white, and saturation moves to gray or to the strongest color at that lightness. Gray has no saturation. A direction that causes no visible change counts as 0, and the page slider stops there. You can move the color as close to the background as you like, and text still reads at 4.5:1. On a tint, text keeps each module's color. On a solid block, text is black or white, or the color set's own text or background color. When two blocks in this color touch, every second block shifts lighter or darker to show the edge. Separate blocks share the exact same color. A module with a chosen color keeps it, or shifts shade when touching a similar block.

## Between modules and at the ends

- `join`: what sits between two adjacent modules.
  - Separate, with or without blocks: `space` (default: two columns between text, one beside a block), or a sign: `line` (`│`), `dashed` (`┊`), `dot` (`·`), `bullet` (`•`), `slash` (`/`), `angle` (`›` on the left, `‹` on the right) or `bar` (`|`).
  - Connected, where blocks touch: `flat` at a straight edge, or `round`, `slant`, `arrow`, `flame`, `pixel`, `wave` or `honeycomb`. The first block's edge uses that shape on the next block's color (mirrored on the right side, except the last four, which are two columns wide). `flat` draws in any font. A module with no block is not connected.
- `ends`: the shape of a block's two ends, set independently: `{ "outer": "fade", "inner": "arrow" }`. `outer` faces the screen's edge and `inner` faces the middle: `flat`, `round` (default), `arrow` (points away from the block), `slant-up` (longer at the top), `slant-down` (longer at the bottom) or `fade` (`░▒▓`, `▓▒░`). Connected blocks have ends only at the outer sides of their strip. Separate blocks have both. `flat` and `fade` draw in any font. Powerline uses the `arrow` join with `outer` `flat`, `inner` `arrow` and a `solid` fill.

## Color sets

- `palette`: `studio` (default, tuned by hand), `mist` (quiet), `pi` (studio with the hues of Pi's theme), `neon` (strong), `ember` (warm), `graphite` (gray with one accent), `phosphor` (one hue), or one of ten published terminal schemes: `catppuccin`, `tokyo-night`, `github`, `one-half`, `gruvbox`, `rose-pine`, `nord`, `dracula`, `solarized`, `kanagawa`. Each has a dark and a light variant, matching Pi's theme. Every text reads at 4.5:1 or higher on its background. The schemes come from the iTerm2-Color-Schemes collection (`dracula`, `solarized` and `kanagawa` from their authors), each under its own license (MIT or Apache-2.0), named in `palettes.ts`. They have the colors that their source publishes, except four bright colors of `solarized` (text grays there, accents here).

## Space

- `rowGap` (default `true`): adds a blank line between rows. While another extension shows a page or question, the footer and rows above the input box make room for it. Under Super Footer's own page they stay visible to show each change. The page yields lines to them, and only on very short screens are they drawn without blank lines and without fills on adjacent rows so pills never touch. A pill fills its full line (as round ends and arrows do), so two rows of pills touch without a blank line. A taller terminal line does not separate them.
- `padding` (0 to 2, default 1): spaces on each side of the text in a block. Without a block, it changes nothing, and the page shows it only while it changes something in the footer. Line height belongs to your terminal, not the footer.

<!-- pin: extensions/super-footer/skins.ts#L151-L176@cbf0db63c3bd -->

## Effects

- `effects`: each effect toggles on or off independently on the browser page:
  - `rainbow`: thinking levels `high` and above appear in rainbow colors.
  - `flow`: needs `rainbow` on. The rainbow flows while Pi works in blue, violet, pink and orange, cycling back and forth. One cycle takes 6 seconds at `xhigh` (and for a module's own `flow`), 12 seconds at `high`, and 3 seconds at `max`.
  - `shimmer`: a light passes over running tools and the `writing` status.
  - `breath`: the `waiting for the model` and `compacting` statuses fade in and out. While Pi compacts, `context`, `context.bar` and `context.left` also breathe.
  - `border`: while Pi works, the lines above and below the input box flow continuously through the rainbow (keeping Pi's working status in the top line). At rest, they use Pi's normal borders. Because Pi has one input box for all extensions, Super Footer draws the border on whichever input box is active, including another extension's (keeping its prompt, keys and border labels). It reapplies the border if another extension installs a new box later. Pi adds the border by rebuilding the input box, which moves the cursor to the end and clears undo. Super Footer therefore applies it only when the input box is empty, never over a draft. After several exchanges with another extension doing the same, it pauses briefly.
  The context bar is green, yellow and red by threshold, except in a solid block, where the whole block turns yellow and then red. Effects color the text, and breath fades the whole pill. Text reads at 4.5:1 or higher at rest and 3:1 or higher while moving. Among footer lights and breaths, only one moves at a time. The rainbow flows beside it, and a module's own effect moves alongside. Nothing moves faster than every 80 ms, only while Pi works, and only with true color. `NO_COLOR` turns all color off.

  ![The moving effects: a light over a running tool, the thinking level and the line under the input box flowing, a breath while Pi waits or compacts](../../extensions/super-footer/images/effects.webp)

## One module's own settings

- `styles`: a module's own settings, for example `{ "git.status": { "format": "{branch}[ +{staged}][ ~{modified}]", "text": "accent", "bold": true } }`.
  - `block`: `text`, `soft` or `solid`, overriding `fill` for this module.
  - `effect` (`none`, `rainbow`, `flow`, `shimmer`, `breath`): drawn even when footer switches are off, and not paused by another effect. It still moves only while Pi works.
  - `color`: one of `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`, `gray`, a tone (`blue-deep`, `blue-light`), a Pi theme color (`accent`, `success`, `warning`, `error`, `muted`, `dim`, `text`), or `#rrggbb`. It sets the module's block color with text reading at 4.5:1 or higher. Without a block, it is not drawn (use `text` instead). On a solid block, it overrides state colors such as `git.status` counts, `pr` checks, and context warnings. On a soft block, text that shows a state keeps the state's color. Clearing the color or choosing Restore this module restores state colors. A rainbow or flowing rainbow uses its own colors while drawn: a solid block turns deep with no state color, and a soft block keeps its own tint.
  - `text`: the text color, using the same choices, drawn as chosen even if hard to read. `bold: true` draws bold text (colored solid blocks are already bold).
  - `format` (built-in modules only): customizes what the module displays. `{name}` inserts a module value (the browser page lists each value with its name and current output, and errors list valid names). Text in `[ ]` appears only when a value inside is not empty or 0. Prefix `{ } [ ] \` with `\` to show the literal character. Short forms stay independent, and a format producing empty text hides the module.
  - `effects` (`thinking`: `rainbow`, `flow` / `activity`: `shimmer`, `breath` / `context`, `context.bar`, `context.left`: `breath`): toggles footer effects for this module alone (`true` or `false`, such as `{ "shimmer": false }`). Omitted keys follow `effects`. Any key set to `true` runs regardless of `effects` (but `flow` also needs `rainbow` on, here or in `effects`) and is not paused by another effect. A module's own `effect` or a thinking level's `levels` entry takes precedence.
  - `warn` and `error` (`context`, `context.bar`): percentages where the number and bar cells turn yellow and red (defaults: 70 and 90). In a solid block, the whole block turns instead.
  - `levels` (`thinking`): sets an effect per thinking level, such as `{ "high": "none", "low": "shimmer" }`. Without an entry, a level follows `effects`, where only `high` and above can have a rainbow. A module's own `effect` applies to every level instead.
  The join, ends and fill color apply to the whole footer. On the browser page, Restore this module clears a module's custom settings, and Restore defaults resets the whole preset. Custom returns to its initial state, keeping the changes it started with (stored in `start`).
