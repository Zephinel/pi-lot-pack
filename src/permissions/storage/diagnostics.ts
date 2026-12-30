/**
 * Whether permission diagnostics are collected on this computer, and into which folder. Off unless the user turned it on:
 * a switch that is missing, damaged, of another format or copied from another computer is off.
 *
 * One that cannot be read now is neither on nor off: nothing is collected until it can be, and then what it says holds.
 *
 * The switch has a file of its own. In the saved settings, a key that a Pi window with an earlier version does not know
 * would pause every tool call there; here, a problem only means that nothing is collected.
 *
 * Each time it is turned on or cleared, a new collection begins, a folder of its own. Only `enable` and `clear` make that
 * folder and nobody who writes does: a window that has not noticed yet writes into a folder that is gone, which fails, so
 * what was cleared never comes back.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";

import { lockedSync, replaceSync } from "./files.ts";
import type { Layout } from "./layout.ts";

const FORMAT = 1;
const PRIVATE_FILE = 0o600;
const PRIVATE_FOLDER = 0o700;
/** How long the switch is taken as it was last read, on the way of a call. */
const FRESH_MS = 250;

/** One collection under way: where it goes, and what names this computer and its hidden values in it. */
export interface Collection {
  /** This computer, at random: the same for every collection on it, and nothing about the computer. */
  readonly source: string;
  /** This collection: a new one each time it is turned on or cleared. */
  readonly batch: string;
  /** What names for hidden values are made with. It stays on this computer and is in no record. */
  readonly key: string;
  readonly since: string;
  readonly folder: string;
}

/** This computer, as the switch names it: the same whether it is on or off. */
interface Own { source: string; key: string; folder: string }
/**
 * What the switch says. Only `on` collects. `unreadable` says nothing about it: it can be on or off, so nothing is
 * collected, nothing is concluded and nothing that depends on it is done, until it can be read. The others hold for as long
 * as the file stays as it is.
 */
export type Switch = { is: "on"; own: Own; collection: Collection } | { is: "off"; own: Own } | { is: "missing" } | { is: "invalid" } | { is: "unreadable" };

const id = (kind: string) => `${kind}_${randomBytes(8).toString("hex")}`;
export const BATCH = /^b_[0-9a-f]{16}$/;
/** A folder renamed so that nobody writes into it any more, on its way out. */
const GONE = /^\.gone_[0-9a-f]{16}$/;

const text = (value: unknown, form = /./): value is string => typeof value === "string" && form.test(value);

export function createDiagnosticsState(layout: Pick<Layout, "diagnostics" | "diagnosticsState">, now: () => number = Date.now) {
  const { diagnostics: root, diagnosticsState: file } = layout;
  let looked = -Infinity;
  let stamp: string | undefined;
  let known: Switch = { is: "missing" };
  /** The user turned it off here and that could not be saved. It ends with their next word here, not with what the file says. */
  let offHere = false;

  /** The folder as this computer's disk has it: a copy on another computer, or a restored one, is another folder. */
  const folderNow = () => { const found = statSync(root, { throwIfNoEntry: false }); return found?.isDirectory() ? `${found.ino}:${Math.round(found.birthtimeMs)}` : undefined; };
  /** The switch as the file has it: the only place that says what it is, for whoever asks. On and off only as `save` writes them, for this computer's folder. */
  function read(): Switch {
    let content: string;
    let here: string | undefined;
    try { content = readFileSync(file, "utf8"); here = folderNow(); } catch (error) { return { is: (error as { code?: string }).code === "ENOENT" ? "missing" : "unreadable" }; }
    try {
      const { format, on, source, key, folder, batch, since } = JSON.parse(content) as Record<string, unknown>;
      if (format !== FORMAT || typeof on !== "boolean" || !text(source) || !text(key, /^[0-9a-f]{64}$/) || !text(folder) || folder !== here) return { is: "invalid" };
      const own = { source, key, folder };
      if (!on) return { is: "off", own };
      if (!text(batch, BATCH) || !text(since) || Number.isNaN(Date.parse(since))) return { is: "invalid" };
      return { is: "on", own, collection: { source, batch, key, since, folder: join(root, batch) } };
    } catch { return { is: "invalid" }; }
  }
  /** Changes with the file, who may read it (`ctimeMs`) and the folder. Throws where that cannot be told. */
  const stampNow = () => { const found = statSync(file, { throwIfNoEntry: false }); return found ? `${found.ino}:${found.mtimeMs}:${found.ctimeMs}:${found.size} ${folderNow()}` : ""; };
  /**
   * What the switch says in this window. The file is looked at every 250 ms at most; `atOnce`: now. What was read is kept
   * while the file stays as it is; that it could not be read is never kept. Never throws. Who asks more than one thing
   * about it asks once: two looks can differ.
   */
  function look(atOnce = false): Switch {
    if (offHere) return { is: "missing" };
    const time = performance.now();
    if (!atOnce && time - looked < FRESH_MS) return known;
    looked = time;
    let found: string | undefined;
    try { found = stampNow(); } catch { /* not to be read now */ }
    if (found === undefined) known = { is: "unreadable" };
    else if (found !== stamp) known = read();
    stamp = known.is === "unreadable" ? undefined : found;
    return known;
  }

  function save({ source, key, folder }: Own, collection?: Collection): void {
    const saved = { format: FORMAT, on: collection !== undefined, source, key, folder, ...(collection ? { batch: collection.batch, since: collection.since } : {}) };
    replaceSync(file, `${JSON.stringify(saved, null, 2)}\n`, PRIVATE_FILE);
    looked = -Infinity;
  }
  /** Begins a new collection. Its folder is there before the switch names it, and goes again when that cannot be saved. */
  function begin(own: Omit<Own, "folder"> = { source: id("s"), key: randomBytes(32).toString("hex") }): void {
    const { source, key } = own;
    const batch = id("b");
    const folder = join(root, batch);
    mkdirSync(folder, { mode: PRIVATE_FOLDER });
    try { save({ source, key, folder: folderNow()! }, { source, batch, key, since: new Date(now()).toISOString(), folder }); }
    catch (error) { try { rmdirSync(folder); } catch { /* an empty folder stays */ } throw error; }
  }
  /** What is in a folder. Only one that is not there has nothing in it: one that cannot be read throws. */
  function inside(folder: string): string[] {
    try { return readdirSync(folder); } catch (error) { if ((error as { code?: string }).code === "ENOENT") return []; throw error; }
  }
  const names = (...kinds: RegExp[]) => inside(root).filter((name) => kinds.some((kind) => kind.test(name)));

  return {
    look,
    /** The collection under way, or none. */
    current(atOnce = false): Collection | undefined { const found = look(atOnce); return found.is === "on" ? found.collection : undefined; },
    /** Turns it on, as a new collection. Throws when it cannot be saved: it is then as it was. */
    enable(): void {
      lockedSync(file, () => {
        const held = read();
        mkdirSync(root, { recursive: true, mode: PRIVATE_FOLDER });
        // Made earlier by something else, it may be open to others.
        chmodSync(root, PRIVATE_FOLDER);
        begin("own" in held ? held.own : undefined);
      });
      offHere = false;
    },
    /**
     * Turns it off, also while another window holds the file, and where it cannot be read or written: it is then removed,
     * which is off as well. Where not even that can be done, it is off in this window, and this throws.
     */
    disable(): void {
      const write = () => {
        const held = read();
        if ("own" in held) save(held.own);
        else if (held.is !== "missing") unlinkSync(file);
      };
      try { lockedSync(file, write); } catch { try { write(); } catch { try { unlinkSync(file); } catch (error) { offHere = true; throw error; } } }
      offHere = false;
    },
    /**
     * Deletes everything collected, and nothing else. While it is on, a new collection begins. Throws when anything of it
     * is still there: what could be deleted is. Where the switch cannot be read, or the new collection cannot be saved,
     * nothing is deleted: at every moment, a switch that is on names a collection that is there.
     */
    clear(): void {
      lockedSync(file, () => {
        const held = read();
        if (held.is === "unreadable") throw new Error("unreadable");
        const old = names(BATCH);
        if (held.is === "on") begin(held.own);
        // It is off, but may name one of these, for whoever puts it right.
        else if (held.is === "invalid") unlinkSync(file);
        const failed: unknown[] = [];
        const each = (found: readonly string[], work: (path: string) => void) => { for (const name of found) try { work(join(root, name)); } catch (error) { failed.push(error); } };
        each(old, (path) => renameSync(path, join(root, `.${id("gone")}`)));
        each(names(GONE), (path) => rmSync(path, { recursive: true, force: true }));
        if (failed.length) throw failed[0];
      });
    },
    /** How much is kept, in bytes: every collection of every window. `undefined`: it cannot be read, so nobody knows. */
    size(): number | undefined {
      try {
        let total = 0;
        for (const batch of names(BATCH, GONE)) for (const name of inside(join(root, batch))) total += statSync(join(root, batch, name), { throwIfNoEntry: false })?.size ?? 0;
        return total;
      } catch { return undefined; }
    },
    root, file,
  };
}

export type DiagnosticsState = ReturnType<typeof createDiagnosticsState>;
