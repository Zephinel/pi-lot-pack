/**
 * A target that is a folder: on this computer, on a drive, in a folder another program syncs (a cloud drive), or on a
 * network share. A file's revision is the hash of its content. A write goes to a new file beside it that then takes its
 * place, so that a file is never half written; the revision is compared just before, which leaves a short moment in
 * which another computer's write can be lost: a folder has no way to compare and write in one step.
 *
 * Pi's sessions (`_sync/sessions/…`) are many and large, and a sync would read them all to list them. Their revision is
 * the file's size, modification time and inode instead, which every call takes from the file it reads or writes: `get`
 * from the file it opened, `put` from the new file before it takes the place of the old one (which changes none). A
 * file another program writes in place with the same size, time and inode keeps its revision.
 *
 * A folder on a network share has the share's mount point in its options (`mount`). Every call first checks that the
 * share is mounted there, and is `NETWORK` when it is not: a share that is not connected leaves an empty folder at its
 * mount point, or none, and a write there would go to this computer's own disk.
 */
import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { access, lstat, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

import { SyncError, type Backend, type Driver, type WriteOptions } from "../driver.ts";
import { isUnfinished, SESSIONS_KEY, unfinishedIn } from "../paths.ts";

const revOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
/** Whether the revision of the file at `key` is taken from what it is, not from its content: one of Pi's sessions. */
const byStat = (key: string): boolean => key.startsWith(`${SESSIONS_KEY}/`);
const statRev = (stats: BigIntStats): string => `${stats.size}:${stats.mtimeNs}:${stats.ino}`;
const notThere = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

function failed(error: unknown): SyncError {
  if (error instanceof SyncError) return error;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ABORT_ERR") return new SyncError("CANCELLED");
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return new SyncError("AUTH_FAILED", code);
  return new SyncError("BACKEND", code ?? String(error));
}

const stopped = (signal?: AbortSignal): void => { if (signal?.aborted) throw new SyncError("CANCELLED"); };

/** Whether a file system is mounted at `point`: it is a folder on another device than the folder that holds it. */
export async function mounted(point: string): Promise<boolean> {
  try {
    const [at, above] = await Promise.all([stat(point), stat(dirname(point))]);
    return at.isDirectory() && at.dev !== above.dev;
  } catch { return false; }
}

function make(folder: string, mount: string | undefined): Backend {
  const connected = async (): Promise<void> => { if (mount !== undefined && !(await mounted(mount))) throw new SyncError("NETWORK", "not mounted"); };
  const file = (key: string) => join(folder, ...key.split("/"));
  /** Whether a part of `key` in the target is a link (its last part too, with `last`): a link could lead anywhere on this computer. */
  const throughLink = async (key: string, last: boolean): Promise<boolean> => {
    const parts = key.split("/");
    for (let count = 1; count <= parts.length - (last ? 0 : 1); count++) {
      try { if ((await lstat(join(folder, ...parts.slice(0, count)))).isSymbolicLink()) return true; } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
    }
    return false;
  };
  const refuseLink = async (key: string): Promise<void> => { if (await throughLink(key, false)) throw new SyncError("BACKEND", "link"); };
  const read = async (key: string): Promise<Uint8Array | null> => {
    if (await throughLink(key, true)) return null;
    try { return await readFile(file(key)); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  };
  /** The file at `key` and its revision, read from one open file; `null` when it is not there, or is a link. */
  const readWithRev = async (key: string): Promise<{ bytes: Uint8Array; rev: string } | null> => {
    if (!byStat(key)) {
      const bytes = await read(key);
      return bytes === null ? null : { bytes, rev: revOf(bytes) };
    }
    if (await throughLink(key, true)) return null;
    let handle;
    try { handle = await open(file(key), "r"); } catch (error) {
      if (notThere(error)) return null;
      throw error;
    }
    try {
      const stats = await handle.stat({ bigint: true });
      return { bytes: await handle.readFile(), rev: statRev(stats) };
    } finally { await handle.close(); }
  };
  /** The revision of the file at `key` now, as `list` and `get` give it; `null` when it is not there. */
  const currentRev = async (key: string): Promise<string | null> => {
    if (!byStat(key)) { const bytes = await read(key); return bytes === null ? null : revOf(bytes); }
    if (await throughLink(key, true)) return "link";
    try { return statRev(await lstat(file(key), { bigint: true })); } catch (error) {
      if (notThere(error)) return null;
      throw error;
    }
  };
  const check = async (key: string, expected: string | null | undefined): Promise<void> => {
    if (expected === undefined) return;
    if ((await currentRev(key)) !== expected) throw new SyncError("PRECONDITION_FAILED");
  };
  const guarded = <T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> => (async () => {
    stopped(signal);
    await connected();
    try { return await work(); } catch (error) { throw failed(error); }
  })();

  return {
    reliableRev: true,
    async testConnection(signal) {
      try {
        stopped(signal);
        await connected();
        // The folder, or the nearest folder above it, which the first write makes it in.
        let place = folder;
        for (;;) {
          try { if (!(await stat(place)).isDirectory()) return { ok: false, code: "BACKEND" }; break; } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(place) === place) throw error;
            place = dirname(place);
          }
        }
        await access(place, constants.W_OK);
        return { ok: true };
      } catch (error) {
        return { ok: false, code: failed(error).code };
      }
    },
    list: (prefix, signal) => guarded(async () => {
      const found: { key: string; size: number; rev: string }[] = [];
      const walk = async (dir: string, rel: string): Promise<void> => {
        let entries;
        try { entries = await readdir(dir, { withFileTypes: true }); } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
          throw error;
        }
        for (const entry of entries) {
          stopped(signal);
          const key = rel ? `${rel}/${entry.name}` : entry.name;
          const wanted = !prefix || key === prefix || key.startsWith(`${prefix}/`);
          // A link is not followed (it could point anywhere on this computer), but listed: it reads as no file, so a
          // file there is never taken as removed.
          if (entry.isSymbolicLink()) { if (wanted) found.push({ key, size: 0, rev: "link" }); }
          else if (entry.isDirectory()) await walk(join(dir, entry.name), key);
          else if (entry.isFile() && !isUnfinished(entry.name) && wanted) {
            if (byStat(key)) {
              const stats = await stat(join(dir, entry.name), { bigint: true });
              found.push({ key, size: Number(stats.size), rev: statRev(stats) });
              continue;
            }
            const bytes = await readFile(join(dir, entry.name));
            found.push({ key, size: bytes.length, rev: revOf(bytes) });
          }
        }
      };
      await walk(folder, "");
      return found;
    }, signal),
    get: (key, signal) => guarded(() => readWithRev(key), signal),
    put: (key, bytes, options: WriteOptions = {}) => guarded(async () => {
      await refuseLink(key);
      await check(key, options.expected);
      const target = file(key);
      await mkdir(dirname(target), { recursive: true });
      const unfinished = unfinishedIn(dirname(target));
      let rev = revOf(bytes);
      try {
        await writeFile(unfinished, bytes, { flag: "wx" });
        // Once it is closed (a share can set the time then), and before it takes the place of the old file, which
        // changes neither its time nor its inode. No one else writes a file of this name.
        if (byStat(key)) rev = statRev(await stat(unfinished, { bigint: true }));
        await rename(unfinished, target);
      } catch (error) {
        await rm(unfinished, { force: true });
        throw error;
      }
      return { rev };
    }, options.signal),
    delete: (key, options: WriteOptions = {}) => guarded(async () => {
      await refuseLink(key);
      await check(key, options.expected);
      try { await unlink(file(key)); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }, options.signal),
  };
}

export const fsDriver: Driver = {
  apiVersion: 1,
  type: "fs",
  create(options) {
    const raw = options.folder;
    if (typeof raw !== "string") return "options";
    const folder = raw === "~" ? homedir() : raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw;
    const mount = options.mount;
    if (mount !== undefined && (typeof mount !== "string" || !isAbsolute(mount))) return "options";
    return folder && isAbsolute(folder) ? make(folder, mount) : "options";
  },
};
