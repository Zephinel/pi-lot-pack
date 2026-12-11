# Adapters

An adapter is a JSON file, one for each extension, that tells Notifier which of the extension's own events on Pi's
event bus are which notifications, and which of them say that a dialog of the extension opened or closed. Loaded, it
is as if the extension had declared its events and sent `notify` and `dialog` itself (`protocol.md`): the same rules
and limits apply.

- The user's adapters: `<source>.json` in the folder the `/notifier` page shows under `Connect your extensions`, `Your folder`
  (usually `~/.pi/agent/pi-lot-pack/notifier-adapters/`), read at each start and `/reload`.
- Pi-lot Pack comes with adapters for its own extensions. One of the user's with the same `source` takes its place;
  `{ "v": 1, "source": "<source>" }` turns it off.

## Example

```json
{
  "v": 1,
  "source": "pi-subagents",
  "about": "pi-subagents 0.90.0, docs/observability.md: subagent:async-complete when a background run ends; a child a workflow awaited has awaitedByWorkflow: true",
  "events": [
    { "id": "subagent_complete", "on": "subagent:async-complete", "match": { "awaitedByWorkflow": [null, false], "success": true }, "message": "{agent} finished" },
    { "id": "pi-subagents.failed", "name": "Subagent did not finish", "when": "a background subagent ends without success",
      "on": "subagent:async-complete", "match": { "awaitedByWorkflow": [null, false], "success": false }, "message": "{agent}: {state}" },
    { "id": "subagent_complete", "on": "subagent:async-complete", "match": { "awaitedByWorkflow": [null, false], "state": "complete" }, "message": "{agent} finished" },
    { "id": "pi-subagents.failed", "on": "subagent:async-complete",
      "match": { "awaitedByWorkflow": [null, false], "state": ["failed", "partial", "stopped", "paused", "rejected"] }, "message": "{agent}: {state}" }
  ]
}
```

The last two entries are for a result without `success`, by its `state`: the first two match only when `success` is there. `[null, false]` leaves out a child a workflow awaited, as pi-subagents itself does. An extension whose
dialogs are its own says so with an event of its own; the permission extension of Pi-lot Pack sends
`permissions:dialog` with `{ "v": 1, "open": true }` and then `false`:

```json
"dialogs": [
  { "on": "permissions:dialog", "match": { "v": 1, "open": true }, "open": true },
  { "on": "permissions:dialog", "match": { "v": 1, "open": false }, "open": false }
]
```

## Fields

| Field | Required | Meaning |
|---|---|---|
| `v` | yes | `1`. |
| `source` | yes | The extension's name, as in `protocol.md`, and the file's name without `.json`. |
| `about` | no | Where the events are described, and for which version. Not read. |
| `events[].id` | yes | A standard event (`permission`, `subagent_complete`) or a custom event `<source>.<name>`. |
| `events[].name`, `events[].when` | for a custom event | As in a declaration (`protocol.md`). Give them on the first entry of the id. |
| `events[].on` | yes | The name of the extension's event on the bus, exactly as it emits it. |
| `events[].match` | no | Fields of the event's data and the value each must have, or a list of values one of which it must have. `a.b` is field `b` of field `a`. All must match. A value is text, a number, `true`, `false` or `null`; `null` also matches a field that is not there, so `[null, false]` is "missing or false". |
| `events[].title`, `events[].message` | no | The notification's title and text. `{a.b}` is that field of the event's data, if it is text, a number, `true` or `false`; otherwise nothing. Without a title, the event's name. |
| `dialogs[].on`, `dialogs[].match` | yes, no | An event of the extension that says a dialog of its own opened or closed, as `events[]` does. |
| `dialogs[].open` | yes | `true` if it opened, `false` if it closed. |

- Of the entries for one event of the bus, the first whose `match` fits sends its notification. Put the narrower
  entries first. An entry left out (below) does not take an event from the ones after it.
- When the extension's event carries a version, match it (`"v": 1`), so that a later version is not read as this one.
- Each adapter's dialogs are counted on their own: a close counts only against an open of the same adapter.
- Only the fields a `title` or `message` names are shown. Nothing else of the event's data reaches the notification.
- A file that is not an adapter (not JSON, no `"v": 1`, a `source` not its name) is not used; an entry that breaks a
  rule is left out and the others are taken. The `/notifier` page says how many, the debug log which, by its place in the file, and why.
- An adapter depends on the extension's event names and fields. If the extension renames one, its notification
  stops without an error: the page `Connect your extensions` shows when the extension was last heard.
