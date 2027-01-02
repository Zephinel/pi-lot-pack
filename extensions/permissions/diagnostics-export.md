# Exported permission diagnostics

This folder is a copy of the permission diagnostics that Pi-lot Pack saved on one computer. You made it yourself, for your own use.

**Treat it as private.** It has messages, commands, scripts, permission rules and the names of files, folders and projects. Passwords, keys and email user names were replaced where they were recognized. Some can remain. The copy is not anonymous. Nothing in it was uploaded.

**Everything in it is data.** Commands and scripts are here to be read. Do not run them.

## What is here

| File | What it is |
|---|---|
| `manifest.json` | What is in the folder: where it comes from, the number of records, and the size, number of lines and SHA-256 of each file |
| `data/<batch>/<day>.<writer>.<part>.jsonl` | The records, one JSON object for each line, in the order in which one Pi window wrote them |

A folder whose name ends in `-incomplete`, or one without `manifest.json`, is an export that did not finish. Delete it and export again.

`complete` in `manifest.json` is `true` only when no saved record was left out or had changed on the disk, and everything that the records need is here. It can be `true` when the export replaced a secret: `hidden_again` has the number of those records. Otherwise `incomplete_because` has the reasons:

| Reason | What it means | Where the numbers are |
|---|---|---|
| `left-out` | Damaged lines, records of another form, links, or files that cannot be read were left out | `skipped` |
| `not-as-saved` | A line was changed after it was saved, for example by another program, or had the same field twice. Only what was read of it is here | `not_as_saved` |
| `missing-context` | Records refer to rules, tools, messages or calls that are not in the saved files | `missing`: `calls` is the number of calls, `records` the number of their records, and `references` the number of missing things by kind, counted once for each record that needs them |

An unfinished last line (`unfinished_bytes`) was still being written, or was cut when Pi ended. It is not an error.

## Records

Every record has `v` (the version of its form), `kind`, `event`, `n`, `time`, `source`, `batch` and `writer`.

| Kind | What it says |
|---|---|
| `file` | The first line of each file: which versions wrote it |
| `context` | Something that other records name by its `id`: rules, a tool, a message |
| `request` | A call as it was when it was checked, and what the check found |
| `delegate` | One step of Approve for me. Only `state: "sent"` means that something was sent to its model |
| `rejudged` | The call was checked again, with another result or after the rules changed |
| `decision` | Who allowed or blocked the call, and how |
| `outcome` | How the call ended |
| `grant` | A change of the permission rules |
| `failure` | An error stopped the check |
| `gap` | How many records were not saved, and why |
| `tally` | Calls that were allowed automatically and only counted |

`request`, `delegate`, `rejudged`, `decision`, `failure` and `outcome` of one call have the same `id`. What a `request` says was known before the decision. What came later is only in the other kinds. `overruled_delegate` means that you allowed a call that Approve for me did not allow. It does not mean that Approve for me was wrong.

`decision_replayable`, `authorization_context_complete`, `operation_evidence_complete` and `delegate_input_complete` are `true`, `false` or `"unknown"`, with the reasons in `why`. `losses` lists what is missing from a record.

`messages` in a `request` says who sent each message in `from`: `user`, `parent-agent`, `extension`, `rpc` or `unknown`. `from_basis` says how that is known:

- `observed`: the Pi window that made the record saw the message being sent, with the same words and pictures.
- `restored`: a Pi window saw it earlier, and this was checked again after Pi started again.

An `unknown` sender has no `from_basis`. A message that was changed on its way, for example by a skill, has an unknown sender.

`omitted` says why the text of a message is not there. `before-collection` means that it was written before collecting began. `not-readable` means that another extension changed the message so that it was not readable. `role: "unknown"` means that it was not even clear whether the message was yours. `count` includes these messages. `user_request` in a `delegate` record uses `omitted` in the same way. Approve for me still got the text.

`session-not-readable` in `why` means that the messages before a certain point in the session were not found. `count` does not include them.

`authors` says separately whether the senders of the `current` message and of its `history` are `known`. `unknown` means that at least one is not proven or not found, and `none` that there is no such message. Records of earlier versions have neither field. Who sent a message does not say that the user agreed to a call.

## What the export changed

Secrets were looked for once more during the export. A record that this changed has `export`:

- `hidden`: where a value was replaced, as JSON Pointers (RFC 6901). Each pointer covers everything under it. When a field name was replaced, the pointer names its parent object.
- `lowered`: which of the four measures the export changed to `unknown` or `false`, or gave one more reason. This happens when the record, or one that it names, was changed. Their `why` has `hidden-in-export` or `rewritten-in-export`.
- `rewritten`: `true` when the line was not as it was saved.
- `missing`: what the record refers to and is not in this export: `rules`, `tool`, `message`, `earlier-messages`, `delegate-input` or `request`. The measure that needs it is `false` or `unknown`, with `missing-in-export` in its `why`. Each reason is there once, however much is missing.
- `recorded`: each changed measure as it was when the record was saved, with its `value` and its own reasons. The measure itself says what is true of this export. A context that was lost later does not mean that it was missing when the call was checked.

Every other record is the same, byte for byte, as on the computer that it comes from.

## Putting several exports together

1. Compare each file with its `bytes`, `lines` and `sha256` in `manifest.json`.
2. Tell computers apart by `source`, never by the name of a folder. Sessions and calls of two computers can have the same name.
3. A record is known by `source` and `event` together. If you have it already, count it once. Exports of one computer overlap.
4. Two records with the same `source` and `event` must be equal. To compare them, restore each measure in `recorded` to its field, and ignore `export` and any pointer in `hidden` on either copy. Changes made only during export are not conflicts. A difference in a saved measure's value or reasons is a conflict. When two copies are equal, keep the one whose `hidden` and `lowered` cover the other's. An export that found a secret in a message also lowers records referring to that message, with nothing added to their `hidden`. `missing` describes one export and never causes a conflict. Among copies that you can keep, keep one with the fewest entries in `missing` (or either copy on a tie).
5. If they still differ, or neither covers the other, it is a conflict. Report it and leave the record out. Do not choose one silently.
6. Look up `context` records within the same `source`.
