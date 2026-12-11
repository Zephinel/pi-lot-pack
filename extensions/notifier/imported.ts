/**
 * The sounds a user imports. Each is copied into `notifier-sounds/<name>.wav` in the package's folder, made one
 * channel at the notifier's rate and as loud as the sounds that come with it (`wave.ts`); the file it came from is
 * not read again. On macOS any file `afconvert` reads is taken; elsewhere a WAV file only.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { packageFolder } from "../shared/folder.ts";
import { IMPORTED_NAME_MAX, isImportedName } from "./sounds.ts";
import { fit, isNotifierWav, loudness, RATE, readWav, wav, wavSeconds } from "./wave.ts";

/** The largest file taken, and the longest sound. */
export const FILE_MAX_MB = 20;
export const SECONDS_MAX = 5;
/** As loud as the sounds that come with the notifier for Pi's own events. */
const LEVEL = -14;
/** Quieter than this is taken for silence: bringing it to the level would only make its noise loud. */
const SILENT = -60;

/** The largest file an imported sound can be, as saved: its longest sound, with room for the head of the file. */
const SAVED_MAX_BYTES = SECONDS_MAX * RATE * 2 + 4096;

export const importedFolder = (): string => path.join(packageFolder(), "notifier-sounds");
export const importedPath = (name: string): string => path.join(importedFolder(), `${name}.wav`);

/** The imported sounds that can play, by name, and how many files in the folder cannot. */
export function listImported(): { names: string[]; unusable: number } {
  let entries: string[];
  try { entries = fs.readdirSync(importedFolder()); } catch { return { names: [], unusable: 0 }; }
  const names: string[] = [];
  let unusable = 0;
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const name = entry.endsWith(".wav") ? entry.slice(0, -4) : "";
    let usable = false;
    try {
      // Only a plain file of the size a saved sound can have is read: not a folder, a pipe, or a large file put there.
      const stat = fs.statSync(importedPath(name));
      usable = isImportedName(name) && stat.isFile() && stat.size <= SAVED_MAX_BYTES && isNotifierWav(fs.readFileSync(importedPath(name)));
    } catch { /* not a file to read */ }
    if (usable) names.push(name); else unusable++;
  }
  return { names: names.sort(), unusable };
}

/** A name for an imported sound from its file's name: lowercase, other characters as `-`, at most 24 characters. */
export function nameFromFile(file: string): string {
  const stem = path.basename(file, path.extname(file)).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return stem.slice(0, IMPORTED_NAME_MAX).replace(/-+$/, "") || "sound";
}

export type ImportProblem =
  | { readonly kind: "missing" }
  | { readonly kind: "not-a-file" }
  | { readonly kind: "too-big"; readonly megabytes: number }
  | { readonly kind: "unreadable" }
  | { readonly kind: "too-long"; readonly seconds: number }
  | { readonly kind: "silent" };

/** A sound read from a file the user chose, ready to be saved under a name; or why it cannot be. */
export type Prepared = { readonly ok: true; readonly samples: Float64Array } | { readonly ok: false; readonly problem: ImportProblem };

/**
 * The file converted by macOS's `afconvert` into a WAV this can read; `undefined` when it cannot. A conversion longer
 * than the longest sound gives how long it is, and is not read.
 */
function convertWithAfconvert(file: string): Promise<Buffer | { seconds: number } | undefined> {
  const out = path.join(os.tmpdir(), `notifier-import-${process.pid}-${randomUUID()}.wav`);
  return new Promise((resolve) => {
    execFile("/usr/bin/afconvert", ["-f", "WAVE", "-d", `LEI16@${RATE}`, "-c", "1", file, out], { timeout: 20_000 }, (error) => {
      let read: Buffer | { seconds: number } | undefined;
      if (!error) {
        try {
          const size = fs.statSync(out).size;
          read = size > SAVED_MAX_BYTES ? { seconds: size / (RATE * 2) } : fs.readFileSync(out);
        } catch { /* nothing written */ }
      }
      fs.rmSync(out, { force: true });
      resolve(read);
    });
  });
}

const tooLong = (seconds: number): Prepared => ({ ok: false, problem: { kind: "too-long", seconds: Math.round(seconds * 10) / 10 } });

/** Reads and checks the file the user chose. Nothing is written. */
export async function prepareImport(file: string): Promise<Prepared> {
  let stat: fs.Stats;
  try { stat = fs.statSync(file); } catch { return { ok: false, problem: { kind: "missing" } }; }
  if (!stat.isFile()) return { ok: false, problem: { kind: "not-a-file" } };
  if (stat.size > FILE_MAX_MB * 1024 * 1024) return { ok: false, problem: { kind: "too-big", megabytes: Math.round(stat.size / 1024 / 1024) } };
  // How long it plays is read from its head, before its samples are: a small file can say it plays for hours.
  let wave: Buffer | undefined;
  try { wave = fs.readFileSync(file); } catch { /* not readable here */ }
  if ((!wave || wavSeconds(wave) === undefined) && process.platform === "darwin") {
    const converted = await convertWithAfconvert(file);
    if (converted && !Buffer.isBuffer(converted)) return tooLong(converted.seconds);
    wave = converted;
  }
  const seconds = wave ? wavSeconds(wave) : undefined;
  if (seconds !== undefined && seconds > SECONDS_MAX) return tooLong(seconds);
  const samples = wave && seconds !== undefined ? readWav(wave) : undefined;
  if (!samples || samples.length === 0) return { ok: false, problem: { kind: "unreadable" } };
  if (loudness(samples) < SILENT) return { ok: false, problem: { kind: "silent" } };
  return { ok: true, samples };
}

/** Whether the name is taken by anything in the folder, a file that cannot play included. */
export function importedTaken(name: string): boolean {
  try { fs.lstatSync(importedPath(name)); return true; } catch { return false; }
}

/**
 * Saves a prepared sound under `name`, as loud as the others: `false`, and nothing changed, when the name is taken,
 * also by a file another window saved meanwhile. The file appears whole or not at all.
 */
export function saveImported(name: string, samples: Float64Array): boolean {
  if (!isImportedName(name)) throw new Error(`not a name for a sound: ${name}`);
  fs.mkdirSync(importedFolder(), { recursive: true });
  const target = importedPath(name);
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, wav(fit(samples, LEVEL)));
  try {
    fs.linkSync(temporary, target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function removeImported(name: string): void {
  if (!isImportedName(name)) return;
  fs.rmSync(importedPath(name), { force: true });
}
