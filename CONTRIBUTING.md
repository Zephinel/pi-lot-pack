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
- **No test judges by the clock.** A test waits for what should happen or watches that something does not; only `test/support/` reads the clock (`test/time-in-tests.test.mjs`).
- **No test makes its own temporary folder.** Use `temporary` or `temporarySync` from `test/support/temporary.mjs` (`test/temporary-in-tests.test.mjs`).
- **No test reaches your own Pi folder.** Every test command loads `test/support/own-agent-dir.mjs`, which gives each test process an agent folder of its own (`test/own-agent-dir.test.mjs`).
- **Every word the user reads is in a copy file** (`copy.ts` of the extension, or `extensions/shared/copy.ts`). Plain words, one word for one thing (`test/permissions/wording.test.mjs`).
- **The same scene uses the same component** in every extension: a scene that is new goes into `extensions/shared/` (`test/tui-one-look.test.mjs`). The permission gate imports no terminal UI.
- **A comment says the reason itself**, never only where it was decided (`test/internal-references.test.mjs`).

## Documents

Each extension's `README.md` is its guide: what it does, a picture, the common commands. A reference too long for a guide, and what concerns several extensions, goes in `docs/`. A document says what is true now; how it came to be is in the commit history.

## Releases

All packages have the version of `package.json` and are published together: `pi-lot-pack`, and each extension alone.

```bash
node scripts/packages.mjs dist --release   # builds dist/<package>/; it asks you to type the version
for package in dist/*; do npm publish "$package"; done
```

A new version also gets its section in `CHANGELOG.md` (`## x.y.z`): Pi shows it after an update.

## Pull requests

One change per pull request, with its tests. Say what the user sees before and after: what is now allowed, and what ordinary work is now asked about or refused.

CI runs `npm run check` on macOS with Node.js 22.19.0 and 24.19.0 for every pull request, and `npm run test:dialogs` when the permission pages, the shared dialog or the settings stores change. Once a week it runs both with the newest Pi.

A contribution is under the Apache License 2.0, as section 5 of the [license](LICENSE) says.
