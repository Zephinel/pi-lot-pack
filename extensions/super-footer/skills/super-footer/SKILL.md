---
name: super-footer
description: Show a Pi extension's status in Super Footer, or change what Super Footer shows and where. Changes Super Footer's settings, not the other extension. Used only when the user runs /skill:super-footer.
disable-model-invocation: true
---

# Super Footer

You change Super Footer's settings file, for one of two jobs. No other extension is changed.

- **Show an extension's status in the footer.**
- **Change what the footer shows:** which modules, in which row, which give way first, how they look.

When the user does not say what they want, ask. The user can do most of it without you. Say so when that is all they ask for:

- `/super-footer` in the terminal, or `/super-footer preset <name>`: choose a preset, switch the Nerd Font, allow commands, check the footer.
- `/super-footer web`, or `Open settings in browser` on that page: layout, showing and hiding modules, look, colors, effects, formats and a module's own style.

## Steps

1. **Find the settings file.** Ask the user to run `/super-footer check` and give you the line that starts with
   `Settings:`, which names the file, usually `~/.pi/agent/pi-lot-pack/super-footer.json`. Do not work it out yourself: Pi can be started with
   another folder of settings, and what a shell command prints can differ from what Pi reads. When that line says the
   file cannot be used, tell the user why and repair that first.
2. **Read** the file (none yet is `{}`) and `references/settings.md`: its Keys and Names always, its other sections for
   what the change touches. The footer in use is `use` in the file, `balanced` without it.
3. **For an extension's status**, find what it shows. Read the extension's code (its package folder, which `pi list`
   names) for `ctx.ui.setStatus(key, text)`: each text is already the module `status.<key>`. Propose the row it goes in,
   its style and its priority. When the extension sets no status text, see below.
4. **Agree on the change.** When the user's words already say it exactly, go on. Otherwise propose it and wait.
5. **Write it** into `presets.<use>`, unless the user names another preset. Change only what the user asked for, and
   keep every other part of the file. `rows`, `hide`, `priority` and `styles` replace the whole value: start from what
   the file has, and for `rows` without one, from all the rows of that preset in the reference. Permissions
   asks the user before the file is written. That is expected: do not try another way to write it.
6. **Read the file again and check.** One wrong value makes the whole file unusable:
   - It is valid JSON, and every key and value is in the reference.
   - Each name, and `*`, is in one place only. Each `custom.<name>` is in `custom`.
   - There are 1 to 3 rows, and the modules the user did not mention are still where they were.
7. **Tell the user what is next.** The change takes effect when this turn ends. Super Footer says when it cannot use
   the file. It confirms a good file in the turn that writes it, in the turn of `/skill:super-footer` or, if you asked
   the user first, in a later one. `/super-footer check` (also a row of the `/super-footer` page) says why an item
   another extension sent is not shown.

## When an extension shows no status text

Say that Super Footer shows only `setStatus` texts and the items sent through its protocol, and propose a small
extension of the user's own that listens to the extension's events and sends Super Footer items, as
`references/protocol.md` says. Write it only once the user agrees to it, as a step of its own. It takes effect after
`/reload`. Super Footer then says which new items it shows.

## Rules

- Do not invent features. Super Footer has the modules, keys, looks, palettes, effects and message fields that the
  references list, and no others. When the user asks for something it does not have, say so and name the closest thing
  it can do: a color or an effect of one module (`styles`), a command of the user's own (`custom`).
- A command of the user's own runs without a permission check: read that section of the reference before you write one,
  and never write `super-footer-allowed.json`.
