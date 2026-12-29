/**
 * Writes down what a judgement asks the computer and the sandbox while it is made, so that the same judgement can be made
 * again from the record alone. Every question goes to the one who answers it, with its answer passed on as it is: nothing
 * more is asked, and nothing is asked twice. It ends with the judgement (`close`): what is asked later is not of it.
 */
import type { Environment } from "../evaluate/types.ts";
import type { Box, Input } from "../verdict-start.ts";

/** What the answers of one judgement may take, in characters: a search can list a whole folder. */
const MOST = 64 * 1024;

/** `null`: it gave no answer (`undefined`). A path that leads to itself has no second part. */
export interface Answers {
  cwd: string; home: string; cdpathSet?: boolean; temporary?: readonly string[]; loadedSkills?: readonly string[]; start?: string;
  /** Which of the questions that need not be there were there: without one, a judgement goes another way. */
  has: string[];
  realpath: [string, string?][];
  glob: [string, readonly string[] | null][];
  isDirectory: [string, boolean | null][];
  isSymbolicLink: [string, boolean | null][];
  files: [string, string | null, readonly string[] | null][];
  leavingOut: [string, readonly string[], readonly string[]][];
  box: Record<string, unknown>;
  belowClosed: [string, boolean][];
  look: [string, boolean][];
  count: [string, number][];
}

export interface Tape { input: Input; answers: Answers; close(): void; readonly over: boolean }

export function listen(input: Input): Tape {
  const { env, box } = input;
  let open = true;
  let size = 0;
  const answers: Answers = {
    cwd: env.cwd, home: env.home,
    ...(env.cdpathSet === undefined ? {} : { cdpathSet: env.cdpathSet }), ...(env.temporary ? { temporary: env.temporary } : {}), ...(env.loadedSkills ? { loadedSkills: env.loadedSkills } : {}), ...(env.start === undefined ? {} : { start: env.start }),
    has: (["glob", "isDirectory", "isSymbolicLink", "search"] as const).filter((name) => env[name] !== undefined),
    realpath: [], glob: [], isDirectory: [], isSymbolicLink: [], files: [], leavingOut: [], box: {}, belowClosed: [], look: [], count: [],
  };
  const length = (value: unknown): number => (typeof value === "string" ? value.length : Array.isArray(value) ? value.reduce<number>((sum, item) => sum + length(item) + 3, 0) : 4);
  /** Keeps one answer, while there is room and the judgement goes on. */
  const keep = <T extends unknown[]>(list: T[], entry: T) => { if (open && (size <= MOST) && (size += length(entry)) <= MOST) list.push(entry); };
  const heard: Environment = {
    ...env,
    realpath: (path) => { const real = env.realpath(path); keep(answers.realpath, real === path ? [path] : [path, real]); return real; },
    ...(env.glob ? { glob: (pattern: string) => { const found = env.glob!(pattern); keep(answers.glob, [pattern, found ?? null]); return found; } } : {}),
    ...(env.isDirectory ? { isDirectory: (path: string) => { const is = env.isDirectory!(path); keep(answers.isDirectory, [path, is ?? null]); return is; } } : {}),
    ...(env.isSymbolicLink ? { isSymbolicLink: (path: string) => { const is = env.isSymbolicLink!(path); keep(answers.isSymbolicLink, [path, is ?? null]); return is; } } : {}),
    ...(env.search ? { search: {
      files: (root: string, glob: string | undefined, fresh?: boolean) => { const files = env.search!.files(root, glob, fresh); keep(answers.files, [root, glob ?? null, files ?? null]); return files; },
      leavingOut: (root: string, paths: readonly string[]) => { const out = env.search!.leavingOut(root, paths); keep(answers.leavingOut, [root, paths, out]); return out; },
    } } : {}),
  };
  // The sandbox's state is worked out only where it is read, and stays so.
  const seen = Object.defineProperties({}, Object.fromEntries((Object.keys(box) as (keyof Box)[]).map((name) => [name, {
    enumerable: true,
    get: () => {
      const value = box[name];
      if (typeof value === "function") return (path: string) => { const below = value(path); keep(answers.belowClosed, [path, below]); return below; };
      if (open) answers.box[name] = value;
      return value;
    },
  }]))) as Box;
  return {
    answers,
    input: {
      ...input, env: heard, box: seen,
      look: (tool) => { const offered = input.look(tool); keep(answers.look, [tool, offered]); return offered; },
      count: (name) => { const count = input.count(name); keep(answers.count, [name, count]); return count; },
    },
    close() { open = false; },
    get over() { return size > MOST; },
  };
}
