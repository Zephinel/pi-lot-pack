# Super Footer: looks and effects

What the [Super Footer README](../../extensions/super-footer/README.md#looks-and-effects) sums up, in full.

[Blocks and colors](#blocks-and-colors) · [Between modules and at the ends](#between-modules-and-at-the-ends) · [Color sets](#color-sets) · [Space](#space) · [Effects](#effects) · [One module's own settings](#one-modules-own-settings)

![Eight looks in eight color sets: plain, a line between, dots between, separate blocks with round ends and a soft fill, powerline arrows, slants, flames with fading ends, one blue for every block with slanted ends](../../extensions/super-footer/images/looks.webp)

These are a preset's: each preset, and Custom, has its own (see [presets](../../extensions/super-footer/README.md#the-settings-page)).

## Blocks and colors

- `glyphs`: the shapes of joins and ends need Nerd Font characters, else the blocks stay separate and the ends are flat. It is
  outside the presets, `auto` by default: on in Ghostty, WezTerm and kitty, which bring the symbols, or when a Nerd Font is installed (not counted over
  SSH); set `nerd` or `unicode` when the guess is wrong.
- `fill`: what stands behind the text: `text` (nothing), `soft` (a tint) or `solid` (the color in full).
  Left out, only connected modules have a block: a tint on a dark terminal, full on a light one. `default` is as left
  out, for the presets that come with a fill. With `text`, an item among connected ones keeps thin round ends in a Nerd Font when both `ends` are `round`
  (none with other ends) and does not join. A module can have its own (`block` in `styles`). A background at the terminal's left or
  right edge (a block, the context bar's track) keeps one column clear, as many terminals stretch it over their margin. A tint's text reads on any terminal; how
  far the tint stands out from the background is a guess, as Pi does not give extensions that color.
- Each module has a color role: the directory, version control, what runs, the model, the cost, the cache, success,
  warning, error, or none. Red is only for errors. Two items that touch never share a color: the second takes another
  shade, and no item sinks into the background.
- `fillColor`: the blocks' color, whatever the join: `{ "color": "blue", "saturation": -20, "lightness": 10 }`, each optional.
  `color` is `own` (default), each block in its own color, or one of the nine colors for every block, as the color set
  draws it. `saturation` and `lightness` move only such a shared color. They go from
  -100 to 100 and move it from there: lightness 60% of the way to black or white at its ends, saturation all the way to
  gray or to the strongest color of that lightness. Gray has no saturation. A side that would change nothing that can be
  seen counts as 0, and the page's slider ends there. The color may be moved as near the background as you like; the
  letters always read at 4.5:1. On a tint the letters keep each module's own color, on a full block they
  are black or white. Where two blocks in it touch, every second one is a little lighter or darker, so the edge between
  them is seen; separate ones are all in the one color. A module whose color you chose keeps that color, or a shade of it where it
  touches a block too much like it.

## Between modules and at the ends

- `join`: what is between two modules next to each other.
  - Separate, with or without blocks: `space` (default; two columns between texts, one beside a block), or a sign:
    `line` (`│`), `dashed` (`┊`), `dot` (`·`), `bullet` (`•`), `slash` (`/`), `angle` (`›` on the left, `‹` on the
    right) or `bar` (`|`).
  - Connected, their blocks touch: `flat` at a straight edge, or `round`, `slant`, `arrow`, `flame`, `pixel`, `wave` or
    `honeycomb`, the first block's edge in that shape on the next one's color (on the right side the mirror, but for the
    last four, two columns wide). `flat` draws in any font. A
    module with no block is not connected.
- `ends`: the shape of a block's two ends, each set alone: `{ "outer": "fade", "inner": "arrow" }`. `outer` is the end
  toward the screen's edge, `inner` the one toward the middle: `flat`, `round` (default), `arrow` (points away from the
  block), `slant-up` (longer at the top), `slant-down` (longer at the bottom) or `fade` (`░▒▓`, `▓▒░`). Connected blocks
  have ends only at the outer sides of their strip; separate ones have both. `flat` and `fade`
  draw in any font. Powerline is the `arrow` join with `outer` `flat`, `inner` `arrow` and a
  `solid` fill.

## Color sets

- `palette`: `studio` (default, tuned by hand), `mist` (quiet), `pi` (studio with the hues of Pi's theme), `neon` (strong),
  `ember` (warm), `graphite` (gray with one accent), `phosphor` (one hue), or one of ten published terminal schemes:
  `catppuccin`, `tokyo-night`, `github`, `one-half`, `gruvbox`, `rose-pine`, `nord`, `dracula`, `solarized`,
  `kanagawa`. Each has a dark and a light variant, and the one for Pi's theme is used. Every text reads at
  4.5:1 at least on what it is drawn on. The schemes come from the iTerm2-Color-Schemes collection, `dracula`, `solarized` and
  `kanagawa` from their authors, each under its own licence (MIT or Apache-2.0), named in `palettes.ts`. They are as
  published, but for four bright colors of `solarized`, which are its text grays there and its accents here.

## Space

- `rowGap` (default `true`): a blank line between two rows. While another extension shows a page or a question, the
  footer and the rows above the input box make room for it. Under Super Footer's own page they stay, to show each
  change: the page gives up the lines they need, and only on a screen too short for that are they drawn without blank
  lines and, where two rows stand together, without fills, so pills never touch. A pill fills its whole line, as its
  round ends and arrows do, so two rows of pills always touch without a blank line; a taller terminal line does not
  part them. `padding` (0 to 2, default 1): spaces on each side of an
  item's text. How tall each line is belongs to the terminal (its line height setting), not to the footer.

## Effects

- `effects`: each effect on or off by itself, on the browser page:
  - `rainbow`: thinking levels `high` and above appear in rainbow colors.
  - `flow`: the rainbow flows while Pi works in blue, violet, pink and orange, there and back; once round in 6 seconds at `xhigh` and for a module's own `flow`, 12 at `high`, 3 at `max`.
  - `shimmer`: a light passes over running tools and the `writing` status.
  - `breath`: the `waiting for the model` and `compacting` statuses fade in and out, and while Pi compacts, so do `context`, `context.bar` and `context.left`.
  - `border`: the lines above and below the input box flow through the whole rainbow, one way with no seam, while Pi works (keeping Pi's working status in the top line), and are Pi's own at rest. Pi has one input box for all extensions: Super Footer draws the line on the one there, another extension's too (its prompt and keys stay its own; a label it writes on its border lines stays), and draws it again when another extension puts in its own later. Pi can only add the line by building the input box again, which moves the cursor to the end and loses undo, so it is added only while the input box is empty, once each time it is empty, and never over a draft; after a few trades with an extension that does the same, it waits a while.
  The context bar is green, yellow and red by place. The effects are in the text; a breath fades the whole pill. Text reads at 4.5:1 at rest and at 3:1 at least while it moves. Of the lights and breaths the footer gives, one moves at a time; the rainbow flows beside it, and an effect a module has of its own moves alongside. Nothing moves faster than every 80 ms, and only while Pi works and only with true color. `NO_COLOR` turns all color off.

  ![The moving effects: a light over a running tool, the thinking level and the line under the input box flowing, a breath while Pi waits or compacts](../../extensions/super-footer/images/effects.webp)

## One module's own settings

- `styles`: a module's own settings, for example `{ "git.status": { "format": "{branch}[ +{staged}][ ~{modified}]",
  "text": "accent", "bold": true } }`.
  - `block`: `text`, `soft` or `solid`, this module's own over `fill`.
  - `effect` (`none`, `rainbow`, `flow`, `shimmer`, `breath`): drawn with the switches off and not stilled by another
    one; it still moves only while Pi works.
  - `color`: one of `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`, `gray`, a darker or lighter tone of one of these
    (`blue-deep`, `blue-light`), which follows the theme and the palette as the color does, a color of Pi's
    theme (`accent`, `success`, `warning`, `error`, `muted`, `dim`, `text`, which change with the theme), or any color
    as `#rrggbb`. It is the module's block, with the letters set to read at 4.5:1;
    where the module has none it is not drawn (use `text`). It wins over the colors of states, such as the counts of `git.status`, the checks of `pr` or a
    context past its warning line; with no color chosen, or after Restore this module, the states
    have their colors again. A rainbow or flowing rainbow uses its own colors instead, while it is drawn: a solid block is then deep, so no state colors it, and a soft one keeps its tint.
  - `text`: the letters' color, from the same choices, drawn as chosen even where it reads badly. `bold: true`
    makes the letters bold; a colored solid block is bold already.
  - `format` (built-in modules only): what the module shows in place of its full text. `{name}` is one of the
    module's values (the browser page lists them with a name in words and what each shows now; a wrong name is told with the list); text in `[ ]` shows only when a
    value in it is not empty or 0; `\` before `{ } [ ] \` writes the character. Its shorter forms stay its own, and a
    format with nothing to show hides the module.
  - `effects` (`thinking`: `rainbow`, `flow`; `activity`: `shimmer`, `breath`; `context`, `context.bar`,
    `context.left`: `breath`): the footer's effects for this module alone, each `true` or `false`, such as
    `{ "shimmer": false }`; one not set is as `effects` has it. One set `true` is drawn whatever `effects` says and is not
    stilled by another moving one. A module's own `effect`, or a level's in `levels`, applies instead.
  - `warn` and `error` (`context`, `context.bar`): from what percent the number and the bar's cells turn yellow and red,
    70 and 90 by default. `levels` (`thinking`): an effect for a thinking level, such as `{ "high": "none", "low":
    "shimmer" }`; with none, high and above have a rainbow that flows while Pi works. A module's own `effect`
    applies to every level instead.
  The join, the ends and the color of the fill are the whole footer's. Restore this module on the browser page takes all
  of a module's settings back; Restore defaults takes back the whole preset. Custom goes back to how it started, with
  the changes it brought from a preset (kept in `start`).
