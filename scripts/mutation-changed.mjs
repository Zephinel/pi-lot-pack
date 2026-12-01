#!/usr/bin/env node
// Mutation testing of the lines a change touched: what `git diff` shows against a revision (HEAD by default),
// the working tree's changes and new files included, within the safety core (`safetyCore` of stryker.config.mjs), of
// which a whole run mutates only the decision core. It uses the same kept results, so the two add up.
//
//   npm run mutation:changed                  lines changed since HEAD
//   npm run mutation:changed -- --base main~3 lines changed since that revision
//   npm run mutation:changed -- --list        the ranges only, nothing is run
// Other arguments go to `stryker run` as they are.
import { execFileSync, spawnSync } from "node:child_process";
import { matchesGlob } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The new lines in one file's `git diff -U0` output: one range per hunk that adds or changes lines. Only hunk headers
 * are read; which file it is comes from git's own list of names, never from the diff's text (* a name with a tab or a letter git quotes, or a line in the file that looked like a header, put lines under the wrong file).
 */
export function hunkRanges(diff) {
  const ranges = [];
  for (const line of diff.split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    // A hunk that only removes lines leaves nothing to change.
    if (count > 0) ranges.push([start, start + count - 1]);
  }
  return ranges;
}

/**
 * The files `git diff -z --name-status` names: each with the paths its diff needs, a renamed or copied one with its old
 * path too, so that only the lines changed on the way count (a renamed file counted
 * whole). A removed file has no new lines.
 */
export function namedChanges(output) {
  const fields = output.split("\0");
  const changes = [];
  for (let at = 0; at < fields.length && fields[at]; ) {
    const status = fields[at++];
    const paths = /^[RC]/.test(status) ? [fields[at++], fields[at++]] : [fields[at++]];
    if (!status.startsWith("D")) changes.push({ file: paths.at(-1), paths });
  }
  return changes;
}

/** What changed since `base` in the safety core: the changed lines of known files, and new files whole. */
export function changedSince(base, scope, git) {
  const names = (...args) => git(...args).split("\0").filter(Boolean);
  const ranges = new Map();
  for (const { file, paths } of namedChanges(git("diff", "-z", "--name-status", "-M", base, "--")).filter((change) => inScope(change.file, scope))) {
    const spans = hunkRanges(git("diff", "-U0", "--no-color", "--no-ext-diff", "-M", base, "--", ...paths.map((path) => `:(literal)${path}`)));
    if (spans.length) ranges.set(file, spans);
  }
  const whole = names("ls-files", "-z", "--others", "--exclude-standard").filter((name) => inScope(name, scope));
  return { ranges, whole };
}

/** `--base <revision>` and `--list` are this script's; everything else goes to Stryker as it is. */
export function readArguments(argv) {
  const at = argv.indexOf("--base");
  if (at >= 0 && (argv[at + 1] === undefined || argv[at + 1].startsWith("--"))) throw new Error("--base needs a revision, as in --base main~3");
  const own = new Set(at >= 0 ? [at, at + 1] : []);
  return {
    base: at >= 0 ? argv[at + 1] : "HEAD",
    listOnly: argv.includes("--list"),
    passOn: argv.filter((arg, index) => arg !== "--list" && !own.has(index)),
  };
}

/** Whether Stryker's `mutate` patterns take this file: the last pattern that matches it decides, a `!` one leaves it out. */
export function inScope(file, patterns) {
  let taken = false;
  for (const pattern of patterns) {
    const leaves = pattern.startsWith("!");
    if (matchesGlob(file, leaves ? pattern.slice(1) : pattern)) taken = !leaves;
  }
  return taken;
}

/** Stryker's `--mutate` value: `file:start-end` for each range, a whole file by its name. */
export function mutateArgument(ranges, whole) {
  return [...whole, ...[...ranges].flatMap(([file, spans]) => spans.map(([start, end]) => `${file}:${start}-${end}`))].join(",");
}

async function main(argv) {
  let read;
  try { read = readArguments(argv); } catch (error) { console.error(error.message); return 1; }
  const { base, listOnly, passOn } = read;
  // The whole safety core, not only what a whole run mutates (`stryker.config.mjs`).
  const { safetyCore } = await import(pathToFileURL(`${process.cwd()}/stryker.config.mjs`).href);
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const { ranges, whole } = changedSince(base, safetyCore, git);
  if (!ranges.size && !whole.length) { console.log(`No line changed since ${base} is in the safety core.`); return 0; }
  const mutate = mutateArgument(ranges, whole);
  console.log(`Changed since ${base}: ${ranges.size + whole.length} file(s)\n  ${mutate.split(",").join("\n  ")}`);
  if (listOnly) return 0;
  // Two runs at once would write over each other's kept results.
  const running = spawnSync("pgrep", ["-f", "stryker run"], { encoding: "utf8" }).stdout.trim();
  if (running) { console.error(`Another Stryker run is going (process ${running.split("\n").join(", ")}). Wait for it to end, or stop it with: pkill -INT -f "stryker run"`); return 1; }
  // Every test, and kept results of its own (stryker.config.mjs).
  return spawnSync("npx", ["stryker", "run", "--mutate", mutate, ...passOn], { stdio: "inherit", env: { ...process.env, PLP_MUTATION_SCOPE: "changed" } }).status ?? 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = await main(process.argv.slice(2));
