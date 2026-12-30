// Reads exports of permission diagnostics as another computer does: from their folders alone. Checks each against its
// manifest, puts several together, and judges again what can be. What is in them is data: nothing of it is run, and no
// path in it is opened.
//
//   node test/permissions/support/exports.mjs <export folder> [<export folder> …]
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { MEASURES } from "../../../src/permissions/diagnostics/statistics.ts";
import { again, before } from "./replay.mjs";

const DATA = /^data\/b_[0-9a-f]{16}\/\d{4}-\d{2}-\d{2}\.w_[0-9a-f]{16}\.\d+\.jsonl$/;
const add = (counts, key) => { counts[key] = (counts[key] ?? 0) + 1; };

/** One export: its manifest, its records, and everything in which the folder is not what the manifest says. */
export function readExport(folder) {
  const problems = [];
  const records = [];
  let manifest;
  // The list can be there already when an export is killed; the name says that it did not finish.
  if (resolve(folder).endsWith("-incomplete")) return { folder, records, problems: ["not a finished export"] };
  try { manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")); } catch { return { folder, records, problems: ["no manifest"] }; }
  if (manifest.format !== 1 || manifest.record_format !== 1) return { folder, manifest, records, problems: ["another format"] };
  const known = new Set();
  const events = {};
  for (const { path, bytes, lines, sha256 } of manifest.files) {
    if (path === null) continue;
    if (!DATA.test(path)) { problems.push(`not a path of an export: ${path}`); continue; }
    known.add(path);
    let content;
    try { if (!lstatSync(join(folder, path)).isFile()) throw new Error("not a file"); content = readFileSync(join(folder, path)); } catch { problems.push(`missing: ${path}`); continue; }
    const all = content.toString("utf8").split("\n");
    if (all.pop() !== "" || content.length !== bytes || all.length !== lines || createHash("sha256").update(content).digest("hex") !== sha256) { problems.push(`changed: ${path}`); continue; }
    for (const line of all) { const record = JSON.parse(line); records.push(record); add(events, record.kind); }
  }
  for (const name of readdirSync(join(folder, "data"), { recursive: true })) if (name.endsWith(".jsonl") && !known.has(`data/${name}`)) problems.push(`not in the manifest: ${name}`);
  if (records.length !== manifest.records && !problems.length) problems.push("another number of records");
  if (!problems.length) for (const kind of new Set([...Object.keys(events), ...Object.keys(manifest.events)])) if (events[kind] !== manifest.events[kind]) problems.push(`another number of ${kind}`);
  return { folder, manifest, records, problems };
}

/** The same text for equal records, whatever the order of their keys. */
const canonical = (value) => (Array.isArray(value) ? `[${value.map(canonical).join()}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join()}}` : JSON.stringify(value));
/**
 * A record as it was saved, as far as the exports let it be known: its measures as they were before an export lowered them,
 * and without the places that this copy or another one hides.
 */
function without(record, marks) {
  const left = structuredClone(record);
  delete left.export;
  Object.assign(left, structuredClone(record.export?.recorded));
  for (const { hidden } of marks) {
    for (const pointer of hidden) {
      const parts = pointer.split("/").slice(1).map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
      const last = parts.pop();
      const holder = parts.reduce((at, part) => at?.[part], left);
      if (holder && typeof holder === "object") holder[last] = null;
    }
  }
  return canonical(left);
}

/**
 * Whether what an export changed of one copy covers what was changed of another. A place stands for all below it. What was
 * missing is no change of the record: it says what else that export had.
 */
const NONE = { hidden: [], lowered: [] };
const covers = ({ record: { export: one = NONE } }, { record: { export: other = NONE } }) => other.lowered.every((name) => one.lowered.includes(name))
  && other.hidden.every((place) => one.hidden.some((above) => place === above || place.startsWith(`${above}/`)));

/**
 * Every record once, by its computer and its event, whatever the order of the exports. Of equal copies the one that hides
 * and lowers all that the others do, and among those the one that misses the least; where the copies were not the same when
 * they were saved, or none covers all, the record is left out and said.
 */
export function merge(exports) {
  const copies = new Map();
  for (const { records, folder } of exports) for (const record of records) {
    const key = `${record.source}\0${record.event}`;
    copies.set(key, [...(copies.get(key) ?? []), { record, folder }]);
  }
  const [records, conflicts] = [[], []];
  let repeated = 0;
  const equal = (one, two) => { const marks = [one.record.export, two.record.export].filter(Boolean); return without(one.record, marks) === without(two.record, marks); };
  for (const all of copies.values()) {
    const misses = ({ record }) => record.export?.missing?.length ?? 0;
    const [kept] = all.filter((one) => all.every((other) => covers(one, other))).sort((a, b) => misses(a) - misses(b) || (canonical(a.record) < canonical(b.record) ? -1 : 1));
    if (!kept || !all.every((one, index) => all.slice(index + 1).every((two) => equal(one, two)))) { conflicts.push({ source: all[0].record.source, event: all[0].record.event, folders: all.map(({ folder }) => folder) }); continue; }
    records.push(kept.record);
    repeated += all.length - 1;
  }
  return { records, repeated, conflicts };
}

/** Judges again every call whose record can be, and says why not of the others. */
export function replay(records) {
  const contexts = new Map(records.filter((record) => record.kind === "context").map((record) => [`${record.source}\0${record.id}`, record]));
  const found = { requests: 0, sure: { judged: 0, same: 0 }, unsure: { judged: 0, same: 0 }, not: {}, different: [] };
  for (const record of records) {
    if (record.kind !== "request") continue;
    found.requests++;
    const { value, why } = record.decision_replayable;
    const named = [record.rules, record.tool].map((id) => contexts.get(`${record.source}\0${id}`)).filter(Boolean);
    if (value === false || named.length < 2) { for (const one of value === false ? why : ["context-missing"]) add(found.not, one); continue; }
    const into = value === true ? found.sure : found.unsure;
    into.judged++;
    let now;
    try { now = JSON.stringify(again(named, record)); } catch (error) { now = error.message; }
    if (now === JSON.stringify(before(record))) into.same++; else found.different.push({ event: record.event, value, now });
  }
  return found;
}

/** Counts over the records put together, by computer. */
export function countsOf(records) {
  const sources = {};
  for (const record of records) {
    const of = (sources[record.source] ??= { records: 0, requests: 0, decisions: 0, outcomes: 0, measures: {} });
    of.records++;
    if (record.kind === "request") of.requests++;
    if (record.kind === "decision") of.decisions++;
    if (record.kind === "outcome") of.outcomes++;
    for (const name of MEASURES) if (record[name] && (name !== "delegate_input_complete" || record.state === "sent")) add(of.measures[name] ??= {}, String(record[name].value));
  }
  return sources;
}

export function examine(folders) {
  const exports = folders.map(readExport);
  const usable = exports.filter(({ problems }) => !problems.length);
  const merged = merge(usable);
  return {
    exports: exports.map(({ manifest, records, problems }) => ({ export: manifest?.export, sources: manifest?.sources, records: records.length, complete: manifest?.complete, because: manifest?.incomplete_because, problems })),
    records: merged.records.length, repeated: merged.repeated, conflicts: merged.conflicts, sources: countsOf(merged.records), replay: replay(merged.records),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(`${JSON.stringify(examine(process.argv.slice(2)), null, 2)}\n`);
