# Contributing

## Before you start

Open an issue first for anything larger than a fix, so that the change and its cost to users can be agreed before the code. A new check that can block a tool call, or a new step the user must take, needs a reason: what it protects, what the user sees, and how they get past it.

## Run a checkout

Clone the repository:

```bash
git clone https://github.com/Zephinel/pi-lot-pack.git
```

To try a checkout without installing it, start Pi with the entries of its extensions instead of the installed ones, one `-e` for each extension:

```bash
pi -ne -e /path/to/pi-lot-pack/extensions/permissions/index.ts
```

To use it in every session, run `pi install /path/to/pi-lot-pack`.

## Where things are

```text
extensions/        one folder for each extension, and shared/ with the terminal views they share
src/permissions/   permission evaluation, rules, sandbox and storage
src/toolsets/      tool-set presets, storage and model
src/investigation/ store and folder scope for reading a tool's code
src/redact/        hides secrets in text sent to a model and in the log
test/              tests, and test/permissions/corpus/ with the expected decisions
scripts/           setup, checks, evaluations, mutation testing, README pictures, npm packages
docs/              configuration, known limits, and references too long for a guide
images/            the demo at the top of the README
```

- **`extensions/` is what Pi loads. `src/` is the core of Permissions and Toolsets**, which imports nothing from Pi or from `extensions/`. The other extensions have no such core and keep all their code in their folder.
- **An extension never imports another one.** It imports `extensions/shared/`, which imports no extension. Two extensions work together through Pi's event bus, or through the session's slots in `extensions/shared/capabilities.ts`.
- **Tests** of an extension are in `extensions/<name>/test/`. Those of Permissions, and of Toolsets together with it, are in `test/permissions/`. Directly in `test/` are those of the scripts, of `extensions/shared/`, and of what holds for every extension.
- **Pi provides** `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui`, which are declared as peer dependencies.

## Checks

Use Node.js `>=22.19.0` (`scripts/check_node_version.mjs` checks this before the tests). Local development uses the version in `.node-version`. CI uses that version and the oldest supported one. Run:

```bash
npm run bootstrap         # checks Node, runs npm ci, checks runtime dependencies
npm run check             # runtime dependencies, all tests, typecheck, git diff --check
```

`npm run check` is needed for every change. Run `npm run test:dialogs` too when a change touches pages, dialogs, rules or storage. The others are for when you need them:

```bash
npm test                  # all tests
npm run test:permissions  # the tests in test/permissions/ only
npm run typecheck         # TypeScript check
npm run test:dialogs      # every /permissions dialog while another window changes data (slow)
npm run mutation:changed  # Stryker mutation check on the changed lines of the safety core
npm run mutation          # incremental mutation run across the decision core (hours)
node scripts/readme-images.mjs  # draws the READMEs' pictures and diagrams again (--only <name>); its first lines say what it needs
node scripts/packages.mjs dist  # builds the npm packages into dist/ and checks them
```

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

A diagram is a picture that `scripts/readme-diagrams.mjs` draws, not a Mermaid block, which npm shows as code. The start of that file says how a diagram looks and what its colors and dashed edges mean. Its alternative text says what the diagram shows, for a reader who cannot see it.

## Releases

All packages have the version of `package.json` and are published together: `pi-lot-pack`, and each extension alone. The maintainer publishes them with the [Release workflow](.github/workflows/release.yml), which npm trusts (OIDC): no npm token is kept anywhere.

1. Set the version in `package.json` and `package-lock.json`, give it its section in `CHANGELOG.md` (`## x.y.z`, as [The changelog](#the-changelog) says), and wait until CI has passed on `main`. When GitHub has no Mac free for a job, the maintainer's Mac runs that job and marks the commit. A mark of success also counts, and a mark of failure stops the release.
2. Run the workflow with that version: `gh workflow run release.yml -f version=x.y.z`. It stages the packages at npm without making them public yet.
3. On npmjs.com, under Staged Packages, look at them and approve them with two-factor authentication.

### The changelog

Pi shows the changelog of a package once after an update, so keep it short. Write one line for each change that a user of the last npm version notices, and link to the details.

- A change to some of the extensions goes under a `####` heading that names them, such as `#### Permissions, Toolsets`. The package of a single extension gets only the parts that name it, and the parts under no such heading. The build stops at a heading that names no extension.
- What the user must do goes under `### To update from x.y.z`, always under such a `####` heading. A package whose users have nothing to do then has no steps.

## Pull requests

One change per pull request, with its tests. Say what the user sees before and after: what is now allowed, and what ordinary work is now asked about or refused.

CI runs `npm run check` on macOS with Node.js 22.19.0 and 26.15.1 for every pull request. It also runs `npm run test:dialogs` when permission pages, shared dialogs, or settings stores change. Once a week it runs both with the newest Pi.

A contribution is under the Apache License 2.0, as section 5 of the [license](LICENSE) says.
