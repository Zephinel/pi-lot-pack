// Mutation testing: does a test fail when the code it covers is changed? `npm run mutation`; results are kept in
// .stryker/incremental.json, so a later run tests again only what changed since. Development only: Pi installs this
// package without devDependencies.
//
// A whole run mutates the decision core (`decisionCore`); a change is checked in the whole safety core (`safetyCore`:
// the decision, rules and storage, hiding secrets, the gate and sandbox, the tool sets, the shared terminal parts) by
// `npm run mutation:changed`. Pages, copy files, Super Footer and the other extensions are in neither; run them on
// demand with --mutate. test/permissions/on-demand/ (open-dialogs) is left out, as from `npm test`: every surviving
// mutant would run it, and the store it touches has three test files of its own. The test files are read from the folders each
// run, so a new one is in without being named here.
//
// Three runs at once: the test files start processes and workers of their own, and with six the 8 cores of this
// machine ran at a load of 45, where tests ran out of time for want of a core.
//
// A test runs for at most 120 s in these runs, and a wait counts as never after 30 s (test/support/time.mjs): a mutant
// that keeps what a test waits for from coming fails soon. One that blocks the thread is ended by Stryker itself: by its
// hit count in a loop it runs in, by `timeoutMS` otherwise. The first, unmutated run
// (2 min at normal priority) has 30 min.
//
// A mutant is stopped after its tests' own time in the first run, times 1.5, plus `timeoutMS`: a mutant that makes a
// test hang costs that much (30 s, from 120 s).
//
// `tsconfigFile` names no file: TypeScript 7 lacks the function Stryker would rewrite tsconfig.json with, and nothing here
// is compiled. A test that reads the source as text is skipped in these runs only (test/support/mutation-run.mjs).
import { globSync, readFileSync } from "node:fs";

/**
 * What a whole run mutates: the decision of the permission extension and the hiding of secrets (the
 * safety core took about two weeks at background priority). The rest of the safety core is checked where a change
 * touches it (`npm run mutation:changed`, `safetyCore`).
 */
const decisionCore = ["src/permissions/evaluate/**/*.ts", "src/redact/**/*.ts"];

/** What `npm run mutation:changed` checks: the safety core, of which a change's lines are mutated. */
export const safetyCore = [
  "src/permissions/**/*.ts", "src/redact/**/*.ts", "src/toolsets/**/*.ts", "extensions/permissions/**/*.ts", "extensions/toolsets/**/*.ts", "extensions/shared/**/*.ts",
  "!extensions/**/test/**", "!extensions/**/copy.ts", "!extensions/**/*-copy.ts", "!extensions/permissions/pages/**", "!extensions/toolsets/pages.ts",
];

const allTests = [
  "test/permissions/*.test.mjs", "test/*.test.mjs",
  "extensions/copy-shortcut/test/*.test.mjs", "extensions/notifier/test/*.test.mjs", "extensions/super-footer/test/*.test.mjs",
  "extensions/sync/test/*.test.mjs", "extensions/toolsets/test/*.test.mjs",
].flatMap((pattern) => globSync(pattern)).sort();

/**
 * The decision core's own tests: the permission tests that import it (the corpus, which is its specification, among
 * them), not the sandbox's, which reach it only through the whole extension. Nearly every test file runs the decision
 * core, and every mutant would run them all: a mutant these miss is a gap in the core's own tests, whatever a journey
 * might catch.
 */
const decisionTests = [...new Set([...allTests.filter((file) => file.startsWith("test/permissions/") && !/sandbox|secrets-closed/.test(file)
  && /src\/permissions\/evaluate|src\/redact|corpus-fixture/.test(readFileSync(file, "utf8"))),
// Tests of the core through a module of their own, which the text above does not find: the variables kept out of the sandbox
// are where the detection of random-looking values is tested (its mutants survived without this file).
"test/permissions/secret-environment.test.mjs"])].sort();

/** `npm run mutation:changed` sets it: the lines of a change, anywhere in the safety core, against every test. */
const changed = process.env.PLP_MUTATION_SCOPE === "changed";

/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export default {
  "testRunner": "tap",
  "tap": {
    "testFiles": changed ? allTests : decisionTests,
    "nodeArgs": [
      "--no-warnings",
      "--test-reporter=tap",
      "--test-timeout=120000",
      "--import",
      "./test/support/mutation-run.mjs",
      "--import",
      "./test/support/own-agent-dir.mjs",
      "--import",
      "{{hookFile}}",
      "{{testFile}}"
    ],
    "forceBail": false
  },
  "mutate": changed ? safetyCore : decisionCore,
  "ignorePatterns": [
    ".claude",
    ".agents",
    "docs",
    "reports",
    ".stryker",
    "*.log"
  ],
  "tsconfigFile": "stryker-has-no-tsconfig.json",
  "checkers": [],
  "reporters": [
    "clear-text",
    "progress",
    "html",
    "json"
  ],
  "htmlReporter": {
    "fileName": ".stryker/report/mutation.html"
  },
  "jsonReporter": {
    "fileName": ".stryker/report/mutation.json"
  },
  "incremental": true,
  // Apart, as the two run different tests: a result kept for one would not hold for the other.
  "incrementalFile": changed ? ".stryker/changed.json" : ".stryker/incremental.json",
  // Spotlight leaves out a folder whose name ends in .noindex: it indexed each copy of the code Stryker made, at a cost
  // that stopped a run at background priority.
  "tempDirName": ".stryker/tmp.noindex",
  // 2 of the 8 cores, at normal priority (scripts/mutation-background.sh).
  "concurrency": 2,
  "timeoutMS": 30000,
  "dryRunTimeoutMinutes": 30
};
