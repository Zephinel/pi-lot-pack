# Adapters

An adapter is a JSON file, one for each extension, that tells Notifier which of the extension's own events on Pi's
event bus are which notifications, and which of them say that a dialog of the extension opened or closed. Loaded, it
is as if the extension had declared its events and sent `notify` and `dialog` itself (`protocol.md`): the same rules
and limits apply.

- The user's adapters: `<source>.json` in the folder the `/notifier` page shows under `Connect your extensions`, `Your folder`
  (usually `~/.pi/agent/pi-lot-pack/notifier-adapters/`), read at each start and `/reload`.
- An extension's own adapter: `notifier-adapter.json` in the folder of its entry file (the file Pi loads, after
  symbolic links). Its `source` must be the name of that extension: of its package, or of that file (of its folder for an
  `index` file). Notifier reads it from the extensions that Pi
  loaded and that have a command or a tool, when the first session starts, so it does not hear an event sent before that.
  Of two installs of one extension, only one counts: the first that has a command or, when neither has one, the first.
- A user adapter for the same extension takes the place of the one that the extension brings, and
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

The last two entries match results without `success` by their `state`, while the first two match only when `success` is present. `[null, false]` excludes a child awaited by a workflow, matching pi-subagents. An extension with its own dialogs declares them with its own event. For example, Permissions of Pi-lot Pack emits `permissions:dialog` with `{ "v": 1, "open": true }` and then `false`:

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
| `events[].match` | no | Fields of the event's data and the value each must have, or a list of values one of which it must have. `a.b` is field `b` of field `a`. All must match. A value is text, a number, `true`, `false` or `null`. `null` also matches a missing field, so `[null, false]` means "missing or false". |
| `events[].title`, `events[].message` | no | The notification's title and text. `{a.b}` inserts that field if it is text, a number, `true` or `false`, or nothing otherwise. Without a title, the event's name is used. |
| `dialogs[].on`, `dialogs[].match` | yes, no | An event of the extension that says a dialog of its own opened or closed, as `events[]` does. |
| `dialogs[].open` | yes | `true` if it opened, `false` if it closed. |

- Of the entries for one event of the bus, the first whose `match` fits sends its notification. Put the narrower
  entries first. An entry left out (below) does not take an event from the ones after it.
- When the extension's event carries a version, match it (`"v": 1`), so that a later version is not read as this one.
- Each adapter's dialogs are counted on their own: a close counts only against an open of the same adapter.
- Only the fields a `title` or `message` names are shown. Nothing else of the event's data reaches the notification.
- An invalid adapter file (not JSON, missing `"v": 1`, or mismatched `source`) is not used. If it is a user adapter, the one that the extension brings is not used in its place either. Invalid entries are dropped while the rest load. `/notifier` shows how many were dropped, with the place and reason of each.
- `on` has at most 128 characters and no spaces. A field's name in `match` has only letters, digits, `_` and `-`, and a
  path has at most 128 characters. A list in `match` is not empty. A `title` or `message` has at most 400 characters
  before its fields are filled in, and a name in `{…}` with other characters stays as written. The file is at most 64 KB.
- An adapter depends on the extension's event names and fields. If the extension renames an event or a field in
  `match`, the notification stops without an error. A renamed field in the text is left empty. The page `Connect your
  extensions` shows when the extension was last heard, or since when its events are not recognized.
