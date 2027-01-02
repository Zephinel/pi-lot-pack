# Super Footer: the settings page in the browser

What the [Super Footer README](../../extensions/super-footer/README.md#the-settings-page) sums up, in full.

[Layout](#layout) · [Module library](#module-library) · [One module's choices](#one-modules-choices) · [Style and effects](#style-and-effects) · [Sample data](#sample-data) · [Undo](#undo) · [Page theme](#page-theme) · [The window](#the-window) · [Where it runs](#where-it-runs)

![The browser settings page in use: choosing a preset and how modules meet, giving all blocks one color, shaping their ends, picking a color set, dragging a module from the library into a row, and opening the Effects page](../../extensions/super-footer/images/web.webp)

Choose **Open settings in browser** on the first page, or run `/super-footer web`, to open the settings page. It renders Pi with its footer using the same code, colors and column width as your terminal. The page always uses true color, even when your terminal has 256 colors or `NO_COLOR` is set. When the window is narrower, the text scales down to 10px before scrolling horizontally. The page draws the footer cell by cell, with each column aligned to whole screen pixels. Block joins, ends, context bar cells and dots are drawn directly on the canvas instead of relying on fonts. Each change saves immediately and updates your terminal footer.

## Layout

![Layout: the footer as Pi draws it, Show sample data, and the buttons that add a row](../../extensions/super-footer/images/page-layout.png)

Drag a module to another place, or onto the module library to remove it. On a touch screen, hold a module or chip briefly, then drag it. Swiping from one scrolls the page. Any row can be removed when more than one row exists, which removes its modules from the footer. The place for other extensions' items (`*`) moves to the last row. Dropping a module or removing a row is rejected if that row changed elsewhere (terminal, another window, or the file) since the page last drew it. The page notifies you when that happens.

Rest the pointer on a module for what it shows. Tab reaches each module, and Enter or Space opens its choices.

## Module library

![The module library: the count, the search, and the modules by group, those in the footer faded](../../extensions/super-footer/images/page-library.png)

- The module library holds every module, by group: System, Git, Session, Model, Context and cost, Other extensions, and custom modules.
- A module that is in the footer already (in a row, or drawn where other extensions' items go) is faded here and keeps its shape. Drag it from here to move it. Dragging a module from the library and dropping it back on the library changes nothing.
- The count shows how many of the available modules are in the footer.
- Other extensions has the status texts there are now, and those an extension names in advance because they show only now and then, each with an example. You can place and style them before they show.
- The search finds a module by name, by what it shows or by group.

## One module's choices

Click a module for its choices in the side panel, in place of Style and Effects. Back to Style, Esc or a second click on the module restores Style. Each choice previews how it looks.

![The choices of the context module, first part: Show, and Fill with its color settings open](../../extensions/super-footer/images/page-module.png)

| Choice | What it does |
|---|---|
| **Show** | Shows or hides the module |
| **Fill** | The background behind its text, over the footer's own Fill: Same as footer, Text only, Soft or Solid |
| **Text color** | Default, one of the nine colors, each also light or deep, a color of Pi's theme, or any color from the picker |

- The button on a fill's tile opens this module's color under that fill: Same as footer, or the colors listed for Text color. It replaces the one color that all blocks share. Same as footer has the button only while the footer gives blocks. Opening one closes the others.
- Choosing a color there also activates that fill for the module, and one Undo reverts both.

![The choices of the context module, after its text color: Text contrast, Bold, Effect, Format, Warning thresholds, the footer effects and Restore this module](../../extensions/super-footer/images/page-module-more.png)

| Choice | What it does |
|---|---|
| **Text contrast** | How well its text reads on its background. When a chosen text color is hard to read, offers **Adjust to a readable color** to return to the readable default |
| **Bold** | Draws its text in bold |
| **Effect** | One effect for this module, or Same as footer |
| **Format** | For a built-in module, what it shows, with its values to click in. Enter saves it |
| **Warning thresholds** | Only for `context` and `context.bar`. Enter saves them |
| **Effect for each thinking level** | Only for `thinking`: one effect for a level, or Same as footer |
| **Footer effects for this module** | Each footer effect that the module's states trigger: Same as footer, or on or off for this module |
| **Restore this module** | Puts its own choices back to the defaults |

A format or a threshold that cannot be used is not saved, and the page says why. If a settings change makes a chosen text color hard to read, the page asks you to choose **Adjust to a readable color** or **Keep my text color**. Choosing a preset, Restore defaults and Undo do not ask.

## Style and effects

Style and Effects are at the top of the side panel, and the presets are at the top of the page. The text under each heading says what its choices do. For a preset or an effect, rest the pointer on it.

![Style, first part: Fill, and Between modules with its groups Separate and Connected](../../extensions/super-footer/images/page-style.png)

- **Fill** is the background behind the text. **Between modules** controls how they meet, in two groups: Separate and Connected. Each choice is a tile with its name and a sample.
- Clicking a fill, join, block end, color set or preset saves it and updates the footer. Moving the pointer over a choice changes nothing.
- Clicking the active choice writes nothing. Pressing a module with any pointer ends the previous press.

![The color of the Soft fill, opened with the button on its tile](../../extensions/super-footer/images/page-fill-color.png)

- The button on the Soft and Solid tiles opens fill color settings below the tile row, scrolling them into view when space is tight. Choose Each its own, or one of nine colors for all blocks. Opening one closes the other.
- Picking one color for all blocks shows sliders for saturation and lightness, plus Restore this color. A slider that causes no visible change is hidden, and tracks stop where further movement changes nothing. Dragging updates the footer live and releasing saves once. Arrow keys move by 1, and Page Up and Page Down move by 10. Picking another color resets both sliders to 0.
- Choosing a color there also activates that fill, and one Undo reverts both.

![Outer ends and Inner ends, a tile for each shape](../../extensions/super-footer/images/page-ends.png)

**Outer ends** and **Inner ends** control how blocks end. They appear only while they change something in the footer.

![Colors: the moods, then a card for each color set](../../extensions/super-footer/images/page-colors.png)

**Colors**: each color set is a card with a live-style sample row. You can filter the list by mood (Vivid, Pastel, Warm, Monochrome).

![Effects: a switch for each effect, Blank line between rows, and Space around the text](../../extensions/super-footer/images/page-effects.png)

Under **Effects** are a switch for each effect, the blank line between rows and the space around the text.

## Sample data

While Pi is idle, the page plays a demo turn step by step (running a tool, waiting for the model, thinking, writing, compacting) so every effect is visible. The context fills across the turn and resets after compaction.

Modules in the preview that show sample data (when the session has nothing for them or they do not run in this project) appear faded so you can place them. Their tooltip says why. A status text of another extension with nothing to show is drawn this way only in a row that names it, not where other extensions' items go. **Show sample data**, beside the preview, turns sample data off (`sampleData`, outside presets). With it off, the preview shows only what your terminal shows now, without the demo turn, and animations run only while Pi works or compacts. A placed module hidden this way stays faded in the library, where its tooltip explains why.

## Undo

**Undo**, at the top and in the notice after a change, reverts the page's last change unless the settings changed elsewhere since then. **Restore defaults** applies immediately and can be undone.

## Page theme

![The Page theme card: Auto, five light themes and five dark ones](../../extensions/super-footer/images/page-theme.png)

**Page theme**, at the top, colors only the settings page itself. It defaults to Peach, with five light themes (Candy, Mint, Peach, Sky, Rose), five dark themes (Night, Grape, Forest, Ocean, Ember), and Auto matching Pi's theme. Clicking a theme applies it and saves it as `pageTheme` (outside presets) while keeping the card open. Restore defaults and switching presets keep your page theme. The footer, preview and samples always keep the footer's own colors.

## The window

On a wide window, the side panel takes nearly half the width with two or more samples per row. When the footer uses at most 3/5 of the window height, the page itself does not scroll. The top bar and footer stay fixed while the library and side panel scroll independently. On shorter or narrower windows, the page scrolls and keeps the footer below the top bar while it fits. Tooltips stay clear of their targets and hide as soon as the page or a panel scrolls.

## Where it runs

The page runs on `127.0.0.1` on an ephemeral port under a one-time token while open. It closes one minute after the last tab closes, after 30 minutes of inactivity, or when the session ends. It is not offered over SSH, or in print and JSON mode (`pi -p`, `pi --mode json`), where Pi ends at once. Custom commands are allowed in `/super-footer` (Commands page), and `pr` and `runtime` run only in projects trusted with `/trust`. Neither setting is on the browser page.
