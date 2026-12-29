/**
 * Sandbox policy: which questions a sandbox can take over, and what the
 * sandbox lets a command touch. Pure: no disk, no sandbox; the extension runs it.
 */
import { DEFAULT_CONFIG_PATHS, TRUSTED_ONLY } from "../evaluate/defaults.ts";
import { need, type Need } from "../evaluate/need.ts";
import { parseShell } from "../evaluate/shell.ts";
import type { Decision, Level, Reason, Rules } from "../evaluate/types.ts";
import { table } from "../evaluate/table.ts";

/** The basic tier of domains, after bike4mind's default list. */
export const BASIC_DOMAINS: readonly string[] = [
  "registry.npmjs.org", "*.npmjs.org", "registry.yarnpkg.com",
  "pypi.org", "*.pypi.org", "files.pythonhosted.org",
  "crates.io", "*.crates.io", "rubygems.org",
  "github.com", "*.github.com", "*.githubusercontent.com",
  "gitlab.com", "*.gitlab.com", "bitbucket.org", "*.bitbucket.org",
];

/** Questions a sandbox may answer: the program has no rule, the line cannot be read, or it reaches the network. */
const TAKEN_OVER: ReadonlySet<Reason> = new Set(["no-command-rule", "complex-shell", "network-command", "outside-directories"]);
/**
 * What the other parts of the same line may also be asked about, for the sandbox to take the question over: those it
 * holds, folders included, whose writes it judges by the paths below. A rule of the user's that asks, protected
 * configuration or a guess at a protected file keep the question (the sandbox's own list,
 * not the delegate's).
 */
const PARTS_TAKEN_OVER: ReadonlySet<Reason> = new Set([...TAKEN_OVER, "readonly-directory"]);

const base = (word: string) => word.slice(word.lastIndexOf("/") + 1);

const PUBLISHES = new Set(["publish", "unpublish", "deprecate", "dist-tag", "owner", "access", "team", "org", "token", "adduser", "add-user", "login", "star", "unstar", "hook", "trust"]);
/**
 * Programs that write to a remote, with the subcommands that do; `true`: any use (remote access, the forges'
 * tools). An option before the subcommand can hide one (`git -C . push`), so it counts as one.
 */
const REMOTE_WRITES: Record<string, ReadonlySet<string> | true> = table({
  git: new Set(["push", "send-email", "svn"]),
  npm: PUBLISHES, pnpm: PUBLISHES, yarn: new Set(["publish", "npm"]), bun: new Set(["publish"]),
  cargo: new Set(["publish", "yank", "owner", "login"]), gem: new Set(["push", "yank", "owner", "signin"]),
  twine: new Set(["upload", "register"]), uv: new Set(["publish"]), poetry: new Set(["publish"]), flit: new Set(["publish"]), hatch: new Set(["publish"]),
  gh: true, glab: true, hub: true, ssh: true, scp: true, sftp: true, rsync: true,
});
/** Container and chart tools: a push or a login anywhere after the program (`docker compose push`, `--push`). */
const CONTAINERS = new Set(["docker", "podman", "buildah", "nerdctl", "helm", "skopeo"]);

/**
 * Options before the subcommand that change nothing about what is done, read past to find the subcommand:
 * those that stand alone, and those that take a value (`-C dir`, `--prefix=dir`). Any other option may hide one, and
 * counts as one; so does git's `-c alias.…`, which can make any word a push.
 */
const PACKAGE_OPTIONS = { alone: ["--silent", "-s", "--quiet", "-q", "--verbose", "--no-color", "--color"], value: ["--prefix", "-C", "--dir", "--workspace", "-w", "--filter", "-F", "--loglevel", "--cwd"] };
const OPTIONS: Record<string, { alone: readonly string[]; value: readonly string[] }> = table({
  git: {
    alone: ["--no-pager", "-P", "--paginate", "-p", "--no-optional-locks", "--literal-pathspecs", "--glob-pathspecs", "--noglob-pathspecs", "--icase-pathspecs", "--no-replace-objects", "--bare"],
    value: ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"],
  },
  npm: PACKAGE_OPTIONS, pnpm: PACKAGE_OPTIONS, yarn: PACKAGE_OPTIONS, bun: PACKAGE_OPTIONS,
});

/** The subcommand after `program`'s options in `after`, or `undefined` when an option may hide what it is. */
function subcommand(program: string, after: readonly string[]): string | undefined | null {
  const known = OPTIONS[program];
  for (let index = 0; index < after.length; index++) {
    const word = after[index]!;
    if (!word.startsWith("-")) return word;
    if (!known) return null;
    const [name, inline] = word.split(/=(.*)/s);
    if (known.alone.includes(name!) && inline === undefined) continue;
    if (!known.value.includes(name!)) return null;
    const value = inline ?? after[++index];
    if (program === "git" && name === "-c" && (value ?? "").toLowerCase().startsWith("alias.")) return null;
  }
  return undefined;
}

/**
 * Whether a command writes to a remote in a way this knows: a push, a publish, a remote delete, remote access.
 * Read in every word of the text, whatever runs it (a wrapper, a runner, `bash -c`, a loop, an inline program,
 * a here-document), so a mention anywhere counts. What this does not know is held by the network layer, which
 * lets a sandboxed command read and not write; a push this knows is asked about, and once allowed runs
 * outside the sandbox.
 */
export function writesRemote(text: string): boolean {
  const words = text.split(/[^A-Za-z0-9._+/=-]+/).filter(Boolean);
  return words.some((word, index) => {
    const program = base(word);
    const after = words.slice(index + 1);
    if (CONTAINERS.has(program)) return after.some((next) => next === "push" || next === "--push" || next === "login");
    const writes = REMOTE_WRITES[program];
    if (writes === undefined || writes === true) return writes === true;
    const sub = subcommand(program, after);
    return sub === null || (sub !== undefined && writes.has(sub));
  });
}

/**
 * Files and folders the sandbox package never lets a command write, whatever it is told (its own list, read in
 * anthropics/sandbox-runtime and checked on the real package), with the protected configuration this
 * extension keeps closed in there. Matched anywhere, by name. A write to one of them, seen in a command, is
 * judged as without the sandbox and runs outside it: in the sandbox it could only fail.
 */
const NEVER_FILES = new Set([".gitconfig", ".gitmodules", ".bashrc", ".bash_profile", ".zshrc", ".zprofile", ".profile", ".ripgreprc", ".mcp.json"]);
const NEVER_FOLDERS = [[".vscode"], [".idea"], [".claude", "commands"], [".claude", "agents"], [".git", "hooks"]];
export function neverOpened(path: string): boolean {
  const parts = path.split("/").filter(Boolean);
  if (NEVER_FILES.has(parts.at(-1) ?? "")) return true;
  if (parts.at(-1) === "config" && parts.at(-2) === ".git") return true;
  return parts.some((_part, index) => NEVER_FOLDERS.some((folder) => folder.every((name, offset) => parts[index + offset] === name)));
}

/**
 * Whether a call runs outside the sandbox because the user listed its command so: every part is one of
 * `entries` (a command and the words it starts with), as written, as Claude Code's `excludedCommands` are matched.
 * A line not fully read, an assignment in front, a redirect, a part in a subshell or a substitution: it stays in.
 */
export function alwaysOutside(command: string, entries: readonly string[]): boolean {
  const prefixes = entries.map((entry) => entry.trim().split(/\s+/)).filter((words) => words[0]);
  if (!prefixes.length) return false;
  const parsed = parseShell(command);
  if (parsed.complex || parsed.unsettled || !parsed.commands.length) return false;
  return parsed.commands.every((part) => !part.assignments.length && !part.redirects.length && part.scope === undefined
    && prefixes.some((words) => words.every((word, index) => part.words[index] === word)));
}

/** What a path may need for a sandbox to take the question over: nothing of its own. */
const TAKES: ReadonlySet<Need["what"]> = new Set(["nothing", "command"]);

/** Whether what a line that cannot be read names keeps the question with the user. */
const keepsQuestion = (facts: Decision["facts"], holdsWrites: boolean) => facts.mentionsProtected !== undefined && !(holdsWrites && facts.mentionsProtected === "readable");

/**
 * Whether a sandbox takes over this question: the call runs in the sandbox without asking. Strict
 * never lets it. Everything decided before a question (secrets, refusals, dangerous commands)
 * is out of reach, being no question.
 * `text`: the command as written, for what a line that cannot be read keeps out of its parts.
 * `holdsWrites`: the system itself stops the command from writing to protected configuration. Only then does a line
 * that names readable parts of Pi's own folder go through, or a program that runs in one; a caller that does not say so gets the question.
 */
export function sandboxAllows(decision: Decision, level: Level, text = "", holdsWrites = false): boolean {
  if (level === "strict" || decision.kind !== "ask" || decision.facts.tool !== "bash") return false;
  if (!TAKEN_OVER.has(decision.reason) || (decision.also ?? []).some((reason) => !PARTS_TAKEN_OVER.has(reason))) return false;
  // A protected name is in a line that cannot be read.
  if (keepsQuestion(decision.facts, holdsWrites)) return false;
  const { facts } = decision;
  // A removal in /tmp is the user's to allow, whatever else the line does: the sandbox would let it through.
  if (facts.paths.some((path) => path.removes && path.shared)) return false;
  if (!facts.paths.every((path) => TAKES.has(need(path, { held: holdsWrites }).what))) return false;
  // Network commands go to the sandbox, whose network layer lets them read; a write to a remote that is known keeps the question.
  if (writesRemote(text || facts.commands.map((command) => command.words.join(" ")).join("\n"))) return false;
  return facts.commands.length > 0;
}

/**
 * In a read-only tool set: whether a question is only about what the sandbox holds anyway. Nothing can be
 * changed here (see `READ_ONLY_CLOSES`), and nothing runs outside it: a write in or out of the folders cannot land, and
 * a write to a site is refused by the network layer, with the network on or off. So the answer changes nothing,
 * and nobody is asked. What the sandbox does not hold still asks: the user's own rule, a protected name in a line that
 * cannot be read, and a read outside the folders. What a program that is not modelled does with its paths is not known
 * (`unknown`): any of them may be what it reads, also when the user's rule lets it run. A hidden read in a line with no path is a known limit, as in the normal sandbox.
 */
export function readOnlyHolds(decision: Decision): boolean {
  if (decision.kind !== "ask" || decision.facts.tool !== "bash" || keepsQuestion(decision.facts, true)) return false;
  const reasons = [decision.reason, ...(decision.also ?? [])];
  if (!reasons.every((reason) => PARTS_TAKEN_OVER.has(reason))) return false;
  // A line not fully read: a path it writes may be read as well.
  const unread = reasons.includes("complex-shell");
  return decision.facts.commands.length > 0 && decision.facts.paths.every((path) => TAKES.has(need(unread && path.access === "write" ? { ...path, access: "unknown" } : path, { held: true, readOnly: true }).what));
}

/**
 * What the sandbox package leaves writable whatever it is told, apart from `/dev` (`getDefaultWritePaths`). A deny wins
 * over it, so a read-only set closes these; a test compares this with the package's own list.
 */
export const READ_ONLY_CLOSES = ["/tmp/claude", "/private/tmp/claude", "~/.npm/_logs", "~/.claude/debug"] as const;

/**
 * Violation lines that are not about the command, each written out (8.7, the A/B run, B2): system queries seen on every
 * run, the lookups of the system's proxy and DNS settings and a name lookup with no target, made by every program that
 * reaches its site through the proxy all the same, and git's keychain helper. Nothing broader.
 */
const NOT_ABOUT = /\bdeny\(\d+\) (?:sysctl-read kern\.iossupportversion|system-info vfs\.disk-space|system-info net\.link\.addr|mach-lookup com\.apple\.SystemConfiguration\.(?:configd|DNSConfiguration)|network-outbound)$/;
const KEYCHAIN_HELPER = /^git-credential-osxkeychain\(\d+\) deny\(\d+\) (?:mach-lookup com\.apple\.trustd\.agent|sysctl-read security\.mac\.(?:amfi\.qa_root_certs_allowed|sandbox\.sentinel))$/;
export const notAboutTheCommand = (line: string): boolean => NOT_ABOUT.test(line) || KEYCHAIN_HELPER.test(line);

/**
 * The path or the site a violation line says was blocked, for the log; nothing for a system query. The monitor
 * writes `name(pid) deny(n) file-write-create /path`, and the package's proxy `deny network-outbound host:port (reason)`.
 */
export function blockedBy(line: string): { path: string } | { site: string } | undefined {
  const [, operation, target] = /\bdeny(?:\(\d+\))? (\S+) (.+)$/.exec(line) ?? [];
  if (!operation || !target) return undefined;
  if (operation.startsWith("file-")) return { path: target };
  if (operation !== "network-outbound") return undefined;
  if (target.startsWith("/")) return { path: target };
  const site = target.split(" ")[0]!.replace(/:\d+$/, "");
  return site ? { site } : undefined;
}

/** A path the package takes as it is written: never a pattern, resolved by us the way the default mode resolves it. */
export interface Literal { path: string; literal: true }
export type Entry = string | Literal;

export interface SandboxConfig {
  network: { allowedDomains: string[]; deniedDomains: string[] };
  filesystem: { allowWrite: Entry[]; denyWrite: Entry[]; denyRead: Entry[]; allowRead: Entry[] };
}

/**
 * The built-in project patterns, in the form tested against the package: they match anywhere,
 * as the default mode's do. The only patterns handed to the package; everything else goes as a literal path.
 */
const FIXED: Record<string, string> = table({
  "**/.env": "/**/.env", "**/.env.*": "/**/.env.*",
});
/** In the default mode only these make a pattern; brackets and braces are matched as they are (globMatches). */
const PATTERN = /[*?]/;

export interface Where {
  home: string;
  /** The folder sandboxed commands keep temporary files in (`/tmp`): always writable, at strict too. */
  scratch: string;
  /** Caches the user listed in the user-level sandbox file. */
  writable?: readonly string[];
  /** Resolves an absolute path as the default mode does (links followed, then `..`): `resolveAbsolute`. */
  resolve?: (absolute: string) => string;
  /** The shared temporary folders (the system's, `/tmp`), resolved: they hold no configuration of the user's. */
  temporary?: readonly string[];
  /** macOS's own temporary folder of the user (`getconf DARWIN_USER_TEMP_DIR`), resolved: see {@link xcrunCache}. */
  userTemp?: string;
}

/**
 * The cache Apple's developer tools keep in the user's own temporary folder, which they take from the system, not from
 * `TMPDIR`: `xcrun_db`, written as `xcrun_db-<random>` and renamed. Apple's `/usr/bin/git` and the other tools of the
 * command line tools go through `xcrun`, and without it each call says "couldn't create cache file" (the command still
 * runs). These two names only; the folder and anything else in it stay closed. A folder whose name is not plain letters,
 * digits and `/._-` gets the exact name only, as a pattern could not be written for it safely.
 */
export function xcrunCache(userTemp: string): Entry[] {
  const folder = userTemp.replace(/\/+$/, "");
  return [{ path: `${folder}/xcrun_db`, literal: true }, ...(/^[\w/.-]+$/.test(folder) ? [`${folder}/xcrun_db-*`] : [])];
}

/** The built-in protections that hold in any folder (`**\/.git/hooks/**`, `**\/.pi/**`). */
const anywhere = (rules: Rules) => rules.configPaths.filter((pattern) => pattern.startsWith("**/") && DEFAULT_CONFIG_PATHS.includes(pattern));

/**
 * The built-in protections that hold in any folder, for one folder commands may change: its own
 * `.git/hooks`, `.git/config` and the like, and the same at any depth below it, so a repository inside the project
 * or a trusted parent folder keeps its hooks closed. A temporary folder (`/tmp`) gets its top level
 * only, without `.pi`: clones and tests there work, as in Codex. A folder around a temporary one gets its top level
 * only too: the package cannot open a folder inside one it closes, and a pattern at any depth would close the
 * temporary one (known limit: a repository nested in such a folder is closed only below Pi's working folder, by the
 * package itself). A folder whose name has wildcard characters gets literal
 * paths only, as the package would read them as a pattern.
 */
function below(rules: Rules, root: string, temporary: boolean, holdsTemporary: boolean): Entry[] {
  const wild = PATTERN.test(root) || /[[\]{}]/.test(root);
  return anywhere(rules).flatMap((pattern): Entry[] => {
    if (temporary && TRUSTED_ONLY.includes(pattern)) return [];
    const rest = pattern.slice(3);
    const segments = rest.split("/");
    const first = segments.findIndex((segment) => PATTERN.test(segment));
    const fixed = (first === -1 ? segments : segments.slice(0, first)).join("/");
    // `.git/hooks/**` is the folder itself; `.git/modules/**/config` keeps its pattern.
    const whole = first === -1 || (first === segments.length - 1 && segments[first] === "**");
    const top: Entry = whole || wild ? { path: `${root}/${fixed}`, literal: true } : `${root}/${rest}`;
    return temporary || holdsTemporary || wild ? [top] : [top, `${root}/**/${rest}`];
  });
}

/**
 * The built-in protections inside a folder that itself lies in what they are named by: `/x/.git/info` holds
 * `attributes`, `/x/.git` its hooks. One that is such a protection, or lies in one (`/x/.pi`), stays closed whole: opened for
 * changes, it is protected as before, and each change a command shows is asked about.
 */
function within(rules: Rules, folder: string): Entry[] {
  const parts = folder.split("/").slice(0, -1);
  return parts.map((_part, index) => parts.slice(0, index + 1).join("/")).flatMap((around) => below(rules, around, false, true)).filter((entry) => {
    if (typeof entry !== "string") return entry.path.startsWith(`${folder}/`) || `${folder}/`.startsWith(`${entry.path}/`);
    const start = entry.slice(0, entry.search(PATTERN));
    return start.startsWith(`${folder}/`) || `${folder}/`.startsWith(start);
  });
}

/** Every built-in protection in a folder commands may change, for one call or for good: those below it, and those it lies among. */
export const protectionsUnder = (rules: Rules, root: string, temporary: boolean, holdsTemporary = false): Entry[] => [...below(rules, root, temporary, holdsTemporary), ...within(rules, root)];

const atHome = (value: string, home: string) => (value === "~" ? home : value.startsWith("~/") ? `${home}/${value.slice(2)}` : value);

/**
 * The path a protection names: a folder and everything in it (`~/.ssh/**`), or a single path, are a literal path to the
 * package. Nothing for a pattern of the user's own. Judged on the rule as written, so that the home folder's own name
 * never makes it a pattern.
 */
function pathOf(pattern: string, home: string): string | undefined {
  const written = pattern.endsWith("/**") ? pattern.slice(0, -3) : pattern;
  return atHome(written, home).startsWith("/") && !PATTERN.test(written) ? written : undefined;
}

/** The rules' protected configuration but for the built-in protections that hold in any folder. */
const ownConfig = (rules: Rules) => { const built = anywhere(rules); return rules.configPaths.filter((pattern) => !built.includes(pattern)); };

/**
 * The protections the sandbox cannot be given (`sandboxConfig` leaves them out). Told by the rules alone, without the
 * disk, so it is asked anew wherever it is needed.
 */
export const untranslatable = (rules: Rules, home: string): string[] =>
  [...new Set([...rules.secrets, ...ownConfig(rules)].filter((pattern) => !FIXED[pattern] && pathOf(pattern, home) === undefined))];

/**
 * What a sandboxed command can touch, from the user's rules only, without the protections it cannot hand
 * over (`untranslatable`). Rather than translating one pattern language into another, which was tried and cannot be made to
 * agree, the sandbox gets resolved literal paths and the few fixed patterns above, as community
 * implementations do. A protection that is a pattern of the user's own is not handed over: while one exists the
 * sandbox takes no question over. Exceptions are not used inside the sandbox.
 */
export function sandboxConfig(rules: Rules, where: Where): SandboxConfig & { closedInShared: string[] } {
  const resolve = where.resolve ?? ((path: string) => path);
  // As zoneOf does: `~` opened, then from the root (`~user/x` is `/~user/x` there too), links followed.
  const literal = (value: string): Literal => { const path = atHome(value, where.home); return { path: resolve(path.startsWith("/") ? path : `/${path}`), literal: true }; };
  const protection = (pattern: string): Entry[] => {
    if (FIXED[pattern]) return [FIXED[pattern]];
    const path = pathOf(pattern, where.home);
    return path === undefined ? [] : [literal(path)];
  };
  const directories = (access: "read-and-change" | "blocked") => rules.directories.filter((item) => item.access === access).map((item) => literal(item.path));
  const unique = (entries: Entry[]) => [...new Map(entries.map((entry) => [typeof entry === "string" ? entry : `literal:${entry.path}`, entry])).values()];
  const secrets = rules.secrets.flatMap(protection);
  // npm's logs open with ~/.npm, when the user lets commands change it (8.7); Claude Code's debug folder stays closed.
  const npmLogs = literal("~/.npm/_logs");
  const npmOpen = (where.writable ?? []).some((path) => literal(path).path === literal("~/.npm").path);
  const roots = [...directories("read-and-change"), literal(where.scratch), ...(where.writable ?? []).map(literal)].map((entry) => entry.path);
  const temporary = new Set([literal(where.scratch).path, ...(where.temporary ?? []).map((path) => literal(path).path)]);
  const config = [...ownConfig(rules).flatMap(protection), ...roots.flatMap((root) => protectionsUnder(rules, root, temporary.has(root), [...temporary].some((folder) => folder.startsWith(`${root}/`))))];
  // A read-only folder inside a shared one (/tmp) stays closed, as in the default mode, where the shared rule gives way
  // to it (zoneOf); no folder of the user's that may be changed holds it.
  const shared = rules.directories.filter((item) => item.shared && item.access === "read-and-change").map((item) => literal(item.path).path);
  const changeable = rules.directories.filter((item) => !item.shared && item.access === "read-and-change").map((item) => literal(item.path).path);
  const within = (folder: string, path: string) => path === folder || path.startsWith(`${folder}/`);
  const closedInShared = rules.directories.filter((item) => !item.shared && item.access === "read-only").map((item) => literal(item.path))
    .filter((entry) => shared.some((folder) => within(folder, entry.path)) && !changeable.some((folder) => within(folder, entry.path)));
  return {
    network: { allowedDomains: [...BASIC_DOMAINS], deniedDomains: [] },
    filesystem: {
      allowWrite: unique([...directories("read-and-change"), literal(where.scratch), ...(where.writable ?? []).map(literal), ...(where.userTemp ? xcrunCache(where.userTemp) : [])]),
      // Not the read-only directories: in the default mode a read-and-change directory around a path makes it writable
      // whatever read-only rule holds it too (zoneOf), and a read-only one alone is outside allowWrite anyway.
      // The package also opens two home directories for convenience; they stay closed (8.7).
      denyWrite: unique([...directories("blocked"), ...closedInShared, ...config, ...(npmOpen ? [] : [npmLogs]), literal("~/.claude/debug")]),
      denyRead: unique([...secrets, ...directories("blocked")]),
      allowRead: [],
    },
    closedInShared: closedInShared.map((entry) => entry.path),
  };
}
