// Every folder a test makes for itself is made here. Once the system's temporary folder held 1.5 million
// folders the tests had left (1.3 million of one test, run again and again by the mutation runs): each test made its own
// next to them, and none took them away. Here they go into one folder of this process, which goes when the process ends;
// one a process left, because it was killed or a worker of it was ended, goes at the next start of a test process.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMainThread } from "node:worker_threads";

/**
 * Where the tests' folders are: in the system's temporary folder, or in /tmp where a path must be short (a socket's).
 * Every account of the computer shares /tmp, and one cannot write into the folder of another: each has its own.
 */
const FOLDER = `plp-tests-${process.getuid?.() ?? "u"}`;
const ROOTS = { usual: join(tmpdir(), FOLDER), short: `/tmp/${FOLDER}` };

const running = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };
const remove = (path) => { try { rmSync(path, { recursive: true, force: true }); } catch { /* the system clears it */ } };

// A worker may be ended without its exit heard: the main thread takes away the folders of all threads of its process,
// under every root, also one it made nothing in itself (a worker's folder was left).
if (isMainThread) process.once("exit", () => {
  for (const root of Object.values(ROOTS)) {
    let names = [];
    try { names = readdirSync(root); } catch { continue; }
    for (const name of names) if (name.startsWith(`${process.pid}-`)) remove(join(root, name));
  }
});

const mine = {};
/** This process's folder under `root`, made at the first use: `<pid>-<random>`, one for each thread. */
function own(root) {
  if (mine[root]) return mine[root];
  mkdirSync(root, { recursive: true });
  for (const name of readdirSync(root)) { const pid = Number(name.split("-")[0]); if (pid && pid !== process.pid && !running(pid)) remove(join(root, name)); }
  mine[root] = mkdtempSync(join(root, `${process.pid}-`));
  if (!isMainThread) process.once("exit", () => remove(mine[root]));
  return mine[root];
}

/** A new empty folder whose name starts with `prefix`; `short` puts it in /tmp, for a path that must be short. */
export const temporary = (prefix, { short = false } = {}) => mkdtemp(join(own(short ? ROOTS.short : ROOTS.usual), prefix));
/** The same, made at once. */
export const temporarySync = (prefix, { short = false } = {}) => mkdtempSync(join(own(short ? ROOTS.short : ROOTS.usual), prefix));
