/**
 * The one way Super Footer changes a JSON file of its own: the settings and the file of allowed commands . A change is made to the file as it is now, every key it does not touch stays, a file that cannot be read
 * as one JSON object is never written over, and `accept` can refuse the result before anything is written. Writes go
 * through a link, whole, under a name of their own, then a rename.
 */
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Why a file was left as it was. `refused`: `accept` said why, in `detail`. */
export type Unchanged = { readonly ok: false; readonly why: "unreadable" | "notJson" | "notObject" | "notWritable" } | { readonly ok: false; readonly why: "refused"; readonly detail: string };
export type Edited = { readonly ok: true; readonly text: string } | Unchanged;

/** The text of a file; undefined when there is none. Throws when it is there but cannot be read. */
export function readText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Where a write lands: through a link to where it points, so a link into a synced folder stays a link; a broken link throws. */
function writePath(file: string): string {
  try {
    if (!lstatSync(file).isSymbolicLink()) return file;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return file;
    throw error;
  }
  return realpathSync(file);
}

/** Written whole under a name of its own, then renamed: two windows that save at once never mix. */
export function writeText(file: string, text: string): void {
  const target = writePath(file);
  mkdirSync(dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, "utf8");
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** Reads the file, lets `change` edit its object, and writes it back only if `accept` has nothing against the result. */
export function editJson(
  file: string,
  change: (document: Record<string, unknown>) => void,
  accept: (text: string) => string | undefined = () => undefined,
  read: (file: string) => string | undefined = readText,
  write: (file: string, text: string) => void = writeText,
): Edited {
  let text: string | undefined;
  try {
    text = read(file);
  } catch {
    return { ok: false, why: "unreadable" };
  }
  let document: unknown = {};
  if (text !== undefined) {
    try {
      document = JSON.parse(text);
    } catch {
      return { ok: false, why: "notJson" };
    }
  }
  if (typeof document !== "object" || document === null || Array.isArray(document)) return { ok: false, why: "notObject" };
  change(document as Record<string, unknown>);
  const next = `${JSON.stringify(document, null, 2)}\n`;
  const refused = accept(next);
  if (refused !== undefined) return { ok: false, why: "refused", detail: refused };
  try {
    write(file, next);
  } catch {
    return { ok: false, why: "notWritable" };
  }
  return { ok: true, text: next };
}
