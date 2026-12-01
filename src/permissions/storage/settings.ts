/**
 * The saved settings: the permission mode, the global rules, Approve for me, the list of variables and the
 * sandbox, in one document that only this extension writes, `state/settings.json`. It is the one source of every
 * setting: every reader reads it, and nothing else. `settings.json` one folder up is a copy made from it after every
 * save, for the user to read; nothing decides by the copy. When the copy holds anything else, it is put aside under a
 * name of its own and made again, and the user is told once.
 *
 * Saved one way: under the lock every Pi uses, the saved document is read and checked, this change's writes (`Write[]`,
 * `document.ts`) are applied to it, the whole result is checked, and it takes the place of the saved document in one
 * step. Only then is it saved; the copy is made after that, and a copy that cannot be made is not a save that failed.
 * One business action is one save: an import's level and rules go in together.
 *
 * The check proves nothing about who wrote the file (a guardrail): it keeps a document this version cannot
 * read whole from being used in part.
 *
 * A saved document that cannot be read, is not JSON, fails the check, or is gone while the copy or the backup shows that
 * settings were saved before, is not replaced by the copy or by the defaults: the extension pauses (see `health`). A
 * document of a newer storage format is not written, mended or taken back: the user is told to use a matching version.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, renameSync } from "node:fs";

import { readDelegate } from "../delegate/settings.ts";
import { neverAssignable } from "../evaluate/variables.ts";
import { readBucket } from "../rules/model.ts";
import { applyWrites, UNWRITABLE, type Write } from "./document.ts";
import { lockedSync, replaceSync } from "./files.ts";
import type { Layout } from "./layout.ts";
import { isRecord, LEVEL, problemsOf, SANDBOX } from "./shapes.ts";

/** The storage format this version reads and writes; not the extension's version. */
export const FORMAT = 1;

/** The keys at the top of the saved settings. */
export const SETTINGS_KEYS = ["format", "level", "rules", "delegate", "assignable", "sandbox"] as const;
/** The lists the global rules hold. */
export const RULE_KEYS = ["directories", "commands", "tools", "files", "secrets", "exceptions"] as const;

/**
 * Whether the settings can be used.
 * - `ok`: the saved document, or none and no sign of settings saved before (the defaults).
 * - `unreadable`: it cannot be read, is not JSON, or fails the check.
 * - `lost`: it is gone, but the copy or the backup shows that settings were saved before.
 * - `newer`: a newer storage format.
 */
export type Health = "ok" | "unreadable" | "lost" | "newer";

/** Why a save of the settings was not done, besides the reasons of `NotSaved`: the settings cannot be used now. */
export const PAUSED = "paused";
export const NEWER = "newer";

/** What happened to the copy, for the user: put aside and made again; or, after a save, not made again. */
export type Notice = { kind: "restored"; aside: string } | { kind: "copy-not-updated" };

/** The names of the variables list as a file holds it: `undefined` while it holds none, `false` when it cannot be read. */
export function readAssignable(value: unknown): string[] | undefined | false {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return false;
  // Only from this user-level file (hard gate 6); a name never allowed on the list is not valid there (2.1).
  return value.every((name) => typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*\*?$/.test(name) && !neverAssignable(name)) ? value as string[] : false;
}

/** Whether a list of the sandbox holds only names: a blank entry names nothing. */
const names = (value: unknown) => value === undefined || (Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim() !== ""));

/** What the saved document is: usable as a whole, of a newer format, or not usable. Checked whole, never in part. */
export function checkSettings(document: unknown): "ok" | "newer" | "invalid" {
  if (!isRecord(document)) return "invalid";
  if (typeof document.format === "number" && Number.isInteger(document.format) && document.format > FORMAT) return "newer";
  if (document.format !== FORMAT) return "invalid";
  if (Object.keys(document).some((key) => !(SETTINGS_KEYS as readonly string[]).includes(key))) return "invalid";
  if (document.level !== undefined && !LEVEL(document.level)) return "invalid";
  if (document.rules !== undefined) {
    if (!isRecord(document.rules) || Object.keys(document.rules).some((key) => !(RULE_KEYS as readonly string[]).includes(key))) return "invalid";
    if (readBucket(document.rules).problems.length) return "invalid";
  }
  if (document.delegate !== undefined && (!isRecord(document.delegate) || readDelegate(document.delegate).problems.length)) return "invalid";
  if (readAssignable(document.assignable) === false) return "invalid";
  if (document.sandbox !== undefined) {
    if (!isRecord(document.sandbox) || problemsOf(document.sandbox, SANDBOX).length) return "invalid";
    if (!["keep", "writable", "domains", "outside", "groups"].every((key) => names((document.sandbox as Record<string, unknown>)[key]))) return "invalid";
  }
  return "ok";
}

/** The document as text, as both the saved settings and the copy hold it. */
export const settingsText = (document: Record<string, unknown>): string => `${JSON.stringify(document, null, 2)}\n`;

/** A name no other file has: the time and a few random letters. */
const unique = () => `${new Date().toISOString().replace(/[:.]/g, "-")}.${randomBytes(3).toString("hex")}`;

/** A file's text; `undefined` when there is none. Throws when it is there and cannot be read. */
function readText(file: string): string | undefined {
  try { return readFileSync(file, "utf8"); } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}
const exists = (file: string) => { try { return readText(file) !== undefined; } catch { return true; } };

/** What the saved settings hold now, and whether they can be used; `{}` while they cannot or there are none. */
export interface Read { document: Record<string, unknown>; health: Health; text?: string }

/** Reads the saved document as it is now: `text` is what the file holds (`undefined`: no file; `null`: cannot be read). */
function judge(layout: Layout, text: string | null | undefined): Read {
  // Gone, with a sign of settings saved before: not the defaults, which would drop the user's deny rules.
  if (text === undefined) return { document: {}, health: exists(layout.copy) || exists(layout.backup) ? "lost" : "ok" };
  if (text === null) return { document: {}, health: "unreadable" };
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { document: {}, health: "unreadable", text }; }
  const checked = checkSettings(parsed);
  if (checked !== "ok") return { document: {}, health: checked === "newer" ? "newer" : "unreadable", text };
  return { document: parsed as Record<string, unknown>, health: "ok", text };
}

export interface SettingsStore {
  readonly layout: Layout;
  /** The saved settings as they are now: read whole each time, parsed again only when the text changed. */
  read(): Read;
  /**
   * Saves one change: under the lock, the saved document is read and checked, the writes are applied, the result is
   * checked whole, and it takes the place of the saved document. Returns what is saved now. Throws `busy`, `paused`
   * (the settings cannot be used now), `newer`, `unwritable` (the writes do not fit, or the result fails the check), or a
   * system error; then nothing is saved. The copy is made after; when it cannot be, the user is told (`copy-not-updated`).
   */
  commit(writes: readonly Write[]): Record<string, unknown>;
  /** When the copy holds anything else than the saved settings: put aside, made again, and the user told once. A missing copy is made again quietly. */
  matchCopy(): void;
  /** Whether a backup is there that can be used. */
  backupUsable(): boolean;
  /**
   * Puts the backup in place of saved settings that cannot be used; the old file is put aside. Returns whether the settings
   * can be used now. Decided under the lock from what is there now: settings that can be used are never replaced, so a
   * page opened before another window recovered them cannot take away what it saved since.
   */
  restore(): boolean;
  /** Starts again with the defaults, the old file put aside; the same under the lock. Returns whether the settings can be used now. */
  startAgain(): boolean;
}

/** `tell`: what the user is told about the copy. */
export function createSettingsStore(layout: Layout, tell: (notice: Notice) => void = () => undefined): SettingsStore {
  /** The text last read and what it gave; `undefined` before the first read. */
  let lastText: string | null | undefined;
  let last: Read | undefined;

  const readNow = (): Read => {
    let text: string | null | undefined;
    try { text = readText(layout.snapshot); } catch { text = null; }
    // A missing file is judged each time: whether the copy or the backup is there may have changed.
    if (!last || text !== lastText || text === undefined) { lastText = text; last = judge(layout, text); }
    return last;
  };

  /** Under the lock: the copy made again from `text`, one that differs from `before` put aside first. */
  const makeCopy = (text: string, before: string | undefined): void => {
    let copy: string | undefined;
    try { copy = readText(layout.copy); } catch { copy = undefined; }
    if (copy === text) return;
    if (copy !== undefined && copy !== before) {
      const aside = `${layout.root}/settings.rejected.${unique()}.json`;
      try { renameSync(layout.copy, aside); tell({ kind: "restored", aside }); } catch { tell({ kind: "copy-not-updated" }); return; }
    }
    try { replaceSync(layout.copy, text); } catch { tell({ kind: "copy-not-updated" }); }
  };
  /** Under the lock: puts what is saved aside, under a name of its own, before something else takes its place. */
  const putAside = () => { try { renameSync(layout.snapshot, `${layout.state}/settings.unusable.${unique()}.json`); } catch { /* none there */ } };
  /** Under the lock: how the saved settings are now. */
  const healthNow = (): Health => judge(layout, (() => { try { return readText(layout.snapshot); } catch { return null; } })()).health;
  const usableBackup = (): string | undefined => {
    try {
      const text = readText(layout.backup);
      return text !== undefined && checkSettings(JSON.parse(text)) === "ok" ? text : undefined;
    } catch { return undefined; }
  };

  return {
    layout,
    read: readNow,
    commit(writes) {
      return lockedSync(layout.snapshot, () => {
        let text: string | undefined;
        try { text = readText(layout.snapshot); } catch { throw new Error(PAUSED); }
        const now = judge(layout, text);
        lastText = text; last = now;
        if (now.health === "newer") throw new Error(NEWER);
        if (now.health !== "ok") throw new Error(PAUSED);
        const document = text === undefined ? { format: FORMAT } : structuredClone(now.document);
        if (applyWrites(document, writes).length) throw new Error(UNWRITABLE);
        document.format = FORMAT;
        if (checkSettings(document) !== "ok") throw new Error(UNWRITABLE);
        const next = settingsText(document);
        if (next !== text) {
          replaceSync(layout.snapshot, next);
          // Saved. The backup and the copy follow; neither one failing undoes the save.
          try { replaceSync(layout.backup, next); } catch { /* the backup is from the save before */ }
        }
        makeCopy(next, text);
        lastText = next; last = { document, health: "ok", text: next };
        return document;
      });
    },
    matchCopy() {
      const now = readNow();
      if (now.health !== "ok" || now.text === undefined) return;
      let copy: string | undefined;
      try { copy = readText(layout.copy); } catch { copy = undefined; }
      if (copy === now.text) return;
      try {
        lockedSync(layout.snapshot, () => {
          const saved = readText(layout.snapshot);
          if (saved === undefined || judge(layout, saved).health !== "ok") return;
          makeCopy(saved, saved);
        });
      } catch { /* tried again at the next look */ }
    },
    backupUsable: () => usableBackup() !== undefined,
    restore() {
      try {
        return lockedSync(layout.snapshot, () => {
          const health = healthNow();
          if (health === "ok") return true;
          if (health === "newer") return false;
          const backup = usableBackup();
          if (backup === undefined) return false;
          putAside();
          replaceSync(layout.snapshot, backup);
          makeCopy(backup, backup);
          return true;
        });
      } catch { return false; }
    },
    startAgain() {
      try {
        return lockedSync(layout.snapshot, () => {
          const health = healthNow();
          if (health === "ok") return true;
          if (health === "newer") return false;
          // The copy of what was saved last is replaced quietly, as a save replaces it; any other is put aside and told.
          let saved: string | undefined;
          try { saved = readText(layout.backup); } catch { /* none to compare with */ }
          putAside();
          const fresh = settingsText({ format: FORMAT });
          replaceSync(layout.snapshot, fresh);
          try { replaceSync(layout.backup, fresh); } catch { /* the old backup stays */ }
          makeCopy(fresh, saved);
          return true;
        });
      } catch { return false; }
    },
  };
}
