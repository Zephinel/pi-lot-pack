# Super Footer: the settings page in the browser

![The browser settings page: a preset, how modules meet, how blocks end and a color set picked with a click, a module dragged into a row](../../extensions/super-footer/images/web.webp)

**In the browser**: Open settings in browser on the first page, or `/super-footer web`, opens a page that shows Pi with
its footer, drawn by the same code as in the terminal, in Pi's colors, in the terminal's columns, its letters smaller when the window is narrower, down to 10px, then scrolling sideways. Drag a module to
another place, or onto Not shown to remove it. On a touch screen, hold a module or a chip for a moment, then drag it; a swipe that starts on one scrolls the page. Not shown holds every module not drawn now, by group (System, Git,
Session, Model, Context and cost, other extensions, custom modules): not in a row, hidden, or with no room at this
width; its search finds a module by name, by what it shows or by group. Any row can be removed while there is more than one; its modules move to Not shown. A module
with nothing to show in the session now is drawn from sample data on the page, so it can be seen and placed; rest the
pointer on a module for what it shows. Tab reaches each module and Enter opens its page. While Pi is idle, the page plays a turn step by step (a tool
running, waiting for the model, thinking, writing, compacting), so every effect is seen; the context fills up over the
turn and starts low again after the compaction. Each look and color set is a card with a sample row drawn as the
footer would be, the color sets sorted by mood if you like (vivid, pastel, warm, monochrome); with the pointer on a
look, a fill, a way modules meet, a color set or a preset, the footer is drawn with it, and a click saves it. Click a module for its
choices in the side panel, in place of Style; Back to Style, Esc or a second click on the module brings Style back.
On a wide window the side panel takes nearly half the width, and its samples go two or more to a row.
The choices: show, its block (the footer's fill, text only, soft or solid), a color
when it has a block and a text color (one of the nine, each also deep or light, a color of Pi's theme, or any color from
the picker), how well its text reads, bold, an effect, each choice drawn as it would look; for a built-in module
its format, with its values to click in; the warning thresholds of `context` and `context.bar`; an effect for each thinking
level of `thinking`; and per-module switches for the footer effects its states trigger. A format or a threshold is saved with Enter, and one that cannot be used is not saved and says why. The look, fill, how modules meet (the look's own choices, each a tile with its name and a sample drawn in it, those of blocks apart), how blocks end (a tile each, shown only while the footer has a block) and colors are on
the right, effects and spacing under Not shown, the presets at the top. Each change is saved at once and the terminal's footer changes with it.
Page theme, at the top, colors the page itself and nothing else: Peach by default, one of ten fixed themes (Candy, Mint, Peach, Sky and Rose are light; Night, Grape, Forest, Ocean and Ember are dark), or Auto, light or dark as Pi's theme is. The pointer on a theme colors the page with it, and a click saves it and leaves the card open, as `pageTheme` in the settings file, outside every preset: Restore defaults and another preset keep it. The footer, the preview and the samples keep Pi's colors in every theme. A module dropped into a row, or a row removed, is not saved when that row changed in the terminal, in another window or in the file after the page drew it; the page says so. A click on the choice already in use writes nothing, and a new press on a module, by any pointer, ends the one before it. A tip stays clear of what it is about, and goes as soon as the page or a panel scrolls. Undo, at the top and in the notice after a change, takes back the page's last change, as long as nothing changed the
settings since, in the terminal, in another window or in the file; Restore defaults acts at once, and can be undone. The page is
served on `127.0.0.1` at a port the system picks, under a one-time token, only while it is open: it closes a minute
after the last page is closed, after 30 minutes without a change, or with the session. It is not offered over SSH. Your
commands are allowed on the Commands page of `/super-footer`, and `pr` and `runtime` run only in projects trusted with
Pi's `/trust`; neither is on the page. A module in the preview that shows sample data, because the session has nothing
for it now or because it does not run in this project, has a dashed outline, and its tip says which. Show sample data,
beside the preview, turns these off (`sampleData`, outside every preset): the preview then shows only what the terminal
shows now, without the demo turn, and moves and draws the line under the input box only while Pi works or compacts. A placed module it hides is listed in Not shown,
where its tip says so.
