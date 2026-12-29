/**
 * What a use of a path needs, in one table: the only place that reads the use, the zone and the protection together.
 * What asks (the decision core), what a sandbox may take over (its policy) and who may answer all follow from it.
 */
import type { Access, Facts, PathFact } from "./types.ts";

/**
 * - `nothing`: the folders allow it.
 * - `command`: nothing for the path; whether the command may run is the level's or a rule's matter, and a sandbox may take it over.
 * - `run`: the command runs a file that no folder opens to be run: a rule for the command or an answer, at every level,
 *   and no sandbox takes it over.
 * - `folder`: the folder is not open for this use.
 * - `change`: a change of protected configuration.
 */
export interface Need { readonly what: "nothing" | "command" | "run" | "folder" | "change"; /** Only the user may answer. */ readonly userOnly?: true;
  /** The command needs a rule or an answer as well, at every level: opening the folder does not open its files to be run. */ readonly command?: true }

/** Where the command would run. */
export interface Holds {
  /** A sandbox stops every write to protected configuration that a program is only guessed to make. */
  readonly held?: boolean;
  /** The sandbox of a read-only tool set: no write lands at all. */
  readonly readOnly?: boolean;
}

const NOTHING: Need = { what: "nothing" };
const COMMAND: Need = { what: "command" };
const RUN: Need = { what: "run", command: true };
const FOLDER: Need = { what: "folder" };
const CHANGE: Need = { what: "change", userOnly: true };

/**
 * The use a path is judged by. Of a use that is not known, a sandbox that stops the change of a protected file leaves that
 * the file is read or run, and it does not stop those: it is judged as run, the more careful of the two. So nothing
 * depends on recognising how a command runs a file: what is not recognised is asked about.
 */
export const judgedUse = (path: Pick<PathFact, "access" | "config" | "agreed">, held = false): Access =>
  (held && path.access === "unknown" && path.config === "named" && !path.agreed ? "run" : path.access);

/**
 *            trusted    readonly                outside    protected configuration
 *   list     nothing    nothing                 folder     as its zone
 *   read     nothing    nothing                 folder     as its zone
 *   write    nothing    folder (set: nothing)   folder (set: nothing)  change
 *   run      command    run (set: command)      folder+run run (outside: folder+run), and only the user may answer
 *   unknown  command    folder (set: command)   folder     change; held: as run (`judgedUse`)
 *
 * A folder on the way to protected configuration (`.git`) is a change also where a sandbox holds guesses: most of it may
 * be written there. A change agreed to for this session is no change of protected configuration any more; it
 * says nothing about running the file. A program that works in a part of Pi's own folder open to be read (`runs`)
 * needs the folder, unless the system itself stops its writes.
 */
export function need(path: PathFact, { held = false, readOnly = false }: Holds = {}): Need {
  const protects = path.config !== undefined;
  if (path.runs) return held || readOnly ? COMMAND : FOLDER;
  switch (judgedUse(path, held)) {
    case "list":
    case "read":
      return path.zone === "outside" ? FOLDER : NOTHING;
    case "write":
      if (protects && !path.agreed) return CHANGE;
      return path.zone === "trusted" || readOnly ? NOTHING : FOLDER;
    case "run":
      if (path.zone === "outside") return { ...FOLDER, command: true, ...(protects ? { userOnly: true } : {}) };
      if (protects) return { ...RUN, userOnly: true };
      return path.zone === "trusted" || readOnly ? COMMAND : RUN;
    case "unknown":
      if (protects && !path.agreed) return CHANGE;
      if (path.zone === "trusted") return COMMAND;
      return path.zone === "readonly" && readOnly ? COMMAND : FOLDER;
  }
}

/**
 * Whether only the user may answer for a call: it changes or runs a protected file, or may do either. What such a question
 * is kept to hangs on this and not on how it is worded: no model answers it, no single key does, and its answer serves no
 * other command.
 */
export const onlyUser = (facts: Pick<Facts, "paths" | "held">): boolean => facts.paths.some((path) => need(path, facts).userOnly === true);

/** The uses of a path that words may state: none of a protected file that a sandbox keeps from being changed, since what else is done with it is not known. */
export const knownUses = (path: PathFact, held = false): readonly Access[] => (judgedUse(path, held) === path.access ? [path.access] : []);

/** A use in the log and in what Approve for me is sent, which know three: what runs a file reads it, and what is not known may write. */
export const spokenUse = (access: Access): "list" | "read" | "write" => (access === "run" ? "read" : access === "unknown" ? "write" : access);
