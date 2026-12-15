/** Paths as the user reads and types them. No Pi module is imported here: the extensions' copy files read it too. */
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

/** A path as the user reads it: in the home folder, `~` in place of the home folder. */
export const fromHome = (path: string, home: string | undefined): string => (home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path);

/**
 * A path as a terminal gives it: dragging a file in quotes it, or, outside Windows, puts `\` before each space; `~/` is
 * the home folder (`home`, the user's own unless the caller has another); any other path that is not absolute is in `base`. On Windows `\` separates folders. The rest is kept
 * as typed, `..` included: after a link, `..` is the folder above where the link leads, which only the caller's own
 * check, following links, can tell (`~/cache/link/..` is not `~/cache`). `undefined`: nothing but quotes was typed.
 */
export function pathFromInput(input: string, platform: NodeJS.Platform = process.platform, base: string = process.cwd(), home: string = homedir()): string | undefined {
  const paths = platform === "win32" ? win32 : posix;
  let value = input.trim();
  const quoted = /^(['"])(.*)\1$/.exec(value);
  value = quoted ? quoted[2]! : platform === "win32" ? value : value.replace(/\\(.)/g, "$1");
  // A folder dragged in may end in a separator: the path is the same without it, but for a drive's root (`C:\\`).
  const trimmed = value.replace(platform === "win32" ? /(.)[\\/]+$/ : /(.)\/+$/, "$1");
  if (!paths.isAbsolute(value) || paths.isAbsolute(trimmed)) value = trimmed;
  if (!value.trim()) return undefined;
  /** `inside` in `folder`, with one separator between them also where `folder` is the root. */
  const within = (folder: string, inside: string) => (folder.endsWith(paths.sep) ? `${folder}${inside}` : `${folder}${paths.sep}${inside}`);
  if (value === "~") return home;
  if (value.startsWith("~/")) return within(home, value.slice(2));
  return paths.isAbsolute(value) ? value : within(base, value);
}
