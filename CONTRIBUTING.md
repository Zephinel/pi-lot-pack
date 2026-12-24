# Contributing

## Before you start

Open an issue first for anything larger than a fix, so that the change and its cost to users can be agreed before the code. A new check that can block a tool call, or a new step the user must take, needs a reason: what it protects, what the user sees, and how they get past it.

## Checks

Use the Node.js version in `.node-version`, then:

```bash
npm run bootstrap
npm run check
```

`npm run test:dialogs` also runs when a change touches pages, dialogs, rules or storage.

## Rules the tests hold

- **A finding starts as a failing test.** For the permission decision, that is a line in `test/permissions/corpus/decisions.jsonl` (or `everyday.jsonl` for an ordinary call that must keep its decision).
- **No test judges by the clock.** A test waits for what should happen or watches that something does not. Only `test/support/` reads the clock (`test/time-in-tests.test.mjs`).
- **No test makes its own temporary folder.** Use `temporary` or `temporarySync` from `test/support/temporary.mjs` (`test/temporary-in-tests.test.mjs`).
- **No test reaches your own Pi folder or home folder.** Every test command loads `test/support/own-agent-dir.mjs`, which gives each test process an agent folder and a home folder of its own (`test/own-agent-dir.test.mjs`).
- **Every word the user reads is in a copy file** (`copy.ts` of the extension, or `extensions/shared/copy.ts`). Plain words, one word for one thing (`test/permissions/wording.test.mjs`).
- **The same scene uses the same component** in every extension: a scene that is new goes into `extensions/shared/` (`test/tui-one-look.test.mjs`). The permission gate imports no terminal UI.
- **A comment says the reason itself**, never only where it was decided (`test/internal-references.test.mjs`).

## Documents

Each extension's `README.md` is its guide: what it does, a picture, the common commands. A reference too long for a guide, and what concerns several extensions, goes in `docs/`. A document states what is true now, and git history records how it came to be.

## Releases

All packages have the version of `package.json` and are published together: `pi-lot-pack`, and each extension alone. The maintainer publishes them with the [Release workflow](.github/workflows/release.yml), which npm trusts (OIDC): no npm token is kept anywhere.

1. Set the version in `package.json` and `package-lock.json`, give it its section in `CHANGELOG.md` (`## x.y.z`: Pi shows it after an update), and wait until CI has passed on `main`.
2. Run the workflow with that version: `gh workflow run release.yml -f version=x.y.z`. It stages the packages at npm without making them public yet.
3. On npmjs.com, under Staged Packages, look at them and approve them with two-factor authentication.

## Pull requests

One change per pull request, with its tests. Say what the user sees before and after: what is now allowed, and what ordinary work is now asked about or refused.

CI runs `npm run check` on macOS with Node.js 22.19.0 and 26.15.1 for every pull request. It also runs `npm run test:dialogs` when permission pages, shared dialogs, or settings stores change. Once a week it runs both with the newest Pi.

A contribution is under the Apache License 2.0, as section 5 of the [license](LICENSE) says.
