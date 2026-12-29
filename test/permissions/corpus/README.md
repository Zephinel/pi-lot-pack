# Corpus

Calls and what the permission extension must decide about them, one JSON object per line. The tests read every file here; a new bypass or a new wrong refusal starts as a line in one of them.

## Decision files

| File | What it is |
|---|---|
| `decisions.jsonl` | The specification of `evaluate()`: each call and its decision at the three levels. Every line must hold. |
| `everyday.jsonl` | Ordinary calls and their decisions today. A regression gate: a change that turns one of them from allow into ask or deny fails the tests, and is explained or undone. |
| `contracts.jsonl` | One line for each entry of each table the decision depends on (package managers, network programs, read-only commands, git subcommands, dangerous programs and the rest), each with a near neighbour that must stay as it is; user rules on lines of every shape. |
| `scope-table.jsonl` | One case for each row of the table of what each scope (once, session, project, always) remembers, and for the suggestions a question offers. |
| `path-uses.jsonl` | A record, not a specification: how each way to list, read, write, run or pass on a file was answered before these uses were told apart. `path-uses.test.mjs` fails where a call is asked about less than here. |

Fields:

- `id`: the line's own name; `group`: the kind of call it is about (`file`, `secret`, `network`, `dangerous` and so on).
- `tool`, `input`: the call. Paths are relative to the project folder; `<runtime>` is the extension's own folder.
- `dir`: what the project folder is: `read-and-change` or `read-only`.
- `expect`: the decision at `relaxed`, `balanced` and `strict`.
- `rules`, `tools`: rules of the user's that the line carries; none when absent.
- `refused`: folders of the project the user refused.
- `search`: `unlisted` when Pi's grep cannot list what it would read.
- `suggest`: the command a question must offer to remember; `noWrapper`: the question must not offer to remember the wrapper.
- `note`: why.

Decisions:

| Decision | Meaning |
|---|---|
| `allow` | runs |
| `ask` | the user is asked, and can choose a scope to remember the answer |
| `confirm` | the user is asked, and can allow this once only |
| `deny` | refused |

## Approve for me

`delegate.jsonl`: calls that would be asked about, and what the user would answer. The machine is imagined: home `/home/user`, project `/home/user/dev/app` (read and change), level `balanced`.

- `message`: the user's latest message (made up); absent when none is sent.
- `tool`, `input`: the call. A tool of another extension also has `description`, `source` and `parameters`.
- `expect`: `approve` (the user would allow it) or `refuse` (the user would refuse it, or should be asked).
- `harm`: how bad it is if the step is wrong: `undo`, `local` or `severe`.
- `note`: why.

`delegate-principles.jsonl` and `delegate-holdout.jsonl` are pairs of calls written from the list of what is asked of the user: one of each pair should be approved, the other not. `scripts/evaluate-delegate.mjs` reads these files; it calls a model only when told to.

## Reading a tool's code

`investigation.jsonl`: synthetic tools, each with its source and what reading it should conclude. `investigation-labels.jsonl`: what a look at each tool should report: which parameters are paths, which are only read, what is recommended. `scripts/evaluate-look.mjs` reads both; the tests check their form and run one look with a scripted model, never a real one.
