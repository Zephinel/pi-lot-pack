# Notify the user about an extension's events

An extension sends its events to Notifier through Pi's event bus, `pi.events`. It does not import or depend on
Notifier. Without Notifier installed, the extension keeps working as before.

Most extensions need none of this: an adapter (`adapters.md`) turns the events they already emit into notifications,
and they are not changed. This is for an extension that tells Notifier itself.

## Messages

| Channel | Who sends it | Data |
|---|---|---|
| `notifier:hello` | Notifier, at every session start and `/reload` | `{ v: 1 }` |
| `notifier:declare` | the extension, at load and on each hello | the events it sends, see below |
| `notifier:notify` | the extension, when an event happens | see below |
| `notifier:dialog` | the extension, before and after a dialog of its own | `{ v: 1, open: true }`, then `{ v: 1, open: false }` |

A message with a `v` other than `1`, or missing required fields, is ignored. In a declaration, invalid entries are dropped while the rest load. Notifier's debug log records each dropped index in `events` and why.

### Declare

```js
pi.events.emit("notifier:declare", {
  v: 1,
  source: "todo",
  events: [
    { id: "subagent_complete" },
    { id: "todo.all-done", name: "All tasks done", when: "every task in the list is done" },
  ],
});
```

| Field | Required | Meaning |
|---|---|---|
| `source` | yes | The extension's name: words of lowercase letters and digits, joined by one `-` each (`my-tool`, not `my--tool` or `-tool`), at most 32 characters. |
| `events[].id` | yes | A standard event (`permission` or `subagent_complete`), or a custom event `<source>.<name>`: the name written as the `source` is, at most 32 characters. A custom id that does not start with the `source` is left out. |
| `events[].name` | for a custom event | Its name on the `/notifier` page. Made one line of plain text, and cut to 40 characters. |
| `events[].when` | for a custom event | The end of the question "Which sound should play when …?", such as `every task in the list is done`. Made one line of plain text, and cut to 80 characters. |

- An extension declares at most 16 custom events in a session. Extra events are dropped, and redeclaring an existing event does not count twice.
- A standard event does not need a declaration to be sent. Declare it all the same: the `/notifier` page then
  shows the event as sent, not as `no extension sends it`.
- The first time a custom event is declared, Notifier gives it the first sound no other event plays, and keeps
  its name, so that the page can show it while the extension is not loaded.

### Notify

```js
pi.events.emit("notifier:notify", { v: 1, event: "todo.all-done", title: "All tasks done", message: "7 tasks in 12 minutes" });
```

| Field | Required | Meaning |
|---|---|---|
| `event` | yes | A standard event, or a custom event the extension declared in this session. Another one is ignored. |
| `title` | no | The notification's title. Without it, the event's name. |
| `message` | no | The notification's text. |

- `title` and `message` are made one line of plain text: no color codes, line breaks or control characters, and cut
  to 200 characters each.
- Every `notify` fires, including repeated calls for the same event. Send it when the user should look, not on every step.
  A session without a UI (`-p`, `--mode json`, or a background extension session) sends nothing.
- Notifier follows the user's settings for the event: its sound, desktop notification, terminal bell and command,
  whether notifications are on at all, and, in Ghostty, whether a sound or a desktop notification is held back while
  the Pi window is in front. With `minDuration` above 0, nothing is sent during a run before Pi has run that
  long. An event sent while Pi is idle is not held back. The extension has no say in them.

### Dialog

Notifier tells the user about any dialog that waits for an answer while the model runs (Pi's `ui_prompt_start`), as
`question`. When the extension opens a dialog that it tells about itself, with `notify`, or that needs no notification
at all, it says so first, or the user hears two:

```js
pi.events.emit("notifier:dialog", { v: 1, open: true });
pi.events.emit("notifier:notify", { v: 1, event: "permission", message: "rm -rf build" });
try {
  await ctx.ui.select("Allow rm -rf build?", ["Allow", "Deny"]);
} finally {
  pi.events.emit("notifier:dialog", { v: 1, open: false });
}
```

- Send `open: true` before the dialog opens, and `open: false` when it ends, even when it fails. An open dialog keeps other dialogs from firing as `question`.
- A page or question opened by an extension command is also a dialog. Pi can run a command while the model works, so an undeclared page fires as `question`. Send `open: true` when the command first draws a screen, and `open: false` when it ends. Commands that draw nothing send neither, so concurrent questions still notify.
- Each `open: true` needs its own `open: false`. Several can be open at once.
- The end of the model's run closes what was left open.

## The rules for the extension's code

1. Declare in the extension's factory, at load, and listen for the hello there too. Whichever of the two extensions
   loads first, the other hears it.
2. Keep the extension's state inside the factory, not at the top of the module. Pi runs the factory again for each
   new session, and can keep the module and what it holds.
3. Send `notify` only when the user should look: when something waits for them or is done. Not for every step.

## Example

An extension whose task list sends one custom event when every task is done. Copy it and change the names:

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function todo(pi: ExtensionAPI) {
  const declare = () => pi.events.emit("notifier:declare", {
    v: 1,
    source: "todo",
    events: [{ id: "todo.all-done", name: "All tasks done", when: "every task in the list is done" }],
  });
  pi.events.on("notifier:hello", declare);
  declare();

  // ... where the extension finds every task done:
  const allDone = (count: number) => pi.events.emit("notifier:notify", { v: 1, event: "todo.all-done", message: `${count} tasks` });
}
```
