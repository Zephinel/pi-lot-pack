/**
 * Copies what permission diagnostics saved into a folder that can be read without this computer: every whole record, up to
 * the moment the export began, and a list of what is there with the checksum of each file (`manifest.json`). What
 * identifies a record (`source` and `event`) stays, so that exports of several computers can be put together.
 *
 * The files are read twice: first for what is in them, so that a record that names what is not there can say so, and then
 * to look at each record once more (`again.ts`) and write it. What is written is always the record that was looked at,
 * never the bytes of its line: a line can say more than what is read of it, as a name twice.
 *
 * The folder has a name of its own that says it is not complete until the list, written last, is in it; an export that
 * stops or fails is deleted. Nothing is written before it is known to be in that folder, where the user agreed to have it:
 * a folder on the way that became a link or another one ends the export. The switch, its key and the originals are not in
 * it, and nothing here changes them.
 */
import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, open, rename, rm, statfs, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";

import { createIndex, createSecondLook } from "./again.ts";
import { Changed, count, isAt, Linked, readLines, recordOf, savedFiles, stillThere, type Bad, type SavedFile } from "./reader.ts";
import { createStatistics } from "./statistics.ts";
import { RECORDS } from "./writer.ts";

/** The version of the folder's and the list's form. */
export const EXPORT = 1;
const AT_ONCE = 1024 ** 2;

/** The folder for the export, or one that the export made, is not where it was. */
class Moved extends Error {}
export type NotExported = "nothing" | "no-records" | "unreadable" | "linked" | "changed" | "no-room" | "not-writable" | "moved" | "stopped" | "failed";
/** Why an export does not have everything: lines or files were left out, a line was not what its record says, or records name what is not there. */
export type Incomplete = "left-out" | "not-as-saved" | "missing-context";
/** `because`: empty where it has everything. `failed`: why there is no export; `left`: what could not be deleted of it. */
export type Exported = { folder: string; records: number; bytes: number; hidden: number; because: Incomplete[] } | { failed: NotExported; left?: string };
export interface ExportOptions {
  root: string;
  /** The folder that gets the export's own, as the user agreed to it: itself, not a link to it. */
  into: string;
  /** What names for hidden values are made with here. Without it, those of this export are of its own. */
  key?: string | undefined;
  /** Which version exports, for the list; and what the folder says of itself. */
  by: Record<string, unknown>;
  readme: string;
  signal?: AbortSignal | undefined;
  now?: () => number;
}

/** Folders and files as this export made them, each at its place for as long as the export goes on. */
function createPlace(into: string) {
  const made = new Map<string, number>();
  const check = async (path: string) => { if (!(await isAt(path, made.get(path)))) throw new Moved(); };
  const add = async (path: string) => { made.set(path, (await lstat(path)).ino); await check(path); };
  return {
    /** The folder that was there before. */
    begin: () => add(into).catch(() => { throw new Moved(); }),
    /** Not made if it is there, and only for the user; so is every file in it. */
    async folder(path: string): Promise<void> { await check(dirname(path)); await mkdir(path, { mode: 0o700 }); await add(path); },
    /** An empty file, known to be in its folder before anything is written into it. */
    async file(path: string): Promise<FileHandle> {
      await check(dirname(path));
      const handle = await open(path, "wx", 0o600);
      try { made.set(path, (await handle.stat()).ino); await check(path); } catch (error) { await handle.close(); throw error; }
      return handle;
    },
    has: (path: string) => made.has(path),
    is: (path: string) => isAt(path, made.get(path)),
    async all(): Promise<void> { for (const path of made.keys()) await check(path); },
  };
}

export async function exportSaved({ root, into, key, by, readme, signal, now = Date.now }: ExportOptions): Promise<Exported> {
  const id = randomBytes(4).toString("hex");
  const began = new Date(now()).toISOString();
  const folder = join(into, `Permission-Diagnostics-Export-${began.slice(0, 10)}-${id}`);
  const partial = `${folder}-incomplete`;
  const place = createPlace(into);
  let out: FileHandle | undefined;
  try {
    const found = await savedFiles(root).catch((error: unknown) => { if (error instanceof Changed || error instanceof Linked) throw error; });
    if (!found) return { failed: "unreadable" };
    // Files that are there and cannot be read are not nothing.
    if (!found.files.length) return { failed: found.left.has("unreadable") || found.left.has("link") ? "unreadable" : "nothing" };

    const [index, first] = [createIndex(), new Map<SavedFile, string>()];
    let some = false;
    for (const file of found.files) {
      const hash = createHash("sha256");
      await readLines(file, (line) => {
        hash.update(line ?? "").update("\n");
        const record = recordOf(line, file);
        if (typeof record === "string") return;
        // What each file begins with says nothing of a call.
        if (record.kind !== "file") some = true;
        index.add(record);
      }, signal);
      first.set(file, hash.digest("hex"));
    }
    if (!some) return { failed: "no-records" };

    await place.begin();
    const space = await statfs(into);
    if (space.bavail * space.bsize < found.files.reduce((sum, file) => sum + file.size, 0) * 1.05) return { failed: "no-room" };
    await place.folder(partial);
    const write = async (name: string, text: string) => { out = await place.file(join(partial, name)); await out.writeFile(text); await out.close(); out = undefined; };
    await write("README.md", readme);
    await place.folder(join(partial, "data"));

    const second = createSecondLook(key ?? randomBytes(32).toString("hex"), index);
    const statistics = createStatistics();
    const batches = new Map<string, { batch: string; source: string; first: string; last: string; events: Map<string, number> }>();
    const writtenBy = new Set<string>();
    const [events, skipped, files] = [new Map<string, number>(), new Map<Bad, number>(), [] as Record<string, unknown>[]];
    let bytes = 0;
    for (const file of found.files) {
      const path = `data/${file.batch}/${file.name}`;
      const [hash, read] = [createHash("sha256"), createHash("sha256")];
      const own = { records: 0, bytes: 0, changed: 0, skipped: new Map<Bad, number>() };
      let waiting: Buffer[] = [];
      let size = 0;
      const flush = async () => {
        if (!size) return;
        const folder = join(partial, "data", file.batch);
        if (!place.has(folder)) await place.folder(folder);
        out ??= await place.file(join(partial, path));
        const text = Buffer.concat(waiting);
        [waiting, size] = [[], 0];
        hash.update(text);
        own.bytes += text.length;
        await out.writeFile(text);
      };
      const unfinished = await readLines(file, async (line) => {
        read.update(line ?? "").update("\n");
        const record = recordOf(line, file);
        if (typeof record === "string") { count(own.skipped, record); count(skipped, record); return; }
        const safe = second.look(record, Buffer.from(JSON.stringify(record)).equals(line!));
        if (safe !== record) own.changed++;
        statistics.add(safe, file);
        count(events, record.kind);
        const batch = batches.get(file.batch) ?? { batch: file.batch, source: record.source, first: record.time, last: record.time, events: new Map() };
        batches.set(file.batch, batch);
        if (record.time < batch.first) batch.first = record.time;
        if (record.time > batch.last) batch.last = record.time;
        count(batch.events, record.kind);
        if (record.kind === "file") { const { records, pi, commit, node, platform } = safe; writtenBy.add(JSON.stringify({ records, pi, commit, node, platform })); }
        const text = Buffer.from(`${JSON.stringify(safe)}\n`);
        own.records++;
        waiting.push(text);
        if ((size += text.length) >= AT_ONCE) await flush();
      }, signal);
      // What is there was told from the first reading.
      if (read.digest("hex") !== first.get(file)) throw new Changed();
      statistics.unfinished(unfinished);
      await flush();
      await out?.close();
      out = undefined;
      bytes += own.bytes;
      files.push({ path: own.records ? path : null, batch: file.batch, writer: file.writer, bytes: own.bytes, lines: own.records, sha256: own.records ? hash.digest("hex") : null, skipped: Object.fromEntries(own.skipped), unfinished_bytes: unfinished, changed: own.changed });
    }
    const { calls, counted, decided, ended, records } = statistics.totals();
    const { totals } = second;
    const because: Incomplete[] = [...(skipped.size || found.left.has("unreadable") || found.left.has("link") ? ["left-out" as const] : []), ...(totals.rewritten ? ["not-as-saved" as const] : []), ...(totals.incomplete ? ["missing-context" as const] : [])];
    const list = {
      format: EXPORT, record_format: RECORDS, export: `x_${id}`, exported_at: new Date(now()).toISOString(), up_to: began, exported_by: by, written_by: [...writtenBy].map((one) => JSON.parse(one) as unknown),
      sources: [...new Set([...batches.values()].map(({ source }) => source))], batches: [...batches.values()].map((batch) => ({ ...batch, events: Object.fromEntries(batch.events) })),
      complete: !because.length, incomplete_because: because, records, bytes, events: Object.fromEntries(events), files,
      calls: { all: calls, only_counted: counted, without_decision: decided.get("none") ?? 0, allowed_without_result: (ended.get("unknown") ?? 0) },
      skipped: { lines: Object.fromEntries(skipped), files: Object.fromEntries(found.left), unfinished_files: files.filter((file) => file.unfinished_bytes).length },
      not_as_saved: totals.rewritten, missing: { calls: totals.calls.size, records: totals.incomplete, references: Object.fromEntries(totals.missing) },
      hidden_again: { records: totals.changed, lowered: Object.fromEntries(totals.lowered), names: key ? "as-in-the-records" : "of-this-export" },
    };
    await write("manifest.json", `${JSON.stringify(list, null, 2)}\n`);
    // Deleted by the user meanwhile: then it is not wanted here either.
    await stillThere(found);
    await place.all();
    signal?.throwIfAborted();
    const { ino } = await lstat(partial);
    await rename(partial, folder);
    if (!(await isAt(folder, ino))) throw new Moved();
    return { folder, records, bytes, hidden: totals.changed, because };
  } catch (error) {
    await out?.close().catch(() => undefined);
    // A folder that is not there any more is said by the system in many ways.
    const moved = error instanceof Moved || await place.all().then(() => false, () => true);
    // Only what this export made is deleted, never what is in its place now.
    const kept = await place.is(partial) && await rm(partial, { recursive: true, force: true }).then(() => false, () => true);
    const code = (error as { code?: string }).code;
    const failed = moved ? "moved" : signal?.aborted ? "stopped" : error instanceof Linked ? "linked" : error instanceof Changed ? "changed" : code === "ENOSPC" || code === "EDQUOT" ? "no-room" : ["EACCES", "EPERM", "EROFS"].includes(code!) ? "not-writable" : "failed";
    return { failed, ...(kept ? { left: partial } : {}) };
  }
}
