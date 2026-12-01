// Another Pi window, as another process: a save waits for a file's lock without letting anything else in its own
// window run (as Pi's settings do), so a window that holds the lock meanwhile must be another process.
//
// It lets go when the test says so, not after a time: which of two processes is first after 80 ms is the machine's to
// say, and a loaded one let the save give up before the other window was done.
import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

import { settled } from "./time.mjs";

const nap = new Int32Array(new SharedArrayBuffer(4));
/** The real wait, taken before a test or `meanwhile` puts its own in its place. */
const wait = Atomics.wait;

/**
 * A process that holds `file`'s lock. `letGo()` has it write `text` into the file when given, let go and end, and comes
 * back once the lock is free. `ended`: a promise of its end. Resolves once it holds the lock.
 */
export async function anotherSaves(file, text) {
  const library = createRequire(import.meta.url).resolve("proper-lockfile");
  const go = `${file}.other-window-go`;
  const write = text === undefined ? "" : `fs.writeFileSync(f, ${JSON.stringify(text)});`;
  const script = `const lockfile = require(${JSON.stringify(library)}); const fs = require("node:fs"); const f = ${JSON.stringify(file)}; const go = ${JSON.stringify(go)};
const release = lockfile.lockSync(f, { realpath: false, lockfilePath: f + ".lock", stale: 30000 }); process.stdout.write("held\\n");
const nap = new Int32Array(new SharedArrayBuffer(4));
while (!fs.existsSync(go)) Atomics.wait(nap, 0, 0, 2);
${write} release(); fs.rmSync(go, { force: true }); process.exit(0);`;
  const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  const ended = new Promise((done) => child.on("exit", done));
  await new Promise((done) => child.stdout.once("data", done));
  let gone = false;
  const letGo = () => {
    if (gone) return;
    gone = true;
    writeFileSync(go, "");
    // Without letting anything else here run, as the save that waits for the lock does not.
    for (let naps = 0; existsSync(`${file}.lock`); naps++) { if (naps > 60_000) throw new Error(`the other window never let go of ${file}`); wait.call(Atomics, nap, 0, 0, 2); }
  };
  return { ended, letGo };
}

/**
 * Runs `save` while the `others` hold their files, and has them let go once it waits for them: at its first wait for a
 * lock when it waits without letting anything else run, otherwise once it has done what it can. Gives what `save` gave
 * and how long it asked to wait in all, in milliseconds.
 */
export async function meanwhile(others, save) {
  let waited = 0;
  Atomics.wait = (...args) => { waited += args[3] ?? 0; for (const other of others) other.letGo(); return "timed-out"; };
  try {
    const saving = save();
    await settled();
    for (const other of others) other.letGo();
    return { result: await saving, waited };
  } finally {
    Atomics.wait = wait;
    await Promise.all(others.map((other) => other.ended));
  }
}

/**
 * Counts the waits the code asks for while a file's lock is held, without waiting them: what it asked for in all, in
 * milliseconds, and `restore()` when the count is taken. `t` is the test.
 */
export function askedWaits(t) {
  const waits = t.mock.method(Atomics, "wait");
  return { ms: () => waits.mock.calls.reduce((sum, call) => sum + call.arguments[3], 0), restore: () => waits.mock.restore() };
}
