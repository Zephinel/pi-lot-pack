# Security

## What the permission extension is

A guardrail: it shows you what the agent is about to do and lets you decide. It is not a security boundary. Code that already runs inside Pi's process, including another extension, can change what it sees or does. The macOS sandbox limits what `bash` commands can write and reach; it does not cover Pi's own file tools or other extensions' tools.

## Reporting a problem

Report privately, through GitHub's [private vulnerability reporting](https://github.com/Zephinel/pi-lot-pack/security/advisories/new) for this repository, not in a public issue, when:

- a call runs without a question where a question or a refusal was due (a secret file read, a dangerous command run, a write outside the folders you allowed);
- an allow rule is taken from a file inside a project;
- a secret reaches a model, the log or the screen where it should be hidden.

Say what you ran, in which permission mode, what you expected, and what happened. A failing line for `test/permissions/corpus/decisions.jsonl` is the best form.

A question that is asked too often, or a refusal of ordinary work, is a bug too: open a normal issue.
