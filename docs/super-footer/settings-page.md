# Super Footer: the settings page in the browser

What the [Super Footer README](../../extensions/super-footer/README.md#the-settings-page) sums up, in full.

[Layout](#layout) · [Module library](#module-library) · [One module's choices](#one-modules-choices) · [Style and effects](#style-and-effects) · [Sample data](#sample-data) · [Undo](#undo) · [Page theme](#page-theme) · [The window](#the-window) · [Where it runs](#where-it-runs)

![The browser settings page: a preset and how modules meet picked with a click, one color for the fill and its saturation set, how blocks end and a color set picked, a module dragged into a row from the module library, the Effects page](../../extensions/super-footer/images/web.webp)

Open settings in browser on the first page, or `/super-footer web`, opens a page that shows Pi with its footer, drawn by the same code as in the terminal, in Pi's colors, in the terminal's columns, its letters smaller when the window is narrower, down to 10px, then scrolling sideways. The page draws the footer cell by cell, as a terminal does: each column is a whole number of your screen's pixels, and the shapes where blocks join and end, the context bar's blocks and dots are drawn by the page, not taken from a font. Each change is saved at once and the terminal's footer changes with it.

## Layout

![Layout: the footer as Pi draws it, Show sample data, and the buttons that add a row](../../extensions/super-footer/images/page-layout.png)

Drag a module to another place, or onto the module library to remove it. On a touch screen, hold a module or a chip for a moment, then drag it; a swipe that starts on one scrolls the page. Any row can be removed while there is more than one; its modules go out of the footer. A module dropped into a row, or a row removed, is not saved when that row changed in the terminal, in another window or in the file after the page drew it; the page says so.

Rest the pointer on a module for what it shows. Tab reaches each module, and Enter or Space opens its choices.

## Module library

![The module library: the count, the search, and the modules by group, those in the footer faded](../../extensions/super-footer/images/page-library.png)

- The module library holds every module, by group: System, Git, Session, Model, Context and cost, Other extensions, and custom modules.
- A module that is in the footer already (in a row, or drawn where other extensions' items go) is faded here and keeps its shape. Drag it from here to move it. One dragged from the library and let go on it again changes nothing.
- The count is of the modules in the footer, of all of them.
- The search finds a module by name, by what it shows or by group.

## One module's choices

Click a module for its choices in the side panel, in place of Style and Effects. Back to Style, Esc or a second click on the module brings Style back. Each choice is drawn as it would look.

![The choices of the context module, first part: Show, Block and Color](../../extensions/super-footer/images/page-module.png)

| Choice | What it does |
|---|---|
| **Show** | Shows or hides the module |
| **Block** | The footer's fill, text only, soft or solid |
| **Color** | Only when the module has a block: one of the nine, each also deep or light, a color of Pi's theme, or any color from the picker |
| **Text color** | The same colors, for the text |

![The choices of the context module, after its text color: Text contrast, Bold, Effect, Format, Warning thresholds, the footer effects and Restore this module](../../extensions/super-footer/images/page-module-more.png)

| Choice | What it does |
|---|---|
| **Text contrast** | How well its text reads on its block |
| **Bold** | Draws its text in bold |
| **Effect** | One effect for this module, or the footer's |
| **Format** | For a built-in module, what it shows, with its values to click in. Enter saves it |
| **Warning thresholds** | Only for `context` and `context.bar`. Enter saves them |
| An effect for each thinking level | Only for `thinking` |
| **Footer effects for this module** | Each footer effect that the module's states trigger, on or off for this module |
| **Restore this module** | Puts its own choices back to the defaults |

A format or a threshold that cannot be used is not saved, and the page says why.

## Style and effects

Style and Effects are at the top of the side panel; the presets are at the top of the page. What a choice does is said in a box under it.

![Style, first part: Fill, and Between modules with its groups Separate and Connected](../../extensions/super-footer/images/page-style.png)

- **Fill** is the background behind the text. **Between modules** is how they meet, in two groups, Separate and Connected. Each choice is a tile with its name and a sample drawn in it.
- With the pointer on a fill, a way modules meet, a block's end, a color set or a preset, the footer is drawn with it, and a click saves it. The pointer moving onto a choice shows it; the page or a list scrolled under a still pointer shows nothing new until the pointer moves.
- A click on the choice already in use writes nothing, and a new press on a module, by any pointer, ends the one before it.

![The color of the Soft fill, opened with the button on its tile](../../extensions/super-footer/images/page-fill-color.png)

- The button on the Soft and the Solid tile opens the color of the fill under the tile's row, which moves up when there is no room below it: Each its own, or one of nine for every block. Opening one closes the other.
- One color for every block has a slider each for saturation and lightness, and Restore this color. A slider that would change nothing is not shown, and a track ends where nothing more would change. While a slider is dragged the footer follows, and letting go saves once; the arrow keys move it by 1, Page Up and Page Down by 10. Another color sets both sliders back to 0.
- A choice there also puts that fill in use, and one Undo takes back both.

![Outer ends and Inner ends, a tile for each shape](../../extensions/super-footer/images/page-ends.png)

**Outer ends** and **Inner ends** are how blocks end. They are shown only while the footer has a block.

![Colors: the moods, then a card for each color set](../../extensions/super-footer/images/page-colors.png)

**Colors**: each color set is a card with a sample row drawn as the footer would be. The list can show only the color sets of one mood (Vivid, Pastel, Warm, Monochrome).

![Effects: a switch for each effect, Blank line between rows, and Space around the text](../../extensions/super-footer/images/page-effects.png)

Under **Effects** are a switch for each effect, the blank line between rows and the space around the text.

## Sample data

While Pi is idle, the page plays a turn step by step (a tool running, waiting for the model, thinking, writing, compacting), so every effect is seen; the context fills up over the turn and starts low again after the compaction.

A module in the preview that shows sample data, because the session has nothing for it now or because it does not run in this project, is drawn faded, so that it can be seen and placed, and its tip says which. Show sample data, beside the preview, turns these off (`sampleData`, outside every preset): the preview then shows only what the terminal shows now, without the demo turn, and moves and draws the line under the input box only while Pi works or compacts. A placed module it hides stays faded in the library, where its tip says so.

## Undo

Undo, at the top and in the notice after a change, takes back the page's last change, as long as nothing changed the settings since, in the terminal, in another window or in the file; Restore defaults acts at once, and can be undone.

## Page theme

![The Page theme card: Auto, five light themes and five dark ones](../../extensions/super-footer/images/page-theme.png)

Page theme, at the top, colors the page itself and nothing else: Peach by default, one of ten fixed themes (Candy, Mint, Peach, Sky and Rose are light; Night, Grape, Forest, Ocean and Ember are dark), or Auto, light or dark as Pi's theme is. The pointer on a theme colors the page with it, and a click saves it and leaves the card open, as `pageTheme` in the settings file, outside every preset: Restore defaults and another preset keep it. The footer, the preview and the samples keep Pi's colors in every theme.

## The window

On a wide window the side panel takes nearly half the width, and its samples go two or more to a row. There, while the footer takes no more than 3/5 of the window's height, the page itself does not scroll: the bar and the footer stay, and the library and the side panel reach down to the window's foot, each in a frame that stays where it is, its list scrolling in it. In a shorter window, and on a narrow one, the page scrolls, the footer held under the bar while it fits. A tip stays clear of what it is about, and goes as soon as the page or a panel scrolls.

## Where it runs

The page is served on `127.0.0.1` at a port the system picks, under a one-time token, only while it is open: it closes a minute after the last page is closed, after 30 minutes without a change, or with the session. It is not offered over SSH. Your commands are allowed on the Commands page of `/super-footer`, and `pr` and `runtime` run only in projects trusted with Pi's `/trust`; neither is on the page.
