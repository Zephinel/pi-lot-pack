---
name: notifier
description: Connect a Pi extension to Notifier, so that its events play a sound, send a desktop notification or ring the bell. Writes an adapter for the extension and does not change the extension. Used only when the user runs /skill:notifier.
disable-model-invocation: true
---

# Notifier

You connect an extension the user names to Notifier. The usual way is an **adapter**: a file of data, one for each
extension, that says which of the extension's own events on Pi's event bus are which notifications. The extension is
not changed. Read `references/adapters.md` before you start.

## Steps

The `/notifier` page, `Connect your extensions`, writes the request for you: "Connect the extension `<name>`. Its
code is in `<folder>`. Save the adapter as `<file>`." Use what it gives: `<name>` is the adapter's `source`. When the
user names no extension, ask which one.

1. **Find the code.** It is in the folder the request gives, or in the folder of a Pi package (`pi list` names them, and
   npm packages are usually under `~/.pi/agent/npm/node_modules/`). Read its documentation first, then its code.
2. **Find the adapters' folder.** It is the folder of the file the request gives. Without one, ask the user: on the
   `/notifier` page, `Connect your extensions`, Enter on the row `Your folder` shows the path. Do not work the folder
   out yourself: Pi can be started with another folder of settings than `~/.pi/agent`, and what a shell command prints
   can differ from what Pi reads.
3. **Read the adapters already in that folder.**
   - `<source>.json` is there: this is a change of that file, for example because the extension changed what it sends.
     Compare it with the code, propose what to change, and keep what still holds.
   - Another file listens to this extension's events (the same names in `on`): tell the user, and do not save a second
     one. Each sends its own notification.
4. **List what the extension emits** with `pi.events.emit(…)`, also under another name for `pi.events` or for the
   event: the event's name, when it is sent, what it means, and the fields it carries. Look for events that say a dialog
   of its own opened or closed too. Documented events come first, as they are less likely to change. When it emits
   none, say so and stop: no adapter can connect it. On the `/notifier` page the user can mark it as not needed.
5. **Propose the adapter**: each notification, the event it comes from, the fields it must match, and the text. Say what
   each field shown holds. Wait for the user to agree.
6. **Save and check.** Save it as `<source>.json` in the folder, read the file again, and check each point. Notifier
   leaves out an entry that breaks a rule, and a wrong name only means that no notification comes:
   - It is valid JSON with `"v": 1`, and `source` is the file's name without `.json`.
   - Each `id` is `permission`, `subagent_complete` or `<source>.<name>`. The first entry of a custom one has `name` and `when`.
   - Each `on`, each field in `match` and each `{field}` is in the code, letter for letter, and each value in `match` is
     one the code sends, of the same type (`true` is not `"true"`).
   - Where two entries have the same `on`, the narrower one comes first.
   - No text shows a field that can hold a secret or the user's text (below).
7. **Tell the user what is next**: run `/reload`, make the event happen once, and look at the `/notifier` page. You
   cannot see whether the notification came, so do not say that it works.

## What the page says

- `Connect your extensions`, `Connected`, lists the adapter, with when its extension was last heard. Under `Cannot be
  used` is a file that is not an adapter, with why.
- `not recognized since …`: the extension's events come without the fields the entries read. Repeat from step 4.
- `extension not found`: no extension with a command or a tool has the adapter's name, and none of its events was heard.
- Nothing heard where something should be: the extension possibly renamed its event.
- A new custom event is on its extension's page, which the extension's row under `Events from other extensions` opens,
  with the first sound no other event plays. There the user turns its sound, desktop notification and terminal bell on
  or off, and chooses another sound.

## Rules

- Do not invent features. Adapters and Notifier have the fields, rules and limits the references list, and no
  others. When the user asks for something they do not have, say so and name the closest thing they can do.
- Use a standard event when it fits: `permission` (the extension asks whether to allow a command or tool) or
  `subagent_complete` (a subagent finished). Declare a custom event only for something else.
- A notification is not hidden: it shows on the desktop and can be given to a command. In `title` and `message`, name
  only fields that cannot hold a secret or the user's text: a name, a count, a status. Not a command, a prompt, an
  output or an error message.
- Do not write the user's settings file, `notifier.json`, next to the adapters' folder. The user chooses sounds and
  channels on the `/notifier` page.
- Do not change the extension. Only when an adapter cannot say what the user wants (the notification needs a
  computation, or the state of several events), propose a small extension of the user's own that listens to the
  extension's events and sends Notifier's messages, as `references/protocol.md` says. Write it only once the user
  agrees to it, as a step of its own.
