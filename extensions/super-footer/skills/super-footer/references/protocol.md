# Show an extension's status in Super Footer

An extension sends its items to Super Footer through Pi's event bus, `pi.events`. It does not import or depend on
Super Footer. Without Super Footer installed, the extension keeps working as before.

Most extensions need none of this: the status text they set with `setStatus` is already the module `status.<key>`,
placed and styled in the settings. This is for an extension that sends items itself, such as a small one of the
user's own that listens to another extension's events.

## Messages

| Channel | Who sends it | Data |
|---|---|---|
| `super-footer:hello` | Super Footer, at every session start and `/reload` | `{ v: 1 }` |
| `super-footer:segment` | the extension, for each item | see below |

An item:

| Field | Required | Meaning |
|---|---|---|
| `v` | yes | Always `1`. Another value is ignored. |
| `id` | yes | `<extension>.<name>`, for example `todo.progress`. Letters, digits, `_`, `-`, one dot or more. At most 64 characters. Not a built-in module's name, and not starting with `custom.` or `status.`: such an item is ignored. |
| `text` | no | One line. Leave it out to take the item away. |
| `short` | no | A shorter text, used when the row is narrow. |
| `tone` | no | `text`, `muted`, `dim`, `accent`, `success`, `warning` or `error`. Another value is drawn as `text`. |
| `priority` | no | 0 to 100, default 30. The lowest gives way first. Values above 55 are taken as 55. |
| `effect` | no | `rainbow` only. Items of other extensions never move. Another value is ignored. |

What Super Footer does with an item:

- It removes color codes, links, line breaks and invisible characters from the text, and draws it in the tone given.
- It draws an item at most 32 columns wide.
- It applies updates of one id at most every 250 ms, keeping the latest update. Sending the same text again does nothing.
- It shows at most 32 items. Items that do not fit the width are hidden and counted as `+n`.
- Items go where the settings put `*` (the second row's right side by default), after the status texts of other
  extensions. The user can place an item elsewhere by naming its id in a row (`references/settings.md`).

## The rules for the extension's code

1. Listen for the hello in the extension's factory, at load. A listener added later misses the hello.
2. Keep the items' state inside the factory, not at the top of the module. Pi loads the extension anew for each session
   and `/reload` but keeps the module, so top-level state leaks from one session into the next.
3. When the hello arrives, send every item the extension has now, and stop calling `ctx.ui.setStatus` for them.
   Without a hello in this session, keep using `setStatus`: that is how the extension shows its status without Super
   Footer.
4. After that, send an item each time its text changes, and send it without `text` when it goes away.

## Example

An extension that shows a count of done tasks. Copy it and change the names:

```ts
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export default function todo(pi: ExtensionAPI) {
  let done = 0;
  let total = 0;
  let footer = false; // true once Super Footer said hello in this session
  let ui: ExtensionContext["ui"] | undefined;

  const show = () => {
    const text = total ? `todo ${done}/${total}` : undefined;
    if (footer) pi.events.emit("super-footer:segment", { v: 1, id: "todo.progress", text, short: total ? `${done}/${total}` : undefined, tone: "muted" });
    else ui?.setStatus("todo", text);
  };

  pi.events.on("super-footer:hello", () => {
    footer = true;
    ui?.setStatus("todo", undefined);
    show();
  });
  pi.on("session_start", (_event, ctx) => {
    ui = ctx.ui;
    show();
  });
  // ... change `done` and `total` where the extension does its work, then call show().
}
```
