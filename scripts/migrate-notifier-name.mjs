#!/usr/bin/env node
// One-off rename: the notifier's files in `<agent dir>/pi-lot-pack/` lose the `pi-` of their names, as the extension
// did (`pi-notifier.json` becomes `notifier.json`; also `-local.json`, `-adapters/`, `-sounds/` and the debug logs).
// A machine whose files are still in `<agent dir>/pi-extensions/` moves them to `pi-lot-pack/` first; this says so.
//
// Run it right after `pi update`: the new version reads only the new names. Usage:
//   node scripts/migrate-notifier-name.mjs [--agent-dir <dir>] [--dry-run]
// Default agent dir: $PI_CODING_AGENT_DIR, else ~/.pi/agent.
//
// A file that already has its new name is never written over: the old one stays and is named in the report. A symbolic
// link is renamed as a link. When its target has the old name and the same folder holds the target under the new name
// (the synced copy was renamed too), the link points at that one; otherwise it points where it pointed. It can run again.
import { lstatSync, readdirSync, readlinkSync, renameSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const OLD = /^pi-notifier(\.json|-local\.json|-adapters|-sounds|\.debug\.log(?:\.old-.*)?)$/;

const stat = (path) => { try { return lstatSync(path); } catch { return undefined; } };
const follow = (path) => { try { return statSync(path); } catch { return undefined; } };
const renamed = (name) => name.replace(/^pi-notifier/, "notifier");

/** Renames the notifier's files in `<agentDir>/pi-lot-pack`. Writes nothing with `dryRun`. */
export function migrateNotifierName(agentDir, { dryRun = false } = {}) {
  const folder = join(agentDir, "pi-lot-pack");
  const names = stat(folder)?.isDirectory() ? readdirSync(folder).filter((name) => OLD.test(name)).sort() : [];
  if (!names.length) {
    const before = join(agentDir, "pi-extensions");
    const waiting = stat(before)?.isDirectory() ? readdirSync(before).filter((name) => OLD.test(name)) : [];
    if (waiting.length) return { done: false, plan: [], report: [`The notifier's files are still in ${before}: move this package's files to ${folder} first, then run this again.`], left: waiting.sort() };
    return { done: true, plan: [], report: [`No file with an old name in ${folder}. Nothing changed.`], left: [] };
  }
  const plan = [];
  const report = [];
  const left = [];
  for (const name of names) {
    const source = join(folder, name);
    const target = join(folder, renamed(name));
    if (stat(target)) { left.push(name); report.push(`${target} is there already: it is kept, and ${source} stays.`); continue; }
    const pointed = stat(source).isSymbolicLink() ? readlinkSync(source) : undefined;
    // The same path as the link had, absolute or relative, with the target's new name.
    const moved = pointed !== undefined && basename(pointed).startsWith("pi-notifier") ? join(dirname(pointed), renamed(basename(pointed))) : undefined;
    const found = moved === undefined ? undefined : follow(resolve(folder, moved));
    if (found) {
      plan.push(`link ${target} -> ${moved} (was ${source} -> ${pointed})`);
      if (!dryRun) { symlinkSync(moved, target, found.isDirectory() ? "dir" : "file"); unlinkSync(source); }
      continue;
    }
    plan.push(`move ${source} -> ${target}`);
    if (!dryRun) renameSync(source, target);
  }
  return { done: left.length === 0, plan, report, left };
}

// As a URL, so that a path with a space or a letter outside ASCII is the same on both sides.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--agent-dir");
  const given = at === -1 ? undefined : args[at + 1];
  if (at !== -1 && (!given || given.startsWith("--"))) {
    console.error("Usage: node scripts/migrate-notifier-name.mjs [--agent-dir <dir>] [--dry-run]");
    process.exit(2);
  }
  const agentDir = given ?? (process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"));
  const dryRun = args.includes("--dry-run");
  const result = migrateNotifierName(agentDir, { dryRun });
  if (result.plan.length) console.log([dryRun ? "Would:" : "Done:", ...result.plan.map((line) => `  ${line}`)].join("\n"));
  for (const line of result.report) console.log(line);
  if (!dryRun && result.left.length) process.exitCode = 1;
}
