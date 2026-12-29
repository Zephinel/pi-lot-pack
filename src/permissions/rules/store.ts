/**
 * Everything the user has decided, as one immutable snapshot for `evaluate()`.
 *
 * Two documents (layout in `storage/layout.ts`): the saved settings (`storage/settings.ts`: the level, the global
 * rules, Approve for me, the list of variables, the sandbox), which only this extension writes, and `state/grants.json`
 * (project and session rules, and the projects whose first-run question was asked). Settings that are missing are the
 * defaults; saved settings that cannot be used pause the extension (`paused`), and nothing of them is used. Allow rules
 * come only from these user-level files, never from a project directory.
 *
 * Kept one way: `storage/kept.ts` holds what this window knows each document holds and the places whose
 * save failed, and is the only place where the two hand over; the snapshot is read from the two together by the shapes
 * of `storage/shapes.ts`. A decision is turned into writes in one place (`writesOf`) and written by `kept` at once, in
 * one synchronous step per file under its lock, as Pi writes its settings; all of a decision's settings in one save.
 * Nothing else holds a copy of a setting, so nothing can drift from the files.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";

import { readDelegate, type DelegateSettings } from "../delegate/settings.ts";
import { builtInConfigPaths, builtInSecrets, DEFAULT_SECRET_EXCEPTIONS } from "../evaluate/defaults.ts";
import type { CommandRule, DirectoryRule, Level, Rules } from "../evaluate/types.ts";
import { DEFAULT_ASSIGNABLE, neverAssignable } from "../evaluate/variables.ts";
import { documentOf, entryId, save, type NotSaved, type Write } from "../storage/document.ts";
import { createKept, type DocumentWrite, type Seen as KeptSeen, type Written } from "../storage/kept.ts";
import { diagnosticsSecrets, layoutOf } from "../storage/layout.ts";
import { createSettingsStore, readAssignable, type Health, type Notice, type SettingsStore } from "../storage/settings.ts";
import { isRecord } from "../storage/shapes.ts";
import { piFolders } from "./directories.ts";
import { mergeToolRules, readBucket, unreachable, type Bucket, type Change, type ChangeResult, type RuleInput, type Scope, type StoredToolRule } from "./model.ts";

export { mergeToolRules, toolRuleApplies } from "./model.ts";
export type { Change, ChangeResult, RuleInput, Scope, StoredToolRule } from "./model.ts";

/** One rule with where it is kept, for the settings page. */
export interface RuleEntry {
  scope: Scope | "built-in";
  rule: RuleInput;
  /** A command rule's `CommandRule.id`. */
  id?: string;
  /** For an exception with an end date: when it ends, also when that is past (the page says it ended). */
  until?: number;
}

/** Why the saved settings cannot be used, while they cannot: see `Health`. */
export type Paused = Exclude<Health, "ok">;

/**
 * The rules' version for the log: what decides a call, as text, shortened to a hash. The same rules give the same
 * one in every Pi process, which `Snapshot.version`, a count of this window's changes, does not. Worked out once per
 * snapshot, so a call pays for it only after the rules changed.
 */
const versions = new WeakMap<Snapshot, string>();
export function rulesVersion(snapshot: Snapshot): string {
  let known = versions.get(snapshot);
  if (known === undefined) {
    known = createHash("sha256").update(JSON.stringify([snapshot.rules, snapshot.tools])).digest("hex").slice(0, 12);
    versions.set(snapshot, known);
  }
  return known;
}

export interface Snapshot {
  /** Grows with every change; the gate compares it after a prompt. */
  version: number;
  rules: Rules;
  /** Every rule and where it comes from. */
  entries: readonly RuleEntry[];
  tools: readonly StoredToolRule[];
  /** What this session alone has been granted, for listing and removal. */
  session: Readonly<Bucket>;
  /** The approve-for-me delegate's settings. */
  delegate: DelegateSettings;
  /** The names an assignment can set without changing the judgement. Uses the default list unless the user changed it. */
  assignable: readonly string[];
  /** The level saved, when the session uses another one. */
  savedLevel: Level;
  sessionLevel?: Level;
  /**
   * Set while the saved settings cannot be used: tool calls that need a decision are refused, and the page
   * offers the backup or a fresh start. Nothing of the settings is used meanwhile; the session's own grants are.
   */
  paused?: Paused;
  /** Set when a file could not be written; the status page reports it. */
  saveError?: NotSaved;
  /** Set while the grants file cannot be read; what it said at the last successful read still applies. */
  readError?: boolean;
}

export interface RulesContext {
  cwd: string;
  projectRoot: string;
  /** Undefined for sessions without an id of their own; their grants live in memory only. */
  sessionId?: string;
}

/** What only the files can tell, so it exists once they are read. */
export interface Loaded {
  /** No folder Pi may work in and the first-run guide never started. */
  guideDue: boolean;
}

/** What this window held when something was shown, to tell when it is chosen whether it is still so. Opaque to callers. */
export interface Seen { readonly documents: Readonly<Record<string, Record<string, unknown>>> }

export interface RulesStore {
  load(context: RulesContext): Promise<Loaded>;
  current(): Snapshot;
  /** What this window holds now: given to `apply` by what was shown from it. */
  seen(): Seen;
  /**
   * Done at once: it holds, and is written to each file it is about, only its writes, to what the file holds then.
   * `since`: what the change was chosen from. The files are read again first; when this window then holds
   * anything else at one of its places, none of it is done, and it resolves to `changed`. Without it, a change is
   * written over whatever is there, as a question's answer is. Not written, it holds for this session only.
   */
  apply(change: Change | readonly Change[], since?: Seen): Promise<ChangeResult>;
  onChange(listener: (snapshot: Snapshot) => void): () => void;
  /**
   * At most every 250 ms, compares the files' time stamps, and reads them again when another process changed them, at
   * once. `now`: whatever the time since the last look, for a page about to show the files.
   */
  checkStale(now?: boolean): void;
  /** While the settings are paused: whether a backup can be put in their place. */
  backupUsable(): boolean;
  /** While the settings are paused: puts the backup in their place (`backup`) or starts with the defaults (`again`). Returns whether it was done. */
  recover(how: "backup" | "again"): boolean;
}

const SESSION_TTL = 30 * 24 * 60 * 60 * 1000;

export interface RulesStoreOptions {
  /** `<agent dir>/pi-lot-pack`. */
  runtimeDir: string;
  home: string;
  now?: () => number;
  /**
   * The temporary folders shared with other programs: `change` (`/tmp`, read and change except at strict) and
   * `read` (the system's, read only). Built in, after the user's own rules; a rule of the user's for the same
   * folder takes their place.
   */
  shared?: { change: readonly string[]; read: readonly string[] };
  /**
   * Pi's own folder, absolute, and the folders of Pi itself. Their readable parts are built in, read only at every level,
   * and the built-in protections follow the folder. Without it nothing of Pi's is open, and `~/.pi/agent` is protected.
   */
  pi?: { folder: string; package?: () => readonly string[] };
  /** The saved settings, shared with the sandbox. Default: those under `runtimeDir`. */
  settings?: SettingsStore;
  /** What the user is told about the copy of the settings. */
  tell?: (notice: Notice) => void;
}

/** Nearest ancestor with a `.git`, or the directory itself. */
export async function findProjectRoot(cwd: string): Promise<string> {
  for (let directory = cwd; ; directory = dirname(directory)) {
    if (await stat(join(directory, ".git")).then(() => true, () => false)) return directory;
    if (dirname(directory) === directory) return cwd;
  }
}

/** The store's documents: the saved settings, the grants file, and the grants of a session without an id, which live in memory only. */
type Document = "settings" | "grants" | "local";
type Documents = (name: Document) => Record<string, unknown>;

/** The list of a bucket each kind of rule goes in. */
const LIST: Record<RuleInput["type"], string> = { directory: "directories", command: "commands", tool: "tools", file: "files", secret: "secrets", exception: "exceptions" };
/** A rule as an entry of its list: its id there, and what is stored. */
function stored(rule: RuleInput): { list: string; id: string; value: unknown } {
  if (rule.type === "file") return { list: LIST.file, id: rule.path, value: rule.path };
  if (rule.type === "secret") return { list: LIST.secret, id: rule.pattern, value: rule.pattern };
  // An exception with an end is written with it; the same pattern without one is the same entry.
  if (rule.type === "exception") return { list: LIST.exception, id: rule.pattern, value: rule.expiresAt ? { pattern: rule.pattern, expiresAt: rule.expiresAt } : rule.pattern };
  const { type, ...body } = rule;
  return { list: LIST[type], id: entryId(LIST[type], body)!, value: body };
}

const valueAtPath = (document: Record<string, unknown>, path: readonly string[]): unknown => path.reduce<unknown>((value, key) => (isRecord(value) ? value[key] : undefined), document);
/** A write that says what the user chose, compared with what was shown; when a session was last used is not. */
const guarded = (write: Write) => write.path.at(-1) !== "usedAt";

export function createRulesStore(options: RulesStoreOptions): RulesStore {
  const now = options.now ?? Date.now;
  const layout = layoutOf(options.runtimeDir);
  const settings = options.settings ?? createSettingsStore(layout, options.tell);
  const listeners = new Set<(snapshot: Snapshot) => void>();
  let context: RulesContext = { cwd: options.home, projectRoot: options.home };
  let version = 0;
  // What this window knows the files hold and what it has not saved yet: everything the snapshot shows is read from the
  // two together (`view`). The grants of a session without an id are only in memory.
  const kept = createKept<Document>({
    settings: { file: layout.snapshot, save: (writes) => settings.commit(writes) },
    // Sessions not used for a month go, except this one.
    grants: { file: layout.grants, version: true, also: (document) => Object.entries(isRecord(document.sessions) ? document.sessions : {})
      .filter(([id, value]) => id !== context.sessionId && isRecord(value) && typeof value.usedAt === "number" && now() - value.usedAt > SESSION_TTL)
      .map(([id]) => ({ path: ["sessions", id] })) },
    local: {},
  });
  const disk = (name: Document) => kept.current().known(name);
  const memory = (name: Document) => kept.current().view(name);
  /** Why the saved settings cannot be used, as last read. */
  let paused: Paused | undefined;
  // Whether the grants file could not be read at the last look; what it said before still applies.
  let readError = false;
  // When the next exception with an end date runs out; the snapshot is rebuilt then.
  let nextExpiry = Infinity;
  /** Each file's time and size when this window last knew what it holds: one that differs was changed by another window. */
  let stamps: Record<string, string> = {};
  let lastStaleCheck = 0;

  const homeRelative = (path: string) => (path === options.home ? "~" : path.startsWith(`${options.home}/`) ? `~${path.slice(options.home.length)}` : path);
  /** Where a session's grants are: in the grants file under its id, or in memory for one without. */
  const sessionPath = (of: RulesContext): { document: Document; path: string[] } => (of.sessionId ? { document: "grants", path: ["sessions", of.sessionId] } : { document: "local", path: ["session"] });

  /** Everything the snapshot shows, read from memory. */
  function views() {
    const saved = memory("settings");
    const global = readBucket(saved.rules).bucket;
    const assignable = readAssignable(saved.assignable);
    const project = readBucket(valueAtPath(memory("grants"), ["projects", context.projectRoot])).bucket;
    const own = sessionPath(context);
    const session = readBucket(valueAtPath(memory(own.document), own.path)).bucket;
    return {
      // The saved document passed its check whole, and a change held for this session writes a level: a level or none.
      level: saved.level as Level | undefined,
      global, delegate: readDelegate(saved.delegate).settings, assignable: assignable || undefined, project, session,
      asked: isRecord(memory("grants").asked) ? memory("grants").asked as Record<string, unknown> : {},
    };
  }

  /**
   * A command rule's id: the same rule saved in the same place has the same one in every window, a rule saved for another
   * project or session, or changed, another. No text of the rule, which the log keeps it by.
   */
  // A session without an id is a session of its own: its rules share no id with another such session's (`load`).
  let unnamed = randomBytes(8).toString("hex");
  const idOf = (scope: Scope, rule: CommandRule) => createHash("sha256").update(JSON.stringify([scope, scope === "project" ? context.projectRoot : scope === "session" ? context.sessionId ?? unnamed : "", rule.exact ?? null, rule.prefix ?? null, rule.scripts ?? null])).digest("hex").slice(0, 16);

  function build(): Snapshot {
    const { level, global, delegate, assignable, project, session } = views();
    const savedLevel = level ?? "balanced";
    const directories: DirectoryRule[] = [...global.directories, ...project.directories, ...session.directories];
    // Built-in baseline: the current folder can be read, below every folder the user set.
    directories.push({ path: context.cwd, access: "read-only", baseline: true });
    const effective = session.level ?? savedLevel;
    const real = (path: string) => { const full = path === "~" ? options.home : path.startsWith("~/") ? `${options.home}/${path.slice(2)}` : path; try { return realpathSync(full); } catch { return full; } };
    const own = new Set(directories.map((directory) => real(directory.path)));
    for (const path of options.shared?.change ?? []) if (effective !== "strict" && !own.has(real(path))) directories.push({ path, access: "read-and-change", shared: true });
    for (const path of options.shared?.read ?? []) if (!own.has(real(path))) directories.push({ path, access: "read-only", shared: true });
    const pi = options.pi && { folder: homeRelative(options.pi.folder), reads: [...piFolders(real(options.pi.folder), context.cwd, real(options.home), real), ...(options.pi.package?.() ?? []).map(real)] };
    const ownSecrets = diagnosticsSecrets(options.runtimeDir);
    const builtIn = [...builtInSecrets(pi?.folder), ...ownSecrets];
    const tools = [...global.tools, ...project.tools, ...session.tools];
    const time = now();
    const expiring = global.expiring ?? [];
    const lasting = expiring.filter((item) => item.at > time);
    nextExpiry = Math.min(Infinity, ...lasting.map((item) => item.at));
    const rules: Rules = {
      level: session.level ?? savedLevel,
      directories,
      ...(pi ? { pi } : {}),
      secrets: [...new Set([...builtIn, ...(global.secrets ?? [])])],
      ownSecrets,
      secretExceptions: [...new Set([...DEFAULT_SECRET_EXCEPTIONS, ...lasting.map((item) => item.pattern), ...(global.exceptions ?? [])])],
      configPaths: [...builtInConfigPaths(pi?.folder), `${options.runtimeDir}/**`],
      configExceptions: [...(global.files ?? []), ...(project.files ?? []), ...(session.files ?? [])],
      commands: [...global.commands.map((item) => ({ ...item, id: idOf("global", item) })), ...project.commands.map((item) => ({ ...item, id: idOf("project", item) })), ...session.commands.map((item) => ({ ...item, id: idOf("session", item) }))],
      tools: mergeToolRules(tools),
      ...(assignable ? { assignable } : {}),
    };
    const from = (scope: Scope, bucket: Bucket): RuleEntry[] => [
      ...bucket.directories.map((item) => ({ scope, rule: { type: "directory" as const, ...item } })),
      ...bucket.commands.map((item) => ({ scope, rule: { type: "command" as const, ...item }, id: idOf(scope, item) })),
      ...bucket.tools.map((item) => ({ scope, rule: { type: "tool" as const, ...item } })),
      ...(bucket.files ?? []).map((path) => ({ scope, rule: { type: "file" as const, path } })),
      ...(bucket.secrets ?? []).map((pattern) => ({ scope, rule: { type: "secret" as const, pattern } })),
      ...(bucket.exceptions ?? []).map((pattern) => ({ scope, rule: { type: "exception" as const, pattern } })),
      ...(bucket.expiring ?? []).map((item) => ({ scope, rule: { type: "exception" as const, pattern: item.pattern, expiresAt: item.expiresAt }, until: item.at })),
    ];
    const entries: RuleEntry[] = [
      ...builtIn.map((pattern) => ({ scope: "built-in" as const, rule: { type: "secret" as const, pattern } })),
      ...DEFAULT_SECRET_EXCEPTIONS.map((pattern) => ({ scope: "built-in" as const, rule: { type: "exception" as const, pattern } })),
      ...from("global", global), ...from("project", project), ...from("session", session),
    ];
    return {
      version: ++version, rules, entries, tools, session: { ...session }, savedLevel, sessionLevel: session.level, delegate, assignable: assignable ?? DEFAULT_ASSIGNABLE,
      ...(paused ? { paused } : {}),
      // What is not saved is told while it is not: a later save of something else does not make it so.
      saveError: kept.current().notSaved, ...(readError ? { readError } : {}),
    };
  }
  // Built when first asked for, so that loading the extension resolves no path.
  let snapshot: Snapshot | undefined;

  function publish(): void {
    snapshot = build();
    for (const listener of listeners) { try { listener(snapshot); } catch { /* a listener must not break the store */ } }
  }

  /**
   * One decision as writes: the one place that knows where each kind of thing is kept. `origin` is the session
   * and project it was made in; `holds` is memory as it is when it is made, for what `forget` covers.
   */
  function writesOf(change: Change, origin: RulesContext, holds: Documents): DocumentWrite<Document>[] {
    const own = sessionPath(origin);
    const inSession = (path: string[], write: Omit<Write, "path"> = {}): DocumentWrite<Document>[] => [
      { document: own.document, write: { path: [...own.path, ...path], ...write } },
      // A session that is used is not cleared as idle.
      ...(own.document === "grants" ? [{ document: own.document, write: { path: [...own.path, "usedAt"], value: now() } }] : []),
    ];
    switch (change.kind) {
      case "level": return change.session ? inSession(["level"], { value: change.level }) : [{ document: "settings", write: { path: ["level"], value: change.level } }];
      case "reset-level": return inSession(["level"]);
      // One entry per project, so that two windows asking in two projects each keep theirs.
      // A value that is not this record (cut off) is replaced, or the question would come back at every start.
      case "asked": return [{ document: "grants", write: isRecord(memory("grants").asked) ? { path: ["asked", change.project], value: true } : { path: ["asked"], value: { [change.project]: true } } }];
      case "delegate": return Object.entries(change.settings).map(([key, value]) => ({ document: "settings", write: { path: ["delegate", key], value } }));
      case "assignable": return [
        ...(change.add ?? []).filter((name) => !neverAssignable(name)).map((name) => ({ document: "settings" as const, write: { path: ["assignable"], entry: name, value: name } })),
        ...(change.remove ?? []).map((name) => ({ document: "settings" as const, write: { path: ["assignable"], entry: name } })),
      ];
      case "add": case "remove": {
        const { list, id, value } = stored(change.rule);
        const write = { entry: id, ...(change.kind === "add" ? { value } : {}) };
        if (change.scope === "global") return [{ document: "settings", write: { path: ["rules", list], ...write } }];
        if (change.scope === "project") return [{ document: "grants", write: { path: ["projects", origin.projectRoot, list], ...write } }];
        return inSession([list], write);
      }
      // Every grant this session holds now, and its level: each given up on its own once decided again.
      case "forget": {
        const session = valueAtPath(holds(own.document), own.path);
        const removals = Object.values(LIST).flatMap((list) => (isRecord(session) && Array.isArray(session[list]) ? session[list] as unknown[] : [])
          .flatMap((item) => { const id = entryId(list, item); return id === undefined ? [] : [{ document: own.document, write: { path: [...own.path, list], entry: id } }]; }));
        return [...removals, ...inSession(["level"])];
      }
      default: return unreachable(change);
    }
  }

  /** What became of a decision's writes, for the caller and the page that shows the files' state. */
  function written(result: Written<Document>): ChangeResult {
    // A file this window wrote is read again at the next look: another window may have written it after this one let go
    // of it, and its time and size are not those of what this window knows.
    for (const name of result.saved) if (name !== "local") delete stamps[name === "settings" ? layout.snapshot : layout.grants];
    publish();
    return result.outcome === "saved" ? { saved: true } : result.outcome === "changed" ? { saved: false, changed: true } : { saved: false, error: result.error ?? "other" };
  }

  /**
   * A file that does not exist says nothing, and that is an answer. A file that cannot be read, or
   * whose content cannot be understood, gives no answer: these throw, so that nobody mistakes
   * "could not read" for "it is empty".
   */
  const readText = (file: string): string | undefined => {
    try { return readFileSync(file, "utf8"); } catch (error) { if ((error as { code?: string }).code === "ENOENT" || (error as { code?: string }).code === "ENOTDIR") return undefined; throw error; }
  };
  const watched = [layout.snapshot, layout.copy, layout.backup, layout.grants];
  const stampOf = (file: string) => { try { const info = statSync(file); return `${info.mtimeMs}:${info.size}:${info.ino}`; } catch { return "-"; } };

  /** Reads the files as they are now. Saved settings that cannot be used give nothing, and pause. */
  function read(reload: boolean): void {
    // Taken before the files are read: one written while they are read differs at the next look, and is read again.
    const before = Object.fromEntries(watched.map((file) => [file, stampOf(file)]));
    // The copy is made again when it holds anything else; the user is told.
    settings.matchCopy();
    const saved = settings.read();
    paused = saved.health === "ok" ? undefined : saved.health;
    kept.refresh("settings", saved.health === "ok" ? saved.document : {});
    // A grants file that cannot be read keeps what it said at the last read that could.
    try { kept.refresh("grants", documentOf(readText(layout.grants))); readError = false; } catch { readError = true; }
    // Resuming a session is using it: its grants are not to be cleared as idle (at most one write a day).
    const id = context.sessionId;
    const session = id ? valueAtPath(disk("grants"), ["sessions", id]) : undefined;
    const holdsSomething = isRecord(session) && (["directories", "commands", "tools", "files"].some((list) => Array.isArray(session[list]) && (session[list] as unknown[]).length > 0) || session.level !== undefined);
    if (!reload && id && holdsSomething && now() - (typeof session.usedAt === "number" ? session.usedAt : 0) > 24 * 60 * 60 * 1000) {
      // Not the user's choice: one that cannot be written is left unsaid, and tried again at the next start.
      try { kept.refresh("grants", save({ file: layout.grants, writes: [{ path: ["sessions", id, "usedAt"], value: now() }], version: true })); delete before[layout.grants]; } catch { /* left for the next start */ }
    }
    // The copy made again just now is what this window knows, as are the saved settings and the backup as last read.
    stamps = { ...before, [layout.copy]: stampOf(layout.copy) };
  }

  return {
    load(next) {
      // What could not be saved held for the session that chose it; it does not follow into another one. A session
      // without an id is not kept by Pi: each one starts without the grants of the one before (as at 2561b268).
      const same = next.sessionId !== undefined && next.sessionId === context.sessionId && next.projectRoot === context.projectRoot && next.cwd === context.cwd;
      if (!same) { kept.enterSession(); context = next; unnamed = randomBytes(8).toString("hex"); }
      read(false);
      publish();
      // Asked once per project: not when it was asked here, or when a folder of the user's holds it already.
      const { global, project, asked } = views();
      const expand = (path: string) => (path === "~" ? options.home : path.startsWith("~/") ? `${options.home}/${path.slice(2)}` : path);
      const holds = [...global.directories, ...project.directories].some((directory) => { const path = expand(directory.path); return context.cwd === path || context.cwd.startsWith(`${path}/`); });
      return Promise.resolve({ guideDue: asked[context.projectRoot] !== true && !holds });
    },
    current: () => (snapshot ??= build()),
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    seen: () => ({ documents: kept.current().shown }),
    apply(input, since) {
      const changes = ((Array.isArray(input) ? input : [input]) as readonly Change[]).map((change): Change => ((change.kind === "add" || change.kind === "remove") && change.scope === "global" && change.rule.type === "directory"
        ? { ...change, rule: { ...change.rule, path: homeRelative(change.rule.path) } } : change));
      // Chosen from what a page showed: compared with the files as they are now, read again first.
      if (since) { read(true); publish(); }
      const writes = changes.flatMap((change) => writesOf(change, context, memory)).map((write) => (guarded(write.write) ? write : { ...write, unguarded: true as const }));
      return Promise.resolve(written(kept.apply(writes, since?.documents as KeptSeen<Document> | undefined)));
    },
    checkStale(at) {
      const time = now();
      // An end date is a plain comparison, so it is not held back by the throttle below.
      if (time >= nextExpiry) publish();
      if (!at && time - lastStaleCheck < 250) return;
      lastStaleCheck = time;
      // A file that could not be read last time is read again, whatever its time and size say. A new version only when
      // something changed: a question that finds the version changed is judged again, and asked again, so a version that
      // moved on every look would keep it from ever being shown, with nothing else in this process getting to run.
      const unchanged = watched.every((file) => stampOf(file) === stamps[file]);
      if (!readError && !paused && unchanged) return;
      const was = [readError, paused];
      read(true);
      if (unchanged && readError === was[0] && paused === was[1]) return;
      publish();
    },
    backupUsable: () => settings.backupUsable(),
    recover(how) {
      const done = how === "backup" ? settings.restore() : settings.startAgain();
      read(true);
      publish();
      return done;
    },
  };
}
