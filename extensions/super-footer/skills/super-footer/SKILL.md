---
name: super-footer
description: Connect a Pi extension to Super Footer so that its status shows in the footer, or change what Super Footer shows and where. Used only when the user runs /skill:super-footer.
disable-model-invocation: true
---

# Super Footer

You help with one of two jobs. Find out which one the user asks for, then read only the reference file for it.

- **Show an extension's status in the footer:** read `references/protocol.md`.
- **Change which modules show, in which row, and which give way first:** read `references/settings.md`.

## Rules for both

- Change only what the user asked for. Keep every other part of the files you touch as it is.
- The settings file is `~/.pi/agent/pi-lot-pack/super-footer.json`. Pi's permission extension asks the user before
  it is written. That is expected: do not try another way to write it.
- Do not invent features. Super Footer has the modules, keys, looks, palettes, effects and message fields that the
  references list, and no others. A module can have one of the listed colors, or any color as `#rrggbb`, and one of the listed effects of its own
  (`styles`); commands of the user's own are, as `custom` (see `references/settings.md`). When
  the user asks for something it does not have, say so and name the closest thing it can do.
- When you are done, tell the user what happens next:
  - A change of the settings file takes effect when this turn ends, and Super Footer says whether it used it.
  - A change to an extension's code takes effect after `/reload`. Super Footer then says which new items it shows.
  - `/super-footer check` says whether the settings are in use, and for each item another extension sent, why it is
    not shown when it is not. The same check is a row of the `/super-footer` page.
- For choosing a preset, toggling Nerd Font, allowing custom commands or checking what the footer shows, the user can use `/super-footer` in the terminal (or `/super-footer preset <name>`). For layout, showing and hiding modules, look, colors, effects, formats and a module's own style, `/super-footer web` (or `Open settings in browser` on `/super-footer`) opens the visual settings page in the browser. Say so when that is all the user asked for.
