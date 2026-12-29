/** Shared types of the decision core. No runtime code, no Pi imports. */

/** `pass`: You Shall Pass, every call runs but what the user's own rules refuse. */
export type Level = "pass" | "relaxed" | "balanced" | "strict";
export type DecisionKind = "allow" | "ask" | "confirm" | "deny";
export type RuleDecision = "allow" | "ask" | "deny";
/**
 * What a call does with a path. `list` is seeing that a name exists (`ls`, `stat`): it is not reading the file, so secrets
 * do not refuse it. `run`: the command runs this file, which reads it and does what it says. `unknown`: given to a program
 * that is not modelled or to a tool of another extension, which may read it, write it or run it. Any other use is certain,
 * since questions state it: what is only likely is `unknown`. The paths of a dangerous command are the exception: they
 * count as written, and the question says only that the command is dangerous.
 */
export type Access = "list" | "read" | "write" | "run" | "unknown";

/** Closed set. User-facing copy and the delegate's questions are keyed by these codes. */
export type Reason =
  /** You Shall Pass let it through. */
  | "pass-mode"
  | "secret-path"
  | "user-deny-rule"
  | "dangerous-command"
  | "protected-config"
  | "user-ask-rule"
  | "user-allow-rule"
  | "inside-directory"
  | "readonly-command"
  | "outside-directories"
  | "readonly-directory"
  | "shared-removal"
  | "network-command"
  | "complex-shell"
  | "no-command-rule"
  /** A command in a sandbox gets a protected file and does not show what it does with it. */
  | "protected-use"
  | "no-tool-rule"
  /** An input of a tool may name a protected file, or something in a directory the user refused: by a guess, so it is asked about and not refused. */
  | "secret-guess"
  /** Pi's grep searches a folder whose files could not be listed in time, so whether it reads a secret is not known. */
  | "unseen-search"
  | "deny-rule-guess"
  | "builtin-tool"
  | "relaxed-simple-command"
  /** The sandbox took the question over: the command runs in the sandbox. */
  | "sandbox"
  /** Where no sandbox can run, the user allowed for this session the commands it would have taken over. */
  | "session-folders";

export interface DirectoryRule {
  path: string;
  /** `rw`: Pi may read and change files there. `ro`: read only. `no`: refused, whatever reaches it. */
  access: "read-and-change" | "read-only" | "blocked";
  /** The built-in baseline: the current folder, read only, while the user set no folder. Not one the user chose. */
  baseline?: true;
  /** A built-in folder shared with other programs (`/tmp`, the system's temporary folder): removals there are asked about. */
  shared?: true;
}

/** `prefix` matches the leading words of a simple command; `exact` matches a whole command line. */
export interface CommandRule {
  prefix?: readonly string[];
  exact?: string;
  decision: RuleDecision;
  /** A directory, resolved: running a script that really is in it is decided by this rule. */
  scripts?: string;
  /** Which saved rule this is, for the log and the rule list: from where it is saved and what it says, as a hash. */
  id?: string;
}

export interface ToolRule {
  tool: string;
  decision: RuleDecision;
  /** Top-level input fields that hold paths. Overrides inference. */
  pathFields?: readonly string[];
  /** Those of `pathFields` the tool only reads or lists. What it does with any other path is not known. */
  readFields?: readonly string[];
}

/** One immutable view of everything the user has configured, already merged across scopes. */
export interface Rules {
  level: Level;
  directories: readonly DirectoryRule[];
  /**
   * Pi's own folder, `~` for the home directory (`~/.pi/agent` when absent), which the built-in protections follow; and
   * what is open to read there and of Pi itself, resolved, at every level. Elsewhere in the folder, names can be listed.
   * Not folder rules: they say nothing about a write there, a program that may write does not have them to run in, and
   * they count only where no folder rule speaks of the path.
   */
  pi?: { folder: string; reads: readonly string[] };
  /** Glob patterns; `~` means the home directory. */
  secrets: readonly string[];
  secretExceptions: readonly string[];
  /** Those of `secrets` that keep this extension's own collected data closed: built in, as the default ones are, and no exception opens them. */
  ownSecrets?: readonly string[];
  configPaths: readonly string[];
  /** Single files, by path, that the user allowed to be written although they are protected configuration. */
  configExceptions?: readonly string[];
  commands: readonly CommandRule[];
  tools: readonly ToolRule[];
  /** Names an assignment can set without changing the judgement. Uses the default list when absent. */
  assignable?: readonly string[];
}

/**
 * The only door to the outside world. `realpath` is called once per path component, with a
 * path whose parent is already resolved; it returns its argument for anything that is not a link.
 */
export interface Environment {
  cwd: string;
  home: string;
  realpath(absolutePath: string): string;
  /**
   * Expands an absolute glob pattern the way the shell would (a leading wildcard skips hidden
   * names) and returns absolute paths; an empty list when nothing matches. Without it, or when
   * it returns `undefined`, a command with a glob is never allowed by itself.
   */
  glob?(absolutePattern: string): readonly string[] | undefined;
  /** Whether a path is a folder; `undefined` when it is not there or cannot be told. Only shapes what is offered to remember. */
  isDirectory?(absolutePath: string): boolean | undefined;
  /** Whether a path itself is a symbolic link (`lstat`), without following it; `undefined` when it cannot be told. */
  isSymbolicLink?(absolutePath: string): boolean | undefined;
  /** True when the shell that runs commands inherits a CDPATH: `cd name` may then go somewhere else. */
  cdpathSet?: boolean;
  /** The temporary directories (the system's and `/tmp`), resolved: removing a whole directory inside them is not dangerous. */
  temporary?: readonly string[];
  /** What reading the skills Pi loaded needs, resolved (`skillReads`): read without a question where no rule of the user's speaks of it. */
  loadedSkills?: readonly string[];
  /** Inside a runner that a `cd` moved: the folder the whole call starts in, from which a rule's words name files. */
  start?: string;
  /**
   * The command runs in a sandbox that stops every write to protected configuration it is guessed to make (`Facts.held`).
   */
  sandboxHolds?: true;
  /**
   * Pi's grep searching a folder, as the Pi that runs does it. Without it, such a search is never allowed by
   * itself.
   */
  search?: {
    /**
     * The files ripgrep would open, absolute under `root` as written; `undefined` when that cannot be told within its limits.
     * `fresh`: from the disk, not from a listing of the last moments.
     */
    files(root: string, glob: string | undefined, fresh?: boolean): readonly string[] | undefined;
    /** Alternatives of a glob in braces, one or more per path, that leave exactly these files and folders out of that search. */
    leavingOut(root: string, paths: readonly string[]): string[];
  };
}

export interface ToolCall {
  tool: string;
  input: unknown;
}

/** What the catalog knows about the called tool. Optional: built-in tools need none. */
export interface ToolInfo {
  parameters?: unknown;
  /** A tool shipped by Pi itself. */
  builtin?: boolean;
  /** A tool of another extension in the place of Pi's file tool of that name, with exactly its parameters. */
  fileShape?: boolean;
}

/** Where a path is. That it is protected configuration is apart from it (`PathFact.config`), whatever is done with it. */
export type Zone = "secret" | "refused" | "trusted" | "readonly" | "outside";

/**
 * A reason, and what the call does with the files it is about, as far as that is known and no further: `unknown` is said
 * as a chance. Words say what is here; they do not read the paths again.
 */
export interface Said { readonly reason: Reason; readonly uses: readonly Access[] }

export interface PathFact {
  raw: string;
  resolved: string;
  access: Access;
  zone: Zone;
  /**
   * True when this is a path only by a guess: a word that looks like one, in a place where the call
   * does not say it is one. Unset: the call names it as a path. See `stops()` for what follows from it.
   */
  guessed?: boolean;
  /**
   * A write that removes what is there (`rm`, `rmdir`, the source of `mv`, `unlink`, `trash`): still a write to every
   * check, and in a folder shared with other programs (`/tmp`) not allowed by its built-in rule alone.
   */
  removes?: true;
  /**
   * Protected configuration, whatever the call does with it. `named`: a pattern names it, as written or as resolved.
   * `container`: only a folder on the way to it (`.git`), so an answer is not remembered.
   */
  config?: "named" | "container";
  /** With `config`: the user agreed to changes of it for this session. */
  agreed?: true;
  /** For a removal: the only folders that hold the path are built-in shared ones, so the removal is asked about. */
  shared?: true;
  /**
   * A part of Pi's own folder, open to be read only, that a program which may do more runs in, or that a line which cannot
   * be read names. Not covered, unless the system itself stops writes there.
   */
  runs?: true;
}

export interface CommandFact {
  words: readonly string[];
  text: string;
}

export interface Facts {
  tool: string;
  paths: PathFact[];
  commands: CommandFact[];
  /** The files of the scripts a rule for their folder would settle and the question is about: in each folder the command may run in, links followed. */
  scriptsAsked: string[];
  network: boolean;
  /** Judged for a sandbox that stops every guessed write to protected configuration (`Environment.sandboxHolds`). */
  held?: true;
  /** Set when the shell text could not be fully understood. */
  complex?: string;
  /** Names outside the assignment whitelist, when they alone make the line asked about. */
  unlisted?: string[];
  /** The names a command sets that are not on the list, when they are why the line is asked about whole: the question names them. */
  settings?: string[];
  /** The script file the line runs, resolved, when it runs one: the question can show its first lines. */
  script?: string;
  /**
   * A line that cannot be read names a secret, a refused directory or protected configuration somewhere in its text.
   * `readable`: only parts of Pi's own folder, written out, that Pi may read without asking. That says nothing about a
   * write, so only where the system itself stops writes there may it count for less than `true`.
   */
  mentionsProtected?: true | "readable";
  /** The secret is a file that the glob of Pi's grep picked in the folder searched: the search may go on without that glob. */
  searchGlob?: true;
  /** A refused folder below the folder Pi's find searches, which it cannot leave out: another folder may be searched. */
  refusedBelow?: string;
}

export type Suggestion =
  | { kind: "command"; prefix: readonly string[] }
  | { kind: "command-exact"; text: string }
  | { kind: "directory"; path: string; access: "read-and-change" | "read-only" }
  /** `pathFields` is left out where the tool's parameters are not known: its paths are then looked for in each call. */
  | { kind: "tool"; tool: string; pathFields?: readonly string[] }
  /** The scripts of this directory, resolved. */
  | { kind: "scripts"; path: string };

interface DecisionCore {
  kind: DecisionKind;
  reason: Reason;
  /** Short English detail for logs; not shown as-is to the user. */
  detail: string;
  facts: Facts;
  /** Whether the approve-for-me delegate may answer this `ask`. */
  delegable: boolean;
  /** For `ask`: the reasons of the other parts of the line a question is also about, when one answer settles them all. */
  also?: Reason[];
  /** For a question: everything the whole call gives to say, its own reason first. For the words alone; nothing is decided by it. */
  says?: readonly Said[];
  /**
   * Not `allow`: the user's allow rules (`CommandRule.id`) that matched the command this decision is about and did not let
   * it through. Only where which command it is about is certain, and no ask or deny rule of the user's matched it.
   */
  overruled?: readonly string[];
  /** `allow`: the user's allow rules (`CommandRule.id`) that matched a command of the line. */
  allowedBy?: readonly string[];
}

/** A decision whose question may be answered for good: what an answer could remember. */
interface Remembering {
  /** For `ask`: the rule that would stop this question next time. */
  suggestion?: Suggestion;
  /** For a command line of several parts: what else it needs besides `suggestion`, so that one answer settles the line. */
  more?: Suggestion[];
  /** Rules the user may choose instead of the one suggested: a program that runs others, a directory's scripts. */
  alternatives?: Suggestion[];
  once?: undefined;
}

/**
 * For `ask`: no answer can be remembered (a protected file the line may read, asked about each time), so the
 * question offers only once and no. It has nothing to remember by its type: made with `onceOnly`.
 */
interface OnceOnly {
  once: true;
  suggestion?: never;
  more?: never;
  alternatives?: never;
}

export type Decision = DecisionCore & (Remembering | OnceOnly);

/** The decision, answered once only: whatever it offered to remember goes. */
export function onceOnly(decision: Decision): Decision {
  const { suggestion: _suggestion, more: _more, alternatives: _alternatives, ...rest } = decision;
  return { ...rest, once: true };
}
