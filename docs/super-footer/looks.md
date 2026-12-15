# Super Footer: looks and effects

![Plain, bracket, and plain with pills and with arrows, every effect on](../../extensions/super-footer/images/looks.webp)

These are a preset's: each preset, and Custom, has its own (see [presets](../../extensions/super-footer/README.md#the-page-and-presets)).

- `skin`: `plain` (default) or `bracket` (each item in `[ ]`). Pills, arrows and the other blocks are plain's `join`s
  (below), and how a block ends is `ends`. Their shapes need Nerd Font characters, else the blocks stay apart and the ends are flat. `glyphs` is `auto` by
  default: on in Ghostty, WezTerm and kitty, which bring the symbols, or when a Nerd Font is installed (not counted over
  SSH); set `nerd` or `unicode` when the guess is wrong.
- `fill`: what stands behind the text in any look: `text` (nothing), `soft` (a tint) or `solid` (the color in full).
  Left out, as the join draws it: a join of blocks gives each item a block, a tint on a dark terminal and full on a
  light one; the others none. With `text` there, an item keeps thin round ends in a Nerd Font when `ends` is `round`
  (none with other ends) and does not join. A module can have its own (`block` in `styles`). A background at the terminal's left or
  right edge (a block, the context bar's track) keeps one column clear, as many terminals stretch it over their margin. A tint's text reads on any terminal; how
  far the tint stands out from the background is a guess, as Pi does not give extensions that color.
- Each module has a color role: the directory, version control, what runs, the model, the cost, the cache, success,
  warning, error, or none. Red is only for errors. Two items that touch never share a color: the second takes another
  shade, and no item sinks into the background.
- `join`: how modules next to each other meet, one choice for each look, as
  `{ "plain": "round", "bracket": "dot" }`; a look not named uses its default, and each look keeps its own while
  another is in use.
  - `plain`: `space-1`, `space-2` (default) or `space-3` between two texts (a block stays one column from its
    neighbor), or a sign between
    the modules: `line` (`│`), `dashed` (`┊`), `dot` (`·`), `bullet` (`•`), `slash` (`/`), `angle` (`›` on the left,
    `‹` on the right) or `bar` (`|`); or blocks: `apart` (blocks one column apart); `merged`, blocks that meet touch at a straight edge; `round`, `slant-up`, `slant-down`, `flame`, `pixel`, `wave`, `honeycomb` or `arrow`, the first block's edge in that shape on the next one's color (on the right side the mirror); `one-color`, every block in one gray with a line between two. The shapes need a Nerd Font, else the blocks stay apart; `merged` and `one-color` draw in any font. A module with no block does not join. One whose color
    you chose joins in that color, but in `one-color` it stays out of the gray and keeps its own ends. On a tint the
    letters of a gray block keep each module's own color; on a full block they are black or white.
  - `bracket`: `space` (default), `touch` (`[a][b]`; blocks touch at a straight edge), `line`, `dot`, `slash` or `angle`.
- `ends`: the shape at the left and right ends of a block, in either look: `flat`, `round` (default), `arrow`
  (points away from the screen's edge, flat at it), `slant-up`, `slant-down`, `flame`, `pixel`, `wave`, `honeycomb` or
  `fade` (`░▒▓`, `▓▒░`). Blocks that join have ends only at the outer sides of their strip; blocks apart have both. The
  shapes need a Nerd Font, else they are flat; `flat` and `fade` draw in any font. Powerline is the `arrow` join with
  `arrow` ends and a `solid` fill.
- `palette`: `studio` (default, tuned by hand), `mist` (quiet), `pi` (studio with the hues of Pi's theme), `neon` (strong),
  `ember` (warm), `graphite` (gray with one accent), `phosphor` (one hue), or one of ten published terminal schemes:
  `catppuccin`, `tokyo-night`, `github`, `one-half`, `gruvbox`, `rose-pine`, `nord`, `dracula`, `solarized`,
  `kanagawa`. Each has a dark and a light variant, and the one for Pi's theme is used. Every text reads at
  4.5:1 at least on what it is drawn on. The schemes come from the iTerm2-Color-Schemes collection, `dracula`, `solarized` and
  `kanagawa` from their authors, each under its own licence (MIT or Apache-2.0), named in `palettes.ts`. They are as
  published, but for four bright colors of `solarized`, which are its text grays there and its accents here.
- `rowGap` (default `true`): a blank line between two rows. While another extension shows a page or a question, the
  footer and the rows above the input box make room for it. Under Super Footer's own page they stay, to show each
  change: the page gives up the lines they need, and only on a screen too short for that are they drawn without blank
  lines and, where two rows stand together, without fills, so pills never touch. A pill fills its whole line, as its
  round ends and arrows do, so two rows of pills always touch without a blank line; a taller terminal line does not
  part them. `padding` (0 to 2, default 1): spaces on each side of an
  item's text. How tall each line is belongs to the terminal (its line height setting), not to the footer.
- `effects`: each effect on or off by itself, on the browser page:
  - `rainbow`: thinking levels `high` and above appear in rainbow colors.
  - `flow`: the rainbow flows while Pi works in blue, violet, pink and orange, there and back; once round in 6 seconds at `xhigh` and for a module's own `flow`, 12 at `high`, 3 at `max`.
  - `shimmer`: a light passes over running tools and the `writing` status.
  - `breath`: the `waiting for the model` and `compacting` statuses fade in and out, and while Pi compacts, so do `context`, `context.bar` and `context.left`.
  - `border`: the lines above and below the input box flow through the whole rainbow, one way with no seam, while Pi works (keeping Pi's working status in the top line), and are Pi's own at rest. Pi has one input box for all extensions: Super Footer draws the line on the one there, another extension's too (its prompt and keys stay its own; a label it writes on its border lines stays), and draws it again when another extension puts in its own later. Pi can only add the line by building the input box again, which moves the cursor to the end and loses undo, so it is added only while the input box is empty, once each time it is empty, and never over a draft; after a few trades with an extension that does the same, it waits a while.
  The context bar is green, yellow and red by place. The effects are in the text; a breath fades the whole pill. Text reads at 4.5:1 at rest and at 3:1 at least while it moves. Of the lights and breaths the footer gives, one moves at a time; the rainbow flows beside it, and an effect a module has of its own moves alongside. Nothing moves faster than every 80 ms, and only while Pi works and only with true color. `NO_COLOR` turns all color off.

  ![The moving effects: a light over a running tool, the thinking level flowing, a breath while Pi waits or compacts](../../extensions/super-footer/images/effects.webp)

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
  The look and the join are the whole footer's. Restore this module on the browser page takes all
  of a module's settings back; Restore defaults takes back the whole preset. Custom goes back to how it started, with
  the changes it brought from a preset (kept in `start`).
