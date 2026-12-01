/**
 * The file Pi's own file tools open. Pi's tools do not open the path as written: they take one leading `@` away,
 * make Unicode spaces plain, open `~` and `file://`, and `read` tries four other spellings of a file that is missing
 * (`resolveToCwd`, `resolveReadPath` in Pi's `path-utils.ts`). The judgement reads paths by the letter. So before a call
 * is judged, the file Pi opens is found once, and Pi and the judgement each get a spelling of it that they read as that
 * file: the call that is judged is the call that runs.
 *
 * Pi does not export these functions; `opened` copies them, and a test compares it with Pi's own, of every version on
 * this machine, so that a change in Pi shows (`test/permissions/native-paths.test.mjs`). Where Pi cannot open the path,
 * or the path holds a hidden word, which goes back to its value only after the judgement, the call is refused: it
 * is never judged by one path and run with another.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resolveAbsolute, resolvePath } from "../../src/permissions/evaluate/paths.ts";
import { fileTool } from "../../src/permissions/evaluate/tools.ts";
import type { Environment, ToolInfo } from "../../src/permissions/evaluate/types.ts";
import { restoreInput } from "../../src/redact/hidden.ts";
import { toModel } from "./model-copy.ts";

/** What Pi makes a plain space (`UNICODE_SPACES` in Pi's `utils/paths.ts`). */
const SPACES = /[  -   　]/g;

/** The path Pi's tool opens for `raw`, as Pi 1.5 finds it (POSIX). Throws where Pi throws (a `file://` of another host). */
export function opened(raw: string, cwd: string, read: boolean, exists: (path: string) => boolean = existsSync, home: string = homedir()): string {
  let path = raw.replace(SPACES, " ");
  if (path.startsWith("@")) path = path.slice(1);
  if (path === "~") path = home;
  else if (path.startsWith("~/")) path = join(home, path.slice(2));
  else if (/^file:\/\//.test(path)) path = fileURLToPath(path);
  const target = isAbsolute(path) ? resolve(path) : resolve(cwd, path);
  if (!read || exists(target)) return target;
  // `read` only: a screenshot's narrow space before AM/PM, the decomposed form macOS keeps names in, a curly apostrophe.
  const decomposed = target.normalize("NFD");
  for (const other of [target.replace(/ (AM|PM)\./gi, " $1."), decomposed, target.replace(/'/g, "’"), decomposed.replace(/'/g, "’")]) {
    if (other !== target && exists(other)) return other;
  }
  return target;
}

/** Pi's file tools; `read` alone tries other spellings of a missing file. */
export const NATIVE_FILE_TOOLS = new Set(["read", "write", "edit", "ls", "find", "grep"]);

/** The file Pi opens for a path, once, in two spellings: the one Pi is given, and the one the judgement reads. */
export interface Prepared {
  /** What the tool receives: Pi's own resolution of it is the file (checked with `opened`). */
  opened: string;
  /** What is judged, logged and shown: the judgement's resolution of it is the same file (checked with `resolvePath`). */
  judged: string;
}

/**
 * Both spellings of the file Pi opens for `raw`, or `undefined` when Pi cannot open it (a `file://` of another host,
 * where Pi throws). Each is checked against its own reader only, so neither has to suit both (* a name with a Unicode space is reached by Pi only through its `file://` address, which the judgement cannot read).
 * Inside the folder Pi works in, a spelling relative to it; outside, from `~` below the home folder, else absolute. Pi's
 * last spelling is the `file://` address, which reaches any file it can open; the judgement's, the absolute path.
 */
export function prepare(raw: string, cwd: string, read: boolean, env: Environment): Prepared | undefined {
  let target: string;
  try { target = opened(raw, cwd, read); } catch { return undefined; }
  const fromHere = relative(cwd, target);
  const inside = fromHere === "" || (!fromHere.startsWith("../") && fromHere !== ".." && !isAbsolute(fromHere));
  // `./` before a name either reader would take for something else: `@x`, `~x`, `file://`.
  const relativeSpelling = fromHere === "" ? "." : /^(?:@|~|file:\/\/)/.test(fromHere) ? `./${fromHere}` : fromHere;
  // Below the home folder, from `~`, as the model most often writes it: the question and Approve for me show it so.
  const home = homedir();
  const fromHome = target.startsWith(`${home}/`) ? [`~/${target.slice(home.length + 1)}`] : [];
  const nearest = inside ? [relativeSpelling] : [...fromHome, target];
  const forPi = [...nearest, ...(inside ? [] : [relativeSpelling]), pathToFileURL(target).href].find((spelling) => {
    try { return opened(spelling, cwd, read) === target; } catch { return false; }
  });
  if (forPi === undefined) return undefined;
  const real = resolveAbsolute(target, env);
  const judged = [...nearest, target].find((spelling) => resolvePath(spelling, cwd, env) === real) ?? target;
  return { opened: forPi, judged };
}

/**
 * Before the call is judged: the `path` of a file tool becomes the spelling of the file Pi opens, in the input the tool
 * receives, and the judgement reads the same file by its own spelling (`judged`). Pi hands handlers a copy: the session
 * keeps the model's call as written. A call Pi cannot open is refused, with what to write instead.
 */
export function givePath(event: { toolName: string; input: unknown }, cwd: string, identify: (tool: string) => ToolInfo | undefined, environment: (cwd: string) => Environment): { block: true; reason: string } | { judged: string } | undefined {
  const input = event.input as { path?: unknown } | null;
  if (!NATIVE_FILE_TOOLS.has(event.toolName) || typeof input?.path !== "string" || !fileTool(event.toolName, identify(event.toolName))) return undefined;
  // A hidden word goes back to its value only after the judgement: the path judged would not be the one opened.
  const restored = { path: input.path };
  restoreInput(restored);
  if (restored.path !== input.path) return { block: true, reason: toModel.hidden.path };
  const prepared = prepare(input.path, cwd, event.toolName === "read", environment(cwd));
  if (prepared === undefined) return { block: true, reason: toModel.unopenable };
  input.path = prepared.opened;
  return { judged: prepared.judged };
}
